//! 全局热键和它弹出的小条。条上显示什么全在网页里，这里只管按下、摆出来、收起。
//!
//! 状态的锁不能跨着注册热键、建窗口拿着：那两件要交给主线程做，主线程可能正在等这把锁。

use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut};

use crate::prefs::{self, HotkeyPref};
use crate::window;

/// 小条窗口的名字。tauri.conf.json 和 capabilities 里写的也是它。
pub const BAR: &str = "hotkey";

/// 开发版默认不注册：同一台电脑上还装着正式版，不能跟它抢。
const DEFAULT_KEYS: Option<&str> = if cfg!(debug_assertions) {
    None
} else {
    Some("Ctrl+Alt+Space")
};

/// 网页那边登记的小条页面。
#[derive(Clone, Deserialize)]
pub struct HotkeyPage {
    path: String,
    title: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyStatus {
    /// null：关着。
    keys: Option<String>,
    is_taken: bool,
}

#[derive(Default)]
pub struct Hotkey(Mutex<State>);

#[derive(Default)]
struct State {
    page: Option<HotkeyPage>,
    registered: Option<Shortcut>,
    /// 按下了、小条还没露面的那一刻（毫秒）。页面还没听到时靠它补上。
    pressed_at: Option<u64>,
}

/// 网页告诉我们弹哪一页之后才有热键：没有功能要弹，就什么都不注册。
pub fn set_up(app: &AppHandle, page: HotkeyPage) -> Result<(), String> {
    lock(app).page = Some(page);
    let Some((_, shortcut)) = wanted(app) else {
        return Ok(());
    };
    build_bar(app)?;
    register(app, Some(shortcut))
}

/// 换一个组合，`None` 是关掉。新的注册不上时旧的接着用。
pub fn set_keys(app: &AppHandle, keys: Option<String>) -> Result<(), String> {
    let next = match &keys {
        Some(keys) => Some(parse_keys(keys).ok_or("这个组合用不了，换一个")?),
        None => None,
    };
    if next.is_some() {
        build_bar(app)?;
    }
    let before = lock(app).registered;
    register(app, next)?;
    let saved = prefs::update_prefs(app, |prefs| {
        *prefs.hotkey() = HotkeyPref {
            off: keys.is_none(),
            keys,
        };
    });
    if let Err(error) = saved {
        eprintln!("热键没存下：{error}");
        let _ = register(app, before);
        return Err("没存下，再试一次".into());
    }
    Ok(())
}

pub fn status(app: &AppHandle) -> Option<HotkeyStatus> {
    let registered = {
        let state = lock(app);
        state.page.as_ref()?;
        state.registered
    };
    let wanted = wanted(app);
    Some(HotkeyStatus {
        is_taken: wanted
            .as_ref()
            .is_some_and(|(_, shortcut)| registered != Some(*shortcut)),
        keys: wanted.map(|(keys, _)| keys),
    })
}

/// 按下热键。小条开着就收起；否则记下这一刻交给页面，页面画好了叫我们露面。
pub fn press(app: &AppHandle) {
    let Some(bar) = app.get_webview_window(BAR) else {
        return;
    };
    if bar.is_visible().unwrap_or(false) {
        close(app);
        return;
    }
    // 封口时刻就是这里取的，页面多久画好都不影响
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|since| since.as_millis() as u64)
        .unwrap_or_default();
    lock(app).pressed_at = Some(now);
    let told = bar.eval(format!(
        "window.dispatchEvent(new CustomEvent('zday-hotkey',{{detail:{now}}}))"
    ));
    if let Err(error) = told {
        eprintln!("小条没收到热键：{error}");
    }
}

pub fn pending_press(app: &AppHandle) -> Option<u64> {
    lock(app).pressed_at
}

pub fn show(app: &AppHandle) {
    let Some(bar) = app.get_webview_window(BAR) else {
        return;
    };
    lock(app).pressed_at = None;
    place_on_cursor_screen(app, &bar);
    let _ = bar.show();
    let _ = bar.set_focus();
}

pub fn close(app: &AppHandle) {
    if let Some(bar) = app.get_webview_window(BAR) {
        let _ = bar.hide();
    }
}

/// 鼠标在哪块屏幕就摆在哪块，左右居中、上下偏上。
fn place_on_cursor_screen(app: &AppHandle, bar: &WebviewWindow) {
    let Ok(cursor) = app.cursor_position() else {
        return;
    };
    let (Ok(Some(screen)), Ok(size)) =
        (app.monitor_from_point(cursor.x, cursor.y), bar.outer_size())
    else {
        return;
    };
    let x = screen.position().x + (screen.size().width.saturating_sub(size.width) / 2) as i32;
    let y = screen.position().y + (screen.size().height.saturating_sub(size.height) / 3) as i32;
    let _ = bar.set_position(PhysicalPosition::new(x, y));
}

/// 预先建好藏着，按下才来得及。只能从异步命令里叫：同步命令里建窗口会卡死。
fn build_bar(app: &AppHandle) -> Result<(), String> {
    if app.get_webview_window(BAR).is_some() {
        return Ok(());
    }
    let page = lock(app).page.clone().ok_or("还不知道该弹哪一页")?;
    window::build_bar(app, BAR, &page.path, &page.title).map_err(|error| error.to_string())
}

/// 注册新的、撤掉旧的。注册不上时旧的原样留着。
fn register(app: &AppHandle, next: Option<Shortcut>) -> Result<(), String> {
    let current = lock(app).registered;
    if current == next {
        return Ok(());
    }
    if let Some(next) = next {
        app.global_shortcut().register(next).map_err(|error| {
            eprintln!("热键没注册上：{error}");
            "这个组合被别的程序占着，换一个".to_string()
        })?;
    }
    if let Some(current) = current {
        if let Err(error) = app.global_shortcut().unregister(current) {
            eprintln!("旧热键没撤掉：{error}");
        }
    }
    lock(app).registered = next;
    Ok(())
}

fn wanted(app: &AppHandle) -> Option<(String, Shortcut)> {
    // 读不了设置时不注册：当成默认值会把关掉的热键又打开
    let mut prefs = prefs::read_prefs(app).ok()?;
    wanted_keys(prefs.hotkey(), DEFAULT_KEYS)
}

/// 现在该用哪个组合；`None` 是关着。存的认不出就用默认的。
fn wanted_keys(pref: &HotkeyPref, default: Option<&str>) -> Option<(String, Shortcut)> {
    if pref.off {
        return None;
    }
    let usable = |keys: &str| Some((keys.to_string(), parse_keys(keys)?));
    pref.keys
        .as_deref()
        .and_then(usable)
        .or_else(|| default.and_then(usable))
}

/// 没带 Ctrl、Alt、Win 的不算：裸键会让人在别的程序里打这个字就弹出小条。
fn parse_keys(keys: &str) -> Option<Shortcut> {
    let shortcut: Shortcut = keys.parse().ok()?;
    let held = Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER;
    shortcut.mods.intersects(held).then_some(shortcut)
}

fn lock(app: &AppHandle) -> MutexGuard<'_, State> {
    app.state::<Hotkey>()
        .inner()
        .0
        .lock()
        .expect("热键状态的锁坏了")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prefs::Prefs;

    #[test]
    fn 热键存坏了用默认的() {
        for broken in ["Ctrl+Alt+没有这个键", "", "K", "Shift+K"] {
            let pref = HotkeyPref {
                keys: Some(broken.into()),
                off: false,
            };
            let (keys, _) = wanted_keys(&pref, Some("Ctrl+Alt+Space")).unwrap();
            assert_eq!(keys, "Ctrl+Alt+Space", "{broken}");
        }
        // 开发版没有默认值：不跟装着的正式版抢
        assert_eq!(DEFAULT_KEYS, None);
    }

    #[test]
    fn 关掉的热键重启后不又打开() {
        let mut prefs = Prefs::default();
        *prefs.hotkey() = HotkeyPref {
            keys: None,
            off: true,
        };
        let stored = serde_json::to_string(&prefs).unwrap();
        let mut reread: Prefs = serde_json::from_str(&stored).unwrap();
        assert!(wanted_keys(reread.hotkey(), Some("Ctrl+Alt+Space")).is_none());
    }
}
