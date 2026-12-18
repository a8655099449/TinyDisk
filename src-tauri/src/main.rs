#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use jwalk::{Parallelism, WalkDirGeneric};
use serde::Serialize;
use std::cmp::Ordering as CmpOrdering;
use std::collections::{BinaryHeap, HashMap};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::Emitter;

/// Maximum individual leaf files retained in RAM per directory (smallest evicted via Min-Heap).
const MAX_FILES_PER_DIR: usize = 48;
/// Maximum child items (subdirs + files) exported per directory in final tree.
const MAX_FINAL_CHILDREN: usize = 64;
/// Default initial export depth (6 levels = full 5-level perspective + 1 lookahead layer; deeper folders expand on-demand in <1ms from cached Arena).
const DEFAULT_MAX_TREE_DEPTH: usize = 6;
/// Depth and child count limits for 300ms live streaming snapshots (full 5 perspective layers).
const SNAPSHOT_MAX_DEPTH: usize = 5;
const SNAPSHOT_MAX_CHILDREN: usize = 40;

pub struct ScanCancelState(Mutex<Arc<AtomicBool>>);

impl Default for ScanCancelState {
    fn default() -> Self {
        Self(Mutex::new(Arc::new(AtomicBool::new(false))))
    }
}

struct CachedScanArena {
    root_path: String,
    now_secs: u64,
    arena: Vec<DirArenaNode>,
    dir_id_by_path: HashMap<PathBuf, usize>,
}

pub struct ArenaCacheState(Mutex<Option<Arc<CachedScanArena>>>);

impl Default for ArenaCacheState {
    fn default() -> Self {
        Self(Mutex::new(None))
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VolumeInfo {
    pub name: String,
    pub mount_point: String,
    pub total_bytes: u64,
    pub free_bytes: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgressPayload {
    pub files_scanned: u64,
    pub bytes_scanned: u64,
    pub current_path: String,
    pub skipped_dirs: u64,
    pub estimated_total_bytes: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DiskNode {
    pub id: String,
    pub name: String,
    pub path: String,
    pub size: u64,
    pub is_dir: bool,
    pub modified_days_ago: u64,
    pub extension: String,
    pub category: String,
    pub file_count: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<DiskNode>>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub has_more_children: bool,
}

struct MinSizeFileEntry {
    size: u64,
    modified_secs: u64,
    file_name: OsString,
}

impl PartialEq for MinSizeFileEntry {
    fn eq(&self, other: &Self) -> bool {
        self.size == other.size
    }
}

impl Eq for MinSizeFileEntry {}

impl PartialOrd for MinSizeFileEntry {
    fn partial_cmp(&self, other: &Self) -> Option<CmpOrdering> {
        Some(self.cmp(other))
    }
}

impl Ord for MinSizeFileEntry {
    fn cmp(&self, other: &Self) -> CmpOrdering {
        // Reversed comparison so BinaryHeap acts as a bounded Min-Heap (smallest size at peek)
        other.size.cmp(&self.size)
    }
}

struct DirArenaNode {
    path: Arc<Path>,
    name: String,
    parent_id: Option<usize>,
    total_size: u64,
    total_files: u64,
    child_dirs: Vec<usize>,
    top_files: BinaryHeap<MinSizeFileEntry>,
}

fn classify_ext(ext: &str) -> &'static str {
    match ext {
        "mp4" | "mov" | "mkv" | "avi" | "mp3" | "wav" | "flac" | "png" | "jpg" | "jpeg"
        | "webp" | "psd" | "blend" => "media",
        "zip" | "tar" | "gz" | "7z" | "rar" | "dmg" | "iso" | "pkg" | "msi" | "cab" | "raw"
        | "vhdx" | "vmdk" => "archive",
        "ts" | "tsx" | "js" | "rs" | "py" | "go" | "c" | "cpp" | "h" | "json" | "lock" | "wasm"
        | "rlib" | "rmeta" | "pack" => "code",
        "sys" | "dll" | "exe" | "dylib" | "so" | "app" | "log" | "cache" | "db" | "sqlite"
        | "dat" => "system",
        "pdf" | "docx" | "xlsx" | "pptx" | "md" | "txt" | "csv" => "document",
        _ => "other",
    }
}

/// Zero-heap-allocation ASCII case-insensitive matcher for fragmented dev/package/system caches.
fn is_skippable_fragment_dir(name: &str) -> bool {
    if name.is_empty() || name.len() > 32 {
        return false;
    }
    let mut buf = [0u8; 32];
    for (i, b) in name.bytes().enumerate() {
        buf[i] = b.to_ascii_lowercase();
    }
    let Ok(lower) = std::str::from_utf8(&buf[..name.len()]) else {
        return false;
    };

    let is_dev_cache = matches!(
        lower,
        "node_modules"
            | ".pnpm-store"
            | "pnpm-store"
            | ".npm"
            | ".yarn"
            | ".bun"
            | ".turbo"
            | ".next"
            | ".nuxt"
            | ".parcel-cache"
            | ".vite"
            | ".git"
            | ".cargo"
            | ".rustup"
            | ".gradle"
            | ".m2"
            | ".nuget"
            | "__pycache__"
            | ".venv"
            | "venv"
            | ".mypy_cache"
            | ".pytest_cache"
            | "pods"
    );
    if is_dev_cache {
        return true;
    }

    #[cfg(target_os = "windows")]
    {
        if matches!(
            lower,
            "winsxs" | "$recycle.bin" | "system volume information"
        ) {
            return true;
        }
    }

    false
}

#[cfg(target_os = "windows")]
fn is_reparse_dir(meta: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0000_0400;
    (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0
}

#[cfg(target_os = "windows")]
fn physical_file_size(meta: &std::fs::Metadata) -> Option<u64> {
    use std::os::windows::fs::MetadataExt;
    // Skip unpinned OneDrive / Cloud placeholders that occupy 0 local bytes and prevent cloud recall
    const FILE_ATTRIBUTE_OFFLINE: u32 = 0x0000_1000;
    const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x0004_0000;
    const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;
    let attrs = meta.file_attributes();
    if (attrs
        & (FILE_ATTRIBUTE_OFFLINE
            | FILE_ATTRIBUTE_RECALL_ON_OPEN
            | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS))
        != 0
    {
        return None;
    }
    Some(meta.len())
}

#[cfg(target_os = "macos")]
fn physical_file_size(meta: &std::fs::Metadata) -> Option<u64> {
    use std::os::unix::fs::MetadataExt;
    // Respect APFS sparse files (e.g. Docker.raw / VM disks) using actual 512-byte physical blocks
    let allocated = meta.blocks().saturating_mul(512);
    let logical = meta.len();
    if allocated > 0 && allocated < logical {
        Some(allocated)
    } else {
        Some(logical)
    }
}

#[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
fn physical_file_size(meta: &std::fs::Metadata) -> Option<u64> {
    Some(meta.len())
}

#[cfg(target_os = "windows")]
fn windows_volume_display_name(letter: char) -> String {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    extern "system" {
        fn GetVolumeInformationW(
            lp_root_path_name: *const u16,
            lp_volume_name_buffer: *mut u16,
            n_volume_name_size: u32,
            lp_volume_serial_number: *mut u32,
            lp_maximum_component_length: *mut u32,
            lp_file_system_flags: *mut u32,
            lp_file_system_name_buffer: *mut u16,
            n_file_system_name_size: u32,
        ) -> i32;

        fn GetDriveTypeW(lp_root_path_name: *const u16) -> u32;
    }

    let mount = format!("{}:\\", letter);
    let wide_root: Vec<u16> = std::ffi::OsStr::new(&mount)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let mut name_buf = [0u16; 261];
    let ok = unsafe {
        GetVolumeInformationW(
            wide_root.as_ptr(),
            name_buf.as_mut_ptr(),
            name_buf.len() as u32,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            0,
        )
    };

    if ok != 0 {
        let len = name_buf
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(name_buf.len());
        let label = String::from_utf16_lossy(&name_buf[..len]);
        let trimmed = label.trim();
        if !trimmed.is_empty() {
            return format!("{} ({}:)", trimmed, letter);
        }
    }

    let drive_type = unsafe { GetDriveTypeW(wide_root.as_ptr()) };
    let fallback_kind = match drive_type {
        2 => "可移动磁盘",
        4 => "网络驱动器",
        5 => "光驱",
        _ => "本地磁盘",
    };
    format!("{} ({}:)", fallback_kind, letter)
}

#[cfg(target_os = "windows")]
fn windows_logical_drives_mask() -> u32 {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetLogicalDrives() -> u32;
    }
    unsafe { GetLogicalDrives() }
}

#[cfg(not(target_os = "windows"))]
fn macos_root_volume_label() -> String {
    let volumes_dir = Path::new("/Volumes");
    if let Ok(entries) = std::fs::read_dir(volumes_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_symlink() {
                if let Ok(target) = std::fs::read_link(&p) {
                    if target == Path::new("/") {
                        if let Some(label) = p.file_name().and_then(|n| n.to_str()) {
                            let trimmed = label.trim();
                            if !trimmed.is_empty() {
                                return trimmed.to_string();
                            }
                        }
                    }
                }
            }
        }
    }
    "Macintosh HD".to_string()
}

fn dir_display_name(path: &Path) -> String {
    if let Some(name) = path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
    {
        return name.to_string();
    }

    #[cfg(target_os = "windows")]
    {
        let raw = path.to_string_lossy();
        let trimmed = raw.trim_end_matches(['\\', '/']);
        if trimmed.len() == 2 && trimmed.as_bytes()[1] == b':' {
            let ch = (trimmed.as_bytes()[0] as char).to_ascii_uppercase();
            if ch.is_ascii_alphabetic() {
                return windows_volume_display_name(ch);
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if path == Path::new("/") {
            return format!("{} (/)", macos_root_volume_label());
        }
    }

    path.to_string_lossy().into_owned()
}

fn is_volume_mount_root(path: &Path) -> bool {
    #[cfg(target_os = "windows")]
    {
        let raw = path.to_string_lossy();
        let trimmed = raw.trim_end_matches(['\\', '/']);
        trimmed.len() == 2 && trimmed.as_bytes()[1] == b':'
    }

    #[cfg(not(target_os = "windows"))]
    {
        if path == Path::new("/") {
            return true;
        }
        if let Some(parent) = path.parent() {
            if parent == Path::new("/Volumes") {
                return true;
            }
        }
        false
    }
}

/// Non-destructively serializes the live Directory Arena into a bounded `DiskNode` tree.
/// Safe to invoke repeatedly every 300ms for `scan-snapshot`, at scan completion, or on-demand for deep drill-down.
#[allow(clippy::too_many_arguments)]
fn build_tree_from_arena(
    arena: &[DirArenaNode],
    dir_id: usize,
    max_depth: usize,
    current_depth: usize,
    max_children: usize,
    now_secs: u64,
    seq: &mut u64,
) -> DiskNode {
    let node = &arena[dir_id];

    if current_depth >= max_depth {
        let has_more = node.child_dirs.iter().any(|&cid| arena[cid].total_size > 0)
            || !node.top_files.is_empty();
        *seq += 1;
        return DiskNode {
            id: format!("d-{}", *seq),
            name: node.name.clone(),
            path: node.path.to_string_lossy().into_owned(),
            size: node.total_size,
            is_dir: true,
            modified_days_ago: 0,
            extension: String::new(),
            category: "other".to_string(),
            file_count: node.total_files,
            children: None,
            has_more_children: has_more,
        };
    }

    let mut items: Vec<DiskNode> =
        Vec::with_capacity(node.child_dirs.len().saturating_add(node.top_files.len()));

    for &sub_id in &node.child_dirs {
        let sub_size = arena[sub_id].total_size;
        if sub_size > 0 {
            items.push(build_tree_from_arena(
                arena,
                sub_id,
                max_depth,
                current_depth + 1,
                max_children,
                now_secs,
                seq,
            ));
        }
    }

    for f in node.top_files.iter() {
        let file_path = node.path.join(&f.file_name);
        let ext = Path::new(&f.file_name)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let fname = f.file_name.to_string_lossy().into_owned();
        let days_ago = now_secs.saturating_sub(f.modified_secs) / 86_400;
        *seq += 1;
        items.push(DiskNode {
            id: format!("f-{}", *seq),
            name: fname,
            path: file_path.to_string_lossy().into_owned(),
            size: f.size,
            is_dir: false,
            modified_days_ago: days_ago,
            category: classify_ext(&ext).to_string(),
            extension: ext,
            file_count: 1,
            children: None,
            has_more_children: false,
        });
    }

    items.sort_unstable_by(|a, b| b.size.cmp(&a.size));
    if items.len() > max_children {
        items.truncate(max_children);
    }

    let dominant_cat = items
        .first()
        .map(|c| c.category.clone())
        .unwrap_or_else(|| "other".to_string());

    *seq += 1;
    DiskNode {
        id: format!("d-{}", *seq),
        name: node.name.clone(),
        path: node.path.to_string_lossy().into_owned(),
        size: node.total_size,
        is_dir: true,
        modified_days_ago: 0,
        extension: String::new(),
        category: dominant_cat,
        file_count: node.total_files,
        children: Some(items),
        has_more_children: false,
    }
}

#[tauri::command]
fn list_volumes() -> Result<Vec<VolumeInfo>, String> {
    let mut volumes = Vec::new();

    #[cfg(target_os = "windows")]
    {
        let mask = windows_logical_drives_mask();
        for idx in 0..26u32 {
            if (mask & (1 << idx)) == 0 {
                continue;
            }
            let ch = (b'A' + idx as u8) as char;
            let mount = format!("{}:\\", ch);
            let path = Path::new(&mount);
            let total = fs2::total_space(path).unwrap_or(0);
            let free = fs2::available_space(path).unwrap_or(0);
            if total > 0 {
                volumes.push(VolumeInfo {
                    name: windows_volume_display_name(ch),
                    mount_point: mount,
                    total_bytes: total,
                    free_bytes: free,
                });
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let volumes_dir = Path::new("/Volumes");
        let root_volume_name = macos_root_volume_label();

        let root = Path::new("/");
        if let Ok(total) = fs2::total_space(root) {
            let free = fs2::available_space(root).unwrap_or(0);
            volumes.push(VolumeInfo {
                name: format!("{} (/)", root_volume_name),
                mount_point: "/".to_string(),
                total_bytes: total,
                free_bytes: free,
            });
        }

        if let Some(home) = std::env::var_os("HOME") {
            let home_path = PathBuf::from(home);
            if home_path.exists() {
                let total = fs2::total_space(&home_path).unwrap_or(0);
                let free = fs2::available_space(&home_path).unwrap_or(0);
                volumes.push(VolumeInfo {
                    name: format!(
                        "个人主目录 ({})",
                        home_path
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or("~")
                    ),
                    mount_point: home_path.to_string_lossy().into_owned(),
                    total_bytes: total,
                    free_bytes: free,
                });
            }
        }

        if let Ok(entries) = std::fs::read_dir(volumes_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir() && !p.is_symlink() {
                    let label = p
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("Volume")
                        .to_string();
                    if matches!(
                        label.as_str(),
                        "Preboot"
                            | "Recovery"
                            | "VM"
                            | "Update"
                            | "com.apple.TimeMachine.localsnapshots"
                    ) {
                        continue;
                    }
                    let total = fs2::total_space(&p).unwrap_or(0);
                    let free = fs2::available_space(&p).unwrap_or(0);
                    if total > 0 {
                        volumes.push(VolumeInfo {
                            name: label,
                            mount_point: p.to_string_lossy().into_owned(),
                            total_bytes: total,
                            free_bytes: free,
                        });
                    }
                }
            }
        }
    }

    Ok(volumes)
}

#[tauri::command]
async fn pick_directory(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog().file().pick_folder(move |folder| {
        let resolved = folder
            .and_then(|f| f.into_path().ok())
            .map(|pb| pb.to_string_lossy().into_owned());
        let _ = tx.send(resolved);
    });
    tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn cancel_scan(cancel_state: tauri::State<'_, ScanCancelState>) {
    if let Ok(guard) = cancel_state.0.lock() {
        guard.store(true, Ordering::SeqCst);
    }
}

#[tauri::command]
fn get_subtree_at_path(
    arena_cache: tauri::State<'_, ArenaCacheState>,
    root_path: String,
    target_path: String,
    max_tree_depth: Option<usize>,
) -> Result<Option<DiskNode>, String> {
    let cached_opt = arena_cache
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .clone();

    let Some(cached) = cached_opt else {
        return Ok(None);
    };
    if cached.root_path != root_path {
        return Ok(None);
    }

    let target_buf = PathBuf::from(&target_path);
    let Some(&dir_id) = cached.dir_id_by_path.get(&target_buf) else {
        return Ok(None);
    };

    let depth_limit = max_tree_depth.unwrap_or(DEFAULT_MAX_TREE_DEPTH).clamp(1, 16);
    let mut seq: u64 = 10_000_000 + (dir_id as u64).saturating_mul(1000);
    Ok(Some(build_tree_from_arena(
        &cached.arena,
        dir_id,
        depth_limit,
        0,
        MAX_FINAL_CHILDREN,
        cached.now_secs,
        &mut seq,
    )))
}

#[tauri::command]
async fn scan_directory(
    window: tauri::Window,
    cancel_state: tauri::State<'_, ScanCancelState>,
    arena_cache: tauri::State<'_, ArenaCacheState>,
    target_path: String,
    max_tree_depth: Option<usize>,
    skip_dev_caches: Option<bool>,
) -> Result<DiskNode, String> {
    let cancel_flag = {
        let fresh = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = cancel_state.0.lock() {
            // Cancel any in-flight scan automatically before starting the new one
            guard.store(true, Ordering::SeqCst);
            *guard = fresh.clone();
        }
        fresh
    };

    let target_path_for_cache = target_path.clone();
    let (result_tree, cached_arena) = tauri::async_runtime::spawn_blocking(move || {
        let root_path = PathBuf::from(&target_path);
        if !root_path.exists() {
            return Err(format!("路径不存在或无访问权限: {}", target_path));
        }
        if !root_path.is_dir() {
            return Err(format!("所选路径不是有效目录: {}", target_path));
        }

        let estimated_total_bytes = if is_volume_mount_root(&root_path) {
            let total = fs2::total_space(&root_path).unwrap_or(0);
            let free = fs2::available_space(&root_path).unwrap_or(0);
            total.saturating_sub(free)
        } else {
            0
        };

        let export_depth = max_tree_depth.unwrap_or(DEFAULT_MAX_TREE_DEPTH);
        let skip_caches = skip_dev_caches.unwrap_or(true);
        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let _ = window.emit(
            "scan-progress",
            ScanProgressPayload {
                files_scanned: 0,
                bytes_scanned: 0,
                current_path: root_path.to_string_lossy().into_owned(),
                skipped_dirs: 0,
                estimated_total_bytes,
            },
        );

        let logical_cpus = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(8);
        let io_threads = (logical_cpus * 2).clamp(8, 32);

        let root_arc: Arc<Path> = Arc::from(root_path.as_path());
        let mut arena: Vec<DirArenaNode> = Vec::with_capacity(16_384);
        arena.push(DirArenaNode {
            path: root_arc.clone(),
            name: dir_display_name(&root_path),
            parent_id: None,
            total_size: 0,
            total_files: 0,
            child_dirs: Vec::new(),
            top_files: BinaryHeap::new(),
        });

        let mut dir_id_by_path: HashMap<Arc<Path>, usize> = HashMap::with_capacity(16_384);
        dir_id_by_path.insert(root_arc.clone(), 0);

        // Hot-cache the active directory Arc<Path> -> dir_id so consecutive files skip HashMap hashing
        let mut cached_parent_arc: Arc<Path> = root_arc;
        let mut cached_parent_id: usize = 0;

        let skipped_dirs_counter = Arc::new(AtomicU64::new(0));
        let skipped_for_workers = skipped_dirs_counter.clone();
        let cancel_for_workers = cancel_flag.clone();
        let root_for_filter = root_path.clone();

        let walker = WalkDirGeneric::<((), Option<(u64, u64)>)>::new(&root_path)
            .skip_hidden(false)
            .follow_links(false)
            .parallelism(Parallelism::RayonNewPool(io_threads))
            .process_read_dir(move |_depth, dir_path, _state, children| {
                if cancel_for_workers.load(Ordering::Relaxed) {
                    children.clear();
                    return;
                }

                #[cfg(target_os = "macos")]
                let is_root_scan = root_for_filter == Path::new("/");
                #[cfg(not(target_os = "macos"))]
                let _ = (&root_for_filter, dir_path);

                children.retain_mut(|entry_res| {
                    let Ok(entry) = entry_res else { return false };
                    if entry.depth == 0 {
                        return true;
                    }
                    let ft = entry.file_type;
                    if ft.is_symlink() {
                        return false;
                    }

                    #[cfg(target_os = "macos")]
                    {
                        if dir_path == Path::new("/") {
                            let name = entry.file_name.to_str().unwrap_or("");
                            if name == "dev"
                                || name == "net"
                                || (is_root_scan && name == "Volumes")
                            {
                                entry.read_children_path = None;
                                return false;
                            }
                        } else if dir_path == Path::new("/System/Volumes") {
                            let name = entry.file_name.to_str().unwrap_or("");
                            // Skip APFS firmlink mirrors & virtual system partitions to avoid double-counting
                            if matches!(name, "Data" | "VM" | "Preboot" | "Update") {
                                entry.read_children_path = None;
                                return false;
                            }
                        }
                    }

                    if ft.is_dir() {
                        if skip_caches {
                            if let Some(dir_name) = entry.file_name.to_str() {
                                if is_skippable_fragment_dir(dir_name) {
                                    entry.read_children_path = None;
                                    skipped_for_workers.fetch_add(1, Ordering::Relaxed);
                                    return false;
                                }
                            }
                        }

                        #[cfg(target_os = "windows")]
                        {
                            if let Ok(meta) = entry.metadata() {
                                if is_reparse_dir(&meta) {
                                    entry.read_children_path = None;
                                    return false;
                                }
                            }
                        }
                        return true;
                    }

                    if ft.is_file() {
                        let Ok(meta) = entry.metadata() else {
                            return false;
                        };
                        let Some(size) = physical_file_size(&meta) else {
                            return false;
                        };
                        let mod_secs = meta
                            .modified()
                            .ok()
                            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                            .map(|d| d.as_secs())
                            .unwrap_or(now_secs);
                        entry.client_state = Some((size, mod_secs));
                        return true;
                    }

                    false
                });
            });

        let mut scanned_files: u64 = 0;
        let mut scanned_bytes: u64 = 0;
        let mut first_snapshot_sent = false;
        let mut last_progress = Instant::now();
        let mut last_snapshot = Instant::now();

        for entry_res in walker {
            if cancel_flag.load(Ordering::Relaxed) {
                return Err("SCAN_CANCELLED".to_string());
            }

            let Ok(entry) = entry_res else { continue };
            if entry.depth == 0 {
                continue;
            }

            // Resolve parent directory ID in O(1) pointer check (or single HashMap lookup on directory switch)
            let parent_id = if Arc::ptr_eq(&entry.parent_path, &cached_parent_arc) {
                cached_parent_id
            } else if let Some(&pid) = dir_id_by_path.get(entry.parent_path.as_ref()) {
                cached_parent_arc = entry.parent_path.clone();
                cached_parent_id = pid;
                pid
            } else {
                0
            };

            let ft = entry.file_type;
            if ft.is_dir() {
                if let Some(dir_arc) = entry.read_children_path {
                    let new_id = arena.len();
                    let name = entry.file_name.to_string_lossy().into_owned();
                    arena.push(DirArenaNode {
                        path: dir_arc.clone(),
                        name,
                        parent_id: Some(parent_id),
                        total_size: 0,
                        total_files: 0,
                        child_dirs: Vec::new(),
                        top_files: BinaryHeap::new(),
                    });
                    arena[parent_id].child_dirs.push(new_id);
                    dir_id_by_path.insert(dir_arc, new_id);
                }
                continue;
            }

            if ft.is_file() {
                let Some((len, mod_secs)) = entry.client_state else {
                    continue;
                };
                scanned_files = scanned_files.saturating_add(1);
                scanned_bytes = scanned_bytes.saturating_add(len);

                // Propagate size & file_count up integer Arena parent_id indices in L1 cache (zero allocations)
                let mut cursor = Some(parent_id);
                while let Some(id) = cursor {
                    let dnode = &mut arena[id];
                    dnode.total_size = dnode.total_size.saturating_add(len);
                    dnode.total_files = dnode.total_files.saturating_add(1);
                    cursor = dnode.parent_id;
                }

                // Retain Top-48 largest files per directory at ALL depths so drilling into deep folders always shows complete files
                {
                    let heap = &mut arena[parent_id].top_files;
                    if heap.len() < MAX_FILES_PER_DIR {
                        heap.push(MinSizeFileEntry {
                            size: len,
                            modified_secs: mod_secs,
                            file_name: entry.file_name,
                        });
                    } else if let Some(smallest) = heap.peek() {
                        if len > smallest.size {
                            heap.pop();
                            heap.push(MinSizeFileEntry {
                                size: len,
                                modified_secs: mod_secs,
                                file_name: entry.file_name,
                            });
                        }
                    }
                }

                // Throttled 120ms progress telemetry for smooth real-time progress bar
                if (scanned_files & 0x0F) == 0 && last_progress.elapsed().as_millis() >= 120 {
                    last_progress = Instant::now();
                    let _ = window.emit(
                        "scan-progress",
                        ScanProgressPayload {
                            files_scanned: scanned_files,
                            bytes_scanned: scanned_bytes,
                            current_path: entry.parent_path.to_string_lossy().into_owned(),
                            skipped_dirs: skipped_dirs_counter.load(Ordering::Relaxed),
                            estimated_total_bytes,
                        },
                    );
                }

                // First-frame trigger at 160 files, then smooth 300ms streaming treemap snapshots (full 5 perspective levels)
                let trigger_first = !first_snapshot_sent && scanned_files >= 160;
                let trigger_periodic =
                    (scanned_files & 0x7F) == 0 && last_snapshot.elapsed().as_millis() >= 300;
                if trigger_first || trigger_periodic {
                    first_snapshot_sent = true;
                    last_snapshot = Instant::now();
                    let mut snap_seq: u64 = 1;
                    let snapshot = build_tree_from_arena(
                        &arena,
                        0,
                        SNAPSHOT_MAX_DEPTH,
                        0,
                        SNAPSHOT_MAX_CHILDREN,
                        now_secs,
                        &mut snap_seq,
                    );
                    let _ = window.emit("scan-snapshot", &snapshot);
                }
            }
        }

        let _ = window.emit(
            "scan-progress",
            ScanProgressPayload {
                files_scanned: scanned_files,
                bytes_scanned: scanned_bytes,
                current_path: root_path.to_string_lossy().into_owned(),
                skipped_dirs: skipped_dirs_counter.load(Ordering::Relaxed),
                estimated_total_bytes,
            },
        );

        let mut final_seq: u64 = 1;
        let final_tree = build_tree_from_arena(
            &arena,
            0,
            export_depth,
            0,
            MAX_FINAL_CHILDREN,
            now_secs,
            &mut final_seq,
        );

        let path_index: HashMap<PathBuf, usize> = dir_id_by_path
            .into_iter()
            .map(|(arc_p, id)| (arc_p.to_path_buf(), id))
            .collect();

        Ok((
            final_tree,
            CachedScanArena {
                root_path: target_path_for_cache,
                now_secs,
                arena,
                dir_id_by_path: path_index,
            },
        ))
    })
    .await
    .map_err(|e| e.to_string())??;

    if let Ok(mut guard) = arena_cache.0.lock() {
        *guard = Some(Arc::new(cached_arena));
    }

    Ok(result_tree)
}

#[tauri::command]
fn open_item(target_path: String) -> Result<(), String> {
    let trimmed = target_path.trim();
    if trimmed.is_empty() {
        return Err("路径为空，无法打开".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: *mut std::ffi::c_void,
                lp_operation: *const u16,
                lp_file: *const u16,
                lp_parameters: *const u16,
                lp_directory: *const u16,
                n_show_cmd: i32,
            ) -> isize;
        }

        let clean = trimmed
            .strip_prefix(r"\\?\")
            .unwrap_or(trimmed)
            .replace('/', "\\");
        let verb: Vec<u16> = std::ffi::OsStr::new("open")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let file: Vec<u16> = std::ffi::OsStr::new(&clean)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let code = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1, // SW_SHOWNORMAL
            )
        };
        if code <= 32 {
            return Err(format!("系统无法打开该路径 (错误码 {})", code));
        }
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
fn reveal_in_folder(target_path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let clean = target_path
            .strip_prefix(r"\\?\")
            .unwrap_or(&target_path)
            .replace('/', "\\");
        Command::new("explorer")
            .arg(format!("/select,{}", clean))
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-R", &target_path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let dir = Path::new(&target_path)
            .parent()
            .unwrap_or_else(|| Path::new(&target_path));
        Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
fn move_to_trash(target_path: String) -> Result<(), String> {
    trash::delete(&target_path).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .manage(ScanCancelState::default())
        .manage(ArenaCacheState::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            list_volumes,
            pick_directory,
            cancel_scan,
            scan_directory,
            get_subtree_at_path,
            open_item,
            reveal_in_folder,
            move_to_trash
        ])
        .run(tauri::generate_context!())
        .expect("error while running TinyDisk application");
}
