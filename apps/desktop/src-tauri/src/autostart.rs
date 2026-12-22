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
    if needs_register(&prefs, enabled, &current_exe()) {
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

/// 启动项没了（升级时安装器会清掉）、或还指着别处的旧程序，就补上。
fn needs_register(prefs: &Prefs, enabled: bool, exe: &str) -> bool {
    !prefs.autostart_off && (!enabled || prefs.autostart_path.as_deref() != Some(exe))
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
            window: None,
        }
    }

    #[test]
    fn 用户关掉的自启不会在升级或换位置后自己打开() {
        assert!(!needs_register(&prefs(true, None), false, "new.exe"));
        assert!(!needs_register(
            &prefs(true, Some("old.exe")),
            true,
            "new.exe"
        ));
    }

    #[test]
    fn 启动项没了或指着旧位置时补上() {
        assert!(needs_register(&prefs(false, None), false, "a.exe"));
        assert!(needs_register(&prefs(false, Some("a.exe")), false, "a.exe"));
        assert!(needs_register(
            &prefs(false, Some("old.exe")),
            true,
            "a.exe"
        ));
        assert!(!needs_register(&prefs(false, Some("a.exe")), true, "a.exe"));
    }
}
