//! OS notifications for release results and app updates (Swift `UserNotificationService`).
//! The release pipeline sends its own messages through [`NotificationServicing`]; this layer
//! only delivers them, and only while Settings → "Notify about releases and updates" is on.

use crate::settings::AppSettings;
use async_trait::async_trait;
use rd_pipeline::NotificationServicing;
use rd_store::{SettingsRepository, Store};
use std::sync::Arc;
use tauri::AppHandle;
use tauri_plugin_notification::{NotificationExt, PermissionState};

/// Shared with the Swift app, so each new version is announced once across both apps.
const NOTIFIED_VERSION_KEY: &str = "update.notifiedVersion";

pub struct OsNotifications {
    app: AppHandle,
    store: Option<Arc<Store>>,
}

impl OsNotifications {
    pub fn new(app: AppHandle, store: Option<Arc<Store>>) -> Self {
        Self { app, store }
    }

    /// Read each time, so turning the setting off in either app takes effect at once.
    fn enabled(&self) -> bool {
        self.store
            .as_ref()
            .is_none_or(|s| AppSettings::load(s.as_ref()).notifications_enabled)
    }
}

#[async_trait]
impl NotificationServicing for OsNotifications {
    async fn request_authorization(&self) -> bool {
        matches!(
            self.app.notification().request_permission(),
            Ok(PermissionState::Granted)
        )
    }

    async fn notify(&self, title: &str, body: &str, identifier: &str) {
        if !self.enabled() {
            return;
        }
        // Debug builds log each notification, so a headless e2e run can confirm delivery.
        if cfg!(debug_assertions) {
            eprintln!("ReleaseDock notification: [{identifier}] {title} — {body}");
        }
        if let Err(error) = self.app.notification().builder().title(title).body(body).show() {
            eprintln!("ReleaseDock: Could not show a notification: {error}");
        }
    }
}

/// Swift `AppModel` launch: asks for permission once when notifications are on.
pub fn request_on_launch(notifications: Arc<OsNotifications>) {
    tauri::async_runtime::spawn(async move {
        if notifications.enabled() {
            let _ = notifications.request_authorization().await;
        }
    });
}

/// Records `version` as announced and returns true, unless notifications are off or this
/// version was already announced (by either app).
fn claim_update_announcement(store: &impl SettingsRepository, enabled: bool, version: &str) -> bool {
    if !enabled || store.setting::<String>(NOTIFIED_VERSION_KEY).ok().flatten().as_deref() == Some(version) {
        return false;
    }
    let _ = store.set_setting(version, NOTIFIED_VERSION_KEY);
    true
}

/// Swift `notifyAboutUpdate`: one notification per new ReleaseDock version found by a
/// background check.
pub async fn notify_about_update(notifications: &OsNotifications, store: &Store, version: &str, current: &str) {
    if !claim_update_announcement(store, notifications.enabled(), version) {
        return;
    }
    notifications
        .notify(
            &format!("ReleaseDock {version} is available"),
            &format!("You are running {current}. Click Update in the ReleaseDock toolbar to install it."),
            &format!("app-update-{version}"),
        )
        .await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use rd_store::AppPaths;

    fn temp_store(name: &str) -> (std::path::PathBuf, Store) {
        let root = std::env::temp_dir().join(format!("rd-notifications-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let paths = AppPaths::new(&root);
        paths.create_all().expect("folders");
        (root, Store::open(&paths).expect("store"))
    }

    #[test]
    fn each_update_version_is_announced_once() {
        let (root, store) = temp_store("once");
        assert!(claim_update_announcement(&store, true, "0.4.0"));
        assert!(!claim_update_announcement(&store, true, "0.4.0"));
        assert!(claim_update_announcement(&store, true, "0.4.1"));
        drop(store);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_version_the_swift_app_announced_is_not_repeated() {
        let (root, store) = temp_store("swift");
        store.set_setting("0.4.0", NOTIFIED_VERSION_KEY).expect("seed");
        assert!(!claim_update_announcement(&store, true, "0.4.0"));
        drop(store);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn nothing_is_recorded_while_notifications_are_off() {
        let (root, store) = temp_store("off");
        assert!(!claim_update_announcement(&store, false, "0.4.0"));
        assert_eq!(store.setting::<String>(NOTIFIED_VERSION_KEY).expect("read"), None);
        // Turned back on later, the version is still announced.
        assert!(claim_update_announcement(&store, true, "0.4.0"));
        drop(store);
        let _ = std::fs::remove_dir_all(&root);
    }
}
