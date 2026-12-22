//! 主窗口：创建、记住位置大小、从托盘唤回。

use std::sync::{Mutex, MutexGuard};

use tauri::utils::config::WindowConfig;
use tauri::webview::NewWindowResponse;
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window,
};

use crate::links::{self, LinkTarget};
use crate::prefs::{self, Geometry, WindowState};

/// 主窗口的名字。tauri.conf.json 和 capabilities 里写的也是它。
pub const MAIN: &str = "main";

/// 显示器的位置和大小：x、y、宽、高。
type Screen = (i32, i32, u32, u32);

#[derive(Default)]
pub struct WindowMemory(Mutex<Memory>);

#[derive(Default, Clone, Copy)]
struct Memory {
    /// 最近一次「没最大化、没最小化」时的位置大小。
    geometry: Option<Geometry>,
    /// 上次是最大化的。最大化会把藏着的窗口顶出来，所以留到真要显示时再做。
    maximize_on_show: bool,
}

/// 建主窗口并摆回上次的位置；`hidden` 时只躲在托盘里。
pub fn open_main_window(app: &AppHandle, hidden: bool) -> tauri::Result<()> {
    let window = build_window(app, &config_of(app, MAIN))?;

    let saved = prefs::read_prefs(app).ok().and_then(|prefs| prefs.window);
    if let Some(saved) = saved {
        restore_geometry(&window, saved.geometry);
    }
    // 摆好之后再问窗口要实际值：存的位置出界被居中时，记下的是居中后的
    let geometry = read_geometry(window.inner_size(), window.outer_position());
    *lock_memory(app) = Memory {
        geometry,
        maximize_on_show: saved.is_some_and(|saved| saved.maximized),
    };
    if !hidden {
        show_main_window(app);
    }
    Ok(())
}

/// 建热键小条：和主窗口是同一份网页，开在另一页上，一直藏着。
pub fn build_bar(app: &AppHandle, label: &str, path: &str, title: &str) -> tauri::Result<()> {
    let mut config = config_of(app, label);
    config.url = WebviewUrl::App(path.trim_start_matches('/').into());
    config.title = title.into();
    build_window(app, &config)?;
    Ok(())
}

fn config_of(app: &AppHandle, label: &str) -> WindowConfig {
    app.config()
        .app
        .windows
        .iter()
        .find(|window| window.label == label)
        .expect("tauri.conf.json 里要有这个窗口")
        .clone()
}

/// 窗口不让配置文件自动建（create: false），因为拦外链只能在创建时挂上。
fn build_window(app: &AppHandle, config: &WindowConfig) -> tauri::Result<WebviewWindow> {
    let dev_server = app
        .config()
        .build
        .dev_url
        .clone()
        .filter(|_| tauri::is_dev());
    let dev_server_for_new = dev_server.clone();
    WebviewWindowBuilder::from_config(app, config)?
        .on_navigation(move |url| {
            let target = links::link_target(url, dev_server.as_ref());
            if target == LinkTarget::Browser {
                links::open_in_browser(url);
            }
            target == LinkTarget::Stay
        })
        // window.open 和 target="_blank" 走这里。外壳不开新窗口
        .on_new_window(move |url, _| {
            if links::link_target(&url, dev_server_for_new.as_ref()) == LinkTarget::Browser {
                links::open_in_browser(&url);
            }
            NewWindowResponse::Deny
        })
        .build()
}

pub fn show_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
    // 先放掉锁：maximize 会当场触发尺寸事件，那边也要拿这把锁
    let maximize = std::mem::take(&mut lock_memory(app).maximize_on_show);
    if maximize {
        let _ = window.maximize();
    }
}

/// 移动和缩放时记下位置大小。最大化时是整屏、最小化时坐标是假的，都不记。
pub fn remember_geometry(window: &Window, is_move: bool) {
    if window.is_maximized().unwrap_or(true) || window.is_minimized().unwrap_or(true) {
        return;
    }
    if let Some(now) = read_geometry(window.inner_size(), window.outer_position()) {
        let mut memory = lock_memory(window.app_handle());
        memory.geometry = Some(next_geometry(memory.geometry, now, is_move));
    }
}

/// 最大化时系统先报移动、后置「已最大化」的标记：移动事件里标记还是旧的，尺寸却已经是整屏。
/// 所以移动只在尺寸没变时认，尺寸变了等缩放事件。
fn next_geometry(known: Option<Geometry>, now: Geometry, is_move: bool) -> Geometry {
    match known {
        Some(known) if is_move && (known.width, known.height) != (now.width, now.height) => known,
        _ => now,
    }
}

/// 存盘。没走到这里的退出方式（关机、被强行结束）只丢最后一次摆放。
pub fn save_window_state(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    let memory = *lock_memory(app);
    let Some(geometry) = memory.geometry else {
        return;
    };
    let maximized = memory.maximize_on_show || window.is_maximized().unwrap_or(false);
    let saved = prefs::update_prefs(app, |prefs| {
        prefs.window = Some(WindowState {
            geometry,
            maximized,
        });
    });
    if let Err(error) = saved {
        eprintln!("窗口位置没存下：{error}");
    }
}

fn lock_memory(app: &AppHandle) -> MutexGuard<'_, Memory> {
    app.state::<WindowMemory>()
        .inner()
        .0
        .lock()
        .expect("窗口记录的锁坏了")
}

fn read_geometry(
    size: tauri::Result<PhysicalSize<u32>>,
    position: tauri::Result<PhysicalPosition<i32>>,
) -> Option<Geometry> {
    let (size, position) = (size.ok()?, position.ok()?);
    Some(Geometry {
        width: size.width,
        height: size.height,
        x: position.x,
        y: position.y,
    })
}

fn restore_geometry(window: &WebviewWindow, saved: Geometry) {
    let _ = window.set_size(PhysicalSize::new(saved.width, saved.height));
    let screens: Vec<Screen> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|monitor| {
            let (position, size) = (monitor.position(), monitor.size());
            (position.x, position.y, size.width, size.height)
        })
        .collect();
    if is_on_a_screen(saved, &screens) {
        let _ = window.set_position(PhysicalPosition::new(saved.x, saved.y));
    } else {
        let _ = window.center();
    }
}

/// 和任意一块显示器有重叠才算看得见。拔掉副屏后照旧摆过去，窗口就找不回来了。
fn is_on_a_screen(window: Geometry, screens: &[Screen]) -> bool {
    // 换成 i64 再加，存坏的大数不会溢出
    let overlaps = |from: i32, length: u32, screen_from: i32, screen_length: u32| {
        i64::from(from) < i64::from(screen_from) + i64::from(screen_length)
            && i64::from(screen_from) < i64::from(from) + i64::from(length)
    };
    screens.iter().any(|&(x, y, width, height)| {
        overlaps(window.x, window.width, x, width) && overlaps(window.y, window.height, y, height)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 最大化时不把整屏尺寸记成普通尺寸() {
        let at = |x, width, height| Geometry {
            width,
            height,
            x,
            y: 0,
        };
        let normal = at(100, 760, 720);
        // 点最大化：先来的移动事件带着整屏尺寸
        assert_eq!(
            next_geometry(Some(normal), at(-8, 2560, 1400), true),
            normal
        );
        // 单纯拖动、拖边缩放照常记
        assert_eq!(
            next_geometry(Some(normal), at(300, 760, 720), true),
            at(300, 760, 720)
        );
        assert_eq!(
            next_geometry(Some(normal), at(100, 900, 800), false),
            at(100, 900, 800)
        );
    }

    #[test]
    fn 副屏拔掉后不把窗口摆到看不见的地方() {
        let main_screen = [(0, 0, 1920, 1080)];
        let on_second_screen = Geometry {
            width: 800,
            height: 600,
            x: 2400,
            y: 100,
        };
        assert!(!is_on_a_screen(on_second_screen, &main_screen));
        // 只露一条边也算看得见，尊重用户摆的位置
        let half_out = Geometry {
            width: 800,
            height: 600,
            x: -700,
            y: 100,
        };
        assert!(is_on_a_screen(half_out, &main_screen));
        // 副屏在左边时坐标是负的
        let left_screen = [(0, 0, 1920, 1080), (-1920, 0, 1920, 1080)];
        let on_left = Geometry {
            width: 800,
            height: 600,
            x: -1500,
            y: 100,
        };
        assert!(is_on_a_screen(on_left, &left_screen));
    }
}
