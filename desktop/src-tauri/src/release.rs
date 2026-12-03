//! New Release commands: create and prepare a release, approve and publish it, cancel it,
//! and store SVN credentials. Progress arrives as `pipeline-event` events.

use crate::state::AppState;
use rd_keychain::{Keychain, KeychainItem};
use rd_model::{Id, ReleaseMode};
use rd_pipeline::{ReleaseError, ReleasePipelineService};
use rd_records::{ApprovalKind, ReleaseKind, ReleaseRecord, ReleaseSource};
use rd_store::ProductRepository;
use serde::Serialize;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

/// An error the UI can act on: `credentials` asks for the SVN password.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandError {
    message: String,
    needs_credentials: bool,
    /// The failed svn command's kind, so the UI can offer the fix (Swift `workingCopyErrorKind`).
    #[serde(skip_serializing_if = "Option::is_none")]
    svn_kind: Option<rd_svn::SvnErrorKind>,
}

impl From<ReleaseError> for CommandError {
    fn from(error: ReleaseError) -> Self {
        let text = error.to_string();
        let needs_credentials = matches!(error, ReleaseError::CredentialsRequired)
            || text.contains("SVN credentials are required")
            || text.contains("SVN authentication failed");
        Self { message: text, needs_credentials, svn_kind: error.svn_kind() }
    }
}

impl From<String> for CommandError {
    fn from(message: String) -> Self {
        Self { message, needs_credentials: false, svn_kind: None }
    }
}

impl From<&str> for CommandError {
    fn from(message: &str) -> Self {
        message.to_owned().into()
    }
}

type Result<T> = std::result::Result<T, CommandError>;

fn pipeline(state: &AppState) -> Result<Arc<ReleasePipelineService>> {
    state.pipeline.clone().ok_or_else(|| "ReleaseDock could not open its data, so releases are unavailable.".into())
}

fn id(text: &str) -> Result<Id> {
    Id::parse(text).ok_or_else(|| "Invalid id".into())
}

/// Forwards pipeline progress to the window as `pipeline-event`, and a running commit's
/// progress as `commit-progress`.
pub fn forward_events(app: AppHandle, pipeline: Arc<ReleasePipelineService>) {
    let mut progress = pipeline.commit_progress();
    let progress_app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            match progress.recv().await {
                Ok(event) => {
                    let _ = progress_app.emit("commit-progress", event);
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
            }
        }
    });
    let mut events = pipeline.events();
    tauri::async_runtime::spawn(async move {
        loop {
            match events.recv().await {
                Ok(event) => {
                    // Debug builds: progress in the app log too, so headless e2e runs can follow it.
                    if cfg!(debug_assertions) {
                        eprintln!("ReleaseDock pipeline: {:?} {}", event.state, event.message);
                    }
                    let _ = app.emit(
                        "pipeline-event",
                        serde_json::json!({
                            "releaseId": event.release_id.to_string(),
                            "state": event.state,
                            "message": event.message,
                            "at": event.at.unix_seconds() * 1000.0,
                        }),
                    );
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
            }
        }
    });
}

/// Swift `startDirectoryMonitor`: every 10 minutes, asks WordPress.org whether recent releases
/// are offered to sites; the pipeline sends "… is live" notifications. Windows refresh on
/// `releases-changed`.
pub fn monitor_directory(app: AppHandle, pipeline: Arc<ReleasePipelineService>) {
    tauri::async_runtime::spawn(async move {
        loop {
            let refreshed = pipeline.refresh_awaiting_directory_releases(rd_model::SwiftDate::now()).await;
            if !refreshed.is_empty() {
                let _ = app.emit("releases-changed", ());
            }
            tokio::time::sleep(std::time::Duration::from_secs(600)).await;
        }
    });
}

/// Releases interrupted by a quit or crash become recoverable before anything else runs.
/// Swift `AppModel` launch: an alert when one now needs recovery, or when the check failed.
pub fn reconcile_on_launch(app: AppHandle, pipeline: Arc<ReleasePipelineService>) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
    tauri::async_runtime::spawn(async move {
        let (title, message) = match pipeline.reconcile_interrupted_releases().await {
            Ok(reconciled) if needs_recovery_alert(&reconciled) => (
                "A release needs recovery",
                "ReleaseDock was closed while a release was publishing. Open Release History and choose \
                 “Inspect Repository” to find out whether the commit reached WordPress.org."
                    .to_owned(),
            ),
            Ok(_) => return,
            Err(error) => {
                log_error(&format!("Could not check interrupted releases: {error}"));
                ("Could not check interrupted releases", error.to_string())
            }
        };
        let _ = app.emit("releases-changed", ());
        // Attached to the main window as a sheet: shown before the window exists, the alert
        // never appears. The window is normally there already; wait briefly if not.
        let mut window = app.get_webview_window("main");
        for _ in 0..100 {
            if window.is_some() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            window = app.get_webview_window("main");
        }
        if cfg!(debug_assertions) {
            eprintln!("ReleaseDock alert: {title} — {message}");
        }
        let mut dialog = app.dialog().message(message).title(title).kind(MessageDialogKind::Warning);
        if let Some(window) = &window {
            dialog = dialog.parent(window);
        }
        dialog.show(|_| {});
    });
}

fn needs_recovery_alert(reconciled: &[ReleaseRecord]) -> bool {
    reconciled.iter().any(|r| r.state == rd_records::ReleaseState::RecoveryRequired)
}

fn log_error(message: &str) {
    eprintln!("ReleaseDock: {message}");
}

#[tauri::command]
pub fn release(state: State<'_, AppState>, release_id: String) -> Result<Option<ReleaseRecord>> {
    let store = state.store.as_ref().map_err(|e| CommandError::from(e.clone()))?;
    rd_store::ReleaseRepository::release(store.as_ref(), id(&release_id)?).map_err(|e| e.to_string().into())
}

/// What the Review screen shows beyond the record itself (Swift computes these in the view).
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewDetails {
    /// Swift `ReleaseWizardModel.automationReasons`: why “Publish Automatically” isn't offered.
    automation_reasons: Vec<String>,
    /// The readme's changelog entry and upgrade notice for the released version.
    whats_new: Option<String>,
    upgrade_notice: Option<String>,
    /// Swift `isDirectoryTracked`: the Done screen follows the WordPress.org directory.
    directory_tracked: bool,
    /// The product publishes GitHub releases (Swift shows the GitHub row).
    github_enabled: bool,
}

fn review_details(product: &rd_model::Product, record: &ReleaseRecord) -> ReviewDetails {
    let fingerprint = record.preview.as_ref().map(|p| p.fingerprint.as_str());
    let readme = record.detected.as_ref().and_then(|d| d.readme.as_ref());
    let version = record.version.as_deref();
    ReviewDetails {
        automation_reasons: rd_records::AutomationGate::blocking_reasons(product, record, fingerprint),
        whats_new: readme.zip(version).and_then(|(r, v)| r.changelog_entry(v)),
        upgrade_notice: readme.zip(version).and_then(|(r, v)| r.upgrade_notice(v)),
        directory_tracked: record.is_directory_tracked(),
        github_enabled: product.github_release.as_ref().is_some_and(|g| g.enabled),
    }
}

/// The image type of a WordPress.org asset, by extension; other files aren't compared.
fn image_mime(path: &str) -> Option<&'static str> {
    let lower = path.to_lowercase();
    let ext = lower.rsplit_once('.')?.1;
    Some(match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        _ => return None,
    })
}

/// Changed images in `/assets` (banners, icons, screenshots) shown side by side in Review.
fn compared_assets(changes: &[rd_records::PreviewChange]) -> Vec<(String, rd_records::ChangeKind)> {
    changes
        .iter()
        .filter(|c| !c.is_directory && c.path.starts_with("assets/") && image_mime(&c.path).is_some())
        .map(|c| (c.path.clone(), c.kind))
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetImage {
    path: String,
    /// What is live on WordPress.org now (absent for a new image).
    before: Option<String>,
    before_bytes: Option<u64>,
    /// What this release commits (absent for a deleted image).
    after: Option<String>,
    after_bytes: Option<u64>,
}

/// Images are sent as data URLs; larger files aren't shown (WordPress.org's own limit is 10 MB).
const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024;

fn data_url(mime: &str, bytes: &[u8]) -> Option<String> {
    use base64::Engine;
    (bytes.len() <= MAX_IMAGE_BYTES)
        .then(|| format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// Swift has no equivalent; research P1 #6. Only before publishing: afterwards the server has the new files.
#[tauri::command]
pub async fn release_asset_images(state: State<'_, AppState>, release_id: String) -> Result<Vec<AssetImage>> {
    use rd_svn::SvnServicing;
    let store = state.store.as_ref().map_err(|e| CommandError::from(e.clone()))?;
    let record = rd_store::ReleaseRepository::release(store.as_ref(), id(&release_id)?)
        .map_err(|e| e.to_string())?
        .ok_or("The release no longer exists.")?;
    if !matches!(record.state, rd_records::ReleaseState::Previewed | rd_records::ReleaseState::Approved) {
        return Ok(Vec::new());
    }
    let Some(preview) = record.preview.as_ref() else { return Ok(Vec::new()) };
    let product = store.product(record.product_id).map_err(|e| e.to_string())?.ok_or("The product no longer exists.")?;
    let wc = product.working_copy_dir();
    let base = product.svn_repository_url.trim_end_matches('/').to_owned();
    let mut images = Vec::new();
    for (path, kind) in compared_assets(&preview.changes) {
        let mime = image_mime(&path).unwrap_or("application/octet-stream");
        let after_bytes = if kind == rd_records::ChangeKind::Deleted { None } else { std::fs::read(wc.join(&path)).ok() };
        let before_bytes = if kind == rd_records::ChangeKind::Added {
            None
        } else {
            state.svn.cat(&format!("{base}/{path}")).await.ok()
        };
        images.push(AssetImage {
            before: before_bytes.as_deref().and_then(|b| data_url(mime, b)),
            before_bytes: before_bytes.as_ref().map(|b| b.len() as u64),
            after: after_bytes.as_deref().and_then(|b| data_url(mime, b)),
            after_bytes: after_bytes.as_ref().map(|b| b.len() as u64),
            path,
        });
    }
    Ok(images)
}

#[tauri::command]
pub fn release_review(state: State<'_, AppState>, release_id: String) -> Result<ReviewDetails> {
    let store = state.store.as_ref().map_err(|e| CommandError::from(e.clone()))?;
    let record = rd_store::ReleaseRepository::release(store.as_ref(), id(&release_id)?)
        .map_err(|e| e.to_string())?
        .ok_or("The release no longer exists.")?;
    let product = store.product(record.product_id).map_err(|e| e.to_string())?.ok_or("The product no longer exists.")?;
    Ok(review_details(&product, &record))
}

/// Swift `CommitMessageTemplate.problem`; an empty field means the default template.
#[tauri::command]
pub fn commit_template_problem(template: String) -> Option<String> {
    if template.trim().is_empty() { None } else { rd_support::commit_template::problem(&template) }
}

/// Whether `path` is a ZIP file, a folder, or neither.
#[tauri::command]
pub fn source_kind(path: String) -> Option<&'static str> {
    let path = std::path::Path::new(&path);
    if path.is_dir() {
        Some("folder")
    } else if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) && path.is_file() {
        Some("zip")
    } else {
        None
    }
}

/// Detect → Inspect → Validate → Stage → Preview (a dry run completes here).
#[tauri::command]
pub async fn prepare_release(
    state: State<'_, AppState>,
    product_id: String,
    source_path: String,
    mode: ReleaseMode,
    kind: ReleaseKind,
    commit_template: Option<String>,
) -> Result<ReleaseRecord> {
    let pipeline = pipeline(&state)?;
    let source = match source_kind(source_path.clone()) {
        Some("zip") => ReleaseSource::zip(source_path),
        Some(_) => ReleaseSource::folder(source_path),
        None => return Err("Choose a ZIP file or a folder.".into()),
    };
    let template = commit_template.as_deref().map(str::trim).filter(|t| !t.is_empty());
    let product_id = id(&product_id)?;
    let created = pipeline.create_release(product_id, source, Some(mode), kind, template)?;
    remember_commit_template(&state, product_id, template);
    // Boxed: moving the large pipeline future by value overflows the worker stack in debug builds.
    Ok(pipeline.cancellable(created.id, Box::pin(pipeline.prepare(created.id))).await?)
}

/// Swift `rememberCommitTemplate`: the next release of this product starts with the same
/// template. Best effort, as in Swift.
fn remember_commit_template(state: &AppState, product_id: Id, template: Option<&str>) {
    let Ok(store) = state.store.as_ref() else { return };
    if let Ok(Some(mut product)) = store.product(product_id)
        && product.commit_message_template.as_deref() != template
    {
        product.commit_message_template = template.map(str::to_owned);
        let _ = store.save_product(&product);
    }
}

#[tauri::command]
pub async fn approve_and_publish(
    state: State<'_, AppState>,
    release_id: String,
    automatic: Option<bool>,
) -> Result<ReleaseRecord> {
    let pipeline = pipeline(&state)?;
    let id = id(&release_id)?;
    let current = rd_store::ReleaseRepository::release(state.store.as_ref().map_err(|e| CommandError::from(e.clone()))?.as_ref(), id)
        .map_err(|e| e.to_string())?;
    let needs_approval = current.is_some_and(|r| r.state != rd_records::ReleaseState::Approved);
    let published = pipeline
        .cancellable(id, Box::pin(async {
            if needs_approval {
                // Swift `approveAndPublish(automatic:)`: the pipeline checks the AutomationGate itself.
                let kind = if automatic == Some(true) { ApprovalKind::Automatic } else { ApprovalKind::User };
                pipeline.approve(id, kind).await?;
            }
            pipeline.publish(id).await
        }))
        .await?;
    // Record the directory's starting point right away; the monitor follows up. Silent, as in
    // Swift: a failed check must not read like a failed release.
    if published.is_directory_tracked()
        && let Ok(updated) = pipeline.refresh_directory_status(id).await
    {
        return Ok(updated);
    }
    Ok(published)
}

/// Swift “Check Now”: asks the WordPress.org directory whether the release is live.
#[tauri::command]
pub async fn refresh_directory_status(state: State<'_, AppState>, release_id: String) -> Result<ReleaseRecord> {
    Ok(pipeline(&state)?.refresh_directory_status(id(&release_id)?).await?)
}

/// Swift “Create GitHub Release” / “Try Again”.
#[tauri::command]
pub async fn publish_github_release(state: State<'_, AppState>, release_id: String) -> Result<ReleaseRecord> {
    Ok(pipeline(&state)?.publish_github_release(id(&release_id)?).await?)
}

/// Stops a release that is preparing or publishing, until its commit starts. `false` when
/// nothing is running for it or the commit has started (it can't be cancelled then).
#[tauri::command]
pub fn cancel_running_release(state: State<'_, AppState>, release_id: String) -> Result<bool> {
    Ok(pipeline(&state)?.request_cancel(id(&release_id)?))
}

#[tauri::command]
pub async fn cancel_release(state: State<'_, AppState>, release_id: String) -> Result<ReleaseRecord> {
    Ok(pipeline(&state)?.cancel(id(&release_id)?).await?)
}

#[tauri::command]
pub async fn recover_release(state: State<'_, AppState>, release_id: String) -> Result<ReleaseRecord> {
    Ok(pipeline(&state)?.recover(id(&release_id)?).await?)
}

/// Replaces the commit summary on Review and rebuilds the preview (design-preview/commit-message-review.html).
#[tauri::command]
pub async fn set_commit_summary(state: State<'_, AppState>, release_id: String, summary: String) -> Result<ReleaseRecord> {
    Ok(pipeline(&state)?.set_commit_summary(id(&release_id)?, &summary).await?)
}

/// Swift History “Abandon”: only for a release whose repository inspection proved the commit
/// did not land (`verified_not_committed`); the pipeline enforces that.
#[tauri::command]
pub async fn abandon_release(state: State<'_, AppState>, release_id: String) -> Result<ReleaseRecord> {
    Ok(pipeline(&state)?.abandon(id(&release_id)?).await?)
}

/// Saves the SVN password in the OS credential store and the username on the product.
#[tauri::command]
pub fn store_credentials(state: State<'_, AppState>, product_id: String, username: String, password: String) -> Result<()> {
    let store = state.store.as_ref().map_err(|e| CommandError::from(e.clone()))?;
    let mut product = store.product(id(&product_id)?).map_err(|e| e.to_string())?.ok_or("The product no longer exists.")?;
    let host = url_host(&product.svn_repository_url).ok_or("The product's SVN URL has no host.")?;
    let username = username.trim().to_owned();
    if let Some(problem) = rd_store::svn_username_problem(&username) {
        return Err(problem.into());
    }
    if let Some(previous) = product.svn_username.as_deref().filter(|p| *p != username) {
        let _ = state.keychain.delete_password(&KeychainItem::svn(&host, previous));
    }
    state.keychain.set_password(&password, &KeychainItem::svn(&host, &username)).map_err(|e| e.to_string())?;
    product.svn_username = Some(username);
    store.save_product(&product).map_err(|e| e.to_string())?;
    Ok(())
}

fn url_host(url: &str) -> Option<String> {
    let rest = url.split_once("://")?.1;
    let host = rest.split(['/', '?', '#']).next()?;
    let host = host.rsplit_once('@').map_or(host, |(_, h)| h);
    Some(host.split(':').next()?.to_owned()).filter(|h| !h.is_empty())
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_changed_images_in_assets_are_compared() {
        use rd_records::{ChangeKind, PreviewChange};
        let change = |path: &str, kind, is_directory| PreviewChange { path: path.into(), kind, is_directory, is_copy: false };
        let changes = vec![
            change("assets/banner-772x250.png", ChangeKind::Modified, false),
            change("assets/icon.SVG", ChangeKind::Added, false),
            change("assets/screenshot-1.jpg", ChangeKind::Deleted, false),
            change("assets/blueprints", ChangeKind::Added, true),
            change("assets/blueprints/blueprint.json", ChangeKind::Added, false),
            change("trunk/images/logo.png", ChangeKind::Modified, false),
        ];
        let paths: Vec<String> = super::compared_assets(&changes).into_iter().map(|(p, _)| p).collect();
        assert_eq!(paths, vec!["assets/banner-772x250.png", "assets/icon.SVG", "assets/screenshot-1.jpg"]);
    }

    use super::*;
    use rd_model::{Product, ProductType};
    use rd_records::ReleaseState;

    fn record(state: ReleaseState) -> ReleaseRecord {
        let product = Product::new("Sample", "sample", ProductType::Plugin, "file:///tmp/sample", "/tmp/wc");
        let mut record = ReleaseRecord::new(&product, ReleaseSource::folder("/tmp/src"), ReleaseMode::Assisted);
        record.state = state;
        record
    }

    #[test]
    fn review_explains_why_automatic_publishing_is_not_offered() {
        let product = Product::new("Sample", "sample", ProductType::Plugin, "file:///tmp/sample", "/tmp/wc");
        let details = review_details(&product, &record(ReleaseState::Previewed));
        assert!(
            details.automation_reasons.iter().any(|r| r == "Automatic publishing is not explicitly enabled for Sample"),
            "{:?}",
            details.automation_reasons
        );
        assert_eq!(details.whats_new, None);
    }

    #[test]
    fn review_says_whether_the_outcome_tracks_the_directory_and_github() {
        let mut product = Product::new("Sample", "sample", ProductType::Plugin, "file:///tmp/sample", "/tmp/wc");
        let details = review_details(&product, &record(ReleaseState::Previewed));
        assert!(!details.directory_tracked);
        assert!(!details.github_enabled);
        product.github_release = Some(rd_model::GitHubReleaseSettings { enabled: true, ..Default::default() });
        assert!(review_details(&product, &record(ReleaseState::Completed)).github_enabled);
    }

    #[test]
    fn an_empty_template_is_the_default_and_a_long_one_is_refused() {
        assert_eq!(commit_template_problem("   ".into()), None);
        assert_eq!(commit_template_problem("Release {name} {version}".into()), None);
        assert!(commit_template_problem("x".repeat(500)).is_some());
    }

    /// As in Swift: only a release that now needs recovery raises the launch alert.
    #[test]
    fn launch_alert_only_for_releases_needing_recovery() {
        assert!(!needs_recovery_alert(&[]));
        assert!(!needs_recovery_alert(&[record(ReleaseState::Cancelled)]));
        assert!(needs_recovery_alert(&[
            record(ReleaseState::Cancelled),
            record(ReleaseState::RecoveryRequired)
        ]));
    }
}
