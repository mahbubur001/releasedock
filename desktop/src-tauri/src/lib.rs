//! ReleaseDock's Tauri app: window setup and the commands the web UI calls. All release
//! logic lives in the `rd-*` crates in `rust/`; this layer only opens the shared state and
//! turns results into JSON for the UI.

mod commands;
mod notifications;
mod product_tabs;
mod products;
mod release;
mod restore_bump;
mod settings;
mod state;
mod updates;

use state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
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
            app.manage(state);
            app.manage(restore_bump::BumpPlans::default());
            app.manage(updates::Updates::new());
            updates::schedule_background_checks(app.handle().clone());
            if settings::ui_test_settings_tab().is_some() {
                tauri::async_runtime::spawn(settings::open_settings(app.handle().clone()));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::products,
            commands::product_icon,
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
            release::recover_release,
            release::abandon_release,
            release::refresh_directory_status,
            release::publish_github_release,
            release::release_review,
            release::commit_template_problem,
            release::store_credentials,
            product_tabs::activity,
            product_tabs::released_versions,
            product_tabs::working_copy,
            product_tabs::update_working_copy,
            product_tabs::revert_working_copy,
            product_tabs::clean_up_working_copy,
            commands::reveal_path,
            products::delete_product,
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
        ])
        .build(tauri::generate_context!())
        .expect("error while building ReleaseDock")
        .run(|app, event| {
            // "Install on Quit": a downloaded, verified update is installed as the app exits.
            if let tauri::RunEvent::Exit = event {
                app.state::<updates::Updates>().install_pending();
            }
        });
}
