//! 开机自启。默认开，用户在设置里关过就再也不自己打开。开发版从不注册。

use tauri::AppHandle;
use tauri_plugin_autostart::ManagerExt;

use crate::prefs::{self, Prefs};

/// 开机拉起时带上它，直接躲进托盘；手动点图标不带。
pub const HIDDEN_ARG: &str = "--hidden";

pub fn starts_hidden(args: &[String]) -> bool {
    args.iter().any(|arg| arg == HIDDEN_ARG)
}

/// 开发版不碰启动项：注册进去的会是编译目录里的程序。
pub fn autostart_state(app: &AppHandle) -> Option<bool> {
    if cfg!(debug_assertions) {
        return None;
    }
    app.autolaunch().is_enabled().ok()
}

pub fn register_on_startup(app: &AppHandle) {
    let Some(enabled) = autostart_state(app) else {
        return;
    };
    let Ok(prefs) = prefs::read_prefs(app) else {
        return;
    };
    let blocked = disabled_in_system(&app.package_info().name);
    if needs_register(&prefs, enabled, blocked, &current_exe()) {
        if let Err(error) = set_autostart_enabled(app, true) {
            eprintln!("开机自启没注册上：{error}");
        }
    }
}

pub fn set_autostart_enabled(app: &AppHandle, enabled: bool) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Err("开发版不设开机自启".into());
    }
    // 先记下意愿再动启动项：记不下就不动，免得关掉了下次启动又自己打开
    prefs::update_prefs(app, |prefs| {
        prefs.autostart_off = !enabled;
        prefs.autostart_path = enabled.then(current_exe);
    })
    .map_err(|error| error.to_string())?;
    let autolaunch = app.autolaunch();
    let changed = if enabled {
        autolaunch.enable()
    } else if autolaunch.is_enabled().unwrap_or(true) {
        autolaunch.disable()
    } else {
        Ok(())
    };
    changed.map_err(|error| error.to_string())
}

/// 启动项没了（卸载重装时安装器会删掉，自动更新时保留）、或还指着别处的旧程序，就补上。
/// `blocked`：用户在系统里禁用了它，这时补上等于替他重新打开。
fn needs_register(prefs: &Prefs, enabled: bool, blocked: bool, exe: &str) -> bool {
    !prefs.autostart_off && !blocked && (!enabled || prefs.autostart_path.as_deref() != Some(exe))
}

/// 任务管理器和系统设置里的「禁用」不删启动项，只在这里记一笔。
/// 自启插件把「被禁用」和「没注册」都报成没启用，分开它们要自己读。
fn disabled_in_system(name: &str) -> bool {
    windows_registry::CURRENT_USER
        .open(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run")
        .and_then(|key| key.get_value(name))
        .is_ok_and(|value| is_disabled_mark(&value))
}

/// 后八个字节是禁用的时刻，全零就是启用。和自启插件的判法一致。
fn is_disabled_mark(value: &[u8]) -> bool {
    value.len() >= 8 && value.iter().rev().take(8).any(|&byte| byte != 0)
}

fn current_exe() -> String {
    std::env::current_exe()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn prefs(autostart_off: bool, autostart_path: Option<&str>) -> Prefs {
        Prefs {
            autostart_off,
            autostart_path: autostart_path.map(Into::into),
            ..Prefs::default()
        }
    }

    #[test]
    fn 用户关掉的自启不会在升级或换位置后自己打开() {
        assert!(!needs_register(&prefs(true, None), false, false, "new.exe"));
        assert!(!needs_register(
            &prefs(true, Some("old.exe")),
            true,
            false,
            "new.exe"
        ));
    }

    #[test]
    fn 在任务管理器里禁用的自启不会下次打开时又启用() {
        // 禁用后 is_enabled 是 false，看着和启动项没了一样
        let mine = prefs(false, Some("a.exe"));
        assert!(!needs_register(&mine, false, true, "a.exe"));
        // 系统写的两种值：启用是 2 后面全零，禁用是 3 加禁用时刻
        assert!(!is_disabled_mark(&[2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
        assert!(is_disabled_mark(&[3, 0, 0, 0, 9, 8, 7, 6, 5, 4, 0xdc, 1]));
    }

    #[test]
    fn 启动项没了或指着旧位置时补上() {
        let add = |path: Option<&str>, enabled| {
            needs_register(&prefs(false, path), enabled, false, "a.exe")
        };
        assert!(add(None, false));
        assert!(add(Some("a.exe"), false));
        assert!(add(Some("old.exe"), true));
        assert!(!add(Some("a.exe"), true));
    }
}
