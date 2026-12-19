use super::safety::{
    extract_search_tokens, is_valid_token_match, normalize_lexical_path,
    validate_deletable_fs_path,
};
use super::{InstalledApp, LeftoverItem};
use jwalk::WalkDirGeneric;
use std::collections::HashSet;
use std::path::Path;

#[cfg(target_os = "windows")]
use super::safety::validate_deletable_registry_path;
#[cfg(any(target_os = "windows", target_os = "macos"))]
use std::path::PathBuf;

/// Fast bounded byte measurement for a leftover file or directory.
fn measure_path_size(path: &Path) -> u64 {
    measure_path_size_bounded(path, 40_000)
}

pub(crate) fn measure_path_size_bounded(path: &Path, max_files: usize) -> u64 {
    if path.is_file() {
        return std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    }
    if !path.is_dir() {
        return 0;
    }
    let mut total: u64 = 0;
    let mut visited: usize = 0;
    for entry in WalkDirGeneric::<((), ())>::new(path)
        .skip_hidden(false)
        .follow_links(false)
        .into_iter()
        .flatten()
    {
        if entry.file_type.is_file() {
            visited += 1;
            if let Ok(meta) = entry.metadata() {
                total = total.saturating_add(meta.len());
            }
            if visited >= max_files {
                break;
            }
        }
    }
    total
}

/// Fast, strictly bounded estimation of an app's exact-matched cache/data directory size (bytes)
/// and the latest modification timestamp (Unix ms) across its user cache/config directories.
#[allow(dead_code)]
pub(crate) fn estimate_app_cache_and_usage(
    name: &str,
    install_location: &str,
    bundle_id: &str,
) -> (u64, Option<u64>) {
    use std::time::UNIX_EPOCH;

    let mut exact_keys: HashSet<String> = HashSet::new();
    let clean_name = name.trim().to_ascii_lowercase();
    if clean_name.chars().count() >= 4 {
        exact_keys.insert(clean_name.clone());
        let no_ver: String = clean_name
            .split_whitespace()
            .take_while(|w| !w.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false))
            .collect::<Vec<_>>()
            .join(" ");
        if no_ver.chars().count() >= 4 {
            exact_keys.insert(no_ver);
        }
    }
    if !install_location.trim().is_empty() {
        if let Some(base) = Path::new(install_location)
            .file_stem()
            .and_then(|s| s.to_str())
        {
            let b = base.trim().to_ascii_lowercase();
            if b.chars().count() >= 4 {
                exact_keys.insert(b);
            }
        }
    }
    let bid_lower = bundle_id.trim().to_ascii_lowercase();
    if bid_lower.chars().count() >= 4 {
        exact_keys.insert(bid_lower.clone());
    }
    if exact_keys.is_empty() {
        return (0, None);
    }

    let mut candidate_dirs: Vec<std::path::PathBuf> = Vec::new();
    #[cfg(target_os = "windows")]
    {
        for env_var in ["APPDATA", "LOCALAPPDATA"] {
            if let Some(root) = std::env::var_os(env_var) {
                let base = std::path::PathBuf::from(root);
                if let Ok(entries) = std::fs::read_dir(&base) {
                    for entry in entries.flatten() {
                        let p = entry.path();
                        if p.is_symlink() || !p.is_dir() {
                            continue;
                        }
                        if let Some(fname) = p.file_name().and_then(|n| n.to_str()) {
                            let fl = fname.trim().to_ascii_lowercase();
                            if exact_keys.contains(&fl) {
                                candidate_dirs.push(p);
                            }
                        }
                    }
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME") {
            let lib = std::path::PathBuf::from(home).join("Library");
            for sub in ["Caches", "Application Support", "Containers", "Logs"] {
                let base = lib.join(sub);
                if let Ok(entries) = std::fs::read_dir(&base) {
                    for entry in entries.flatten() {
                        let p = entry.path();
                        if p.is_symlink() {
                            continue;
                        }
                        if let Some(fname) = p.file_name().and_then(|n| n.to_str()) {
                            let fl = fname.trim().to_ascii_lowercase();
                            if exact_keys.contains(&fl)
                                || (!bid_lower.is_empty() && fl.starts_with(&format!("{}.", bid_lower)))
                            {
                                candidate_dirs.push(p);
                            }
                        }
                    }
                }
            }
        }
    }

    let mut cache_bytes: u64 = 0;
    let mut latest_ms: Option<u64> = None;

    for dir in candidate_dirs {
        cache_bytes = cache_bytes.saturating_add(measure_path_size_bounded(&dir, 4_000));
        if let Ok(meta) = std::fs::metadata(&dir) {
            if let Ok(modified) = meta.modified() {
                if let Ok(dur) = modified.duration_since(UNIX_EPOCH) {
                    let ms = dur.as_millis() as u64;
                    latest_ms = Some(latest_ms.map_or(ms, |prev| prev.max(ms)));
                }
            }
        }
    }

    (cache_bytes, latest_ms)
}

#[allow(dead_code)]
struct MatchSignals {
    exact_names: HashSet<String>,
    bundle_id_lower: String,
    name_tokens: Vec<String>,
    publisher_tokens: Vec<String>,
    install_dir_norm: String,
}

fn build_match_signals(app: &InstalledApp) -> MatchSignals {
    let mut exact_names = HashSet::new();

    let clean_app = app.name.trim().to_ascii_lowercase();
    if clean_app.chars().count() >= 4 {
        exact_names.insert(clean_app.clone());
        // Also strip trailing version numbers (e.g. "AppName 2.4.1" -> "appname")
        let no_ver: String = clean_app
            .split_whitespace()
            .take_while(|w| !w.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false))
            .collect::<Vec<_>>()
            .join(" ");
        if no_ver.chars().count() >= 4 {
            exact_names.insert(no_ver);
        }
    }

    if !app.install_location.trim().is_empty() {
        if let Some(base) = Path::new(&app.install_location)
            .file_stem()
            .and_then(|s| s.to_str())
        {
            let b = base.trim().to_ascii_lowercase();
            if b.chars().count() >= 4 {
                exact_names.insert(b);
            }
        }
    }

    let bundle_id_lower = app.bundle_id.trim().to_ascii_lowercase();
    if bundle_id_lower.chars().count() >= 4 {
        exact_names.insert(bundle_id_lower.clone());
    }

    let mut name_tokens = extract_search_tokens(&app.name);
    if !bundle_id_lower.is_empty() {
        for seg in bundle_id_lower.split('.').skip(1) {
            for t in extract_search_tokens(seg) {
                if !name_tokens.contains(&t) {
                    name_tokens.push(t);
                }
            }
        }
    }
    let publisher_tokens = extract_search_tokens(&app.publisher);

    MatchSignals {
        exact_names,
        bundle_id_lower,
        name_tokens,
        publisher_tokens,
        install_dir_norm: normalize_lexical_path(&app.install_location),
    }
}

/// Evaluates whether a directory/file/registry-key name matches the app and returns
/// `Some((confidence, reason))`.
#[allow(dead_code)]
fn classify_name_match(entry_name: &str, signals: &MatchSignals) -> Option<(&'static str, &'static str)> {
    let lower = entry_name.trim().to_ascii_lowercase();
    if lower.chars().count() < 4 {
        return None;
    }

    // Strip common macOS suffixes when matching exact bundleId or app name
    let stem = lower
        .strip_suffix(".plist")
        .or_else(|| lower.strip_suffix(".savedstate"))
        .or_else(|| lower.strip_suffix(".lnk"))
        .unwrap_or(&lower);

    if !signals.bundle_id_lower.is_empty()
        && (stem == signals.bundle_id_lower
            || stem.starts_with(&format!("{}.", signals.bundle_id_lower)))
    {
        return Some(("high", "精确匹配应用 Bundle Identifier"));
    }

    if signals.exact_names.contains(&lower) || signals.exact_names.contains(stem) {
        return Some(("high", "精确匹配应用名称或安装目录名"));
    }

    for tok in &signals.name_tokens {
        if is_valid_token_match(stem, tok) {
            return Some(("medium", "应用名称关键词匹配（请核对后清理）"));
        }
    }

    for ptok in &signals.publisher_tokens {
        if is_valid_token_match(stem, ptok) {
            return Some(("medium", "发布商目录/键匹配（可能含同厂商其他软件，请核对）"));
        }
    }

    None
}

struct LeftoverCollector {
    items: Vec<LeftoverItem>,
    seen: HashSet<String>,
    seq: usize,
}

impl LeftoverCollector {
    fn new() -> Self {
        Self {
            items: Vec::new(),
            seen: HashSet::new(),
            seq: 0,
        }
    }

    fn push_fs(
        &mut self,
        kind: &str,
        path: &Path,
        confidence: &str,
        reason: &str,
        requires_admin: bool,
    ) {
        if validate_deletable_fs_path(path).is_err() || !path.exists() {
            return;
        }
        let path_str = path.to_string_lossy().into_owned();
        let norm = normalize_lexical_path(&path_str);
        if !self.seen.insert(norm) {
            return;
        }
        self.seq += 1;
        self.items.push(LeftoverItem {
            id: format!("lo-{}", self.seq),
            kind: kind.to_string(),
            path: path_str,
            size_bytes: measure_path_size(path),
            confidence: confidence.to_string(),
            reason: reason.to_string(),
            requires_admin,
        });
    }

    #[cfg(target_os = "windows")]
    fn push_reg(
        &mut self,
        kind: &str,
        path: String,
        confidence: &str,
        reason: &str,
        requires_admin: bool,
    ) {
        if validate_deletable_registry_path(&path).is_err() {
            return;
        }
        let norm = normalize_lexical_path(&path);
        if !self.seen.insert(norm) {
            return;
        }
        self.seq += 1;
        self.items.push(LeftoverItem {
            id: format!("lo-{}", self.seq),
            kind: kind.to_string(),
            path,
            size_bytes: 0,
            confidence: confidence.to_string(),
            reason: reason.to_string(),
            requires_admin,
        });
    }
}

pub fn scan_leftovers_impl(
    app: &InstalledApp,
    include_install_dir: bool,
) -> Result<Vec<LeftoverItem>, String> {
    let signals = build_match_signals(app);
    let mut collector = LeftoverCollector::new();

    // Include main installation directory when requested (e.g. Force Uninstall or post-uninstall check)
    if include_install_dir && !app.install_location.trim().is_empty() {
        let install_p = Path::new(&app.install_location);
        if install_p.exists() && validate_deletable_fs_path(install_p).is_ok() {
            let needs_admin = app.install_location.to_ascii_lowercase().contains("program files")
                || app.install_location.starts_with("/Applications/");
            collector.push_fs(
                if install_p.is_dir() { "dir" } else { "file" },
                install_p,
                "high",
                if cfg!(target_os = "macos") {
                    "应用程序主体 (.app)"
                } else {
                    "应用主安装目录"
                },
                needs_admin,
            );
        }
    }

    #[cfg(target_os = "windows")]
    scan_windows_leftovers(app, &signals, &mut collector);

    #[cfg(target_os = "macos")]
    scan_macos_leftovers(&signals, &mut collector);

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    let _ = &signals;

    collector.items.sort_unstable_by(|a, b| {
        let rank = |c: &str| if c == "high" { 0u8 } else { 1u8 };
        rank(&a.confidence)
            .cmp(&rank(&b.confidence))
            .then_with(|| b.size_bytes.cmp(&a.size_bytes))
            .then_with(|| a.path.cmp(&b.path))
    });
    Ok(collector.items)
}

#[cfg(target_os = "windows")]
fn scan_windows_leftovers(
    app: &InstalledApp,
    signals: &MatchSignals,
    collector: &mut LeftoverCollector,
) {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY};
    use winreg::{HKEY, RegKey};

    // 1. Data directories: %APPDATA%, %LOCALAPPDATA%, %PROGRAMDATA%
    let data_roots: [(&str, bool); 3] = [
        ("APPDATA", false),
        ("LOCALAPPDATA", false),
        ("PROGRAMDATA", true),
    ];
    for (env_var, needs_admin) in data_roots {
        let Some(base_os) = std::env::var_os(env_var) else {
            continue;
        };
        let base_dir = PathBuf::from(base_os);
        let Ok(entries) = std::fs::read_dir(&base_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_symlink() {
                continue;
            }
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if let Some((conf, reason)) = classify_name_match(name, signals) {
                collector.push_fs(
                    if p.is_dir() { "dir" } else { "file" },
                    &p,
                    conf,
                    reason,
                    needs_admin,
                );
            }
        }
    }

    // 2. Desktop & Start Menu shortcuts (.lnk)
    let mut shortcut_dirs: Vec<(PathBuf, bool)> = Vec::new();
    if let Some(profile) = std::env::var_os("USERPROFILE") {
        shortcut_dirs.push((PathBuf::from(&profile).join("Desktop"), false));
    }
    if let Some(public) = std::env::var_os("PUBLIC") {
        shortcut_dirs.push((PathBuf::from(&public).join("Desktop"), true));
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        shortcut_dirs.push((
            PathBuf::from(&appdata)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs"),
            false,
        ));
    }
    if let Some(progdata) = std::env::var_os("PROGRAMDATA") {
        shortcut_dirs.push((
            PathBuf::from(&progdata)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs"),
            true,
        ));
    }

    for (dir, needs_admin) in shortcut_dirs {
        if !dir.exists() {
            continue;
        }
        for entry in WalkDirGeneric::<((), ())>::new(&dir)
            .max_depth(2)
            .follow_links(false)
            .into_iter()
            .flatten()
        {
            if entry.depth == 0 {
                continue;
            }
            let p = entry.path();
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let is_startup = normalize_lexical_path(&p.to_string_lossy()).contains("/startup/");
            if let Some((conf, _)) = classify_name_match(name, signals) {
                if conf == "high" || name.to_ascii_lowercase().ends_with(".lnk") {
                    collector.push_fs(
                        if is_startup { "startup_item" } else { "shortcut" },
                        &p,
                        if conf == "high" { "high" } else { "medium" },
                        if is_startup {
                            "开机启动文件夹快捷方式"
                        } else {
                            "桌面或开始菜单快捷方式"
                        },
                        needs_admin,
                    );
                }
            }
        }
    }

    // 3. Original Uninstall Registry Key (if still present)
    if !app.registry_key_path.trim().is_empty()
        && validate_deletable_registry_path(&app.registry_key_path).is_ok()
    {
        let upper = app.registry_key_path.to_ascii_uppercase();
        let (hive, sub_opt, flags) = if upper.starts_with("HKLM\\") {
            let fl = if upper.contains("\\WOW6432NODE\\") {
                KEY_READ | KEY_WOW64_32KEY
            } else {
                KEY_READ | KEY_WOW64_64KEY
            };
            (HKEY_LOCAL_MACHINE, Some(&app.registry_key_path[5..]), fl)
        } else if upper.starts_with("HKCU\\") {
            (HKEY_CURRENT_USER, Some(&app.registry_key_path[5..]), KEY_READ)
        } else {
            (HKEY_CURRENT_USER, None, KEY_READ)
        };
        if let Some(sub) = sub_opt {
            if RegKey::predef(hive).open_subkey_with_flags(sub, flags).is_ok() {
                collector.push_reg(
                    "registry_key",
                    app.registry_key_path.clone(),
                    "high",
                    "Windows 卸载注册表主项",
                    app.registry_hive.starts_with("HKLM"),
                );
            }
        }
    }

    // 4. Startup Registry Run / RunOnce values pointing to install_location or exact app name
    let run_locations: [(HKEY, &str, &str, bool); 4] = [
        (
            HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            "HKCU",
            false,
        ),
        (
            HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\RunOnce",
            "HKCU",
            false,
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run",
            "HKLM",
            true,
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce",
            "HKLM",
            true,
        ),
    ];

    for (hive, sub, prefix, needs_admin) in run_locations {
        let Ok(run_key) = RegKey::predef(hive).open_subkey_with_flags(sub, KEY_READ) else {
            continue;
        };
        for val_res in run_key.enum_values() {
            let Ok((val_name, val_data)) = val_res else {
                continue;
            };
            let data_str = val_data.to_string();
            let data_norm = normalize_lexical_path(&data_str);
            let points_to_install = !signals.install_dir_norm.is_empty()
                && data_norm.contains(&signals.install_dir_norm);
            let name_hit = classify_name_match(&val_name, signals);

            if points_to_install || matches!(name_hit, Some(("high", _))) {
                collector.push_reg(
                    "startup_item",
                    format!(r"{}\{}::{}", prefix, sub, val_name),
                    "high",
                    if points_to_install {
                        "注册表开机自启项（指向应用安装目录）"
                    } else {
                        "注册表开机自启项（精确匹配应用名）"
                    },
                    needs_admin,
                );
            }
        }
    }

    // 5. Shallow 2-level Software registry scan (HKCU\Software, HKLM\SOFTWARE, WOW6432Node)
    let software_roots: [(HKEY, &str, &str, u32, bool); 3] = [
        (HKEY_CURRENT_USER, "Software", "HKCU", KEY_READ, false),
        (
            HKEY_LOCAL_MACHINE,
            "SOFTWARE",
            "HKLM",
            KEY_READ | KEY_WOW64_64KEY,
            true,
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node",
            "HKLM",
            KEY_READ | KEY_WOW64_32KEY,
            true,
        ),
    ];

    let skip_containers = [
        "microsoft",
        "classes",
        "policies",
        "clients",
        "registeredapplications",
        "wow6432node",
        "windows",
        "odbc",
        "partners",
    ];

    for (hive, base_sub, prefix, flags, needs_admin) in software_roots {
        let Ok(base_key) = RegKey::predef(hive).open_subkey_with_flags(base_sub, flags) else {
            continue;
        };
        for l1_res in base_key.enum_keys() {
            let Ok(l1_name) = l1_res else {
                continue;
            };
            let l1_lower = l1_name.to_ascii_lowercase();
            if skip_containers.contains(&l1_lower.as_str()) {
                continue;
            }
            let l1_full = format!(r"{}\{}\{}", prefix, base_sub, l1_name);

            if let Some((conf, reason)) = classify_name_match(&l1_name, signals) {
                // If it's a publisher-level match, inspect depth-2 children first to prefer exact app subkey
                let mut found_exact_child = false;
                if conf == "medium" {
                    if let Ok(l1_key) = base_key.open_subkey_with_flags(&l1_name, flags) {
                        for l2_res in l1_key.enum_keys() {
                            let Ok(l2_name) = l2_res else {
                                continue;
                            };
                            if let Some((c2, r2)) = classify_name_match(&l2_name, signals) {
                                collector.push_reg(
                                    "registry_key",
                                    format!(r"{}\{}", l1_full, l2_name),
                                    c2,
                                    r2,
                                    needs_admin,
                                );
                                found_exact_child = true;
                            }
                        }
                    }
                }
                if !found_exact_child {
                    collector.push_reg("registry_key", l1_full, conf, reason, needs_admin);
                }
            }
        }
    }
}

#[cfg(target_os = "macos")]
fn scan_macos_leftovers(signals: &MatchSignals, collector: &mut LeftoverCollector) {
    let Some(home_os) = std::env::var_os("HOME") else {
        return;
    };
    let lib = PathBuf::from(home_os).join("Library");

    let scan_targets: [(&str, &str); 7] = [
        ("Application Support", "dir"),
        ("Caches", "dir"),
        ("Preferences", "file"),
        ("Logs", "dir"),
        ("Saved Application State", "dir"),
        ("Containers", "dir"),
        ("LaunchAgents", "startup_item"),
    ];

    for (subdir, default_kind) in scan_targets {
        let container = lib.join(subdir);
        let Ok(entries) = std::fs::read_dir(&container) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_symlink() {
                continue;
            }
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if let Some((conf, reason)) = classify_name_match(name, signals) {
                let kind = if default_kind == "startup_item" {
                    "startup_item"
                } else if p.is_dir() {
                    "dir"
                } else {
                    "file"
                };
                let full_reason = if default_kind == "startup_item" {
                    "macOS LaunchAgent 登录自启配置"
                } else {
                    reason
                };
                collector.push_fs(kind, &p, conf, full_reason, false);
            }
        }
    }
}
