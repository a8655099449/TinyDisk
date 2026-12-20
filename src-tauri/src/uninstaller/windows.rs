use super::leftovers::{CacheDirIndex, measure_path_size_fast};
use super::safety::{
    evaluate_protected_app, normalize_lexical_path, parse_uninstall_command,
    validate_deletable_fs_path, validate_deletable_registry_path,
};
use super::{
    AppEnrichmentPatch, CleanupExecutionResult, CleanupFailedItem, InstalledApp, LeftoverItem,
    UninstallExecutionResult,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use winreg::enums::{
    HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY, KEY_WRITE,
};
use winreg::{HKEY, RegKey};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn format_install_date(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() == 8 && trimmed.chars().all(|c| c.is_ascii_digit()) {
        return format!("{}-{}-{}", &trimmed[0..4], &trimmed[4..6], &trimmed[6..8]);
    }
    trimmed.to_string()
}

fn read_reg_string(key: &RegKey, name: &str) -> String {
    key.get_value::<String, _>(name)
        .unwrap_or_default()
        .trim()
        .to_string()
}

fn read_reg_u32(key: &RegKey, name: &str) -> Option<u32> {
    key.get_value::<u32, _>(name).ok()
}

/// Pure string extraction of the icon file path from `DisplayIcon` (zero filesystem I/O).
fn extract_display_icon_path(display_icon: &str) -> String {
    display_icon
        .split(',')
        .next()
        .unwrap_or("")
        .trim()
        .trim_matches('"')
        .to_string()
}

fn resolve_icon_source_path(icon_hint: &str, install_location: &str) -> String {
    let icon_candidate = extract_display_icon_path(icon_hint);
    if !icon_candidate.is_empty() && Path::new(&icon_candidate).is_file() {
        return icon_candidate;
    }
    if !install_location.trim().is_empty() {
        if let Ok(entries) = std::fs::read_dir(install_location) {
            for entry in entries.flatten().take(48) {
                let p = entry.path();
                if p.is_file() {
                    if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                        if ext.eq_ignore_ascii_case("exe") {
                            let fname = p
                                .file_name()
                                .and_then(|n| n.to_str())
                                .unwrap_or("")
                                .to_ascii_lowercase();
                            if !fname.contains("unins") && !fname.contains("setup") {
                                return p.to_string_lossy().into_owned();
                            }
                        }
                    }
                }
            }
        }
    }
    String::new()
}

fn system_time_to_ms(t: SystemTime) -> Option<u64> {
    t.duration_since(UNIX_EPOCH).ok().map(|d| d.as_millis() as u64)
}

/// Reads `C:\Windows\Prefetch` ONCE into an O(1) lookup map (`UPPERCASE_EXE_STEM -> mtime_ms`).
fn build_prefetch_index() -> HashMap<String, u64> {
    let mut map: HashMap<String, u64> = HashMap::new();
    let Ok(entries) = std::fs::read_dir(r"C:\Windows\Prefetch") else {
        return map;
    };
    for entry in entries.flatten() {
        let fname_os = entry.file_name();
        let Some(fname) = fname_os.to_str() else {
            continue;
        };
        let up = fname.to_ascii_uppercase();
        if !up.ends_with(".PF") {
            continue;
        }
        let stem_part = match up.rfind('-') {
            Some(idx) if idx > 0 => &up[..idx],
            _ => continue,
        };
        let stem_no_exe = stem_part.strip_suffix(".EXE").unwrap_or(stem_part);
        if let Ok(meta) = entry.metadata() {
            if let Ok(mtime) = meta.modified() {
                if let Some(ms) = system_time_to_ms(mtime) {
                    map.entry(stem_no_exe.to_string())
                        .and_modify(|prev| {
                            if ms > *prev {
                                *prev = ms;
                            }
                        })
                        .or_insert(ms);
                }
            }
        }
    }
    map
}

fn max_opt_u64(a: Option<u64>, b: Option<u64>) -> Option<u64> {
    match (a, b) {
        (Some(x), Some(y)) => Some(x.max(y)),
        (Some(x), None) => Some(x),
        (None, Some(y)) => Some(y),
        (None, None) => None,
    }
}

fn extract_windows_icons_batch(targets: &[(String, String)]) -> HashMap<String, String> {
    let mut out_map: HashMap<String, String> = HashMap::new();
    if targets.is_empty() {
        return out_map;
    }

    #[derive(Serialize)]
    struct IconReq<'a> {
        id: &'a str,
        path: &'a str,
    }
    #[derive(Deserialize)]
    struct IconResp {
        id: String,
        data: String,
    }

    let reqs: Vec<IconReq<'_>> = targets
        .iter()
        .take(40)
        .filter(|(_, p)| !p.is_empty())
        .map(|(id, p)| IconReq {
            id: id.as_str(),
            path: p.as_str(),
        })
        .collect();
    if reqs.is_empty() {
        return out_map;
    }

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let pid = std::process::id();
    let temp_dir = std::env::temp_dir();
    let in_path = temp_dir.join(format!("tinydisk-icons-in-{}-{}.json", pid, ts));
    let out_path = temp_dir.join(format!("tinydisk-icons-out-{}-{}.json", pid, ts));

    let Ok(json_str) = serde_json::to_string(&reqs) else {
        return out_map;
    };
    if std::fs::write(&in_path, json_str).is_err() {
        return out_map;
    }

    let ps = format!(
        r#"
Add-Type -AssemblyName System.Drawing
$items = Get-Content -LiteralPath '{}' -Raw -Encoding UTF8 | ConvertFrom-Json
if ($items -isnot [System.Array]) {{ $items = @($items) }}
$res = @()
foreach ($it in $items) {{
  try {{
    if (Test-Path -LiteralPath $it.path) {{
      $ico = [System.Drawing.Icon]::ExtractAssociatedIcon($it.path)
      if ($null -ne $ico) {{
        $bmp = New-Object System.Drawing.Bitmap(32, 32)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.DrawIcon($ico, (New-Object System.Drawing.Rectangle(0, 0, 32, 32)))
        $g.Dispose()
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $b64 = [Convert]::ToBase64String($ms.ToArray())
        $ms.Dispose()
        $bmp.Dispose()
        $ico.Dispose()
        $res += [PSCustomObject]@{{ id = $it.id; data = ('data:image/png;base64,' + $b64) }}
      }}
    }}
  }} catch {{}}
}}
$res | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath '{}' -Encoding UTF8
"#,
        in_path.to_string_lossy().replace('\'', "''"),
        out_path.to_string_lossy().replace('\'', "''"),
    );

    let _ = Command::new("powershell.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps])
        .status();

    let _ = std::fs::remove_file(&in_path);
    if let Ok(raw) = std::fs::read_to_string(&out_path) {
        let _ = std::fs::remove_file(&out_path);
        let trimmed = raw.trim_start_matches('\u{feff}').trim();
        let parsed: Vec<IconResp> = if trimmed.starts_with('[') {
            serde_json::from_str(trimmed).unwrap_or_default()
        } else if trimmed.starts_with('{') {
            serde_json::from_str::<IconResp>(trimmed)
                .map(|v| vec![v])
                .unwrap_or_default()
        } else {
            Vec::new()
        };
        for entry in parsed {
            if !entry.data.is_empty() {
                out_map.insert(entry.id, entry.data);
            }
        }
    } else {
        let _ = std::fs::remove_file(&out_path);
    }
    out_map
}

fn infer_install_location_fast(raw_location: &str, display_icon: &str, uninstall_cmd: &str) -> String {
    let cleaned = raw_location.trim().trim_matches('"').trim_end_matches('\\');
    if !cleaned.is_empty() {
        return cleaned.to_string();
    }

    // Fallback 1: pure lexical parent folder from DisplayIcon (no disk stat in Phase 1)
    let icon_path = extract_display_icon_path(display_icon);
    if !icon_path.is_empty() {
        if let Some(parent) = Path::new(&icon_path).parent() {
            if validate_deletable_fs_path(parent).is_ok() {
                return parent.to_string_lossy().into_owned();
            }
        }
    }

    // Fallback 2: pure lexical parent folder from UninstallString executable (excluding msiexec)
    if let Some((exe, _)) = parse_uninstall_command(uninstall_cmd) {
        if !exe.to_ascii_lowercase().contains("msiexec") {
            if let Some(parent) = Path::new(&exe).parent() {
                if validate_deletable_fs_path(parent).is_ok() {
                    return parent.to_string_lossy().into_owned();
                }
            }
        }
    }

    String::new()
}

/// Phase 1: Ultra-fast registry-only scan (< 50ms) with ZERO recursive file walks and ZERO PowerShell calls.
pub fn list_installed_apps_impl(include_system: bool) -> Result<Vec<InstalledApp>, String> {
    let prefetch_index = build_prefetch_index();
    let cache_index = CacheDirIndex::build();

    let sources: [(HKEY, &str, &str, &str, u32); 3] = [
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
            "HKLM",
            "HKLM64",
            KEY_READ | KEY_WOW64_64KEY,
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
            "HKLM",
            "HKLM32",
            KEY_READ | KEY_WOW64_32KEY,
        ),
        (
            HKEY_CURRENT_USER,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
            "HKCU",
            "HKCU",
            KEY_READ,
        ),
    ];

    let mut dedup: HashMap<String, InstalledApp> = HashMap::new();

    for (root_hkey, subkey_path, hive_prefix, hive_label, flags) in sources {
        let root = RegKey::predef(root_hkey);
        let Ok(uninstall_key) = root.open_subkey_with_flags(subkey_path, flags) else {
            continue;
        };

        for sub_name_res in uninstall_key.enum_keys() {
            let Ok(sub_name) = sub_name_res else {
                continue;
            };
            let Ok(app_key) = uninstall_key.open_subkey_with_flags(&sub_name, flags) else {
                continue;
            };

            let display_name = read_reg_string(&app_key, "DisplayName");
            if display_name.is_empty() {
                continue;
            }

            let is_sys_flag = read_reg_u32(&app_key, "SystemComponent").unwrap_or(0) == 1;
            let parent_key_name = read_reg_string(&app_key, "ParentKeyName");
            let is_system_component = is_sys_flag || !parent_key_name.is_empty();

            if !include_system && is_system_component {
                continue;
            }

            let publisher = read_reg_string(&app_key, "Publisher");
            let version = read_reg_string(&app_key, "DisplayVersion");
            let install_date = format_install_date(&read_reg_string(&app_key, "InstallDate"));
            let est_kb = read_reg_u32(&app_key, "EstimatedSize").unwrap_or(0) as u64;
            let uninstall_command = read_reg_string(&app_key, "UninstallString");
            let quiet_uninstall_command = read_reg_string(&app_key, "QuietUninstallString");
            let display_icon = read_reg_string(&app_key, "DisplayIcon");
            let raw_location = read_reg_string(&app_key, "InstallLocation");
            let install_location =
                infer_install_location_fast(&raw_location, &display_icon, &uninstall_command);

            let app_size_bytes = est_kb.saturating_mul(1024);
            let icon_source_path = extract_display_icon_path(&display_icon);

            // Instant O(1) last-used lookup from pre-built Prefetch & CacheDir indexes
            let prefetch_ms = if !icon_source_path.is_empty() {
                Path::new(&icon_source_path)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .and_then(|stem| prefetch_index.get(&stem.to_ascii_uppercase()).copied())
            } else {
                None
            };
            let cache_mtime_ms = cache_index.quick_last_used_ms(&display_name, &install_location, "");
            let last_used_at = max_opt_u64(prefetch_ms, cache_mtime_ms);

            let (is_protected, app_category, protect_reason) = evaluate_protected_app(
                &display_name,
                &publisher,
                &install_location,
                "",
                is_system_component,
            );

            let full_reg_path = format!(r"{}\{}\{}", hive_prefix, subkey_path, sub_name);
            let dedup_key = format!(
                "{}|{}",
                display_name.to_ascii_lowercase(),
                if version.is_empty() {
                    sub_name.to_ascii_lowercase()
                } else {
                    version.to_ascii_lowercase()
                }
            );

            let candidate = InstalledApp {
                id: format!("win-{}-{}", hive_label.to_ascii_lowercase(), sub_name),
                name: display_name,
                publisher,
                version,
                install_date,
                estimated_size_bytes: app_size_bytes,
                app_size_bytes,
                cache_size_bytes: 0,
                last_used_at,
                icon_data_url: String::new(),
                icon_source_path,
                app_category: app_category.to_string(),
                install_location,
                uninstall_command,
                quiet_uninstall_command,
                registry_key_path: full_reg_path,
                registry_hive: hive_label.to_string(),
                bundle_id: String::new(),
                is_system_component,
                is_protected,
                protect_reason,
            };

            match dedup.entry(dedup_key) {
                std::collections::hash_map::Entry::Occupied(mut occ) => {
                    let existing = occ.get_mut();
                    let candidate_score =
                        (candidate.estimated_size_bytes > existing.estimated_size_bytes) as u8
                            + (!candidate.install_location.is_empty()
                                && existing.install_location.is_empty())
                                as u8
                            + (!candidate.uninstall_command.is_empty()
                                && existing.uninstall_command.is_empty())
                                as u8;
                    if candidate_score > 0 {
                        let keep_app = existing.app_size_bytes.max(candidate.app_size_bytes);
                        let keep_last_used = max_opt_u64(existing.last_used_at, candidate.last_used_at);
                        let keep_icon_src = if !candidate.icon_source_path.is_empty() {
                            candidate.icon_source_path.clone()
                        } else {
                            existing.icon_source_path.clone()
                        };
                        *existing = candidate;
                        existing.app_size_bytes = keep_app;
                        existing.estimated_size_bytes = keep_app;
                        existing.last_used_at = keep_last_used;
                        existing.icon_source_path = keep_icon_src;
                    } else {
                        existing.last_used_at = max_opt_u64(existing.last_used_at, candidate.last_used_at);
                        if existing.icon_source_path.is_empty() && !candidate.icon_source_path.is_empty() {
                            existing.icon_source_path = candidate.icon_source_path;
                        }
                    }
                }
                std::collections::hash_map::Entry::Vacant(vac) => {
                    vac.insert(candidate);
                }
            }
        }
    }

    let mut apps: Vec<InstalledApp> = dedup.into_values().collect();
    apps.sort_unstable_by(|a, b| {
        b.estimated_size_bytes
            .cmp(&a.estimated_size_bytes)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
    });
    Ok(apps)
}

/// Phase 2: Fast parallel background enrichment for a prioritized batch of apps (icons + cache size + missing body size).
pub fn enrich_installed_apps_impl(apps: &[InstalledApp]) -> Vec<AppEnrichmentPatch> {
    if apps.is_empty() {
        return Vec::new();
    }

    let cache_index = CacheDirIndex::build();
    let icon_reqs: Vec<(String, String)> = apps
        .iter()
        .filter(|app| app.icon_data_url.is_empty())
        .filter_map(|app| {
            let resolved = resolve_icon_source_path(&app.icon_source_path, &app.install_location);
            if resolved.is_empty() {
                None
            } else {
                Some((app.id.clone(), resolved))
            }
        })
        .collect();

    let mut icon_map: HashMap<String, String> = HashMap::new();
    let mut size_results: HashMap<String, (u64, u64, Option<u64>)> = HashMap::new();

    std::thread::scope(|scope| {
        let icon_handle = scope.spawn(|| extract_windows_icons_batch(&icon_reqs));

        let worker_count = 4usize.min(apps.len()).max(1);
        let chunk_size = apps.len().div_ceil(worker_count);
        let mut handles = Vec::with_capacity(worker_count);

        for chunk in apps.chunks(chunk_size) {
            let cache_ref = &cache_index;
            handles.push(scope.spawn(move || {
                let mut local_out: Vec<(String, u64, u64, Option<u64>)> =
                    Vec::with_capacity(chunk.len());
                for app in chunk {
                    let mut app_bytes = app.app_size_bytes;
                    if app_bytes == 0
                        && !app.install_location.is_empty()
                        && validate_deletable_fs_path(Path::new(&app.install_location)).is_ok()
                    {
                        app_bytes = measure_path_size_fast(Path::new(&app.install_location), 1_500, 90);
                    }
                    let (cache_bytes, cache_mtime_ms) = cache_ref.measure_cache_and_usage(
                        &app.name,
                        &app.install_location,
                        "",
                        1_200,
                        75,
                    );
                    let exe_atime = if app.last_used_at.is_none() && !app.icon_source_path.is_empty()
                    {
                        std::fs::metadata(&app.icon_source_path)
                            .ok()
                            .and_then(|m| m.accessed().ok())
                            .and_then(system_time_to_ms)
                    } else {
                        None
                    };
                    let last_used = max_opt_u64(max_opt_u64(app.last_used_at, cache_mtime_ms), exe_atime);
                    local_out.push((app.id.clone(), app_bytes, cache_bytes, last_used));
                }
                local_out
            }));
        }

        if let Ok(map) = icon_handle.join() {
            icon_map = map;
        }
        for h in handles {
            if let Ok(rows) = h.join() {
                for (id, app_bytes, cache_bytes, last_used) in rows {
                    size_results.insert(id, (app_bytes, cache_bytes, last_used));
                }
            }
        }
    });

    apps.iter()
        .map(|app| {
            let (app_size_bytes, cache_size_bytes, last_used_at) = size_results
                .remove(&app.id)
                .unwrap_or((app.app_size_bytes, app.cache_size_bytes, app.last_used_at));
            let icon_data_url = icon_map
                .remove(&app.id)
                .unwrap_or_else(|| app.icon_data_url.clone());
            AppEnrichmentPatch {
                id: app.id.clone(),
                app_size_bytes,
                cache_size_bytes,
                estimated_size_bytes: app_size_bytes.saturating_add(cache_size_bytes),
                last_used_at,
                icon_data_url,
            }
        })
        .collect()
}

pub fn run_standard_uninstall_impl(app: &InstalledApp) -> Result<UninstallExecutionResult, String> {
    if app.is_protected {
        return Err(format!(
            "安全保护：禁止卸载受保护的系统应用或核心组件 ({})",
            app.protect_reason
        ));
    }
    if app.uninstall_command.trim().is_empty() {
        return Ok(UninstallExecutionResult {
            launched: false,
            exited_cleanly: false,
            exit_code: None,
            message: "该应用未注册原生卸载命令，可尝试使用「强制卸载」清理其文件与注册表项。"
                .to_string(),
        });
    }

    let Some((exe, args)) = parse_uninstall_command(&app.uninstall_command) else {
        return Err(format!("无法解析卸载命令: {}", app.uninstall_command));
    };

    let status = Command::new(&exe)
        .args(&args)
        .status()
        .map_err(|e| format!("启动卸载程序失败 ({}): {}", exe, e))?;

    let code = status.code();
    let exited_cleanly = status.success();
    let message = if exited_cleanly {
        "原生卸载程序已执行完成，正在扫描残留文件与注册表项。".to_string()
    } else {
        format!(
            "卸载程序已退出（退出码 {:?}），将继续为您检测是否存在残留项。",
            code
        )
    };

    Ok(UninstallExecutionResult {
        launched: true,
        exited_cleanly,
        exit_code: code,
        message,
    })
}

/// Precisely terminates running processes whose ExecutablePath lies inside `install_location`.
fn kill_processes_in_install_location(install_location: &str) {
    let trimmed = install_location.trim();
    if trimmed.is_empty() {
        return;
    }
    let path = Path::new(trimmed);
    if validate_deletable_fs_path(path).is_err() {
        return;
    }

    let norm_prefix = format!(
        "{}\\",
        trimmed
            .replace('/', "\\")
            .trim_end_matches('\\')
            .to_ascii_lowercase()
    );
    let self_pid = std::process::id();

    let output = Command::new("powershell.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .env("TINYDISK_KILL_PREFIX", &norm_prefix)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "$p = $env:TINYDISK_KILL_PREFIX; if ($p) { Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.ToLower().StartsWith($p) } | ForEach-Object { $_.ProcessId } }",
        ])
        .output();

    if let Ok(out) = output {
        let stdout = String::from_utf8_lossy(&out.stdout);
        for line in stdout.lines() {
            if let Ok(pid) = line.trim().parse::<u32>() {
                if pid > 4 && pid != self_pid {
                    let _ = Command::new("taskkill")
                        .creation_flags(CREATE_NO_WINDOW)
                        .args(["/F", "/PID", &pid.to_string()])
                        .status();
                }
            }
        }
    }
}

fn is_registry_item(item: &LeftoverItem) -> bool {
    if item.kind == "registry_key" || item.kind == "registry_value" {
        return true;
    }
    if item.kind == "startup_item" {
        let upper = item.path.to_ascii_uppercase();
        return upper.starts_with("HKLM\\")
            || upper.starts_with("HKCU\\")
            || upper.starts_with("HKEY_LOCAL_MACHINE\\")
            || upper.starts_with("HKEY_CURRENT_USER\\");
    }
    false
}

fn parse_hive_and_subkey(reg_path: &str) -> Result<(HKEY, String, Option<String>), String> {
    let mut parts = reg_path.splitn(2, "::");
    let key_part = parts.next().unwrap_or("").trim();
    let val_name = parts.next().map(|v| v.trim().to_string());

    let norm = key_part.replace('/', "\\");
    let upper = norm.to_ascii_uppercase();
    if upper.starts_with("HKLM\\") {
        Ok((HKEY_LOCAL_MACHINE, norm[5..].to_string(), val_name))
    } else if upper.starts_with("HKEY_LOCAL_MACHINE\\") {
        Ok((HKEY_LOCAL_MACHINE, norm[19..].to_string(), val_name))
    } else if upper.starts_with("HKCU\\") {
        Ok((HKEY_CURRENT_USER, norm[5..].to_string(), val_name))
    } else if upper.starts_with("HKEY_CURRENT_USER\\") {
        Ok((HKEY_CURRENT_USER, norm[18..].to_string(), val_name))
    } else {
        Err(format!("无法识别注册表根键: {}", reg_path))
    }
}

fn delete_registry_item_direct(reg_path: &str) -> Result<(), (String, bool)> {
    validate_deletable_registry_path(reg_path).map_err(|e| (e, false))?;
    let (hive, subkey, val_opt) = parse_hive_and_subkey(reg_path).map_err(|e| (e, false))?;
    let root = RegKey::predef(hive);

    let flags_to_try: &[u32] = if subkey.to_ascii_lowercase().starts_with("software\\wow6432node\\") {
        &[KEY_WRITE | KEY_WOW64_32KEY, KEY_WRITE]
    } else {
        &[KEY_WRITE | KEY_WOW64_64KEY, KEY_WRITE]
    };

    if let Some(val_name) = val_opt {
        let mut last_err = None;
        for &fl in flags_to_try {
            match root.open_subkey_with_flags(&subkey, fl) {
                Ok(key) => match key.delete_value(&val_name) {
                    Ok(()) => return Ok(()),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                    Err(e) => {
                        let needs_admin = e.kind() == std::io::ErrorKind::PermissionDenied
                            || e.raw_os_error() == Some(5);
                        return Err((e.to_string(), needs_admin));
                    }
                },
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(e) => {
                    let needs_admin = e.kind() == std::io::ErrorKind::PermissionDenied
                        || e.raw_os_error() == Some(5);
                    last_err = Some((e.to_string(), needs_admin));
                }
            }
        }
        return Err(last_err.unwrap_or_else(|| ("无法打开注册表键".to_string(), false)));
    }

    // Delete full subkey recursively
    match root.delete_subkey_all(&subkey) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => {
            let needs_admin =
                e.kind() == std::io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(5);
            Err((e.to_string(), needs_admin))
        }
    }
}

fn delete_fs_item_direct(path_str: &str, permanent: bool) -> Result<(), (String, bool)> {
    let p = Path::new(path_str);
    validate_deletable_fs_path(p).map_err(|e| (e, false))?;
    if !p.exists() {
        return Ok(());
    }

    if permanent {
        let res = if p.is_dir() {
            std::fs::remove_dir_all(p)
        } else {
            std::fs::remove_file(p)
        };
        match res {
            Ok(()) => Ok(()),
            Err(e) => {
                let needs_admin = e.kind() == std::io::ErrorKind::PermissionDenied
                    || e.raw_os_error() == Some(5);
                Err((e.to_string(), needs_admin))
            }
        }
    } else {
        match trash::delete(p) {
            Ok(()) => Ok(()),
            Err(e) => {
                let msg = e.to_string();
                let lower = msg.to_ascii_lowercase();
                let needs_admin = lower.contains("access")
                    || lower.contains("denied")
                    || lower.contains("permission")
                    || lower.contains("privilege")
                    || lower.contains("os error 5");
                Err((msg, needs_admin))
            }
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ElevatedManifestEntry {
    id: String,
    is_registry: bool,
    path: String,
    size_bytes: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ElevatedResultEntry {
    id: String,
    ok: bool,
    error: String,
}

fn clean_leftovers_elevated(
    items: &[LeftoverItem],
    permanent: bool,
) -> Result<CleanupExecutionResult, String> {
    let mut manifest: Vec<ElevatedManifestEntry> = Vec::new();
    let mut failed_items: Vec<CleanupFailedItem> = Vec::new();

    for item in items {
        let is_reg = is_registry_item(item);
        let check = if is_reg {
            validate_deletable_registry_path(&item.path)
        } else {
            validate_deletable_fs_path(Path::new(&item.path))
        };
        match check {
            Ok(()) => manifest.push(ElevatedManifestEntry {
                id: item.id.clone(),
                is_registry: is_reg,
                path: item.path.clone(),
                size_bytes: item.size_bytes,
            }),
            Err(err) => failed_items.push(CleanupFailedItem {
                id: item.id.clone(),
                path: item.path.clone(),
                error: err,
                needs_admin: false,
            }),
        }
    }

    if manifest.is_empty() {
        return Ok(CleanupExecutionResult {
            succeeded_ids: Vec::new(),
            failed_items,
            freed_bytes: 0,
        });
    }

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let pid = std::process::id();
    let temp_dir = std::env::temp_dir();
    let manifest_path = temp_dir.join(format!("tinydisk-clean-in-{}-{}.json", pid, ts));
    let output_path = temp_dir.join(format!("tinydisk-clean-out-{}-{}.json", pid, ts));
    let script_path = temp_dir.join(format!("tinydisk-clean-run-{}-{}.ps1", pid, ts));

    let manifest_json = serde_json::to_string(&manifest).map_err(|e| e.to_string())?;
    std::fs::write(&manifest_path, manifest_json).map_err(|e| e.to_string())?;

    let perm_flag = if permanent { "$true" } else { "$false" };
    let ps_script = format!(
        r#"
$ErrorActionPreference = 'Stop'
$manifestPath = '{}'
$outputPath = '{}'
$permanent = {}
Add-Type -AssemblyName Microsoft.VisualBasic
$items = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($items -isnot [System.Array]) {{ $items = @($items) }}
$results = @()
foreach ($item in $items) {{
  $ok = $true
  $err = ''
  try {{
    if ($item.isRegistry) {{
      $raw = [string]$item.path
      $parts = $raw -split '::', 2
      $k = $parts[0] -replace '^HKLM\\','HKLM:\' -replace '^HKEY_LOCAL_MACHINE\\','HKLM:\' -replace '^HKCU\\','HKCU:\' -replace '^HKEY_CURRENT_USER\\','HKCU:\'
      if ($parts.Length -eq 2) {{
        if (Test-Path -LiteralPath $k) {{
          Remove-ItemProperty -LiteralPath $k -Name $parts[1] -Force -ErrorAction SilentlyContinue
        }}
      }} else {{
        if (Test-Path -LiteralPath $k) {{
          Remove-Item -LiteralPath $k -Recurse -Force
        }}
      }}
    }} else {{
      $p = [string]$item.path
      if (Test-Path -LiteralPath $p) {{
        if ($permanent) {{
          Remove-Item -LiteralPath $p -Recurse -Force
        }} else {{
          $isDir = (Get-Item -LiteralPath $p).PSIsContainer
          if ($isDir) {{
            [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
          }} else {{
            [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
          }}
        }}
      }}
    }}
  }} catch {{
    $ok = $false
    $err = $_.Exception.Message
  }}
  $results += [PSCustomObject]@{{ id = $item.id; ok = $ok; error = $err }}
}}
$results | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $outputPath -Encoding UTF8
"#,
        manifest_path.to_string_lossy().replace('\'', "''"),
        output_path.to_string_lossy().replace('\'', "''"),
        perm_flag
    );

    std::fs::write(&script_path, ps_script).map_err(|e| e.to_string())?;

    let launch_cmd = format!(
        "Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File','{}')",
        script_path.to_string_lossy().replace('\'', "''")
    );

    let status = Command::new("powershell.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["-NoProfile", "-NonInteractive", "-Command", &launch_cmd])
        .status();

    let _ = std::fs::remove_file(&manifest_path);
    let _ = std::fs::remove_file(&script_path);

    let mut succeeded_ids = Vec::new();
    let mut freed_bytes: u64 = 0;

    if status.map(|s| s.success()).unwrap_or(false) && output_path.exists() {
        let raw_out = std::fs::read_to_string(&output_path).unwrap_or_default();
        let _ = std::fs::remove_file(&output_path);
        let trimmed_out = raw_out.trim_start_matches('\u{feff}').trim();

        let parsed: Vec<ElevatedResultEntry> = if trimmed_out.starts_with('[') {
            serde_json::from_str(trimmed_out).unwrap_or_default()
        } else if trimmed_out.starts_with('{') {
            serde_json::from_str::<ElevatedResultEntry>(trimmed_out)
                .map(|single| vec![single])
                .unwrap_or_default()
        } else {
            Vec::new()
        };

        let result_map: HashMap<String, ElevatedResultEntry> =
            parsed.into_iter().map(|r| (r.id.clone(), r)).collect();

        for entry in manifest {
            if let Some(res) = result_map.get(&entry.id) {
                if res.ok {
                    succeeded_ids.push(entry.id);
                    freed_bytes = freed_bytes.saturating_add(entry.size_bytes);
                } else {
                    failed_items.push(CleanupFailedItem {
                        id: entry.id,
                        path: entry.path,
                        error: res.error.clone(),
                        needs_admin: false,
                    });
                }
            } else {
                failed_items.push(CleanupFailedItem {
                    id: entry.id,
                    path: entry.path,
                    error: "管理员清理未返回该项状态".to_string(),
                    needs_admin: true,
                });
            }
        }
    } else {
        let _ = std::fs::remove_file(&output_path);
        for entry in manifest {
            failed_items.push(CleanupFailedItem {
                id: entry.id,
                path: entry.path,
                error: "UAC 管理员授权已取消或执行中断".to_string(),
                needs_admin: true,
            });
        }
    }

    Ok(CleanupExecutionResult {
        succeeded_ids,
        failed_items,
        freed_bytes,
    })
}

pub fn clean_leftovers_impl(
    items: &[LeftoverItem],
    permanent: bool,
    elevate: bool,
) -> Result<CleanupExecutionResult, String> {
    if elevate {
        return clean_leftovers_elevated(items, permanent);
    }

    let mut succeeded_ids = Vec::new();
    let mut failed_items = Vec::new();
    let mut freed_bytes: u64 = 0;

    for item in items {
        let res = if is_registry_item(item) {
            delete_registry_item_direct(&item.path)
        } else {
            delete_fs_item_direct(&item.path, permanent)
        };
        match res {
            Ok(()) => {
                succeeded_ids.push(item.id.clone());
                freed_bytes = freed_bytes.saturating_add(item.size_bytes);
            }
            Err((error, needs_admin)) => {
                failed_items.push(CleanupFailedItem {
                    id: item.id.clone(),
                    path: item.path.clone(),
                    error,
                    needs_admin,
                });
            }
        }
    }

    Ok(CleanupExecutionResult {
        succeeded_ids,
        failed_items,
        freed_bytes,
    })
}

pub fn force_uninstall_impl(
    app: &InstalledApp,
    selected_leftovers: &[LeftoverItem],
    permanent: bool,
    elevate: bool,
) -> Result<CleanupExecutionResult, String> {
    // Step 1: Precisely terminate processes whose executable is inside app.install_location
    kill_processes_in_install_location(&app.install_location);
    std::thread::sleep(std::time::Duration::from_millis(250));

    // Step 2: Merge install_location + uninstall registry key + selected leftovers without duplicates
    let mut batch: Vec<LeftoverItem> = selected_leftovers.to_vec();
    let mut seen_norm: std::collections::HashSet<String> = batch
        .iter()
        .map(|i| normalize_lexical_path(&i.path))
        .collect();

    if !app.install_location.trim().is_empty() {
        let norm = normalize_lexical_path(&app.install_location);
        if seen_norm.insert(norm)
            && Path::new(&app.install_location).exists()
            && validate_deletable_fs_path(Path::new(&app.install_location)).is_ok()
        {
            batch.insert(
                0,
                LeftoverItem {
                    id: format!("force-install-{}", app.id),
                    kind: "dir".to_string(),
                    path: app.install_location.clone(),
                    size_bytes: app.estimated_size_bytes,
                    confidence: "high".to_string(),
                    reason: "应用主安装目录".to_string(),
                    requires_admin: app
                        .install_location
                        .to_ascii_lowercase()
                        .contains("program files"),
                },
            );
        }
    }

    if !app.registry_key_path.trim().is_empty() {
        let reg_norm = normalize_lexical_path(&app.registry_key_path);
        if seen_norm.insert(reg_norm)
            && validate_deletable_registry_path(&app.registry_key_path).is_ok()
        {
            batch.push(LeftoverItem {
                id: format!("force-reg-{}", app.id),
                kind: "registry_key".to_string(),
                path: app.registry_key_path.clone(),
                size_bytes: 0,
                confidence: "high".to_string(),
                reason: "Windows 卸载注册表主项".to_string(),
                requires_admin: app.registry_hive.starts_with("HKLM"),
            });
        }
    }

    clean_leftovers_impl(&batch, permanent, elevate)
}
