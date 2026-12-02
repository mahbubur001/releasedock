//! Restore an Older Version and Bump Version (`design-preview/restore-and-bump.html`), ported
//! from the Swift app's `RestoreVersionSheet` and `VersionBumpSheet`. Messages are copied from Swift.

use crate::release::CommandError;
use crate::state::AppState;
use rd_model::{Id, Product, ReleaseMode, SwiftDate};
use rd_records::ReleaseRecord;
use rd_store::ProductRepository;
use rd_versioning::php_version;
use rd_versioning::{
    Part, ProductDetector, VersionBumpChange, VersionBumpPlan, VersionBumpService, VersionServicing, VersionValidity,
};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use tauri::State;

type Result<T> = std::result::Result<T, CommandError>;

fn product(state: &AppState, product_id: &str) -> Result<Product> {
    let store = state.store.as_ref().map_err(|e| CommandError::from(e.clone()))?;
    let id = Id::parse(product_id).ok_or("Invalid id")?;
    store
        .product(id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "The product no longer exists.".into())
}

// MARK: Restore

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreChoices {
    current_version: Option<String>,
    highest_version: Option<String>,
    older_versions: Vec<String>,
    suggested_version: Option<String>,
}

/// The released versions older than the current one, newest first, read from the server.
#[tauri::command]
pub async fn restore_options(state: State<'_, AppState>, product_id: String) -> Result<RestoreChoices> {
    let pipeline = state
        .pipeline
        .clone()
        .ok_or("ReleaseDock could not open its data, so releases are unavailable.")?;
    let id = Id::parse(&product_id).ok_or("Invalid id")?;
    let options = pipeline.restore_options(id).await?;
    Ok(RestoreChoices {
        current_version: options.current_version,
        highest_version: options.highest_version,
        older_versions: options.older_versions,
        suggested_version: options.suggested_version,
    })
}

/// Why `new_version` can't be used for a restore, or None. Swift `RestoreVersionSheet.problem`.
pub fn restore_problem_message(new_version: &str, highest: Option<&str>) -> Option<String> {
    if new_version.is_empty() {
        return None;
    }
    if !matches!(
        rd_versioning::VersionService.validate(new_version),
        VersionValidity::Valid { .. }
    ) {
        return Some(format!("\"{new_version}\" is not a valid version."));
    }
    match highest {
        Some(highest) if php_version::compare(new_version, highest) <= 0 => Some(format!(
            "{new_version} must be newer than {highest}, or sites will not update."
        )),
        _ => None,
    }
}

#[tauri::command]
pub fn restore_problem(new_version: String, highest_version: Option<String>) -> Option<String> {
    restore_problem_message(&new_version, highest_version.as_deref())
}

/// Exports `old_version`, sets it to `new_version` and prepares it like any release (Swift
/// `prepareRestore`). The release stops at the review; nothing is committed here.
#[tauri::command]
pub async fn prepare_restore(
    state: State<'_, AppState>,
    product_id: String,
    old_version: String,
    new_version: String,
    notes: String,
    mode: ReleaseMode,
) -> Result<ReleaseRecord> {
    let pipeline = state
        .pipeline
        .clone()
        .ok_or("ReleaseDock could not open its data, so releases are unavailable.")?;
    let id = Id::parse(&product_id).ok_or("Invalid id")?;
    let created = pipeline
        .create_restore_release(id, &old_version, &new_version, &notes, Some(mode))
        .await?;
    Ok(pipeline.cancellable(created.id, Box::pin(pipeline.prepare(created.id))).await?)
}

// MARK: Bump

/// The last plan shown for each folder. Apply uses exactly that plan, and the service refuses
/// it if a file changed after the preview.
#[derive(Default)]
pub struct BumpPlans(Mutex<HashMap<String, VersionBumpPlan>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BumpStart {
    current_version: Option<String>,
    /// Patch, minor and major suggestions, in Swift's button order.
    suggestions: Vec<(String, String)>,
}

/// The folder's current version and the Patch / Minor / Major suggestions.
#[tauri::command]
pub fn bump_start(state: State<'_, AppState>, product_id: String, folder: String) -> Result<BumpStart> {
    let product = product(&state, &product_id)?;
    let current = ProductDetector
        .detect(
            Path::new(&folder),
            Some(product.product_type),
            product.main_plugin_file.as_deref(),
            Some(&product.slug),
        )
        .ok()
        .and_then(|d| d.version);
    let suggestions = current.as_deref().map(suggestions).unwrap_or_default();
    Ok(BumpStart {
        current_version: current,
        suggestions,
    })
}

pub fn suggestions(current: &str) -> Vec<(String, String)> {
    [(Part::Patch, "Patch"), (Part::Minor, "Minor"), (Part::Major, "Major")]
        .into_iter()
        .filter_map(|(part, label)| VersionBumpService::suggest(part, current).map(|v| (label.to_owned(), v)))
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BumpPreview {
    new_version: String,
    changes: Vec<VersionBumpChange>,
    notes: Vec<String>,
    files: usize,
}

/// Computes what the bump would write, without touching the folder.
#[tauri::command]
pub fn bump_plan(
    state: State<'_, AppState>,
    plans: State<'_, BumpPlans>,
    product_id: String,
    folder: String,
    new_version: String,
    notes: String,
) -> Result<BumpPreview> {
    let product = product(&state, &product_id)?;
    let mut stored = plans.0.lock().unwrap_or_else(|p| p.into_inner());
    stored.remove(&folder);
    let plan = VersionBumpService::new()
        .plan(Path::new(&folder), &product, &new_version, &notes, SwiftDate::now())
        .map_err(|e| e.to_string())?;
    let preview = BumpPreview {
        new_version: plan.new_version.clone(),
        changes: plan.changes.clone(),
        notes: plan.notes.clone(),
        files: plan.files().len(),
    };
    stored.insert(folder, plan);
    Ok(preview)
}

/// Writes the previewed plan. Refuses if the folder changed since the preview.
#[tauri::command]
pub fn bump_apply(plans: State<'_, BumpPlans>, folder: String) -> Result<String> {
    let mut stored = plans.0.lock().unwrap_or_else(|p| p.into_inner());
    let plan = stored
        .get(&folder)
        .ok_or("Preview the changes again before applying.")?;
    VersionBumpService::new()
        .apply(plan, Path::new(&folder))
        .map_err(|e| e.to_string())?;
    let version = plan.new_version.clone();
    stored.remove(&folder);
    Ok(version)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restore_version_must_be_valid_and_newer() {
        assert_eq!(restore_problem_message("", Some("2.4.1")), None);
        assert_eq!(restore_problem_message("2.4.2", Some("2.4.1")), None);
        assert_eq!(restore_problem_message("2.4.2", None), None);
        assert_eq!(
            restore_problem_message("2.4.0", Some("2.4.1")),
            Some("2.4.0 must be newer than 2.4.1, or sites will not update.".into())
        );
        assert_eq!(
            restore_problem_message("2.4.1", Some("2.4.1")),
            Some("2.4.1 must be newer than 2.4.1, or sites will not update.".into())
        );
        assert_eq!(
            restore_problem_message("two", Some("2.4.1")),
            Some("\"two\" is not a valid version.".into())
        );
    }

    #[test]
    fn bump_suggestions_in_swift_order() {
        let labels: Vec<_> = suggestions("2.4.1");
        assert_eq!(
            labels,
            vec![
                ("Patch".to_owned(), "2.4.2".to_owned()),
                ("Minor".to_owned(), "2.5.0".to_owned()),
                ("Major".to_owned(), "3.0.0".to_owned())
            ]
        );
    }

    #[test]
    fn bump_plans_then_applies_and_refuses_stale_previews() {
        let dir = std::env::temp_dir().join(format!("rd-bump-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        let main = dir.join("sample.php");
        std::fs::write(&main, "<?php\n/**\n * Plugin Name: Sample\n * Version: 1.0.0\n */\n").expect("write");
        std::fs::write(
            dir.join("readme.txt"),
            "=== Sample ===\nStable tag: 1.0.0\n\n== Changelog ==\n",
        )
        .expect("write");
        let product = Product::new(
            "Sample",
            "sample",
            rd_model::ProductType::Plugin,
            "https://x/sample",
            "/wc",
        );
        let service = VersionBumpService::new();

        let plan = service
            .plan(&dir, &product, "1.0.1", "", SwiftDate::now())
            .expect("plan");
        assert!(plan.changes.iter().any(|c| c.description == "Version header"));
        std::fs::write(&main, "<?php\n/**\n * Plugin Name: Sample\n * Version: 9.9.9\n */\n").expect("edit");
        assert!(service.apply(&plan, &dir).is_err(), "a file changed after the preview");

        let plan = service
            .plan(&dir, &product, "10.0.0", "", SwiftDate::now())
            .expect("plan");
        service.apply(&plan, &dir).expect("apply");
        assert!(
            std::fs::read_to_string(&main)
                .expect("read")
                .contains("Version: 10.0.0")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// Debug builds only: `RELEASEDOCK_UI_TEST_RESTORE=<product id>[|auto]` opens Restore at launch;
/// `auto` prepares the suggested restore once possible, as in the Swift app. Used to check the UI.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiTestRestore {
    product_id: String,
    auto: bool,
}

#[tauri::command]
pub fn ui_test_restore() -> Option<UiTestRestore> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let spec = std::env::var("RELEASEDOCK_UI_TEST_RESTORE").ok()?;
    let (product_id, flag) = spec.split_once('|').unwrap_or((spec.as_str(), ""));
    Some(UiTestRestore {
        product_id: product_id.to_owned(),
        auto: flag == "auto",
    })
}

/// Debug builds only: `RELEASEDOCK_UI_TEST_BUMP=<product id>|<folder>` opens Bump Version at launch.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiTestBump {
    product_id: String,
    folder: String,
}

#[tauri::command]
pub fn ui_test_bump() -> Option<UiTestBump> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let spec = std::env::var("RELEASEDOCK_UI_TEST_BUMP").ok()?;
    let (product_id, folder) = spec.split_once('|')?;
    Some(UiTestBump {
        product_id: product_id.to_owned(),
        folder: folder.to_owned(),
    })
}
