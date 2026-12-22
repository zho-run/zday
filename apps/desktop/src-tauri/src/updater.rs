//! 自动更新：启动后查一次，之后每 4 小时一次，下好等用户点。失败不打扰。

use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

/// tauri.conf.json 里公钥的占位。签名密钥生成后才换成真的。
const PUBKEY_PLACEHOLDER: &str = "REPLACE_WITH_UPDATER_PUBKEY";
const FIRST_CHECK_AFTER: Duration = Duration::from_secs(5);
/// 常驻托盘的程序可能几周不重启，只在启动时查等于不查。
const CHECK_EVERY: Duration = Duration::from_secs(4 * 60 * 60);

struct Updates {
    /// 开发版和没配公钥的版本不更新。
    enabled: bool,
    state: Mutex<UpdateState>,
}

#[derive(Default)]
struct UpdateState {
    busy: bool,
    failed: bool,
    /// 下好的安装包只在内存里，程序一重启就要重下。
    ready: Option<(Update, Vec<u8>)>,
}

impl UpdateState {
    /// 同一时间只查一轮。
    fn begin_check(&mut self) -> bool {
        !std::mem::replace(&mut self.busy, true)
    }

    fn finish_check(&mut self, failed: bool) {
        self.busy = false;
        self.failed = failed;
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    /// off / idle / busy / ready
    phase: &'static str,
    new_version: Option<String>,
    failed: bool,
}

pub fn set_up_updates(app: &AppHandle) -> tauri::Result<()> {
    let pubkey = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|updater| updater.get("pubkey"));
    let enabled = !cfg!(debug_assertions) && is_pubkey_set(pubkey.and_then(|key| key.as_str()));
    app.manage(Updates {
        enabled,
        state: Mutex::default(),
    });
    if enabled {
        // 公钥没配时连插件都不装，免得初始化报错让程序起不来
        app.plugin(tauri_plugin_updater::Builder::new().build())?;
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(FIRST_CHECK_AFTER);
            loop {
                tauri::async_runtime::block_on(check_and_download(&app));
                std::thread::sleep(CHECK_EVERY);
            }
        });
    }
    Ok(())
}

fn is_pubkey_set(pubkey: Option<&str>) -> bool {
    pubkey.is_some_and(|key| !key.is_empty() && key != PUBKEY_PLACEHOLDER)
}

fn lock_state(updates: &Updates) -> MutexGuard<'_, UpdateState> {
    updates.state.lock().expect("更新状态的锁坏了")
}

pub fn update_status(app: &AppHandle) -> UpdateStatus {
    let updates = app.state::<Updates>();
    let state = lock_state(&updates);
    let new_version = state
        .ready
        .as_ref()
        .map(|(update, _)| update.version.clone());
    let phase = match (updates.enabled, state.busy, &new_version) {
        (false, ..) => "off",
        (_, true, _) => "busy",
        (_, _, Some(_)) => "ready",
        _ => "idle",
    };
    UpdateStatus {
        phase,
        new_version,
        failed: state.failed,
    }
}

pub async fn check_and_download(app: &AppHandle) {
    let updates = app.state::<Updates>();
    if !updates.enabled || !lock_state(&updates).begin_check() {
        return;
    }
    let result = download_newer(app, &updates).await;
    if let Err(error) = &result {
        eprintln!("检查更新没成：{error}");
    }
    lock_state(&updates).finish_check(result.is_err());
}

async fn download_newer(app: &AppHandle, updates: &Updates) -> tauri_plugin_updater::Result<()> {
    let Some(update) = app.updater()?.check().await? else {
        return Ok(());
    };
    let has_it = lock_state(updates)
        .ready
        .as_ref()
        .is_some_and(|(ready, _)| ready.version == update.version);
    if !has_it {
        let bytes = update.download(|_, _| {}, || {}).await?;
        lock_state(updates).ready = Some((update, bytes));
    }
    Ok(())
}

/// 装上并重启。成功的话进程直接退出，不会返回，也不会有退出事件。
pub fn install_ready_update(app: &AppHandle) -> Result<(), String> {
    let updates = app.state::<Updates>();
    let Some((update, bytes)) = lock_state(&updates).ready.take() else {
        return Err("还没有下好的新版".into());
    };
    crate::window::save_window_state(app);
    if let Err(error) = update.install(&bytes) {
        eprintln!("更新没装成：{error}");
        lock_state(&updates).ready = Some((update, bytes));
        return Err(error.to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 公钥还是占位时不启用更新() {
        assert!(!is_pubkey_set(Some(PUBKEY_PLACEHOLDER)));
        assert!(!is_pubkey_set(Some("")));
        assert!(!is_pubkey_set(None));
        assert!(is_pubkey_set(Some("dW50cnVzdGVk")));
    }

    #[test]
    fn 查完一轮之后还能再查() {
        let mut state = UpdateState::default();
        assert!(state.begin_check());
        assert!(!state.begin_check());
        state.finish_check(true);
        assert!(state.begin_check());
    }
}
