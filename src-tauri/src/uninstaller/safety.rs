use std::collections::HashSet;
use std::path::Path;

/// Stopwords filtered out when extracting leftover search tokens to avoid false positives.
const STOPWORDS: &[&str] = &[
    "app",
    "client",
    "helper",
    "update",
    "updater",
    "setup",
    "install",
    "installer",
    "tools",
    "tool",
    "service",
    "common",
    "microsoft",
    "windows",
    "apple",
    "inc",
    "ltd",
    "corp",
    "llc",
    "software",
    "studio",
    "desktop",
    "pro",
    "lite",
    "free",
    "plus",
    "core",
    "data",
    "temp",
    "cache",
    "bin",
    "lib",
];

/// Lexically normalizes a filesystem path (resolving `.` and `..`, unifying separators)
/// without requiring the target to exist on disk.
pub fn normalize_lexical_path(raw: &str) -> String {
    let trimmed = raw.trim().trim_matches('"');
    if trimmed.is_empty() {
        return String::new();
    }
    let stripped = trimmed
        .strip_prefix(r"\\?\")
        .or_else(|| trimmed.strip_prefix("//?/"))
        .unwrap_or(trimmed);
    let unified = stripped.replace('\\', "/");

    // Preserve Windows drive prefix (e.g., "c:") or leading "/" for POSIX
    let mut prefix = String::new();
    let rest: &str;
    let bytes = unified.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        prefix.push((bytes[0] as char).to_ascii_lowercase());
        prefix.push(':');
        rest = &unified[2..];
    } else if unified.starts_with('/') {
        prefix.push('/');
        rest = &unified[1..];
    } else {
        rest = &unified;
    }

    let mut stack: Vec<String> = Vec::new();
    for seg in rest.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            stack.pop();
        } else {
            stack.push(seg.to_ascii_lowercase());
        }
    }

    if prefix == "/" {
        if stack.is_empty() {
            "/".to_string()
        } else {
            format!("/{}", stack.join("/"))
        }
    } else if !prefix.is_empty() {
        if stack.is_empty() {
            format!("{}/", prefix)
        } else {
            format!("{}/{}", prefix, stack.join("/"))
        }
    } else {
        stack.join("/")
    }
}

/// Checks if a normalized path is a drive root like "c:/", "d:/", or POSIX "/".
fn is_root_path(norm: &str) -> bool {
    if norm.is_empty() || norm == "/" {
        return true;
    }
    let bytes = norm.as_bytes();
    if bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return true;
    }
    if bytes.len() == 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && bytes[2] == b'/'
    {
        return true;
    }
    false
}

/// Returns true if `candidate` equals `base` or is a descendant of `base`.
fn is_equal_or_inside(candidate: &str, base: &str) -> bool {
    if base.is_empty() || base == "/" {
        return false;
    }
    let base_clean = base.trim_end_matches('/');
    if candidate == base_clean {
        return true;
    }
    candidate
        .strip_prefix(base_clean)
        .map(|tail| tail.starts_with('/'))
        .unwrap_or(false)
}

/// Returns the parent directory of the running TinyDisk executable (lowercased & normalized).
fn current_app_dir_norm() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    let parent = exe.parent()?;
    let norm = normalize_lexical_path(&parent.to_string_lossy());
    if norm.is_empty() || is_root_path(&norm) {
        return None;
    }
    // On macOS, if running inside TinyDisk.app/Contents/MacOS/tinydisk, protect the whole .app bundle
    if let Some(idx) = norm.find(".app/") {
        return Some(norm[..idx + 4].to_string());
    }
    Some(norm)
}

/// Collects normalized environment-derived user container paths that must NEVER be deleted directly.
fn dynamic_protected_containers() -> Vec<String> {
    let mut out = Vec::new();
    for env_key in ["USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "HOME"] {
        if let Some(val) = std::env::var_os(env_key) {
            let norm = normalize_lexical_path(&val.to_string_lossy());
            if !norm.is_empty() && !is_root_path(&norm) {
                out.push(norm.clone());
                if env_key == "HOME" {
                    out.push(format!("{}/library", norm));
                    out.push(format!("{}/library/application support", norm));
                    out.push(format!("{}/library/caches", norm));
                    out.push(format!("{}/library/preferences", norm));
                    out.push(format!("{}/library/logs", norm));
                    out.push(format!("{}/library/saved application state", norm));
                    out.push(format!("{}/library/containers", norm));
                    out.push(format!("{}/library/launchagents", norm));
                    out.push(format!("{}/applications", norm));
                    out.push(format!("{}/desktop", norm));
                    out.push(format!("{}/documents", norm));
                    out.push(format!("{}/downloads", norm));
                }
            }
        }
    }
    out
}

/// Hard safety gate for deleting any filesystem path (file or directory).
/// Returns `Ok(())` only if the path is strictly safe to delete.
pub fn validate_deletable_fs_path(path: &Path) -> Result<(), String> {
    validate_deletable_fs_path_with_self(path, current_app_dir_norm().as_deref())
}

/// Testable core validator accepting an explicit TinyDisk self directory.
pub fn validate_deletable_fs_path_with_self(
    path: &Path,
    self_dir_norm: Option<&str>,
) -> Result<(), String> {
    let raw = path.to_string_lossy();
    let norm = normalize_lexical_path(&raw);

    if norm.is_empty() || is_root_path(&norm) {
        return Err(format!("安全拦截：禁止删除根目录或空路径 ({})", raw));
    }

    // Never allow deleting inside critical OS core trees
    let forbidden_trees = [
        "/system",
        "/usr",
        "/bin",
        "/sbin",
        "/etc",
        "/var",
        "/dev",
        "/private/var/db",
    ];
    for tree in forbidden_trees {
        if is_equal_or_inside(&norm, tree) {
            return Err(format!("安全拦截：禁止删除系统核心路径 ({})", raw));
        }
    }

    // Windows OS directory protection (any drive letter: c:/windows, d:/windows)
    let bytes = norm.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        let drive_prefix = &norm[..2];
        let win_dir = format!("{}/windows", drive_prefix);
        if is_equal_or_inside(&norm, &win_dir) {
            return Err(format!("安全拦截：禁止删除 Windows 系统目录 ({})", raw));
        }

        // Protected container roots themselves (valid subdirectories inside them ARE allowed)
        let exact_protected_containers = [
            format!("{}/program files", drive_prefix),
            format!("{}/program files (x86)", drive_prefix),
            format!("{}/programdata", drive_prefix),
            format!("{}/users", drive_prefix),
            format!("{}/recovery", drive_prefix),
            format!("{}/system volume information", drive_prefix),
            format!("{}/$recycle.bin", drive_prefix),
        ];
        for container in &exact_protected_containers {
            if norm == *container {
                return Err(format!("安全拦截：禁止直接删除受保护系统容器目录 ({})", raw));
            }
        }

        // Also block direct user profile roots like C:\Users\<name> and its direct AppData roots
        if let Some(after_users) = norm.strip_prefix(&format!("{}/users/", drive_prefix)) {
            let parts: Vec<&str> = after_users.split('/').filter(|s| !s.is_empty()).collect();
            if parts.len() <= 1 {
                return Err(format!("安全拦截：禁止删除用户主目录 ({})", raw));
            }
            if parts.len() == 2 && matches!(parts[1], "appdata" | "desktop" | "documents" | "downloads") {
                return Err(format!("安全拦截：禁止直接删除用户系统目录 ({})", raw));
            }
            if parts.len() == 3
                && parts[1] == "appdata"
                && matches!(parts[2], "roaming" | "local" | "locallow")
            {
                return Err(format!("安全拦截：禁止直接删除 AppData 根目录 ({})", raw));
            }
        }
    }

    // POSIX / macOS container roots themselves (valid subdirectories inside them ARE allowed)
    let posix_exact_containers = [
        "/applications",
        "/library",
        "/library/application support",
        "/library/caches",
        "/library/preferences",
        "/library/launchagents",
        "/library/launchdaemons",
        "/users",
    ];
    for container in posix_exact_containers {
        if norm == container {
            return Err(format!("安全拦截：禁止直接删除受保护系统容器目录 ({})", raw));
        }
    }

    // Block /Users/<name> and /Users/<name>/Library directly
    if let Some(after_users) = norm.strip_prefix("/users/") {
        let parts: Vec<&str> = after_users.split('/').filter(|s| !s.is_empty()).collect();
        if parts.len() <= 1 {
            return Err(format!("安全拦截：禁止删除用户主目录 ({})", raw));
        }
        if parts.len() == 2 && matches!(parts[1], "library" | "applications" | "desktop" | "documents" | "downloads") {
            return Err(format!("安全拦截：禁止直接删除用户目录 ({})", raw));
        }
        if parts.len() == 3
            && parts[1] == "library"
            && matches!(
                parts[2],
                "application support"
                    | "caches"
                    | "preferences"
                    | "logs"
                    | "saved application state"
                    | "containers"
                    | "launchagents"
            )
        {
            return Err(format!("安全拦截：禁止直接删除 Library 系统容器 ({})", raw));
        }
    }

    // Environment-based container check
    for container in dynamic_protected_containers() {
        if norm == container {
            return Err(format!("安全拦截：禁止直接删除系统或用户根容器 ({})", raw));
        }
    }

    // Self-protection: never delete TinyDisk itself or an ancestor containing TinyDisk
    if let Some(self_dir) = self_dir_norm {
        if !self_dir.is_empty()
            && (is_equal_or_inside(&norm, self_dir) || is_equal_or_inside(self_dir, &norm))
        {
            return Err(format!("安全拦截：禁止删除 TinyDisk 自身所在目录 ({})", raw));
        }
    }

    Ok(())
}

/// Hard safety gate for deleting a Windows registry key or value path.
/// Expected format: `HKLM\SOFTWARE\...` or `HKCU\Software\...\Run::ValueName`.
pub fn validate_deletable_registry_path(raw: &str) -> Result<(), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("安全拦截：注册表路径为空".to_string());
    }
    let key_part = trimmed.split("::").next().unwrap_or(trimmed);
    let norm = key_part.replace('/', "\\").trim_end_matches('\\').to_ascii_lowercase();

    // Must start with HKLM or HKCU
    let subkey = if let Some(s) = norm.strip_prefix("hklm\\") {
        s
    } else if let Some(s) = norm.strip_prefix("hkey_local_machine\\") {
        s
    } else if let Some(s) = norm.strip_prefix("hkcu\\") {
        s
    } else if let Some(s) = norm.strip_prefix("hkey_current_user\\") {
        s
    } else {
        return Err(format!("安全拦截：不支持或受保护的注册表根键 ({})", raw));
    };

    // Never allow deleting top-level hives or system containers directly
    let protected_exact = [
        "software",
        "software\\microsoft",
        "software\\microsoft\\windows",
        "software\\microsoft\\windows\\currentversion",
        "software\\microsoft\\windows\\currentversion\\uninstall",
        "software\\microsoft\\windows\\currentversion\\run",
        "software\\microsoft\\windows\\currentversion\\runonce",
        "software\\wow6432node",
        "software\\wow6432node\\microsoft",
        "software\\wow6432node\\microsoft\\windows",
        "software\\wow6432node\\microsoft\\windows\\currentversion",
        "software\\wow6432node\\microsoft\\windows\\currentversion\\uninstall",
        "software\\wow6432node\\microsoft\\windows\\currentversion\\run",
        "software\\wow6432node\\microsoft\\windows\\currentversion\\runonce",
        "system",
        "system\\currentcontrolset",
    ];
    if !trimmed.contains("::") && protected_exact.contains(&subkey) {
        return Err(format!("安全拦截：禁止删除注册表关键容器键 ({})", raw));
    }

    // Must be under SOFTWARE\... with at least 2 segments (e.g. SOFTWARE\VendorName)
    let segments: Vec<&str> = subkey.split('\\').filter(|s| !s.is_empty()).collect();
    if segments.first().copied() != Some("software") || segments.len() < 2 {
        return Err(format!("安全拦截：仅允许清理 SOFTWARE 分支下的应用注册表项 ({})", raw));
    }
    if segments.len() == 2 && segments[1] == "wow6432node" {
        return Err(format!("安全拦截：禁止删除 WOW6432Node 容器 ({})", raw));
    }
    // Block deleting Microsoft\Windows subkeys other than specific Uninstall entries or specific Run::Value
    if subkey.starts_with("software\\microsoft\\windows\\")
        || subkey.starts_with("software\\wow6432node\\microsoft\\windows\\")
    {
        let is_uninstall_child = subkey.contains("\\currentversion\\uninstall\\")
            && !subkey.ends_with("\\uninstall");
        let is_run_value = trimmed.contains("::")
            && (subkey.ends_with("\\currentversion\\run")
                || subkey.ends_with("\\currentversion\\runonce"));
        if !is_uninstall_child && !is_run_value {
            return Err(format!("安全拦截：禁止删除 Windows 系统注册表键 ({})", raw));
        }
    }

    Ok(())
}

/// Evaluates whether an installed application is a protected system app, core driver/runtime,
/// or TinyDisk itself.
/// Returns `(is_protected, app_category, reason)` where `app_category` is one of:
/// - `"system_app"` (built-in OS apps like Photos, Video/Movies & TV, Safari, Store, Edge, etc.)
/// - `"system_core"` (drivers, VC++/.NET runtimes, Windows Update/Defender, SystemComponent, TinyDisk)
/// - `"user"` (normal third-party applications)
pub fn evaluate_protected_app(
    name: &str,
    publisher: &str,
    install_location: &str,
    bundle_id: &str,
    is_system_component: bool,
) -> (bool, &'static str, String) {
    let name_l = name.trim().to_ascii_lowercase();
    let pub_l = publisher.trim().to_ascii_lowercase();
    let loc_norm = normalize_lexical_path(install_location);
    let bid_l = bundle_id.trim().to_ascii_lowercase();

    // TinyDisk self-protection
    if name_l.contains("tinydisk") || bid_l.contains("tinydisk") {
        return (true, "system_core", "TinyDisk 自身应用，受安全保护".to_string());
    }

    // macOS built-in system apps (/System/Applications/* or com.apple.*)
    if !bid_l.is_empty() && bid_l.starts_with("com.apple.") {
        return (
            true,
            "system_app",
            "macOS 系统内置应用（照片、视频、Safari 等，禁止卸载以防系统功能异常）".to_string(),
        );
    }
    if is_equal_or_inside(&loc_norm, "/system/applications")
        || is_equal_or_inside(&loc_norm, "/system/library")
    {
        return (
            true,
            "system_app",
            "macOS 系统受保护目录应用（卸载可能导致系统崩溃或功能缺失）".to_string(),
        );
    }

    // Windows built-in / inbox system-level apps (Photos, Video, Media Player, Store, Edge, Security, etc.)
    let is_windows_inbox_app = name_l.contains("microsoft photos")
        || name_l == "照片"
        || name_l.contains("windows photos")
        || name_l.contains("movies & tv")
        || name_l.contains("films & tv")
        || name_l.contains("电影和电视")
        || name_l.contains("windows media player")
        || name_l.contains("媒体播放器")
        || name_l.contains("microsoft store")
        || name_l.contains("应用商店")
        || name_l.contains("microsoft edge")
        || name_l.contains("windows security")
        || name_l.contains("windows 安全中心")
        || name_l.contains("windows terminal")
        || name_l.contains("windows calculator")
        || name_l == "计算器"
        || name_l.contains("snipping tool")
        || name_l.contains("截图工具")
        || name_l.contains("windows camera")
        || name_l.contains("windows notepad")
        || name_l.contains("microsoft paint")
        || name_l.contains("windows subsystem for linux")
        || loc_norm.contains("/windowsapps/microsoft.");
    if is_windows_inbox_app {
        return (
            true,
            "system_app",
            "系统自带核心应用（照片、视频、商店等，已锁定防止误卸载导致系统组件异常）".to_string(),
        );
    }

    // Windows SystemComponent flag
    if is_system_component {
        return (true, "system_core", "系统关键组件 (SystemComponent)".to_string());
    }

    // Windows Updates / Hotfixes / Defender
    if name_l.contains("windows defender")
        || name_l.contains("microsoft defender")
        || name_l.contains("security update for windows")
        || name_l.contains("update for microsoft windows")
        || (name_l.contains("windows") && name_l.contains("(kb"))
    {
        return (true, "system_core", "Windows 系统更新或安全组件".to_string());
    }

    // Core runtimes (Visual C++ Redistributable, .NET Runtime)
    if (name_l.contains("visual c++") && name_l.contains("redistributable"))
        || name_l.contains("microsoft .net")
        || name_l.contains("windows desktop runtime")
        || name_l.contains("asp.net core")
    {
        return (
            true,
            "system_core",
            "系统核心运行库（卸载可能导致其他软件无法启动）".to_string(),
        );
    }

    // Graphics / Audio / Chipset Drivers
    let is_driver_name = name_l.contains("driver")
        || name_l.contains("驱动")
        || name_l.contains("chipset")
        || name_l.contains("physx")
        || name_l.contains("hd audio")
        || name_l.contains("graphics")
        || name_l.contains("realtek high definition")
        || name_l.contains("intel(r) management engine");
    let is_hardware_vendor = pub_l.contains("nvidia")
        || pub_l.contains("amd")
        || pub_l.contains("advanced micro devices")
        || pub_l.contains("intel")
        || pub_l.contains("realtek")
        || name_l.starts_with("nvidia ")
        || name_l.starts_with("amd ")
        || name_l.starts_with("intel")
        || name_l.starts_with("realtek");
    if is_driver_name && is_hardware_vendor {
        return (true, "system_core", "显卡/声卡/芯片组核心硬件驱动".to_string());
    }

    (false, "user", String::new())
}

/// Extracts clean, high-signal search tokens from an app's name/publisher/bundleId,
/// automatically stripping short tokens (<4 chars) and generic stopwords.
pub fn extract_search_tokens(raw: &str) -> Vec<String> {
    let stopwords: HashSet<&str> = STOPWORDS.iter().copied().collect();
    let mut seen: HashSet<String> = HashSet::new();
    let mut tokens: Vec<String> = Vec::new();

    for piece in raw.split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-') {
        let cleaned = piece.trim_matches(|c: char| c == '-' || c == '_').to_ascii_lowercase();
        if cleaned.chars().count() < 4 {
            continue;
        }
        // Skip pure version numbers like "2024" or "1000"
        if cleaned.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        if stopwords.contains(cleaned.as_str()) {
            continue;
        }
        if seen.insert(cleaned.clone()) {
            tokens.push(cleaned);
        }
    }
    tokens
}

/// Returns true if a candidate folder/key name is a meaningful match against an exact target name
/// or filtered search token (preventing short/generic collisions).
pub fn is_valid_token_match(candidate_name: &str, token: &str) -> bool {
    let cand = candidate_name.trim().to_ascii_lowercase();
    let tok = token.trim().to_ascii_lowercase();
    if cand.chars().count() < 4 || tok.chars().count() < 4 {
        return false;
    }
    if STOPWORDS.contains(&tok.as_str()) || STOPWORDS.contains(&cand.as_str()) {
        return false;
    }
    if cand == tok {
        return true;
    }
    // Check word-boundary / separator containment (e.g., "com.foo.bar" or "Foo-Desktop")
    if cand.contains(&tok) {
        for part in cand.split(|c: char| !c.is_alphanumeric()) {
            if part == tok {
                return true;
            }
        }
    }
    false
}

/// Parses a Windows `UninstallString` into `(executable, args)`.
/// Automatically converts `MsiExec.exe /I{GUID}` into `msiexec.exe /X{GUID}` so it triggers
/// uninstallation instead of repair/modify.
pub fn parse_uninstall_command(raw: &str) -> Option<(String, Vec<String>)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Special case: MsiExec /I{GUID} -> msiexec.exe /X{GUID}
    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("msiexec") {
        let mut args = split_windows_args(trimmed);
        if args.is_empty() {
            return None;
        }
        let exe = args.remove(0);
        let fixed_args: Vec<String> = args
            .into_iter()
            .map(|arg| {
                let arg_l = arg.to_ascii_lowercase();
                if arg_l == "/i" || arg_l == "-i" {
                    "/X".to_string()
                } else if let Some(rest) = arg.strip_prefix("/I").or_else(|| arg.strip_prefix("/i")) {
                    format!("/X{}", rest)
                } else if let Some(rest) = arg.strip_prefix("-I").or_else(|| arg.strip_prefix("-i")) {
                    format!("/X{}", rest)
                } else {
                    arg
                }
            })
            .collect();
        return Some((exe, fixed_args));
    }

    // Quoted executable at start: `"C:\Program Files\Foo\unins000.exe" /SILENT`
    if let Some(after_open) = trimmed.strip_prefix('"') {
        if let Some(close_idx) = after_open.find('"') {
            let exe = after_open[..close_idx].trim().to_string();
            let tail = after_open[close_idx + 1..].trim();
            if exe.is_empty() {
                return None;
            }
            return Some((exe, split_windows_args(tail)));
        }
    }

    // Unquoted path possibly containing spaces, e.g. `C:\Program Files\Foo\uninstall.exe /S`
    for ext in [".exe", ".msi", ".bat", ".cmd"] {
        if let Some(idx) = lower.find(ext) {
            let end = idx + ext.len();
            let boundary_ok = end == trimmed.len()
                || trimmed[end..].starts_with(char::is_whitespace);
            if boundary_ok {
                let exe = trimmed[..end].trim().to_string();
                let tail = trimmed[end..].trim();
                return Some((exe, split_windows_args(tail)));
            }
        }
    }

    let mut parts = split_windows_args(trimmed);
    if parts.is_empty() {
        return None;
    }
    let exe = parts.remove(0);
    Some((exe, parts))
}

fn split_windows_args(input: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;

    for ch in input.chars() {
        match ch {
            '"' => {
                in_quotes = !in_quotes;
            }
            c if c.is_whitespace() && !in_quotes => {
                if !cur.is_empty() {
                    args.push(std::mem::take(&mut cur));
                }
            }
            c => cur.push(c),
        }
    }
    if !cur.is_empty() {
        args.push(cur);
    }
    args
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_roots_system_dirs_traversal_and_self_dir() {
        let self_dir = Some("c:/program files/tinydisk");

        // Drive roots & system roots
        assert!(validate_deletable_fs_path_with_self(Path::new(""), self_dir).is_err());
        assert!(validate_deletable_fs_path_with_self(Path::new("/"), self_dir).is_err());
        assert!(validate_deletable_fs_path_with_self(Path::new("C:\\"), self_dir).is_err());
        assert!(validate_deletable_fs_path_with_self(Path::new("C:\\Windows"), self_dir).is_err());
        assert!(
            validate_deletable_fs_path_with_self(Path::new("C:\\Windows\\System32\\cmd.exe"), self_dir)
                .is_err()
        );
        assert!(
            validate_deletable_fs_path_with_self(Path::new("C:\\Program Files"), self_dir).is_err()
        );
        assert!(
            validate_deletable_fs_path_with_self(Path::new("C:\\Program Files (x86)"), self_dir)
                .is_err()
        );
        assert!(
            validate_deletable_fs_path_with_self(Path::new("C:\\ProgramData"), self_dir).is_err()
        );
        assert!(validate_deletable_fs_path_with_self(Path::new("C:\\Users"), self_dir).is_err());
        assert!(
            validate_deletable_fs_path_with_self(Path::new("C:\\Users\\Alice"), self_dir).is_err()
        );
        assert!(
            validate_deletable_fs_path_with_self(
                Path::new("C:\\Users\\Alice\\AppData\\Roaming"),
                self_dir
            )
            .is_err()
        );

        // Traversal attacks using ".."
        assert!(
            validate_deletable_fs_path_with_self(
                Path::new("C:\\Program Files\\Foo\\..\\..\\Windows"),
                self_dir
            )
            .is_err()
        );
        assert!(
            validate_deletable_fs_path_with_self(
                Path::new("/Applications/Foo.app/../../System"),
                self_dir
            )
            .is_err()
        );

        // macOS roots & containers
        assert!(validate_deletable_fs_path_with_self(Path::new("/Applications"), self_dir).is_err());
        assert!(validate_deletable_fs_path_with_self(Path::new("/System"), self_dir).is_err());
        assert!(validate_deletable_fs_path_with_self(Path::new("/Library"), self_dir).is_err());
        assert!(validate_deletable_fs_path_with_self(Path::new("/Users/alex/Library"), self_dir).is_err());
        assert!(
            validate_deletable_fs_path_with_self(
                Path::new("/Users/alex/Library/Application Support"),
                self_dir
            )
            .is_err()
        );

        // Self-protection
        assert!(
            validate_deletable_fs_path_with_self(Path::new("C:\\Program Files\\TinyDisk"), self_dir)
                .is_err()
        );

        // Valid app subdirectories ARE allowed
        assert!(
            validate_deletable_fs_path_with_self(
                Path::new("C:\\Program Files\\SomeBloatApp"),
                self_dir
            )
            .is_ok()
        );
        assert!(
            validate_deletable_fs_path_with_self(
                Path::new("C:\\Users\\Alice\\AppData\\Roaming\\SomeBloatApp"),
                self_dir
            )
            .is_ok()
        );
        assert!(
            validate_deletable_fs_path_with_self(
                Path::new("/Applications/Slack.app"),
                self_dir
            )
            .is_ok()
        );
        assert!(
            validate_deletable_fs_path_with_self(
                Path::new("/Users/alex/Library/Application Support/Slack"),
                self_dir
            )
            .is_ok()
        );
    }

    #[test]
    fn validates_registry_paths_strictly() {
        assert!(validate_deletable_registry_path("HKLM\\SOFTWARE").is_err());
        assert!(validate_deletable_registry_path(
            "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall"
        )
        .is_err());
        assert!(validate_deletable_registry_path(
            "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"
        )
        .is_err());
        assert!(validate_deletable_registry_path(
            "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MyApp"
        )
        .is_ok());
        assert!(validate_deletable_registry_path(
            "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run::MyAppHelper"
        )
        .is_ok());
        assert!(validate_deletable_registry_path("HKCU\\Software\\MyAppVendor").is_ok());
    }

    #[test]
    fn detects_protected_system_components_and_drivers() {
        let vcpp = evaluate_protected_app(
            "Microsoft Visual C++ 2015-2022 Redistributable (x64)",
            "Microsoft Corporation",
            "",
            "",
            false,
        );
        assert!(vcpp.0);
        assert_eq!(vcpp.1, "system_core");

        let nv = evaluate_protected_app(
            "NVIDIA Graphics Driver 560.94",
            "NVIDIA Corporation",
            "C:\\Program Files\\NVIDIA Corporation",
            "",
            false,
        );
        assert!(nv.0);
        assert_eq!(nv.1, "system_core");

        let safari = evaluate_protected_app(
            "Safari",
            "Apple",
            "/System/Applications/Safari.app",
            "com.apple.Safari",
            false,
        );
        assert!(safari.0);
        assert_eq!(safari.1, "system_app");

        let win_photos = evaluate_protected_app(
            "Microsoft Photos",
            "Microsoft Corporation",
            "C:\\Program Files\\WindowsApps\\Microsoft.Windows.Photos",
            "",
            false,
        );
        assert!(win_photos.0);
        assert_eq!(win_photos.1, "system_app");

        let win_video = evaluate_protected_app(
            "电影和电视 (Movies & TV)",
            "Microsoft Corporation",
            "",
            "",
            false,
        );
        assert!(win_video.0);
        assert_eq!(win_video.1, "system_app");

        assert!(
            evaluate_protected_app("TinyDisk", "TinyDisk", "C:\\Program Files\\TinyDisk", "", false)
                .0
        );
        assert!(
            evaluate_protected_app("AnyHiddenComponent", "Vendor", "", "", true).0
        );
        let discord = evaluate_protected_app(
            "Discord",
            "Discord Inc.",
            "C:\\Users\\a\\AppData\\Local\\Discord",
            "com.hnc.Discord",
            false,
        );
        assert!(!discord.0);
        assert_eq!(discord.1, "user");
    }

    #[test]
    fn filters_short_words_and_generic_stopwords() {
        let tokens = extract_search_tokens("App Studio Pro Client Helper 2024 FooBar Inc. Ltd");
        assert_eq!(tokens, vec!["foobar".to_string()]);

        let tokens2 = extract_search_tokens("Microsoft Windows Update Tools");
        assert!(tokens2.is_empty());

        assert!(is_valid_token_match("com.foobar.desktop", "foobar"));
        assert!(!is_valid_token_match("common-helper", "helper"));
    }

    #[test]
    fn parses_msi_and_quoted_or_unquoted_uninstall_commands() {
        let (exe, args) =
            parse_uninstall_command("MsiExec.exe /I{12345678-ABCD-1234-ABCD-1234567890AB}")
                .unwrap();
        assert_eq!(exe, "MsiExec.exe");
        assert_eq!(args, vec!["/X{12345678-ABCD-1234-ABCD-1234567890AB}"]);

        let (exe2, args2) =
            parse_uninstall_command("\"C:\\Program Files\\My App\\unins000.exe\" /SILENT /NORESTART")
                .unwrap();
        assert_eq!(exe2, "C:\\Program Files\\My App\\unins000.exe");
        assert_eq!(args2, vec!["/SILENT", "/NORESTART"]);

        let (exe3, args3) =
            parse_uninstall_command("C:\\Program Files\\OldApp\\uninstall.exe /S").unwrap();
        assert_eq!(exe3, "C:\\Program Files\\OldApp\\uninstall.exe");
        assert_eq!(args3, vec!["/S"]);
    }
}
