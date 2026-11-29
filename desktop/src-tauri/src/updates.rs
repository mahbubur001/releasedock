//! In-app updates (`design-preview/updates.html`), ported from the Swift app's
//! `SparkleUpdateService`, `UpdateWindowView` and `UpdateToolbarButton`. Messages are copied
//! from Swift.
//!
//! The feed is `updates/desktop/latest.json` (Stable) or `latest-beta.json` (Beta) in this
//! repository, read from raw.githubusercontent.com like the Swift appcast, so there are no
//! GitHub API calls or rate limits. Notes come from `updates/desktop/releases.json`. Updates are
//! signed with the Tauri updater's key; a build without a public key
//! (`RELEASEDOCK_UPDATER_PUBKEY` at build time) has updates turned off.

use crate::settings::AppSettings;
use crate::state::AppState;
use rd_store::SettingsRepository;
use rd_versioning::php_version;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::watch;

const FEED_BASE: &str = "https://raw.githubusercontent.com/mahbubur001/releasedock/main/updates/";
const PREFS_KEY: &str = "desktop.updates";

/// The public key built into this app, if any. Debug builds also read it at run time, so
/// the update flow can be tested against a local feed without rebuilding.
pub fn public_key() -> Option<String> {
    let built = option_env!("RELEASEDOCK_UPDATER_PUBKEY").map(str::to_owned);
    let runtime = cfg!(debug_assertions)
        .then(|| std::env::var("RELEASEDOCK_UPDATER_PUBKEY").ok())
        .flatten();
    runtime.or(built).map(|k| k.trim().to_owned()).filter(|k| !k.is_empty())
}

/// The feed for a channel. Debug builds can point at a local feed with `RELEASEDOCK_UPDATE_FEED`.
pub fn feed_url(channel: &str) -> String {
    let base = cfg!(debug_assertions)
        .then(|| std::env::var("RELEASEDOCK_UPDATE_FEED").ok())
        .flatten()
        .unwrap_or_else(|| FEED_BASE.to_owned());
    let base = if base.ends_with('/') { base } else { format!("{base}/") };
    let file = if channel == "beta" {
        "latest-beta.json"
    } else {
        "latest.json"
    };
    if base.starts_with(FEED_BASE) {
        format!("{base}desktop/{file}")
    } else {
        format!("{base}{file}")
    }
}

fn history_url() -> String {
    let base = cfg!(debug_assertions)
        .then(|| std::env::var("RELEASEDOCK_UPDATE_FEED").ok())
        .flatten()
        .unwrap_or_else(|| FEED_BASE.to_owned());
    let base = if base.ends_with('/') { base } else { format!("{base}/") };
    // Not the shared `updates/releases.json`: that one feeds the Swift app's Sparkle appcast.
    if base.starts_with(FEED_BASE) {
        format!("{base}desktop/releases.json")
    } else {
        format!("{base}releases.json")
    }
}

/// Preferences only this app has, kept apart from the shared `app.settings` so the Swift app
/// never drops them when it saves. The channel stays in `app.settings` (`updateChannel`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UpdatePrefs {
    pub automatic_checks: bool,
    pub automatic_downloads: bool,
    pub skipped_version: Option<String>,
    /// Milliseconds since 1970.
    pub last_check: Option<f64>,
}

impl Default for UpdatePrefs {
    fn default() -> Self {
        Self {
            automatic_checks: true,
            automatic_downloads: false,
            skipped_version: None,
            last_check: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Phase {
    Idle,
    Checking,
    /// Waiting for Install, Later or Skip.
    Found,
    Downloading {
        received: u64,
        expected: u64,
    },
    /// Checking the signature (Swift "extracting").
    Verifying,
    ReadyToInstall,
    Installing,
    UpToDate,
    Failed {
        message: String,
    },
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Available {
    version: String,
    /// Milliseconds since 1970.
    date: Option<f64>,
    notes: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    configured: bool,
    disabled_reason: Option<String>,
    current_version: String,
    phase: Phase,
    available: Option<Available>,
    channel: String,
    feed_url: String,
    prefs: UpdatePrefs,
    /// The downloaded update is installed when ReleaseDock quits.
    install_on_quit: bool,
}

/// The updater's state, shared by the main window, the Software Update window and Settings.
pub struct Updates {
    inner: Mutex<Inner>,
    cancel: Mutex<Option<watch::Sender<bool>>>,
}

#[derive(Default)]
struct Inner {
    phase: Option<Phase>,
    update: Option<Arc<Update>>,
    bytes: Option<Vec<u8>>,
    install_on_quit: bool,
}

impl Updates {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(Inner::default()),
            cancel: Mutex::new(None),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Installs a downloaded update chosen for "Install on Quit". Called as the app exits.
    pub fn install_pending(&self) {
        let inner = self.lock();
        if let (true, Some(update), Some(bytes)) = (inner.install_on_quit, &inner.update, &inner.bytes)
            && let Err(error) = update.install(bytes)
        {
            eprintln!("ReleaseDock: Could not install the update on quit: {error}");
        }
    }
}

fn prefs(state: &AppState) -> UpdatePrefs {
    state
        .store
        .as_ref()
        .ok()
        .and_then(|s| s.setting::<UpdatePrefs>(PREFS_KEY).ok().flatten())
        .unwrap_or_default()
}

fn save_prefs(state: &AppState, prefs: &UpdatePrefs) -> Result<(), String> {
    let store = state.store.as_ref().map_err(Clone::clone)?;
    store.set_setting(prefs, PREFS_KEY).map_err(|e| e.to_string())
}

/// The channel to check. `updateChannel` is shared with the Swift app, so it is often Stable;
/// a beta build of this app still follows the beta feed, since no stable feed exists for it yet.
fn channel(app: &AppHandle, state: &AppState) -> String {
    let setting = state
        .store
        .as_ref()
        .map(|s| AppSettings::load(s.as_ref()).update_channel)
        .unwrap_or_else(|_| "stable".into());
    effective_channel(&setting, &app.package_info().version.to_string())
}

fn effective_channel(setting: &str, current_version: &str) -> String {
    if current_version.contains('-') { "beta".into() } else { setting.into() }
}

fn disabled_reason() -> Option<String> {
    public_key()
        .is_none()
        .then(|| "This build has no update signing key, so updates cannot be verified.".to_owned())
}

pub fn status(app: &AppHandle) -> UpdateStatus {
    let state = app.state::<AppState>();
    let updates = app.state::<Updates>();
    let inner = updates.lock();
    let channel = channel(app, &state);
    UpdateStatus {
        configured: disabled_reason().is_none(),
        disabled_reason: disabled_reason(),
        current_version: app.package_info().version.to_string(),
        phase: inner.phase.clone().unwrap_or(Phase::Idle),
        available: inner.update.as_ref().map(|u| Available {
            version: u.version.clone(),
            date: u.date.map(|d| d.unix_timestamp() as f64 * 1000.0),
            notes: u.body.clone(),
        }),
        feed_url: feed_url(&channel),
        channel,
        prefs: prefs(&state),
        install_on_quit: inner.install_on_quit,
    }
}

fn set_phase(app: &AppHandle, phase: Phase) {
    app.state::<Updates>().lock().phase = Some(phase);
    let _ = app.emit("update-status", status(app));
}

#[tauri::command]
pub fn update_status(app: AppHandle) -> UpdateStatus {
    status(&app)
}

/// Swift `checkForUpdates()` (user) and `checkInBackground()` (automatic). A background check
/// ignores a skipped version and stays quiet when nothing is found.
#[tauri::command]
pub async fn check_for_updates(app: AppHandle, user_initiated: bool) -> Result<(), String> {
    if let Some(reason) = disabled_reason() {
        return Err(reason);
    }
    let state = app.state::<AppState>();
    let channel = channel(&app, &state);
    if user_initiated {
        set_phase(&app, Phase::Checking);
        // Like Sparkle: a check you asked for always shows its result (also from Settings' Check Now).
        open_update_window(app.clone()).await?;
    }
    let result = async {
        let url = feed_url(&channel).parse().map_err(|e| format!("{e}"))?;
        let updater = app
            .updater_builder()
            .endpoints(vec![url])
            .map_err(|e| e.to_string())?
            .build()
            .map_err(|e| e.to_string())?;
        updater.check().await.map_err(|e| e.to_string())
    }
    .await;
    let mut prefs = prefs(&state);
    prefs.last_check = Some(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0.0, |d| d.as_millis() as f64),
    );
    let _ = save_prefs(&state, &prefs);
    match result {
        Ok(Some(update)) if user_initiated || prefs.skipped_version.as_deref() != Some(update.version.as_str()) => {
            let automatic_download = !user_initiated && prefs.automatic_downloads;
            {
                let updates = app.state::<Updates>();
                let mut inner = updates.lock();
                inner.update = Some(Arc::new(update));
                inner.bytes = None;
                inner.install_on_quit = false;
            }
            set_phase(&app, Phase::Found);
            if !user_initiated && let Ok(store) = state.store.as_ref() {
                let version = app.state::<Updates>().lock().update.as_ref().map(|u| u.version.clone());
                if let Some(version) = version {
                    let current = app.package_info().version.to_string();
                    crate::notifications::notify_about_update(&state.notifications, store, &version, &current).await;
                }
            }
            if user_initiated {
                open_update_window(app.clone()).await?;
            } else if automatic_download {
                tauri::async_runtime::spawn(download(app.clone()));
            }
        }
        Ok(_) if user_initiated => set_phase(&app, Phase::UpToDate),
        Ok(_) => {}
        Err(message) if user_initiated => set_phase(&app, Phase::Failed { message }),
        Err(message) => eprintln!("ReleaseDock: Background update check failed: {message}"),
    }
    Ok(())
}

/// Downloads and verifies the update, then waits for Relaunch Now or Install on Quit.
async fn download(app: AppHandle) {
    let Some(update) = app.state::<Updates>().lock().update.clone() else {
        return;
    };
    let (cancel, mut cancelled) = watch::channel(false);
    *app.state::<Updates>().cancel.lock().unwrap_or_else(|p| p.into_inner()) = Some(cancel);
    set_phase(
        &app,
        Phase::Downloading {
            received: 0,
            expected: 0,
        },
    );
    let mut received: u64 = 0;
    let mut reported: Option<u64> = None;
    let progress_app = app.clone();
    let download = update.download(
        move |chunk, total| {
            received += chunk as u64;
            let expected = total.unwrap_or(0);
            // One event per whole percent (or per MB when the size is unknown), not per chunk.
            let step = received
                .saturating_mul(100)
                .checked_div(expected)
                .unwrap_or(received >> 20);
            if reported != Some(step) {
                reported = Some(step);
                set_phase(&progress_app, Phase::Downloading { received, expected });
            }
        },
        || {},
    );
    let outcome = tokio::select! {
        result = download => Some(result),
        _ = cancelled.wait_for(|c| *c) => None,
    };
    match outcome {
        None => set_phase(&app, Phase::Found),
        Some(Ok(bytes)) => {
            // `download` already checked the signature; say so before offering to install.
            set_phase(&app, Phase::Verifying);
            app.state::<Updates>().lock().bytes = Some(bytes);
            set_phase(&app, Phase::ReadyToInstall);
        }
        Some(Err(error)) => set_phase(
            &app,
            Phase::Failed {
                message: error.to_string(),
            },
        ),
    }
}

/// Swift `install()`: from Found it downloads first, from Ready it installs and relaunches.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let phase = app.state::<Updates>().lock().phase.clone().unwrap_or(Phase::Idle);
    match phase {
        Phase::ReadyToInstall => {
            set_phase(&app, Phase::Installing);
            let result = {
                let updates = app.state::<Updates>();
                let inner = updates.lock();
                match (&inner.update, &inner.bytes) {
                    (Some(update), Some(bytes)) => update.install(bytes).map_err(|e| e.to_string()),
                    _ => Err("Download the update again.".to_owned()),
                }
            };
            match result {
                Ok(()) => app.restart(),
                Err(message) => set_phase(&app, Phase::Failed { message }),
            }
        }
        Phase::Found | Phase::Failed { .. } => {
            tauri::async_runtime::spawn(download(app.clone()));
        }
        _ => {}
    }
    Ok(())
}

/// Swift `later()`: closes the window; a downloaded update installs when ReleaseDock quits.
#[tauri::command]
pub fn later_update(app: AppHandle) {
    {
        let updates = app.state::<Updates>();
        let mut inner = updates.lock();
        if inner.bytes.is_some() {
            inner.install_on_quit = true;
        }
    }
    close_update_window(&app);
    let _ = app.emit("update-status", status(&app));
}

/// Swift `skip()`: background checks stop offering this version.
#[tauri::command]
pub fn skip_update(app: AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let version = app.state::<Updates>().lock().update.as_ref().map(|u| u.version.clone());
    let mut prefs = prefs(&state);
    prefs.skipped_version = version;
    save_prefs(&state, &prefs)?;
    {
        let updates = app.state::<Updates>();
        let mut inner = updates.lock();
        *inner = Inner::default();
    }
    close_update_window(&app);
    set_phase(&app, Phase::Idle);
    Ok(())
}

/// Swift `cancel()` (a check or a download) and `acknowledge()` (Up to date, Failed).
#[tauri::command]
pub fn dismiss_update(app: AppHandle) {
    if let Some(cancel) = app
        .state::<Updates>()
        .cancel
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take()
    {
        let _ = cancel.send(true);
    }
    let has_update = app.state::<Updates>().lock().update.is_some();
    let phase = app.state::<Updates>().lock().phase.clone();
    match phase {
        Some(Phase::Downloading { .. }) => {}
        _ => {
            close_update_window(&app);
            set_phase(&app, if has_update { Phase::Found } else { Phase::Idle });
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrefsPatch {
    automatic_checks: Option<bool>,
    automatic_downloads: Option<bool>,
}

#[tauri::command]
pub fn set_update_prefs(app: AppHandle, patch: PrefsPatch) -> Result<UpdateStatus, String> {
    let state = app.state::<AppState>();
    let mut prefs = prefs(&state);
    if let Some(on) = patch.automatic_checks {
        prefs.automatic_checks = on;
    }
    if let Some(on) = patch.automatic_downloads {
        prefs.automatic_downloads = on;
    }
    save_prefs(&state, &prefs)?;
    let status = status(&app);
    let _ = app.emit("update-status", &status);
    Ok(status)
}

/// One version's notes from `updates/desktop/releases.json` (same entry format as the Swift app's).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ReleaseNotes {
    pub version: String,
    #[serde(default)]
    pub channel: String,
    #[serde(default)]
    pub date: String,
    #[serde(default)]
    pub html: String,
    #[serde(default)]
    pub notes: String,
}

/// Versions newer than `current`, newest first; Stable skips beta entries.
pub fn newer_notes(mut all: Vec<ReleaseNotes>, current: &str, channel: &str) -> Vec<ReleaseNotes> {
    all.retain(|n| php_version::compare(&n.version, current) > 0 && (channel == "beta" || n.channel.is_empty()));
    all.sort_by(|a, b| php_version::compare(&b.version, &a.version).cmp(&0));
    all
}

/// "What's new since your version" for the Software Update window.
#[tauri::command]
pub async fn update_history(app: AppHandle) -> Result<Vec<ReleaseNotes>, String> {
    let state = app.state::<AppState>();
    let channel = channel(&app, &state);
    let current = app.package_info().version.to_string();
    let all: Vec<ReleaseNotes> = reqwest::get(history_url())
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    Ok(newer_notes(all, &current, &channel))
}

/// Opens the Software Update window, or brings it to the front.
#[tauri::command]
pub async fn open_update_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("update") {
        let _ = window.unminimize();
        return window.set_focus().map_err(|e| e.to_string());
    }
    let builder = WebviewWindowBuilder::new(&app, "update", WebviewUrl::App("index.html?window=update".into()))
        .title("Software Update")
        .inner_size(600.0, 560.0)
        .resizable(false)
        .maximizable(false)
        .minimizable(false);
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(14.0, 18.0));
    builder.build().map(|_| ()).map_err(|e| e.to_string())
}

fn close_update_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("update") {
        let _ = window.close();
    }
}

/// Checks at launch and once a day after that, when automatic checks are on (Swift checks in
/// the background on launch and Sparkle repeats daily).
pub fn schedule_background_checks(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        // Debug builds: RELEASEDOCK_UI_TEST_UPDATE=1 checks as if from Check Now, which opens the
        // Software Update window, as in the Swift app.
        if cfg!(debug_assertions) && std::env::var_os("RELEASEDOCK_UI_TEST_UPDATE").is_some() {
            let _ = check_for_updates(app.clone(), true).await;
        }
        loop {
            let automatic = prefs(&app.state::<AppState>()).automatic_checks;
            if automatic && disabled_reason().is_none() {
                let _ = check_for_updates(app.clone(), false).await;
            }
            tokio::time::sleep(std::time::Duration::from_secs(24 * 60 * 60)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn beta_builds_follow_the_beta_feed() {
        assert_eq!(super::effective_channel("stable", "0.4.0-beta.2"), "beta");
        assert_eq!(super::effective_channel("stable", "0.4.0"), "stable");
        assert_eq!(super::effective_channel("beta", "0.4.0"), "beta");
    }

    use super::*;

    fn notes(version: &str, channel: &str) -> ReleaseNotes {
        ReleaseNotes {
            version: version.into(),
            channel: channel.into(),
            date: String::new(),
            html: String::new(),
            notes: String::new(),
        }
    }

    #[test]
    fn history_lists_newer_versions_newest_first() {
        let all = vec![
            notes("0.3.0", ""),
            notes("0.4.0", ""),
            notes("0.2.3", ""),
            notes("0.4.1", "beta"),
        ];
        let stable: Vec<_> = newer_notes(all.clone(), "0.2.3", "stable")
            .into_iter()
            .map(|n| n.version)
            .collect();
        assert_eq!(stable, ["0.4.0", "0.3.0"]);
        let beta: Vec<_> = newer_notes(all, "0.2.3", "beta")
            .into_iter()
            .map(|n| n.version)
            .collect();
        assert_eq!(beta, ["0.4.1", "0.4.0", "0.3.0"]);
    }

    #[test]
    fn feed_follows_the_channel() {
        assert_eq!(feed_url("stable"), format!("{FEED_BASE}desktop/latest.json"));
        assert_eq!(feed_url("beta"), format!("{FEED_BASE}desktop/latest-beta.json"));
        assert!(feed_url("stable").starts_with("https://"));
    }

    /// Desktop history lives apart from `updates/releases.json`, which the Swift release
    /// script turns into the Sparkle appcast: desktop entries there would reach Swift users.
    #[test]
    fn history_is_the_desktop_file() {
        assert_eq!(history_url(), format!("{FEED_BASE}desktop/releases.json"));
    }

    #[test]
    fn prefs_default_like_sparkle() {
        let prefs: UpdatePrefs = serde_json::from_str("{}").expect("decodes");
        assert!(prefs.automatic_checks);
        assert!(!prefs.automatic_downloads);
        assert_eq!(prefs.skipped_version, None);
    }

    #[test]
    fn releases_json_entries_decode() {
        let json = r#"[{"version":"0.3.0","build":"9","channel":"","notes":"n","signature":"s","length":"1","date":"Thu, 26 Nov 2026 08:37:49 GMT","html":"<h3>Added</h3>"}]"#;
        let all: Vec<ReleaseNotes> = serde_json::from_str(json).expect("decodes");
        assert_eq!(all[0].html, "<h3>Added</h3>");
    }
}
