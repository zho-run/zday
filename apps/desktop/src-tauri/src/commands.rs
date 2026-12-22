//! 页面能叫外壳做的事。名字要和 foundation/client/desktop.ts 一致。

use serde::Serialize;
use tauri::AppHandle;

use crate::{autostart, updater};

#[derive(Serialize)]
pub struct DesktopStatus {
    version: String,
    /// null：开发版，不设开机自启。
    autostart: Option<bool>,
    update: updater::UpdateStatus,
}

#[tauri::command]
pub fn desktop_status(app: AppHandle) -> DesktopStatus {
    DesktopStatus {
        version: app.package_info().version.to_string(),
        autostart: autostart::autostart_state(&app),
        update: updater::update_status(&app),
    }
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    autostart::set_autostart_enabled(&app, enabled)
}

#[tauri::command]
pub async fn check_update(app: AppHandle) {
    updater::check_and_download(&app).await;
}

#[tauri::command]
pub fn install_update(app: AppHandle) -> Result<(), String> {
    updater::install_ready_update(&app)
}
