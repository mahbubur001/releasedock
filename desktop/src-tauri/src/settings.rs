//! The Settings window and the commands behind it. Settings live under `app.settings` in the
//! shared database, in the Swift app's `AppSettings` format. Changes are applied on top of the
//! stored JSON, so keys this app doesn't know about (written by a newer Swift app) are kept.

use crate::state::AppState;
use rd_integrations::CodeCheckConfiguration;
use rd_integrations::discovery::{PHP_CANDIDATES, find_executable};
use rd_keychain::{Keychain, KeychainItem};
use rd_model::SwiftDate;
use rd_store::{DiagnosticsService, SettingsRepository};
use rd_svn::SvnServicing;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::Path;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

pub const SETTINGS_KEY: &str = "app.settings";
pub const DEFAULT_COMMIT_TIMEOUT_MINUTES: u64 = 30;

/// The Swift app's `AppSettings`. Missing keys take Swift's defaults; `None` fields are left
/// out when encoding, as Swift's `JSONEncoder` does.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub update_channel: String,
    pub svn_executable_path: String,
    pub notifications_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugin_check_word_press_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit_timeout_minutes: Option<u64>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            update_channel: "stable".into(),
            svn_executable_path: String::new(),
            notifications_enabled: true,
            plugin_check_word_press_path: None,
            commit_timeout_minutes: None,
        }
    }
}

impl AppSettings {
    /// Reads the stored settings, or the defaults when there are none or they can't be read.
    pub fn load(store: &impl SettingsRepository) -> Self {
        store.setting::<Self>(SETTINGS_KEY).ok().flatten().unwrap_or_default()
    }

    /// Plugin Check is off when the path is missing or empty.
    pub fn plugin_check_path(&self) -> Option<String> {
        self.plugin_check_word_press_path
            .clone()
            .filter(|p| !p.trim().is_empty())
    }
}

/// Applies `patch` to the stored JSON: a `null` value removes the key, any other value
/// replaces it, and keys not in the patch are kept as they are. Returns the new JSON and
/// the settings it decodes to; fails if the result isn't valid `AppSettings`.
pub fn apply_patch(stored: Option<Value>, patch: &Map<String, Value>) -> Result<(Value, AppSettings), String> {
    let mut object = match stored {
        Some(Value::Object(object)) => object,
        _ => Map::new(),
    };
    for (key, value) in patch {
        if value.is_null() {
            object.remove(key);
        } else {
            object.insert(key.clone(), value.clone());
        }
    }
    let value = Value::Object(object);
    let settings = serde_json::from_value(value.clone()).map_err(|e| format!("Invalid settings: {e}"))?;
    Ok((value, settings))
}

/// Normalises and checks the values in a patch before it is saved. Messages match the Swift app.
pub fn validate_patch(patch: &mut Map<String, Value>) -> Result<(), String> {
    if let Some(Value::String(path)) = patch.get_mut("svnExecutablePath") {
        let trimmed = path.trim().to_owned();
        if !trimmed.is_empty() && !is_executable(Path::new(&trimmed)) {
            return Err(format!("{trimmed} is not an executable file."));
        }
        *path = trimmed;
    }
    if let Some(Value::String(path)) = patch.get("pluginCheckWordPressPath")
        && !is_word_press(Path::new(path))
    {
        return Err(format!(
            "{path} is not a WordPress install (no wp-load.php / wp-config.php)."
        ));
    }
    Ok(())
}

pub fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = std::fs::metadata(path) else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        metadata.is_file()
    }
}

/// A WordPress install has `wp-load.php`, and `wp-config.php` in the folder or its parent.
pub fn is_word_press(folder: &Path) -> bool {
    let has_config =
        folder.join("wp-config.php").is_file() || folder.parent().is_some_and(|p| p.join("wp-config.php").is_file());
    has_config && folder.join("wp-load.php").is_file()
}

type CommandResult<T> = Result<T, String>;

#[tauri::command]
pub fn settings(state: State<'_, AppState>) -> CommandResult<AppSettings> {
    let store = state.store.as_ref().map_err(Clone::clone)?;
    Ok(AppSettings::load(store.as_ref()))
}

/// Saves a change from the Settings window and tells every window about it.
#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    mut patch: Map<String, Value>,
) -> CommandResult<AppSettings> {
    let store = state.store.as_ref().map_err(Clone::clone)?;
    validate_patch(&mut patch)?;
    let stored = store.setting::<Value>(SETTINGS_KEY).map_err(|e| e.to_string())?;
    let (value, settings) = apply_patch(stored, &patch)?;
    store
        .set_setting(&value, SETTINGS_KEY)
        .map_err(|e| format!("Could not save settings: {e}"))?;
    state
        .code_checks
        .set_value(CodeCheckConfiguration::new(settings.plugin_check_path()));
    let _ = app.emit("settings-changed", &settings);
    Ok(settings)
}

/// The first PHP found, as the release checks would use it.
#[tauri::command]
pub fn php_path() -> Option<String> {
    find_executable(PHP_CANDIDATES, "php").map(|p| p.display().to_string())
}

#[tauri::command]
pub fn github_token_stored(state: State<'_, AppState>) -> bool {
    state
        .keychain
        .password(&KeychainItem::github_release_token())
        .ok()
        .flatten()
        .is_some()
}

#[tauri::command]
pub fn save_github_token(state: State<'_, AppState>, token: String) -> CommandResult<()> {
    if token.is_empty() {
        return Ok(());
    }
    state
        .keychain
        .set_password(&token, &KeychainItem::github_release_token())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn remove_github_token(state: State<'_, AppState>) -> CommandResult<()> {
    state
        .keychain
        .delete_password(&KeychainItem::github_release_token())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_data_folder(app: AppHandle, state: State<'_, AppState>) -> CommandResult<()> {
    let paths = state
        .paths
        .as_ref()
        .ok_or("ReleaseDock could not find its data folder.")?;
    app.opener()
        .open_path(paths.root.display().to_string(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Writes the diagnostics bundle into `Logs/` and shows it in the file manager.
#[tauri::command]
pub async fn export_diagnostics(app: AppHandle, state: State<'_, AppState>) -> CommandResult<String> {
    let store = state.store.as_ref().map_err(Clone::clone)?.clone();
    let paths = state
        .paths
        .clone()
        .ok_or("ReleaseDock could not find its data folder.")?;
    let svn_version = state.svn.detect_installation().await.ok().map(|i| i.version);
    let version = format!("{} (desktop)", app.package_info().version);
    let service = DiagnosticsService::new(store.clone(), store as Arc<_>, paths);
    let path = service
        .export(&version, svn_version.as_deref(), SwiftDate::now())
        .map_err(|e| format!("Could not export diagnostics: {e}"))?;
    let _ = app.opener().reveal_item_in_dir(&path);
    Ok(path.display().to_string())
}

/// The operating system's name and version, for the About tab.
#[tauri::command]
pub fn os_version() -> String {
    os_version_string().unwrap_or_else(|| std::env::consts::OS.to_owned())
}

// Used by the macOS and Windows versions of os_version_string; Linux reads /etc/os-release instead.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn command_output(program: &str, args: &[&str]) -> Option<String> {
    let output = std::process::Command::new(program).args(args).output().ok()?;
    let text = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    (output.status.success() && !text.is_empty()).then_some(text)
}

#[cfg(target_os = "macos")]
fn os_version_string() -> Option<String> {
    let version = command_output("sw_vers", &["-productVersion"])?;
    Some(match command_output("sw_vers", &["-buildVersion"]) {
        Some(build) => format!("Version {version} (Build {build})"),
        None => format!("Version {version}"),
    })
}

#[cfg(target_os = "windows")]
fn os_version_string() -> Option<String> {
    command_output("cmd", &["/C", "ver"])
}

#[cfg(all(unix, not(target_os = "macos")))]
fn os_version_string() -> Option<String> {
    let release = std::fs::read_to_string("/etc/os-release").ok()?;
    release
        .lines()
        .find_map(|l| l.strip_prefix("PRETTY_NAME="))
        .map(|name| name.trim_matches('"').to_owned())
}

/// Opens the Settings window, or brings it to the front if it is already open.
#[tauri::command]
pub async fn open_settings(app: AppHandle) -> CommandResult<()> {
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.unminimize();
        return window.set_focus().map_err(|e| e.to_string());
    }
    let builder = WebviewWindowBuilder::new(&app, "settings", WebviewUrl::App("index.html?window=settings".into()))
        .title("Settings")
        .inner_size(580.0, 460.0)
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn patch(value: Value) -> Map<String, Value> {
        match value {
            Value::Object(map) => map,
            _ => Map::new(),
        }
    }

    #[test]
    fn missing_settings_take_swift_defaults() {
        let settings: AppSettings = serde_json::from_value(json!({})).expect("decodes");
        assert_eq!(settings, AppSettings::default());
        assert_eq!(settings.update_channel, "stable");
        assert!(settings.notifications_enabled);
    }

    #[test]
    fn encoding_leaves_out_empty_optionals_like_swift() {
        let value = serde_json::to_value(AppSettings::default()).expect("encodes");
        assert_eq!(
            value,
            json!({"updateChannel": "stable", "svnExecutablePath": "", "notificationsEnabled": true})
        );
    }

    #[test]
    fn patch_keeps_keys_it_does_not_change_including_unknown_ones() {
        let stored = json!({"updateChannel": "beta", "futureSwiftKey": [1, 2], "commitTimeoutMinutes": 60});
        let (value, settings) =
            apply_patch(Some(stored), &patch(json!({"notificationsEnabled": false}))).expect("applies");
        assert_eq!(value["futureSwiftKey"], json!([1, 2]));
        assert_eq!(settings.update_channel, "beta");
        assert_eq!(settings.commit_timeout_minutes, Some(60));
        assert!(!settings.notifications_enabled);
    }

    #[test]
    fn null_removes_the_key() {
        let stored = json!({"pluginCheckWordPressPath": "/srv/wp"});
        let (value, settings) =
            apply_patch(Some(stored), &patch(json!({"pluginCheckWordPressPath": null}))).expect("applies");
        assert!(value.get("pluginCheckWordPressPath").is_none());
        assert_eq!(settings.plugin_check_path(), None);
    }

    #[test]
    fn wrong_types_are_rejected() {
        assert!(apply_patch(None, &patch(json!({"commitTimeoutMinutes": "soon"}))).is_err());
    }

    #[test]
    fn empty_plugin_check_path_means_off() {
        let settings = AppSettings {
            plugin_check_word_press_path: Some("  ".into()),
            ..AppSettings::default()
        };
        assert_eq!(settings.plugin_check_path(), None);
    }

    #[test]
    fn svn_path_is_trimmed_and_checked() {
        let mut ok = patch(json!({"svnExecutablePath": "  "}));
        assert!(validate_patch(&mut ok).is_ok());
        assert_eq!(ok["svnExecutablePath"], json!(""));

        let mut bad = patch(json!({"svnExecutablePath": " /no/such/svn "}));
        assert_eq!(
            validate_patch(&mut bad),
            Err("/no/such/svn is not an executable file.".into())
        );
    }

    #[cfg(unix)]
    #[test]
    fn executable_needs_the_execute_bit() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("rd-settings-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        let file = dir.join("svn");
        std::fs::write(&file, "#!/bin/sh\n").expect("write");
        assert!(!is_executable(&file));
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).expect("chmod");
        assert!(is_executable(&file));
        assert!(!is_executable(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn word_press_needs_load_and_config() {
        let root = std::env::temp_dir().join(format!("rd-wp-{}", std::process::id()));
        let wp = root.join("public");
        std::fs::create_dir_all(&wp).expect("dir");
        let message = format!(
            "{} is not a WordPress install (no wp-load.php / wp-config.php).",
            wp.display()
        );
        let mut p = patch(json!({"pluginCheckWordPressPath": wp.display().to_string()}));
        assert_eq!(validate_patch(&mut p), Err(message));

        std::fs::write(wp.join("wp-load.php"), "").expect("write");
        assert!(!is_word_press(&wp));
        std::fs::write(root.join("wp-config.php"), "").expect("write"); // config one level up is allowed
        assert!(is_word_press(&wp));
        assert!(validate_patch(&mut p).is_ok());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// The path `update_settings` takes, against a real database: a Swift-written record keeps
    /// its other keys, and a fresh database starts from the defaults.
    #[test]
    fn saving_through_the_store_keeps_swift_keys() {
        use rd_store::{AppPaths, Store};
        let root = std::env::temp_dir().join(format!("rd-settings-store-{}", std::process::id()));
        let paths = AppPaths::new(&root);
        paths.create_all().expect("folders");
        let store = Store::open(&paths).expect("store");
        assert_eq!(AppSettings::load(&store), AppSettings::default());

        let swift = json!({"updateChannel": "beta", "svnExecutablePath": "", "notificationsEnabled": true, "newerSwiftField": 7});
        store.set_setting(&swift, SETTINGS_KEY).expect("seed");

        let stored = store.setting::<Value>(SETTINGS_KEY).expect("read");
        let (value, settings) = apply_patch(
            stored,
            &patch(json!({"commitTimeoutMinutes": 60, "notificationsEnabled": false})),
        )
        .expect("applies");
        store.set_setting(&value, SETTINGS_KEY).expect("save");

        let reloaded = AppSettings::load(&store);
        assert_eq!(reloaded, settings);
        assert_eq!(reloaded.update_channel, "beta");
        assert_eq!(reloaded.commit_timeout_minutes, Some(60));
        assert!(!reloaded.notifications_enabled);
        let raw = store.setting::<Value>(SETTINGS_KEY).expect("read").expect("stored");
        assert_eq!(raw["newerSwiftField"], json!(7));
        drop(store);
        let _ = std::fs::remove_dir_all(&root);
    }
}

/// Debug builds only: `RELEASEDOCK_UI_TEST_SETTINGS=<tab index>` opens Settings on that tab at
/// launch (0 General … 5 About), as in the Swift app. Used to check the UI.
pub fn ui_test_settings_tab() -> Option<usize> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var("RELEASEDOCK_UI_TEST_SETTINGS").ok()?.parse().ok()
}

#[tauri::command]
pub fn ui_test_settings() -> Option<usize> {
    ui_test_settings_tab()
}
