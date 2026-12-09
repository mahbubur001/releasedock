//! Commands behind the product context menu that the tabs don't already have: Fresh Checkout,
//! Download Version (as a ZIP) and Open in Terminal. Design: `design-preview/product-context-menu.html`.

use crate::product_tabs::{product, version_url};
use crate::release::CommandError;
use crate::state::AppState;
use rd_model::Id;
use rd_svn::SvnServicing;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, State};

type Result<T> = std::result::Result<T, CommandError>;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreshCheckoutResult {
    /// The backup of local changes, if there were any.
    backup: Option<String>,
    /// The old working copy, when it couldn't be moved to the Trash.
    kept: Option<String>,
}

/// Backs up local changes, checks the working copy out again, and moves the old one to the Trash.
#[tauri::command]
pub async fn fresh_checkout(app: AppHandle, state: State<'_, AppState>, product_id: String) -> Result<FreshCheckoutResult> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let pipeline = state.pipeline.clone().ok_or("Releases are unavailable.")?;
    let (fresh, _) = crate::wc_progress::observed(&app, &product_id, Box::pin(pipeline.fresh_checkout(id))).await;
    let fresh = fresh?;
    let kept = match fresh.replaced {
        Some(old) => tauri::async_runtime::spawn_blocking(move || trash::delete(&old).err().map(|_| old))
            .await
            .map_err(|e| e.to_string())?,
        None => None,
    };
    Ok(FreshCheckoutResult {
        backup: fresh.backup.map(|p| p.display().to_string()),
        kept: kept.map(|p| p.display().to_string()),
    })
}

/// WordPress.org's download names: `radius-booking.1.0.24.zip`, and `radius-booking-trunk.zip` for trunk.
fn zip_name(slug: &str, which: &str) -> String {
    if which == "trunk" {
        format!("{slug}-trunk.zip")
    } else {
        format!("{slug}.{which}.zip")
    }
}

/// The suggested file name for Download Version.
#[tauri::command]
pub fn version_zip_name(state: State<'_, AppState>, product_id: String, version: String) -> Result<String> {
    Ok(zip_name(&product(&state, &product_id)?.slug, &version))
}

/// Saves a released version (or trunk) as a ZIP: `svn export` into a scratch folder, then
/// `<slug>/…` zipped to `destination`. Nothing in the working copy changes.
#[tauri::command]
pub async fn download_version(
    app: AppHandle,
    state: State<'_, AppState>,
    product_id: String,
    version: String,
    destination: String,
) -> Result<()> {
    let product = product(&state, &product_id)?;
    let url = version_url(&product.svn_repository_url, &version).ok_or("Choose a released version or trunk.")?;
    let scratch = std::env::temp_dir().join(format!("releasedock-export-{}", Id::new()));
    let folder = scratch.join("export");
    // The step on screen: "export" while svn downloads, "zip" while the archive is written.
    let step = |step: &str| {
        use tauri::Emitter;
        let _ = app.emit("download-progress", serde_json::json!({ "productId": product_id, "version": version, "step": step }));
    };
    let result = async {
        step("export");
        state
            .svn
            .export(&url, &folder)
            .await
            .map_err(|e| CommandError::from(rd_pipeline::ReleaseError::Svn(e)))?;
        step("zip");
        let (slug, target) = (product.slug.clone(), PathBuf::from(&destination));
        let source = folder.clone();
        tauri::async_runtime::spawn_blocking(move || rd_pipeline::release_zip::zip_tree(&source, &slug, &target))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| CommandError::from(format!("Couldn't write {destination}: {e}")))
    }
    .await;
    let _ = std::fs::remove_dir_all(&scratch);
    result
}

/// The sidebar group a product is listed under (research feature #21); empty or None removes it.
pub fn group_name(group: Option<&str>) -> std::result::Result<Option<String>, &'static str> {
    let Some(name) = group.map(str::trim).filter(|g| !g.is_empty()) else { return Ok(None) };
    if name.chars().count() > 40 {
        return Err("Keep the group name under 40 characters.");
    }
    if name.contains(['\n', '\r']) {
        return Err("A group name is one line.");
    }
    Ok(Some(name.to_owned()))
}

#[tauri::command]
pub fn set_product_group(state: State<'_, AppState>, product_id: String, group: Option<String>) -> Result<()> {
    let store = state.store.as_ref().map_err(|e| CommandError::from(e.clone()))?;
    let mut product = product(&state, &product_id)?;
    product.group = group_name(group.as_deref())?;
    rd_store::ProductRepository::save_product(store.as_ref(), &product).map_err(|e| CommandError::from(e.to_string()))
}

/// The terminals to try, in order, each opening in `dir`.
fn terminal_commands(dir: &Path) -> Vec<Command> {
    let mut commands = Vec::new();
    if cfg!(target_os = "macos") {
        let mut open = Command::new("open");
        open.args(["-a", "Terminal"]).arg(dir);
        commands.push(open);
    } else if cfg!(windows) {
        let mut wt = Command::new("wt");
        wt.arg("-d").arg(dir);
        commands.push(wt);
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "start", "", "cmd", "/K"]).current_dir(dir);
        commands.push(cmd);
    } else {
        for name in [
            "x-terminal-emulator",
            "gnome-terminal",
            "konsole",
            "xfce4-terminal",
            "xterm",
        ] {
            let mut terminal = Command::new(name);
            terminal.current_dir(dir);
            commands.push(terminal);
        }
    }
    commands
}

/// Opens the system terminal in a folder (the working copy).
#[tauri::command]
pub fn open_in_terminal(path: String) -> Result<()> {
    let dir = Path::new(&path);
    if !dir.is_dir() {
        return Err(format!("{path} no longer exists.").into());
    }
    if terminal_commands(dir).iter_mut().any(|c| c.spawn().is_ok()) {
        Ok(())
    } else {
        Err("No terminal app was found.".into())
    }
}

/// What the system calls the place deleted files go.
pub(crate) const TRASH: &str = if cfg!(windows) { "Recycle Bin" } else { "Trash" };

/// Moves a working copy to the Trash, but only a folder that is one (it has `.svn`).
pub fn trash_working_copy(dir: &Path) -> std::result::Result<(), String> {
    if !dir.exists() {
        return Ok(());
    }
    if !dir.join(".svn").is_dir() {
        return Err(format!(
            "{} is not an SVN working copy, so it was not moved to the {TRASH}.",
            dir.display()
        ));
    }
    trash::delete(dir).map_err(|e| format!("{} couldn't be moved to the {TRASH}: {e}", dir.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn group_names_are_trimmed_and_checked() {
        assert_eq!(group_name(Some("  Clients ")), Ok(Some("Clients".into())));
        assert_eq!(group_name(Some("   ")), Ok(None));
        assert_eq!(group_name(None), Ok(None));
        assert!(group_name(Some(&"x".repeat(41))).is_err());
        assert!(group_name(Some("two\nlines")).is_err());
    }

    #[test]
    fn zip_names_follow_wordpress_org() {
        assert_eq!(zip_name("radius-booking", "1.0.24"), "radius-booking.1.0.24.zip");
        assert_eq!(zip_name("radius-booking", "trunk"), "radius-booking-trunk.zip");
    }

    #[test]
    fn only_working_copies_go_to_the_trash() {
        let root = std::env::temp_dir().join(format!("rd-trash-{}", std::process::id()));
        std::fs::create_dir_all(&root).expect("folder");
        std::fs::write(root.join("notes.txt"), b"keep").expect("write");
        let error = trash_working_copy(&root).unwrap_err();
        assert!(error.contains("not an SVN working copy"), "{error}");
        assert!(root.join("notes.txt").exists());
        assert_eq!(trash_working_copy(&root.join("missing")), Ok(()));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn every_platform_has_a_terminal_to_try() {
        assert!(!terminal_commands(Path::new(".")).is_empty());
    }
}
