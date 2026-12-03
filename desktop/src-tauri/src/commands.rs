//! Commands the UI calls with `invoke`. Errors are returned as plain strings the UI shows.

use crate::state::AppState;
use rd_model::{Id, Product};
use rd_records::ReleaseRecord;
use rd_store::{ProductRepository, ReleaseRepository};
use rd_svn::SvnServicing;
use serde::Serialize;
use tauri::State;

type CommandResult<T> = Result<T, String>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    platform: &'static str,
    data_folder: Option<String>,
    store_error: Option<String>,
}

#[tauri::command]
pub fn app_info(app: tauri::AppHandle, state: State<'_, AppState>) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS,
        data_folder: state.paths.as_ref().map(|p| p.root.display().to_string()),
        store_error: state.store.as_ref().err().cloned(),
    }
}

#[tauri::command]
pub fn products(state: State<'_, AppState>) -> CommandResult<Vec<Product>> {
    let store = state.store.as_ref().map_err(Clone::clone)?;
    let mut products = store.all_products().map_err(|e| e.to_string())?;
    products.sort_by_key(|p| p.name.to_lowercase());
    Ok(products)
}

/// One row of release history: enough for lists without sending whole inspections.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseRow {
    id: String,
    product_id: String,
    product_name: String,
    version: Option<String>,
    previous_version: Option<String>,
    state: String,
    kind: String,
    mode: String,
    committed_revision: Option<i64>,
    /// Recovery proved the commit did not land, so Abandon and Publish Again are offered.
    verified_not_committed: bool,
    /// Milliseconds since 1970, for JavaScript `Date`.
    created_at: f64,
    updated_at: f64,
    restores_version: Option<String>,
    /// For New Release's “Used Before” templates (Swift `recentCommitTemplates`).
    commit_template: Option<String>,
    /// When the release completed, for Overview's “released this week” (Swift `completedAt`).
    completed_at: Option<f64>,
    /// For Overview's waiting cards (Swift `ResumeCard`).
    preview_changes: Option<usize>,
    checks_passed: Option<usize>,
    warnings: Option<usize>,
}

fn raw<T: Serialize>(value: &T) -> String {
    serde_json::to_value(value).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_default()
}

#[tauri::command]
pub fn releases(state: State<'_, AppState>, product_id: Option<String>) -> CommandResult<Vec<ReleaseRow>> {
    let store = state.store.as_ref().map_err(Clone::clone)?;
    let filter = product_id.as_deref().map(|id| Id::parse(id).ok_or("Invalid product id")).transpose()?;
    let mut records: Vec<ReleaseRecord> = store.releases(filter).map_err(|e| e.to_string())?;
    records.sort_by(|a, b| b.created_at.0.total_cmp(&a.created_at.0));
    Ok(records
        .iter()
        .map(|r| ReleaseRow {
            id: r.id.to_string(),
            product_id: r.product_id.to_string(),
            product_name: r.product_name.clone(),
            version: r.version.clone(),
            previous_version: r.previous_version.clone(),
            state: raw(&r.state),
            kind: raw(&r.kind()),
            mode: raw(&r.mode),
            committed_revision: r.committed_revision,
            verified_not_committed: r.verified_not_committed,
            created_at: r.created_at.unix_seconds() * 1000.0,
            updated_at: r.updated_at.unix_seconds() * 1000.0,
            restores_version: r.restores_version.clone(),
            commit_template: r.commit_template.clone(),
            completed_at: r.completed_at().map(|d| d.unix_seconds() * 1000.0),
            preview_changes: r.preview.as_ref().map(|p| p.changes.len()),
            checks_passed: r
                .validation
                .as_ref()
                .map(|v| v.results.iter().filter(|x| x.status == rd_model::ValidationStatus::Passed).count()),
            warnings: r.validation.as_ref().map(|v| v.warnings().len()),
        })
        .collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SvnStatus {
    version: Option<String>,
    executable: Option<String>,
    problem: Option<String>,
}

#[tauri::command]
pub async fn svn_status(state: State<'_, AppState>) -> CommandResult<SvnStatus> {
    Ok(match state.svn.detect_installation().await {
        Ok(installation) => SvnStatus {
            // Swift `AppModel.detectSVN`, verbatim.
            problem: (!installation.supports_password_from_stdin()).then(|| {
                format!(
                    "Subversion {} is too old. ReleaseDock needs 1.10 or newer to pass passwords securely.",
                    installation.version
                )
            }),
            version: Some(installation.version),
            executable: Some(installation.executable.display().to_string()),
        },
        Err(error) => SvnStatus { version: None, executable: None, problem: Some(error.to_string()) },
    })
}

/// The first of `names` found in `folders` (in order), as a data URL.
fn first_asset(folders: &[std::path::PathBuf], names: &[(&str, &str)]) -> Option<String> {
    use base64::Engine;
    folders.iter().find_map(|folder| {
        names.iter().find_map(|(name, mime)| {
            std::fs::read(folder.join(name))
                .ok()
                .map(|bytes| format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
        })
    })
}

/// Where a product's WordPress.org assets are: its assets folder, then the working copy's `assets/`.
fn asset_folders(state: &AppState, product_id: &str) -> CommandResult<Vec<std::path::PathBuf>> {
    let store = state.store.as_ref().map_err(Clone::clone)?;
    let id = Id::parse(product_id).ok_or("Invalid product id")?;
    let Some(product) = store.product(id).map_err(|e| e.to_string())? else { return Ok(Vec::new()) };
    Ok(product
        .assets_path
        .iter()
        .map(std::path::PathBuf::from)
        .chain(std::iter::once(product.working_copy_dir().join("assets")))
        .collect())
}

const ICON_NAMES: [(&str, &str); 7] = [
    ("icon-256x256.png", "image/png"),
    ("icon-128x128.png", "image/png"),
    ("icon-256x256.jpg", "image/jpeg"),
    ("icon-128x128.jpg", "image/jpeg"),
    ("icon-256x256.gif", "image/gif"),
    ("icon-128x128.gif", "image/gif"),
    ("icon.svg", "image/svg+xml"),
];

/// The large banner first, as WordPress.org shows it on high-resolution screens.
const BANNER_NAMES: [(&str, &str); 6] = [
    ("banner-1544x500.png", "image/png"),
    ("banner-1544x500.jpg", "image/jpeg"),
    ("banner-1544x500.gif", "image/gif"),
    ("banner-772x250.png", "image/png"),
    ("banner-772x250.jpg", "image/jpeg"),
    ("banner-772x250.gif", "image/gif"),
];

/// The product's WordPress.org directory icon as a data URL, from its assets folder or the
/// working copy's SVN `assets/` folder; None when it has none.
#[tauri::command]
pub fn product_icon(state: State<'_, AppState>, product_id: String) -> CommandResult<Option<String>> {
    Ok(first_asset(&asset_folders(&state, &product_id)?, &ICON_NAMES))
}

/// The product's WordPress.org banner (shown at the top of the product page), from the same folders.
#[tauri::command]
pub fn product_banner(state: State<'_, AppState>, product_id: String) -> CommandResult<Option<String>> {
    Ok(first_asset(&asset_folders(&state, &product_id)?, &BANNER_NAMES))
}

/// Debug builds only: `RELEASEDOCK_UI_TEST_RELEASE=<product id>|<source path>|<mode>` makes
/// New Release run on launch, and `RELEASEDOCK_UI_TEST_PUBLISH=1` also publishes — allowed
/// only for products whose repository is a local `file://` URL. Used to check the UI.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiTestRelease {
    product_id: String,
    source_path: String,
    mode: String,
    publish: bool,
}

#[tauri::command]
pub fn ui_test_release(state: State<'_, AppState>) -> Option<UiTestRelease> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let spec = std::env::var("RELEASEDOCK_UI_TEST_RELEASE").ok()?;
    let mut parts = spec.splitn(3, '|');
    let (product_id, source_path, mode) = (parts.next()?.to_owned(), parts.next()?.to_owned(), parts.next()?.to_owned());
    let local = state
        .store
        .as_ref()
        .ok()
        .and_then(|s| s.product(Id::parse(&product_id)?).ok().flatten())
        .is_some_and(|p| p.svn_repository_url.starts_with("file://"));
    let publish = local && std::env::var("RELEASEDOCK_UI_TEST_PUBLISH").as_deref() == Ok("1");
    Some(UiTestRelease { product_id, source_path, mode, publish })
}

/// Debug builds only: `RELEASEDOCK_UI_TEST_VIEW=<product id>|<tab>|<1 to open the transcript>[|<action>]`
/// opens a product tab on launch, and optionally starts a working-copy action as the product menu
/// would (`update`, `cleanUp`, `vacuum`, `incoming`, `revert`, `freshCheckout`). Used to check the UI.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiTestView {
    product_id: String,
    tab: String,
    transcript: bool,
    action: Option<String>,
}

#[tauri::command]
pub fn ui_test_view() -> Option<UiTestView> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let spec = std::env::var("RELEASEDOCK_UI_TEST_VIEW").ok()?;
    let mut parts = spec.splitn(4, '|');
    Some(UiTestView {
        product_id: parts.next()?.to_owned(),
        tab: parts.next().unwrap_or("overview").to_owned(),
        transcript: parts.next() == Some("1"),
        action: parts.next().filter(|a| !a.is_empty()).map(str::to_owned),
    })
}

/// Errors from the web UI, written to the app's stderr so they show up in logs.
#[tauri::command]
pub fn log_ui_error(message: String) {
    eprintln!("ReleaseDock UI error: {message}");
}

/// Shows a file in the system file manager (Swift `activateFileViewerSelecting`).
#[tauri::command]
pub fn reveal_path(app: tauri::AppHandle, path: String) -> CommandResult<()> {
    use tauri_plugin_opener::OpenerExt;
    if !std::path::Path::new(&path).exists() {
        return Err(format!("{path} no longer exists."));
    }
    app.opener().reveal_item_in_dir(&path).map_err(|e| e.to_string())
}

/// Opens a folder in the system file manager (Swift `NSWorkspace.open`, “Show in Finder”).
#[tauri::command]
pub fn open_folder(app: tauri::AppHandle, path: String) -> CommandResult<()> {
    use tauri_plugin_opener::OpenerExt;
    if !std::path::Path::new(&path).is_dir() {
        return Err(format!("{path} no longer exists."));
    }
    app.opener().open_path(&path, None::<&str>).map_err(|e| e.to_string())
}

/// Swift's startup error offers Quit.
#[tauri::command]
pub fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_large_banner_wins_and_the_assets_folder_comes_first() {
        let root = std::env::temp_dir().join(format!("rd-banner-{}", std::process::id()));
        let (assets, wc) = (root.join("assets-src"), root.join("wc-assets"));
        std::fs::create_dir_all(&assets).expect("folder");
        std::fs::create_dir_all(&wc).expect("folder");
        std::fs::write(wc.join("banner-1544x500.png"), b"wc").expect("write");
        std::fs::write(assets.join("banner-772x250.jpg"), b"small").expect("write");
        let folders = vec![assets.clone(), wc.clone()];
        let found = first_asset(&folders, &BANNER_NAMES).unwrap_or_default();
        assert!(found.starts_with("data:image/jpeg;base64,"), "{found}");
        std::fs::write(assets.join("banner-1544x500.png"), b"large").expect("write");
        let found = first_asset(&folders, &BANNER_NAMES).unwrap_or_default();
        assert!(found.starts_with("data:image/png;base64,"), "{found}");
        assert_eq!(first_asset(&[root.join("missing")], &BANNER_NAMES), None);
        let _ = std::fs::remove_dir_all(&root);
    }
}
