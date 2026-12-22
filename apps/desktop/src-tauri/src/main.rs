// 发布版不弹控制台黑窗
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Windows 外壳：窗口、托盘、开机自启、自动更新。记录相关的事全在网页里。

mod autostart;
mod commands;
mod hotkey;
mod links;
mod prefs;
mod updater;
mod window;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_global_shortcut::ShortcutState;

fn main() {
    tauri::Builder::default()
        // 必须第一个注册：第二个进程要在建任何东西之前就退出
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // 已经开着时又被开机自启拉起一次，不该把窗口弹出来
            if !autostart::starts_hidden(&args) {
                window::show_main_window(app);
            }
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![autostart::HIDDEN_ARG]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                // 同一时间只注册一个组合，按下的一定是它
                .with_handler(|app, _, event| {
                    if event.state == ShortcutState::Pressed {
                        hotkey::press(app);
                    }
                })
                .build(),
        )
        .manage(window::WindowMemory::default())
        .manage(hotkey::Hotkey::default())
        .invoke_handler(tauri::generate_handler![
            commands::desktop_status,
            commands::set_autostart,
            commands::check_update,
            commands::install_update,
            commands::set_up_hotkey,
            commands::set_hotkey,
            commands::show_hotkey_window,
            commands::close_hotkey_window,
            commands::show_main_window,
            commands::pending_press,
        ])
        .setup(|app| {
            add_tray(app)?;
            updater::set_up_updates(app.handle())?;
            autostart::register_on_startup(app.handle());
            let args: Vec<String> = std::env::args().collect();
            window::open_main_window(app.handle(), autostart::starts_hidden(&args))?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == hotkey::BAR {
                match event {
                    // 点到别处就收起，什么都不记
                    WindowEvent::Focused(false) => hotkey::close(window.app_handle()),
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        hotkey::close(window.app_handle());
                    }
                    _ => {}
                }
                return;
            }
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    window::save_window_state(window.app_handle());
                    let _ = window.hide();
                }
                WindowEvent::Resized(_) => window::remember_geometry(window, false),
                WindowEvent::Moved(_) => window::remember_geometry(window, true),
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("zday 启动失败")
        .run(|app, event| {
            if let RunEvent::ExitRequested { .. } = event {
                window::save_window_state(app);
            }
        });
}

/// 左键单击图标打开；右键菜单「打开 / 退出」。退出是唯一让进程结束的办法。
fn add_tray(app: &App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "打开", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut tray = TrayIconBuilder::new()
        .tooltip("zday")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => window::show_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                window::show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
