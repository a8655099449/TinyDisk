use super::encode_base64;
use super::leftovers::{CacheDirIndex, measure_path_size_fast};
use super::safety::{evaluate_protected_app, normalize_lexical_path, validate_deletable_fs_path};
use super::{
    AppEnrichmentPatch, CleanupExecutionResult, CleanupFailedItem, InstalledApp, LeftoverItem,
    UninstallExecutionResult,
};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

fn format_unix_date(secs: u64) -> String {
    // Fast civil date conversion from Unix timestamp (UTC) without external chrono crate
    let days = (secs / 86_400) as i64;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02}", year, m, d)
}

fn read_info_plist_json(app_path: &Path) -> Option<serde_json::Value> {
    let plist_path = app_path.join("Contents").join("Info.plist");
    if !plist_path.exists() {
        return None;
    }
    let output = Command::new("plutil")
        .args(["-convert", "json", "-o", "-"])
        .arg(&plist_path)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    serde_json::from_slice(&output.stdout).ok()
}

fn resolve_macos_icns_path(app_path: &Path, plist: Option<&serde_json::Value>) -> Option<PathBuf> {
    let resources = app_path.join("Contents").join("Resources");
    if !resources.is_dir() {
        return None;
    }

    let from_plist = plist
        .and_then(|v| {
            v.get("CFBundleIconFile")
                .or_else(|| v.get("CFBundleIconName"))
                .and_then(|s| s.as_str())
        })
        .map(|raw| {
            let name = raw.trim();
            if name.to_ascii_lowercase().ends_with(".icns") {
                resources.join(name)
            } else {
                resources.join(format!("{}.icns", name))
            }
        })
        .filter(|p| p.is_file());

    if from_plist.is_some() {
        return from_plist;
    }

    if let Ok(entries) = std::fs::read_dir(&resources) {
        for entry in entries.flatten().take(48) {
            let p = entry.path();
            if p.is_file() && p.extension().and_then(|e| e.to_str()) == Some("icns") {
                return Some(p);
            }
        }
    }
    None
}

/// Converts a macOS `.app` bundle's `.icns` icon to a 64x64 PNG data URL using built-in `sips`.
fn extract_macos_app_icon(app_path: &Path, icon_source_hint: &str) -> String {
    let icon_file = if !icon_source_hint.is_empty() && Path::new(icon_source_hint).is_file() {
        PathBuf::from(icon_source_hint)
    } else if let Some(found) = resolve_macos_icns_path(app_path, None) {
        found
    } else {
        return String::new();
    };

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_png = std::env::temp_dir().join(format!(
        "tinydisk-mac-ico-{}-{}.png",
        std::process::id(),
        ts
    ));
    let ok = Command::new("sips")
        .args(["-s", "format", "png", "-z", "64", "64"])
        .arg(&icon_file)
        .arg("--out")
        .arg(&tmp_png)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    if !ok {
        let _ = std::fs::remove_file(&tmp_png);
        return String::new();
    }

    let data_url = std::fs::read(&tmp_png)
        .ok()
        .filter(|bytes| !bytes.is_empty() && bytes.len() <= 64 * 1024)
        .map(|bytes| format!("data:image/png;base64,{}", encode_base64(&bytes)))
        .unwrap_or_default();
    let _ = std::fs::remove_file(&tmp_png);
    data_url
}

/// Parses Spotlight `kMDItemLastUsedDate` (e.g. `2025-03-10 08:15:22 +0000`) into Unix ms.
fn parse_mdls_utc_timestamp_ms(raw: &str) -> Option<u64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "(null)" {
        return None;
    }
    let parts: Vec<&str> = trimmed.split_whitespace().collect();
    if parts.len() < 2 {
        return None;
    }
    let date_parts: Vec<i64> = parts[0].split('-').filter_map(|s| s.parse().ok()).collect();
    let time_parts: Vec<i64> = parts[1].split(':').filter_map(|s| s.parse().ok()).collect();
    if date_parts.len() != 3 || time_parts.len() != 3 {
        return None;
    }
    let (y, m, d) = (date_parts[0], date_parts[1], date_parts[2]);
    let (hh, mm, ss) = (time_parts[0], time_parts[1], time_parts[2]);
    let y_adj = if m <= 2 { y - 1 } else { y };
    let era = if y_adj >= 0 { y_adj } else { y_adj - 399 } / 400;
    let yoe = y_adj - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days_since_epoch = era * 146_097 + doe - 719_468;
    let secs = days_since_epoch * 86_400 + hh * 3600 + mm * 60 + ss;
    if secs <= 0 {
        return None;
    }
    Some((secs as u64).saturating_mul(1000))
}

fn read_macos_last_used_ms(app_path: &Path) -> Option<u64> {
    if let Ok(out) = Command::new("mdls")
        .args(["-raw", "-name", "kMDItemLastUsedDate"])
        .arg(app_path)
        .output()
    {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some(ms) = parse_mdls_utc_timestamp_ms(&text) {
                return Some(ms);
            }
        }
    }
    std::fs::metadata(app_path)
        .ok()
        .and_then(|m| m.accessed().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
}

fn max_opt_u64(a: Option<u64>, b: Option<u64>) -> Option<u64> {
    match (a, b) {
        (Some(x), Some(y)) => Some(x.max(y)),
        (Some(x), None) => Some(x),
        (None, Some(y)) => Some(y),
        (None, None) => None,
    }
}

fn derive_publisher_from_bundle_id(bundle_id: &str) -> String {
    let parts: Vec<&str> = bundle_id.split('.').filter(|s| !s.is_empty()).collect();
    if parts.len() >= 2 {
        let vendor = parts[1];
        let mut chars = vendor.chars();
        if let Some(first) = chars.next() {
            return format!("{}{}", first.to_ascii_uppercase(), chars.as_str());
        }
    }
    String::new()
}

fn collect_app_bundles(root: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_symlink() || !path.is_dir() {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) == Some("app") {
            out.push(path);
        } else if let Ok(sub_entries) = std::fs::read_dir(&path) {
            for sub in sub_entries.flatten() {
                let sp = sub.path();
                if !sp.is_symlink()
                    && sp.is_dir()
                    && sp.extension().and_then(|e| e.to_str()) == Some("app")
                {
                    out.push(sp);
                }
            }
        }
    }
}

/// Phase 1: Fast parallel `.app` + `Info.plist` scan (< 250ms) with ZERO bundle walks, ZERO `sips`, ZERO `mdls`.
pub fn list_installed_apps_impl(include_system: bool) -> Result<Vec<InstalledApp>, String> {
    let mut raw_paths: Vec<PathBuf> = Vec::new();
    collect_app_bundles(Path::new("/Applications"), &mut raw_paths);
    if let Some(home) = std::env::var_os("HOME") {
        collect_app_bundles(&PathBuf::from(home).join("Applications"), &mut raw_paths);
    }
    if include_system {
        collect_app_bundles(Path::new("/System/Applications"), &mut raw_paths);
    }

    let mut seen_paths: HashSet<String> = HashSet::new();
    let mut app_paths: Vec<PathBuf> = Vec::new();
    for p in raw_paths {
        let norm_key = normalize_lexical_path(&p.to_string_lossy());
        if seen_paths.insert(norm_key) {
            app_paths.push(p);
        }
    }

    if app_paths.is_empty() {
        return Ok(Vec::new());
    }

    let cache_index = CacheDirIndex::build();
    let mut apps: Vec<InstalledApp> = Vec::with_capacity(app_paths.len());

    std::thread::scope(|scope| {
        let worker_count = 4usize.min(app_paths.len()).max(1);
        let chunk_size = app_paths.len().div_ceil(worker_count);
        let mut handles = Vec::with_capacity(worker_count);

        for chunk in app_paths.chunks(chunk_size) {
            let cache_ref = &cache_index;
            handles.push(scope.spawn(move || {
                let mut local_apps: Vec<InstalledApp> = Vec::with_capacity(chunk.len());
                for app_path in chunk {
                    let path_str = app_path.to_string_lossy().into_owned();
                    let fallback_name = app_path
                        .file_stem()
                        .and_then(|n| n.to_str())
                        .unwrap_or("Application")
                        .to_string();

                    let plist = read_info_plist_json(app_path);
                    let name = plist
                        .as_ref()
                        .and_then(|v| {
                            v.get("CFBundleDisplayName")
                                .or_else(|| v.get("CFBundleName"))
                                .and_then(|s| s.as_str())
                        })
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .unwrap_or(fallback_name);

                    let version = plist
                        .as_ref()
                        .and_then(|v| {
                            v.get("CFBundleShortVersionString")
                                .or_else(|| v.get("CFBundleVersion"))
                                .and_then(|s| s.as_str())
                        })
                        .unwrap_or("")
                        .trim()
                        .to_string();

                    let bundle_id = plist
                        .as_ref()
                        .and_then(|v| v.get("CFBundleIdentifier").and_then(|s| s.as_str()))
                        .unwrap_or("")
                        .trim()
                        .to_string();

                    let publisher = derive_publisher_from_bundle_id(&bundle_id);
                    let is_system_component =
                        path_str.starts_with("/System/") || bundle_id.starts_with("com.apple.");

                    if !include_system && is_system_component {
                        continue;
                    }

                    let (is_protected, app_category, protect_reason) = evaluate_protected_app(
                        &name,
                        &publisher,
                        &path_str,
                        &bundle_id,
                        is_system_component,
                    );

                    let meta = std::fs::metadata(app_path).ok();
                    let install_date = meta
                        .as_ref()
                        .and_then(|m| m.modified().ok())
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| format_unix_date(d.as_secs()))
                        .unwrap_or_default();
                    let atime_ms = meta
                        .as_ref()
                        .and_then(|m| m.accessed().ok())
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as u64);
                    let cache_mtime_ms =
                        cache_ref.quick_last_used_ms(&name, &path_str, &bundle_id);
                    let last_used_at = max_opt_u64(atime_ms, cache_mtime_ms);

                    let icon_source_path = resolve_macos_icns_path(app_path, plist.as_ref())
                        .map(|p| p.to_string_lossy().into_owned())
                        .unwrap_or_default();

                    local_apps.push(InstalledApp {
                        id: if bundle_id.is_empty() {
                            format!("mac-{}", path_str)
                        } else {
                            format!("mac-{}", bundle_id)
                        },
                        name,
                        publisher,
                        version,
                        install_date,
                        estimated_size_bytes: 0,
                        app_size_bytes: 0,
                        cache_size_bytes: 0,
                        last_used_at,
                        icon_data_url: String::new(),
                        icon_source_path,
                        app_category: app_category.to_string(),
                        install_location: path_str,
                        uninstall_command: String::new(),
                        quiet_uninstall_command: String::new(),
                        registry_key_path: String::new(),
                        registry_hive: "macOS".to_string(),
                        bundle_id,
                        is_system_component,
                        is_protected,
                        protect_reason,
                    });
                }
                local_apps
            }));
        }

        for h in handles {
            if let Ok(rows) = h.join() {
                apps.extend(rows);
            }
        }
    });

    apps.sort_unstable_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));
    Ok(apps)
}

/// Phase 2: Fast parallel background enrichment for a prioritized batch of macOS apps.
pub fn enrich_installed_apps_impl(apps: &[InstalledApp]) -> Vec<AppEnrichmentPatch> {
    if apps.is_empty() {
        return Vec::new();
    }
    let cache_index = CacheDirIndex::build();
    let mut patches: Vec<AppEnrichmentPatch> = Vec::with_capacity(apps.len());

    std::thread::scope(|scope| {
        let worker_count = 4usize.min(apps.len()).max(1);
        let chunk_size = apps.len().div_ceil(worker_count);
        let mut handles = Vec::with_capacity(worker_count);

        for chunk in apps.chunks(chunk_size) {
            let cache_ref = &cache_index;
            handles.push(scope.spawn(move || {
                let mut local: Vec<AppEnrichmentPatch> = Vec::with_capacity(chunk.len());
                for app in chunk {
                    let app_path = Path::new(&app.install_location);
                    let app_size_bytes = if app.app_size_bytes > 0 {
                        app.app_size_bytes
                    } else {
                        measure_path_size_fast(app_path, 2_500, 90)
                    };
                    let (cache_size_bytes, cache_mtime_ms) = cache_ref.measure_cache_and_usage(
                        &app.name,
                        &app.install_location,
                        &app.bundle_id,
                        1_200,
                        75,
                    );
                    let spotlight_ms = read_macos_last_used_ms(app_path);
                    let last_used_at =
                        max_opt_u64(max_opt_u64(app.last_used_at, cache_mtime_ms), spotlight_ms);
                    let icon_data_url = if app.icon_data_url.is_empty() {
                        extract_macos_app_icon(app_path, &app.icon_source_path)
                    } else {
                        app.icon_data_url.clone()
                    };

                    local.push(AppEnrichmentPatch {
                        id: app.id.clone(),
                        app_size_bytes,
                        cache_size_bytes,
                        estimated_size_bytes: app_size_bytes.saturating_add(cache_size_bytes),
                        last_used_at,
                        icon_data_url,
                    });
                }
                local
            }));
        }

        for h in handles {
            if let Ok(rows) = h.join() {
                patches.extend(rows);
            }
        }
    });

    patches
}

fn is_safe_bundle_id_chars(bundle_id: &str) -> bool {
    !bundle_id.is_empty()
        && bundle_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

fn quit_macos_app_gracefully(bundle_id: &str) {
    if !is_safe_bundle_id_chars(bundle_id) {
        return;
    }
    let script = format!("tell application id \"{}\" to quit", bundle_id);
    let _ = Command::new("osascript").args(["-e", &script]).status();
    std::thread::sleep(std::time::Duration::from_millis(450));
}

/// Precisely terminates running processes inside `<App>.app/Contents/MacOS/`.
fn kill_processes_in_app_bundle(install_location: &str) {
    let trimmed = install_location.trim();
    if trimmed.is_empty() || validate_deletable_fs_path(Path::new(trimmed)).is_err() {
        return;
    }
    let prefix = format!("{}/Contents/MacOS/", trimmed.trim_end_matches('/'));
    let self_pid = std::process::id();

    if let Ok(out) = Command::new("ps").args(["-axo", "pid=,comm="]).output() {
        let stdout = String::from_utf8_lossy(&out.stdout);
        for line in stdout.lines() {
            let trimmed_line = line.trim();
            let mut parts = trimmed_line.splitn(2, char::is_whitespace);
            let Some(pid_str) = parts.next() else {
                continue;
            };
            let Some(comm) = parts.next() else {
                continue;
            };
            if comm.trim().starts_with(&prefix) {
                if let Ok(pid) = pid_str.parse::<u32>() {
                    if pid > 1 && pid != self_pid {
                        let _ = Command::new("kill")
                            .args(["-9", &pid.to_string()])
                            .status();
                    }
                }
            }
        }
    }
}

fn bootout_launch_agent_if_applicable(path: &Path) {
    let norm = normalize_lexical_path(&path.to_string_lossy());
    if !norm.contains("/launchagents/") || !norm.ends_with(".plist") {
        return;
    }
    if let Ok(uid_out) = Command::new("id").arg("-u").output() {
        let uid = String::from_utf8_lossy(&uid_out.stdout).trim().to_string();
        if !uid.is_empty() {
            let _ = Command::new("launchctl")
                .args(["bootout", &format!("gui/{}", uid)])
                .arg(path)
                .status();
        }
    }
}

pub fn run_standard_uninstall_impl(app: &InstalledApp) -> Result<UninstallExecutionResult, String> {
    if app.is_protected {
        return Err(format!(
            "安全保护：无法卸载受保护的系统应用 ({})",
            app.protect_reason
        ));
    }

    let app_path = Path::new(&app.install_location);
    validate_deletable_fs_path(app_path)?;

    if !app.bundle_id.is_empty() {
        quit_macos_app_gracefully(&app.bundle_id);
    }

    if app_path.exists() {
        trash::delete(app_path).map_err(|e| format!("将应用移至废纸篓失败: {}", e))?;
    }

    Ok(UninstallExecutionResult {
        launched: true,
        exited_cleanly: true,
        exit_code: Some(0),
        message: "已退出应用并将其移入废纸篓，正在扫描 ~/Library 残留数据。".to_string(),
    })
}

pub fn clean_leftovers_impl(
    items: &[LeftoverItem],
    permanent: bool,
) -> Result<CleanupExecutionResult, String> {
    let mut succeeded_ids = Vec::new();
    let mut failed_items = Vec::new();
    let mut freed_bytes: u64 = 0;

    for item in items {
        let path = Path::new(&item.path);
        if let Err(err) = validate_deletable_fs_path(path) {
            failed_items.push(CleanupFailedItem {
                id: item.id.clone(),
                path: item.path.clone(),
                error: err,
                needs_admin: false,
            });
            continue;
        }

        if !path.exists() {
            succeeded_ids.push(item.id.clone());
            continue;
        }

        bootout_launch_agent_if_applicable(path);

        let del_res = if permanent {
            if path.is_dir() {
                std::fs::remove_dir_all(path).map_err(|e| (e.to_string(), e.kind() == std::io::ErrorKind::PermissionDenied))
            } else {
                std::fs::remove_file(path).map_err(|e| (e.to_string(), e.kind() == std::io::ErrorKind::PermissionDenied))
            }
        } else {
            trash::delete(path).map_err(|e| {
                let s = e.to_string();
                let needs_admin = s.to_ascii_lowercase().contains("permission")
                    || s.to_ascii_lowercase().contains("denied");
                (s, needs_admin)
            })
        };

        match del_res {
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
) -> Result<CleanupExecutionResult, String> {
    kill_processes_in_app_bundle(&app.install_location);
    std::thread::sleep(std::time::Duration::from_millis(250));

    let mut batch: Vec<LeftoverItem> = selected_leftovers.to_vec();
    let mut seen: HashSet<String> = batch
        .iter()
        .map(|i| normalize_lexical_path(&i.path))
        .collect();

    if !app.install_location.trim().is_empty() {
        let norm = normalize_lexical_path(&app.install_location);
        if seen.insert(norm)
            && Path::new(&app.install_location).exists()
            && validate_deletable_fs_path(Path::new(&app.install_location)).is_ok()
        {
            batch.insert(
                0,
                LeftoverItem {
                    id: format!("force-app-{}", app.id),
                    kind: "dir".to_string(),
                    path: app.install_location.clone(),
                    size_bytes: app.estimated_size_bytes,
                    confidence: "high".to_string(),
                    reason: "应用程序主体 (.app)".to_string(),
                    requires_admin: app.install_location.starts_with("/Applications/"),
                },
            );
        }
    }

    clean_leftovers_impl(&batch, permanent)
}
