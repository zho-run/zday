//! 页面能叫外壳做的事。名字要和 foundation/client/desktop.ts 一致。

use serde::Serialize;
use tauri::AppHandle;

use crate::hotkey::{self, HotkeyPage, HotkeyStatus};
use crate::{autostart, updater, window};

#[derive(Serialize)]
pub struct DesktopStatus {
    version: String,
    /// null：开发版，不设开机自启。
    autostart: Option<bool>,
    /// null：没有功能要弹小条。
    hotkey: Option<HotkeyStatus>,
    update: updater::UpdateStatus,
}

#[tauri::command]
pub fn desktop_status(app: AppHandle) -> DesktopStatus {
    DesktopStatus {
        version: app.package_info().version.to_string(),
        autostart: autostart::autostart_state(&app),
        hotkey: hotkey::status(&app),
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

// 下面两个会建窗口，同步命令里建窗口会卡死
#[tauri::command]
pub async fn set_up_hotkey(app: AppHandle, page: HotkeyPage) -> Result<(), String> {
    hotkey::set_up(&app, page)
}

#[tauri::command]
pub async fn set_hotkey(app: AppHandle, keys: Option<String>) -> Result<(), String> {
    hotkey::set_keys(&app, keys)
}

#[tauri::command]
pub fn show_hotkey_window(app: AppHandle) {
    hotkey::show(&app);
}

#[tauri::command]
pub fn close_hotkey_window(app: AppHandle) {
    hotkey::close(&app);
}

#[tauri::command]
pub fn show_main_window(app: AppHandle) {
    window::show_main_window(&app);
}

#[tauri::command]
pub fn pending_press(app: AppHandle) -> Option<u64> {
    hotkey::pending_press(&app)
}
