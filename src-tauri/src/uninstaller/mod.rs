pub mod leftovers;
pub mod safety;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod windows;

use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct InstalledApp {
    pub id: String,
    pub name: String,
    pub publisher: String,
    pub version: String,
    pub install_date: String,
    pub estimated_size_bytes: u64,
    pub app_size_bytes: u64,
    pub cache_size_bytes: u64,
    pub last_used_at: Option<u64>,
    pub icon_data_url: String,
    #[serde(default)]
    pub icon_source_path: String,
    /// `"user"` | `"system_app"` | `"system_core"`
    pub app_category: String,
    pub install_location: String,
    pub uninstall_command: String,
    pub quiet_uninstall_command: String,
    pub registry_key_path: String,
    pub registry_hive: String,
    pub bundle_id: String,
    pub is_system_component: bool,
    pub is_protected: bool,
    pub protect_reason: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AppEnrichmentPatch {
    pub id: String,
    pub app_size_bytes: u64,
    pub cache_size_bytes: u64,
    pub estimated_size_bytes: u64,
    pub last_used_at: Option<u64>,
    pub icon_data_url: String,
}

/// Minimal zero-dependency RFC 4648 base64 encoder for PNG icon data URLs.
#[allow(dead_code)]
pub(crate) fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LeftoverItem {
    pub id: String,
    pub kind: String,
    pub path: String,
    pub size_bytes: u64,
    pub confidence: String,
    pub reason: String,
    pub requires_admin: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UninstallExecutionResult {
    pub launched: bool,
    pub exited_cleanly: bool,
    pub exit_code: Option<i32>,
    pub message: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CleanupFailedItem {
    pub id: String,
    pub path: String,
    pub error: String,
    pub needs_admin: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CleanupExecutionResult {
    pub succeeded_ids: Vec<String>,
    pub failed_items: Vec<CleanupFailedItem>,
    pub freed_bytes: u64,
}

#[tauri::command]
pub async fn list_installed_apps(
    include_system: Option<bool>,
) -> Result<Vec<InstalledApp>, String> {
    let show_sys = include_system.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            windows::list_installed_apps_impl(show_sys)
        }
        #[cfg(target_os = "macos")]
        {
            macos::list_installed_apps_impl(show_sys)
        }
        #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
        {
            let _ = show_sys;
            Ok(Vec::new())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn enrich_installed_apps(
    apps: Vec<InstalledApp>,
) -> Result<Vec<AppEnrichmentPatch>, String> {
    if apps.is_empty() {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            Ok(windows::enrich_installed_apps_impl(&apps))
        }
        #[cfg(target_os = "macos")]
        {
            Ok(macos::enrich_installed_apps_impl(&apps))
        }
        #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
        {
            let _ = apps;
            Ok(Vec::new())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn run_standard_uninstall(
    app: InstalledApp,
) -> Result<UninstallExecutionResult, String> {
    if app.is_protected {
        return Err(format!(
            "安全保护：禁止卸载受保护的系统应用或核心组件 ({})",
            app.protect_reason
        ));
    }
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            windows::run_standard_uninstall_impl(&app)
        }
        #[cfg(target_os = "macos")]
        {
            macos::run_standard_uninstall_impl(&app)
        }
        #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
        {
            let _ = app;
            Err("当前操作系统暂不支持原生卸载".to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn scan_app_leftovers(
    app: InstalledApp,
    include_install_dir: Option<bool>,
) -> Result<Vec<LeftoverItem>, String> {
    let inc_install = include_install_dir.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || leftovers::scan_leftovers_impl(&app, inc_install))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn clean_app_leftovers(
    items: Vec<LeftoverItem>,
    permanent: bool,
    elevate: Option<bool>,
) -> Result<CleanupExecutionResult, String> {
    let use_elevate = elevate.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            windows::clean_leftovers_impl(&items, permanent, use_elevate)
        }
        #[cfg(target_os = "macos")]
        {
            let _ = use_elevate;
            macos::clean_leftovers_impl(&items, permanent)
        }
        #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
        {
            let _ = (items, permanent, use_elevate);
            Ok(CleanupExecutionResult {
                succeeded_ids: Vec::new(),
                failed_items: Vec::new(),
                freed_bytes: 0,
            })
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn force_uninstall_app(
    app: InstalledApp,
    selected_leftovers: Vec<LeftoverItem>,
    permanent: bool,
    elevate: Option<bool>,
) -> Result<CleanupExecutionResult, String> {
    if app.is_protected {
        return Err(format!(
            "安全保护：禁止对受保护系统组件执行强制卸载 ({})",
            app.protect_reason
        ));
    }
    let use_elevate = elevate.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            windows::force_uninstall_impl(&app, &selected_leftovers, permanent, use_elevate)
        }
        #[cfg(target_os = "macos")]
        {
            let _ = use_elevate;
            macos::force_uninstall_impl(&app, &selected_leftovers, permanent)
        }
        #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
        {
            let _ = (app, selected_leftovers, permanent, use_elevate);
            Err("当前操作系统暂不支持强制卸载".to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn open_app_install_location(path: String) -> Result<(), String> {
    let trimmed = path.trim().to_string();
    if trimmed.is_empty() {
        return Err("该应用未记录有效的安装目录".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let p = Path::new(&trimmed);
        if !p.exists() {
            return Err(format!("安装目录不存在: {}", trimmed));
        }

        #[cfg(target_os = "windows")]
        {
            let clean = trimmed
                .strip_prefix(r"\\?\")
                .unwrap_or(&trimmed)
                .replace('/', "\\");
            let mut cmd = Command::new("explorer");
            if p.is_file() {
                cmd.arg(format!("/select,{}", clean));
            } else {
                cmd.arg(&clean);
            }
            cmd.spawn().map_err(|e| e.to_string())?;
        }

        #[cfg(target_os = "macos")]
        {
            let mut cmd = Command::new("open");
            if p.extension().and_then(|e| e.to_str()) == Some("app") || p.is_file() {
                cmd.args(["-R", &trimmed]);
            } else {
                cmd.arg(&trimmed);
            }
            cmd.spawn().map_err(|e| e.to_string())?;
        }

        #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
        {
            Command::new("xdg-open")
                .arg(&trimmed)
                .spawn()
                .map_err(|e| e.to_string())?;
        }

        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
