//! 只属于这台电脑的几项设置，存在配置目录的 desktop.json，不同步。

use std::io::{Error, ErrorKind, Result};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
// 缺字段按默认值读：以后加一项，不能让旧文件整个读不进来、把关掉的自启又打开
#[serde(default, rename_all = "camelCase")]
pub struct Prefs {
    /// 用户在设置里关掉了开机自启。
    pub autostart_off: bool,
    /// 上次注册开机自启时程序在哪。
    pub autostart_path: Option<String>,
    pub window: Option<WindowState>,
    pub hotkey: HotkeyPref,
    pub dev_hotkey: HotkeyPref,
}

impl Prefs {
    /// 开发版单独记一份：两个版本共用这个文件，开发版不能照着正式版设的去抢。
    pub fn hotkey(&mut self) -> &mut HotkeyPref {
        if cfg!(debug_assertions) {
            &mut self.dev_hotkey
        } else {
            &mut self.hotkey
        }
    }
}

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct HotkeyPref {
    /// 用户换过的组合；没换过是 None。
    pub keys: Option<String>,
    pub off: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Geometry {
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct WindowState {
    pub geometry: Geometry,
    pub maximized: bool,
}

pub fn read_prefs(app: &AppHandle) -> Result<Prefs> {
    read_prefs_at(&prefs_path(app)?)
}

pub fn update_prefs(app: &AppHandle, change: impl FnOnce(&mut Prefs)) -> Result<()> {
    // 热键的命令不在主线程上，两边同时改会丢掉一边
    static WRITING: Mutex<()> = Mutex::new(());
    let _writing = WRITING.lock().expect("写设置的锁坏了");
    let path = prefs_path(app)?;
    let mut prefs = read_prefs_at(&path)?;
    change(&mut prefs);
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder)?;
    }
    // 写到一半断电不能留下半个文件
    let partial = path.with_extension("partial");
    std::fs::write(&partial, serde_json::to_vec_pretty(&prefs)?)?;
    std::fs::rename(partial, path)
}

fn prefs_path(app: &AppHandle) -> Result<PathBuf> {
    let folder = app.path().app_config_dir().map_err(Error::other)?;
    Ok(folder.join("desktop.json"))
}

/// 没有文件或内容认不出，当默认值。读不了（被杀软、备份工具占着）要报错：
/// 当成默认值会把用户关掉的自启打开，还会拿默认值盖掉原来的文件。
fn read_prefs_at(path: &Path) -> Result<Prefs> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes).unwrap_or_default()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(Prefs::default()),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("zday-prefs-{}-{name}.json", std::process::id()))
    }

    #[test]
    fn 文件被占着读不了时不能当成没设置过() {
        use std::os::windows::fs::OpenOptionsExt;
        let path = temp_file("locked");
        std::fs::write(&path, br#"{"autostartOff":true}"#).unwrap();
        let lock = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .unwrap();
        assert!(read_prefs_at(&path).is_err());
        drop(lock);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn 少了字段的旧文件还认得关掉的自启() {
        let path = temp_file("partial-fields");
        std::fs::write(&path, br#"{"autostartOff":true}"#).unwrap();
        assert!(read_prefs_at(&path).unwrap().autostart_off);
        std::fs::remove_file(path).unwrap();
    }
}
