//! ReleaseDock's Tauri app: window setup and the commands the web UI calls. All release
//! logic lives in the `rd-*` crates in `rust/`; this layer only opens the shared state and
//! turns results into JSON for the UI.

mod add_product;
mod commands;
mod file_edit;
mod log_search;
mod notifications;
mod product_menu;
mod sidebar_groups;
mod product_screen;
mod product_tabs;
mod products;
mod release;
mod restore_bump;
mod settings;
mod state;
mod updates;
mod wc_progress;

use state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(match updates::public_key() {
            Some(key) => tauri_plugin_updater::Builder::new().pubkey(key).build(),
            None => tauri_plugin_updater::Builder::new().build(),
        })
        .setup(|app| {
            let state = AppState::open(app.handle());
            if let Some(pipeline) = state.pipeline.clone() {
                release::reconcile_on_launch(app.handle().clone(), pipeline.clone());
                release::forward_events(app.handle().clone(), pipeline.clone());
                release::monitor_directory(app.handle().clone(), pipeline);
            }
            notifications::request_on_launch(state.notifications.clone());
            if let Ok(store) = state.store.clone() {
                // Upgrade http WordPress.org URLs to https (and relocate their working copies).
                let svn = state.svn.clone();
                tauri::async_runtime::spawn(async move { products::secure_wordpress_urls(store, svn).await });
            }
            app.manage(state);
            app.manage(restore_bump::BumpPlans::default());
            app.manage(OpenedPackages::default());
            app.manage(updates::Updates::new());
            updates::schedule_background_checks(app.handle().clone());
            #[cfg(target_os = "macos")]
            app_menu(app)?;
            if settings::ui_test_settings_tab().is_some() {
                tauri::async_runtime::spawn(settings::open_settings(app.handle().clone()));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::products,
            commands::product_icon,
            commands::product_banner,
            commands::releases,
            commands::svn_status,
            commands::ui_test_release,
            commands::ui_test_view,
            commands::log_ui_error,
            release::release,
            release::source_kind,
            release::prepare_release,
            release::approve_and_publish,
            release::cancel_release,
            release::cancel_running_release,
            release::recover_release,
            release::abandon_release,
            release::set_commit_summary,
            release::refresh_directory_status,
            release::publish_github_release,
            release::release_review,
            release::release_asset_images,
            release::commit_template_problem,
            release::store_credentials,
            product_tabs::activity,
            product_tabs::released_versions,
            product_tabs::sync_released_version,
            product_tabs::working_copy,
            product_tabs::older_tags_downloaded,
            file_edit::read_editable_file,
            file_edit::write_editable_file,
            file_edit::edit_checks,
            file_edit::file_blame,
            product_tabs::update_working_copy,
            product_tabs::revert_working_copy,
            product_tabs::clean_up_working_copy,
            product_tabs::compare_working_copy_with_server,
            product_tabs::activity_status,
            product_tabs::mark_activity_read,
            product_tabs::incoming_changes,
            product_tabs::compare_versions,
            product_tabs::vacuum_working_copy,
            product_menu::fresh_checkout,
            product_menu::set_product_group,
            sidebar_groups::sidebar_groups,
            sidebar_groups::apply_sidebar_groups,
            product_menu::version_zip_name,
            product_menu::download_version,
            product_menu::open_in_terminal,
            add_product::directory_search,
            add_product::directory_author,
            add_product::account_guess,
            add_product::suggest_setup,
            add_product::identify_path,
            product_screen::directory_stats,
            product_screen::directory_feed,
            product_screen::product_health,
            product_screen::commits_between,
            product_screen::commit_diff,
            product_screen::commit_to_trunk,
            product_screen::commit_changes,
            product_screen::incoming_diff,
            product_screen::file_history,
            log_search::activity_search,
            product_tabs::tag_sizes,
            product_screen::revert_files,
            product_screen::delete_asset,
            product_screen::trash_file,
            product_screen::asset_folder_copy,
            product_screen::working_copy_tree,
            product_screen::file_diff,
            product_screen::file_image,
            commands::reveal_path,
            products::delete_product,
            products::has_stored_password,
            products::products_sharing_password,
            products::remove_stored_password,
            commands::open_folder,
            commands::quit_app,
            product_tabs::resolve_conflicts,
            product_tabs::transcript,
            products::product_draft,
            products::fill_product_defaults,
            products::detect_product,
            products::save_product,
            products::optional_checks,
            products::find_repository,
            products::read_working_copy,
            products::check_working_copy_server,
            products::add_product,
            products::ui_test_sheet,
            restore_bump::restore_options,
            restore_bump::restore_problem,
            restore_bump::prepare_restore,
            restore_bump::bump_start,
            restore_bump::bump_plan,
            restore_bump::bump_apply,
            restore_bump::ui_test_restore,
            restore_bump::ui_test_bump,
            updates::update_status,
            updates::check_for_updates,
            updates::install_update,
            updates::later_update,
            updates::skip_update,
            updates::dismiss_update,
            updates::set_update_prefs,
            updates::update_history,
            updates::open_update_window,
            settings::settings,
            settings::update_settings,
            settings::php_path,
            settings::github_token_stored,
            settings::save_github_token,
            settings::remove_github_token,
            settings::open_data_folder,
            settings::export_diagnostics,
            settings::os_version,
            settings::open_settings,
            settings::ui_test_settings,
            opened_packages,
        ])
        .build(tauri::generate_context!())
        .expect("error while building ReleaseDock")
        .run(|app, event| {
            // "Install on Quit": a downloaded, verified update is installed as the app exits.
            if let tauri::RunEvent::Exit = event {
                app.state::<updates::Updates>().install_pending();
            }
            // Open With and dropping a ZIP on the Dock icon (Swift `onOpenURL`).
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                use tauri::Emitter;
                let paths: Vec<String> = urls
                    .iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .map(|p| p.display().to_string())
                    .collect();
                if paths.is_empty() {
                    return;
                }
                if let Some(opened) = app.try_state::<OpenedPackages>()
                    && let Ok(mut pending) = opened.0.lock()
                {
                    pending.extend(paths.iter().cloned());
                }
                let _ = app.emit("opened-packages", paths);
            }
        });
}

/// Swift's app menu item “Check for Updates…” (after About). macOS only: elsewhere the app has
/// no menu bar and the toolbar button and Settings offer the same check.
#[cfg(target_os = "macos")]
fn app_menu(app: &mut tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, MenuItemKind};
    let menu = Menu::default(app.handle())?;
    if let Some(MenuItemKind::Submenu(app_submenu)) = menu.items()?.into_iter().next() {
        let item = MenuItem::with_id(app, "check-for-updates", "Check for Updates…", true, None::<&str>)?;
        app_submenu.insert(&item, 1)?;
    }
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        if event.id() == "check-for-updates" {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let _ = updates::open_update_window(app.clone()).await;
                let _ = updates::check_for_updates(app, true).await;
            });
        }
    });
    Ok(())
}

/// Packages opened with the app before or while it runs; the UI takes them once loaded.
#[derive(Default)]
struct OpenedPackages(std::sync::Mutex<Vec<String>>);

/// Hands over (and forgets) the packages opened with the app.
#[tauri::command]
fn opened_packages(state: tauri::State<'_, OpenedPackages>) -> Vec<String> {
    state.0.lock().map(|mut p| std::mem::take(&mut *p)).unwrap_or_default()
}
