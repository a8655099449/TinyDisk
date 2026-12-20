#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod uninstaller;

use jwalk::{Parallelism, WalkDirGeneric};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering as CmpOrdering;
use std::collections::{BinaryHeap, HashMap, HashSet};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::Emitter;

/// Maximum individual leaf files retained in RAM per directory (smallest evicted via Min-Heap).
const MAX_FILES_PER_DIR: usize = 48;
/// Maximum global largest files tracked across ALL directory depths in the Arena.
const MAX_GLOBAL_TOP_FILES: usize = 500;
/// Maximum child items (subdirs + files) exported per directory in final tree.
const MAX_FINAL_CHILDREN: usize = 64;
/// Default initial export depth (6 levels = full 5-level perspective + 1 lookahead layer; deeper folders expand on-demand in <1ms from cached Arena).
const DEFAULT_MAX_TREE_DEPTH: usize = 6;
/// Depth and child count limits for 300ms live streaming snapshots (full 5 perspective layers).
const SNAPSHOT_MAX_DEPTH: usize = 5;
const SNAPSHOT_MAX_CHILDREN: usize = 40;
/// Maximum skipped cache directory paths retained for dev cache cleanup inspection.
const MAX_SKIPPED_CACHE_PATHS: usize = 400;

/// Maximum number of recently scanned drives retained simultaneously in RAM Arena LRU cache.
const MAX_CACHED_ARENAS: usize = 3;

pub struct ScanCancelState(Mutex<Arc<AtomicBool>>);

impl Default for ScanCancelState {
    fn default() -> Self {
        Self(Mutex::new(Arc::new(AtomicBool::new(false))))
    }
}

pub struct DupCancelState(Mutex<Arc<AtomicBool>>);

impl Default for DupCancelState {
    fn default() -> Self {
        Self(Mutex::new(Arc::new(AtomicBool::new(false))))
    }
}

#[derive(Clone)]
struct GlobalFileRecord {
    size: u64,
    modified_secs: u64,
    path: PathBuf,
    file_name: String,
}

impl PartialEq for GlobalFileRecord {
    fn eq(&self, other: &Self) -> bool {
        self.size == other.size && self.path == other.path
    }
}

impl Eq for GlobalFileRecord {}

impl PartialOrd for GlobalFileRecord {
    fn partial_cmp(&self, other: &Self) -> Option<CmpOrdering> {
        Some(self.cmp(other))
    }
}

impl Ord for GlobalFileRecord {
    fn cmp(&self, other: &Self) -> CmpOrdering {
        // Reversed ordering so BinaryHeap behaves as a bounded Min-Heap
        other.size.cmp(&self.size)
    }
}

#[derive(Clone)]
struct ExtStatAcc {
    file_count: u64,
    total_bytes: u64,
    largest_file: GlobalFileRecord,
}

struct CachedScanArena {
    root_path: String,
    now_secs: u64,
    arena: Vec<DirArenaNode>,
    dir_id_by_path: HashMap<PathBuf, usize>,
    global_top_files: Vec<GlobalFileRecord>,
    skipped_cache_paths: Vec<PathBuf>,
    ext_stats: HashMap<String, ExtStatAcc>,
}

/// Bounded multi-drive LRU cache so switching between recently scanned volumes keeps <1ms drill-down.
pub struct ArenaCacheState(Mutex<Vec<CachedScanArena>>);

impl Default for ArenaCacheState {
    fn default() -> Self {
        Self(Mutex::new(Vec::new()))
    }
}

fn normalize_root_key(path: &str) -> String {
    let norm = path.replace('\\', "/");
    let trimmed = norm.trim_end_matches('/');
    if trimmed.is_empty() {
        "/".to_string()
    } else {
        trimmed.to_ascii_lowercase()
    }
}

fn find_arena_index(arenas: &[CachedScanArena], root_path: &str) -> Option<usize> {
    let key = normalize_root_key(root_path);
    arenas
        .iter()
        .position(|a| normalize_root_key(&a.root_path) == key)
}

fn upsert_arena_lru(arenas: &mut Vec<CachedScanArena>, entry: CachedScanArena) {
    if let Some(idx) = find_arena_index(arenas, &entry.root_path) {
        arenas.remove(idx);
    }
    arenas.push(entry);
    while arenas.len() > MAX_CACHED_ARENAS {
        arenas.remove(0);
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VolumeInfo {
    pub name: String,
    pub mount_point: String,
    pub total_bytes: u64,
    pub free_bytes: u64,
    pub exclude_from_total: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgressPayload {
    pub files_scanned: u64,
    pub bytes_scanned: u64,
    pub current_path: String,
    pub skipped_dirs: u64,
    pub permission_denied_dirs: u64,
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

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DevCacheItem {
    pub id: String,
    pub name: String,
    pub path: String,
    pub parent_project: String,
    pub size: u64,
    pub file_count: u64,
    pub cache_kind: String,
    pub safety_tier: String,
    pub group_kind: String,
    pub description: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateFileEntry {
    pub id: String,
    pub name: String,
    pub path: String,
    pub size: u64,
    pub modified_days_ago: u64,
    pub extension: String,
    pub category: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub id: String,
    pub hash: String,
    pub file_size: u64,
    pub reclaimable_bytes: u64,
    pub files: Vec<DuplicateFileEntry>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EmptyDirItem {
    pub id: String,
    pub name: String,
    pub path: String,
    pub parent_path: String,
    pub is_broken_symlink: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveResult {
    pub archive_path: String,
    pub archive_bytes: u64,
    pub original_bytes: u64,
    pub saved_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub archive_node: Option<DiskNode>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionSummaryItem {
    pub extension: String,
    pub label: String,
    pub category: String,
    pub file_count: u64,
    pub total_bytes: u64,
    pub percent_of_view: f64,
    pub largest_file: DiskNode,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SerializedFilterRule {
    pub negate: bool,
    pub kind: String,
    pub op: Option<String>,
    pub threshold: Option<f64>,
    pub glob: Option<String>,
    pub text: Option<String>,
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
    deleted: bool,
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

fn classify_dev_cache_kind(lower_name: &str) -> &'static str {
    match lower_name {
        "node_modules" | ".pnpm-store" | "pnpm-store" | ".npm" | ".yarn" | ".bun" => "Node / JS",
        ".next" | ".nuxt" | ".turbo" | ".vite" | ".parcel-cache" | "dist" => "前端构建",
        ".cargo" | ".rustup" | "target" => "Rust / Cargo",
        ".gradle" | ".m2" | ".nuget" => "JVM / .NET",
        "__pycache__" | ".venv" | "venv" | ".mypy_cache" | ".pytest_cache" => "Python",
        "pods" | "deriveddata" => "Apple / Xcode",
        ".git" => "Git 仓库",
        _ => "开发缓存",
    }
}

/// Zero-heap-allocation ASCII case-insensitive matcher for default fragmented dev/package/system caches.
fn is_default_skippable_fragment_dir(name: &str) -> bool {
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

fn is_skippable_dir(name: &str, custom_skip_set: Option<&HashSet<String>>) -> bool {
    if let Some(set) = custom_skip_set {
        let lower = name.to_ascii_lowercase();
        if set.contains(&lower) {
            return true;
        }
        #[cfg(target_os = "windows")]
        {
            if matches!(
                lower.as_str(),
                "winsxs" | "$recycle.bin" | "system volume information"
            ) {
                return true;
            }
        }
        return false;
    }
    is_default_skippable_fragment_dir(name)
}

fn is_cleanable_space_blackhole_name(lower: &str) -> bool {
    matches!(
        lower,
        "com.docker.docker"
            | "com.tencent.xinwechat"
            | "wechat files"
            | "ios devicesupport"
            | "coresimulator"
            | "softwaredistribution"
            | "dxcache"
            | "glcache"
            | "caches"
            | "temp"
            | "deriveddata"
    )
}

fn is_cleanable_dev_cache_name(name: &str, custom_skip_set: Option<&HashSet<String>>) -> bool {
    let lower = name.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        ".git" | "winsxs" | "$recycle.bin" | "system volume information"
    ) {
        return false;
    }
    if is_cleanable_space_blackhole_name(&lower) {
        return true;
    }
    if let Some(set) = custom_skip_set {
        return set.contains(&lower);
    }
    matches!(
        lower.as_str(),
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
            | ".cargo"
            | ".gradle"
            | ".m2"
            | ".nuget"
            | "__pycache__"
            | ".venv"
            | "venv"
            | ".mypy_cache"
            | ".pytest_cache"
            | "pods"
            | "target"
    )
}

fn well_known_platform_blackhole_paths(root_path: &Path) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    let root_norm = normalize_root_key(&root_path.to_string_lossy());

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME") {
            let h = PathBuf::from(home);
            candidates.push(h.join("Library/Developer/Xcode/DerivedData"));
            candidates.push(h.join("Library/Developer/Xcode/iOS DeviceSupport"));
            candidates.push(h.join("Library/Developer/CoreSimulator"));
            candidates.push(h.join("Library/Containers/com.docker.docker"));
            candidates.push(h.join("Library/Containers/com.tencent.xinWeChat"));
            candidates.push(h.join("Library/Caches"));
        }
    }

    #[cfg(target_os = "windows")]
    {
        candidates.push(PathBuf::from(r"C:\Windows\SoftwareDistribution\Download"));
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let l = PathBuf::from(local);
            candidates.push(l.join("Temp"));
            candidates.push(l.join(r"NVIDIA\DXCache"));
            candidates.push(l.join(r"Docker\wsl"));
        }
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            let p = PathBuf::from(profile);
            candidates.push(p.join(r"Documents\WeChat Files"));
        }
    }

    candidates
        .into_iter()
        .filter(|p| {
            if !p.exists() || !p.is_dir() {
                return false;
            }
            let norm = normalize_root_key(&p.to_string_lossy());
            root_norm == "/"
                || norm == root_norm
                || norm.starts_with(&format!("{}/", root_norm))
        })
        .collect()
}

/// Hard safety guard blocking trash operations on volume roots and critical OS system directories.
fn is_protected_system_path(target: &Path) -> bool {
    let raw = target.to_string_lossy();
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return true;
    }

    let normalized = trimmed
        .strip_prefix(r"\\?\")
        .unwrap_or(trimmed)
        .replace('\\', "/");
    let no_trailing = normalized.trim_end_matches('/');

    // Root "/" or Windows drive root "C:"
    if no_trailing.is_empty() {
        return true;
    }
    if no_trailing.len() == 2 && no_trailing.as_bytes()[1] == b':' {
        return true;
    }

    let lower = no_trailing.to_ascii_lowercase();

    #[cfg(target_os = "windows")]
    {
        if lower.len() >= 2 && lower.as_bytes()[1] == b':' {
            let sub = &lower[2..];
            if matches!(
                sub,
                ""
                    | "/windows"
                    | "/windows/system32"
                    | "/program files"
                    | "/program files (x86)"
                    | "/programdata"
                    | "/users"
                    | "/$recycle.bin"
                    | "/system volume information"
            ) {
                return true;
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if matches!(
            lower.as_str(),
            "/system"
                | "/library"
                | "/applications"
                | "/users"
                | "/usr"
                | "/bin"
                | "/sbin"
                | "/etc"
                | "/var"
                | "/private"
                | "/dev"
                | "/volumes"
                | "/home"
                | "/root"
                | "/boot"
                | "/proc"
                | "/sys"
        ) {
            return true;
        }
        if let Some(home) = std::env::var_os("HOME") {
            let home_norm = home
                .to_string_lossy()
                .replace('\\', "/")
                .trim_end_matches('/')
                .to_ascii_lowercase();
            if lower == home_norm {
                return true;
            }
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
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let allocated = meta.blocks().saturating_mul(512);
        let logical = meta.len();
        if allocated > 0 && allocated < logical {
            return Some(allocated);
        }
    }
    Some(meta.len())
}

/// Compact pure-Rust SHA-256 (zero external crate bloat) for Stage-3 duplicate file verification.
struct MiniSha256 {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_bits: u64,
}

impl MiniSha256 {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
                0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_bits: 0,
        }
    }

    fn compress(&mut self, block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = self.state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(Self::K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        let delta = [a, b, c, d, e, f, g, h];
        for i in 0..8 {
            self.state[i] = self.state[i].wrapping_add(delta[i]);
        }
    }

    fn update(&mut self, mut data: &[u8]) {
        self.total_bits = self.total_bits.wrapping_add((data.len() as u64).wrapping_mul(8));
        if self.buf_len > 0 {
            let need = 64 - self.buf_len;
            let take = need.min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                self.compress(&block);
                self.buf_len = 0;
            }
        }
        while data.len() >= 64 {
            let mut block = [0u8; 64];
            block.copy_from_slice(&data[..64]);
            self.compress(&block);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buf[..data.len()].copy_from_slice(data);
            self.buf_len = data.len();
        }
    }

    fn finalize_hex(mut self) -> String {
        let bits = self.total_bits;
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            for b in &mut self.buf[self.buf_len..64] {
                *b = 0;
            }
            let block = self.buf;
            self.compress(&block);
            self.buf = [0u8; 64];
            self.buf_len = 0;
        } else {
            for b in &mut self.buf[self.buf_len..56] {
                *b = 0;
            }
        }
        self.buf[56..64].copy_from_slice(&bits.to_be_bytes());
        let block = self.buf;
        self.compress(&block);

        let mut out = String::with_capacity(64);
        for word in self.state {
            use std::fmt::Write;
            let _ = write!(&mut out, "{:08x}", word);
        }
        out
    }
}

fn quick_fingerprint_file(path: &Path, size: u64) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = std::fs::File::open(path).ok()?;
    let mut hasher = MiniSha256::new();
    let mut chunk = [0u8; 4096];
    let n1 = f.read(&mut chunk).ok()?;
    hasher.update(&chunk[..n1]);
    if size > 4096 {
        let seek_pos = size.saturating_sub(4096);
        if f.seek(SeekFrom::Start(seek_pos)).is_ok() {
            if let Ok(n2) = f.read(&mut chunk) {
                hasher.update(&chunk[..n2]);
            }
        }
    }
    Some(hasher.finalize_hex())
}

fn full_sha256_file(path: &Path) -> Option<String> {
    use std::io::Read;
    let mut f = std::fs::File::open(path).ok()?;
    let mut hasher = MiniSha256::new();
    let mut buf = vec![0u8; 65_536];
    loop {
        let n = f.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Some(hasher.finalize_hex())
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

fn glob_match_ci(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.to_lowercase().chars().collect();
    let s: Vec<char> = text.to_lowercase().chars().collect();
    let (mut pi, mut si) = (0usize, 0usize);
    let mut star_idx: Option<usize> = None;
    let mut match_idx: usize = 0;

    while si < s.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == s[si]) {
            pi += 1;
            si += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_idx = Some(pi);
            match_idx = si;
            pi += 1;
        } else if let Some(star) = star_idx {
            pi = star + 1;
            match_idx += 1;
            si = match_idx;
        } else {
            return false;
        }
    }

    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }

    pi == p.len()
}

fn compare_f64_op(value: f64, op: &str, threshold: f64) -> bool {
    match op {
        ">" => value > threshold,
        ">=" => value >= threshold,
        "<" => value < threshold,
        "<=" => value <= threshold,
        _ => false,
    }
}

fn eval_single_filter_rule(node: &DiskNode, rule: &SerializedFilterRule) -> bool {
    let matched = match rule.kind.as_str() {
        "size" => {
            if let (Some(op), Some(th)) = (rule.op.as_deref(), rule.threshold) {
                compare_f64_op(node.size as f64, op, th)
            } else {
                false
            }
        }
        "age" => {
            if let (Some(op), Some(th)) = (rule.op.as_deref(), rule.threshold) {
                compare_f64_op(node.modified_days_ago as f64, op, th)
            } else {
                false
            }
        }
        "glob" => rule
            .glob
            .as_deref()
            .map(|g| glob_match_ci(g, &node.name))
            .unwrap_or(false),
        "text" => rule
            .text
            .as_deref()
            .map(|t| {
                let low = t.to_lowercase();
                node.name.to_lowercase().contains(&low)
                    || node.path.to_lowercase().contains(&low)
                    || node.category.to_lowercase() == low
            })
            .unwrap_or(false),
        _ => false,
    };
    if rule.negate {
        !matched
    } else {
        matched
    }
}

fn matches_serialized_filter_rules(node: &DiskNode, rules: &[SerializedFilterRule]) -> bool {
    if rules.is_empty() {
        return true;
    }

    let mut has_positive_pattern = false;
    let mut any_positive_matched = false;

    for rule in rules {
        if !rule.negate && (rule.kind == "glob" || rule.kind == "text") {
            has_positive_pattern = true;
            if !any_positive_matched && eval_single_filter_rule(node, rule) {
                any_positive_matched = true;
            }
        } else if !eval_single_filter_rule(node, rule) {
            return false;
        }
    }

    if has_positive_pattern && !any_positive_matched {
        return false;
    }
    true
}

fn make_file_disk_node(
    id: String,
    file_name: String,
    file_path: &Path,
    size: u64,
    modified_secs: u64,
    now_secs: u64,
) -> DiskNode {
    let ext = Path::new(&file_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let days_ago = now_secs.saturating_sub(modified_secs) / 86_400;
    DiskNode {
        id,
        name: file_name,
        path: file_path.to_string_lossy().into_owned(),
        size,
        is_dir: false,
        modified_days_ago: days_ago,
        category: classify_ext(&ext).to_string(),
        extension: ext,
        file_count: 1,
        children: None,
        has_more_children: false,
    }
}

/// Synchronously prunes a trashed file or directory from the cached Arena so drilling
/// back into ancestor directories never resurrects deleted items.
fn prune_path_from_arena(cached: &mut CachedScanArena, target_path: &Path) {
    let target_str = target_path.to_string_lossy();
    let target_norm = target_str.replace('\\', "/");
    let target_prefix = format!("{}/", target_norm.trim_end_matches('/'));

    // Remove matching records from global_top_files & skipped_cache_paths
    cached.global_top_files.retain(|rec| {
        let p = rec.path.to_string_lossy().replace('\\', "/");
        p != target_norm && !p.starts_with(&target_prefix)
    });
    cached.skipped_cache_paths.retain(|p| {
        let s = p.to_string_lossy().replace('\\', "/");
        s != target_norm && !s.starts_with(&target_prefix)
    });

    // Case 1: target is a directory present in dir_id_by_path
    if let Some(&dir_id) = cached.dir_id_by_path.get(target_path) {
        let removed_size = cached.arena[dir_id].total_size;
        let removed_files = cached.arena[dir_id].total_files;
        let parent_opt = cached.arena[dir_id].parent_id;

        // Mark subtree deleted
        let mut stack = vec![dir_id];
        while let Some(id) = stack.pop() {
            if cached.arena[id].deleted {
                continue;
            }
            cached.arena[id].deleted = true;
            cached.arena[id].total_size = 0;
            cached.arena[id].total_files = 0;
            cached.arena[id].top_files.clear();
            let children = std::mem::take(&mut cached.arena[id].child_dirs);
            stack.extend(children);
        }

        if let Some(pid) = parent_opt {
            cached.arena[pid].child_dirs.retain(|&cid| cid != dir_id);
            let mut cursor = Some(pid);
            while let Some(id) = cursor {
                let dnode = &mut cached.arena[id];
                dnode.total_size = dnode.total_size.saturating_sub(removed_size);
                dnode.total_files = dnode.total_files.saturating_sub(removed_files);
                cursor = dnode.parent_id;
            }
        }
        return;
    }

    // Case 2: target is a leaf file inside a cached parent directory
    let Some(parent_path) = target_path.parent() else {
        return;
    };
    let Some(file_name) = target_path.file_name() else {
        return;
    };
    let Some(&parent_id) = cached.dir_id_by_path.get(parent_path) else {
        return;
    };

    let mut removed_size: u64 = 0;
    let mut found_file = false;
    let old_heap = std::mem::take(&mut cached.arena[parent_id].top_files);
    let mut new_heap = BinaryHeap::with_capacity(old_heap.len());
    for entry in old_heap.into_iter() {
        if !found_file && entry.file_name == file_name {
            removed_size = entry.size;
            found_file = true;
        } else {
            new_heap.push(entry);
        }
    }
    cached.arena[parent_id].top_files = new_heap;

    if found_file {
        let mut cursor = Some(parent_id);
        while let Some(id) = cursor {
            let dnode = &mut cached.arena[id];
            dnode.total_size = dnode.total_size.saturating_sub(removed_size);
            dnode.total_files = dnode.total_files.saturating_sub(1);
            cursor = dnode.parent_id;
        }
    }
}

/// Non-destructively serializes the live Directory Arena into a bounded `DiskNode` tree.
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
        let has_more = node
            .child_dirs
            .iter()
            .any(|&cid| !arena[cid].deleted && arena[cid].total_size > 0)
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
        let sub = &arena[sub_id];
        if !sub.deleted && sub.total_size > 0 {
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
        let fname = f.file_name.to_string_lossy().into_owned();
        *seq += 1;
        items.push(make_file_disk_node(
            format!("f-{}", *seq),
            fname,
            &file_path,
            f.size,
            f.modified_secs,
            now_secs,
        ));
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
                    exclude_from_total: false,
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
                exclude_from_total: false,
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
                    // Same physical backing partition as "/" — exclude from aggregate total capacity
                    exclude_from_total: true,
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
                            exclude_from_total: false,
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
fn cancel_duplicate_scan(dup_cancel: tauri::State<'_, DupCancelState>) {
    if let Ok(guard) = dup_cancel.0.lock() {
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
    let guard = arena_cache.0.lock().map_err(|e| e.to_string())?;
    let Some(idx) = find_arena_index(&guard, &root_path) else {
        return Ok(None);
    };
    let cached = &guard[idx];

    let target_buf = PathBuf::from(&target_path);
    let Some(&dir_id) = cached.dir_id_by_path.get(&target_buf) else {
        return Ok(None);
    };
    if cached.arena[dir_id].deleted {
        return Ok(None);
    }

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
fn get_largest_files(
    arena_cache: tauri::State<'_, ArenaCacheState>,
    root_path: String,
    scope_path: String,
    limit: Option<usize>,
) -> Result<Option<Vec<DiskNode>>, String> {
    let guard = arena_cache.0.lock().map_err(|e| e.to_string())?;
    let Some(idx) = find_arena_index(&guard, &root_path) else {
        return Ok(None);
    };
    let cached = &guard[idx];

    let max_items = limit.unwrap_or(MAX_GLOBAL_TOP_FILES).clamp(1, 1000);
    let scope_norm = scope_path.replace('\\', "/");
    let root_norm = root_path.replace('\\', "/");

    if scope_norm == root_norm {
        let mut out = Vec::with_capacity(max_items.min(cached.global_top_files.len()));
        for (idx, rec) in cached.global_top_files.iter().take(max_items).enumerate() {
            out.push(make_file_disk_node(
                format!("gf-{}", idx + 1),
                rec.file_name.clone(),
                &rec.path,
                rec.size,
                rec.modified_secs,
                cached.now_secs,
            ));
        }
        return Ok(Some(out));
    }

    let scope_buf = PathBuf::from(&scope_path);
    let Some(&start_id) = cached.dir_id_by_path.get(&scope_buf) else {
        return Ok(None);
    };
    if cached.arena[start_id].deleted {
        return Ok(Some(Vec::new()));
    }

    let mut files: Vec<DiskNode> = Vec::new();
    let mut stack = vec![start_id];
    let mut seq: u64 = 50_000_000;
    while let Some(id) = stack.pop() {
        let dnode = &cached.arena[id];
        if dnode.deleted {
            continue;
        }
        for f in dnode.top_files.iter() {
            seq += 1;
            let file_path = dnode.path.join(&f.file_name);
            files.push(make_file_disk_node(
                format!("sf-{}", seq),
                f.file_name.to_string_lossy().into_owned(),
                &file_path,
                f.size,
                f.modified_secs,
                cached.now_secs,
            ));
        }
        for &cid in &dnode.child_dirs {
            stack.push(cid);
        }
    }

    files.sort_unstable_by(|a, b| b.size.cmp(&a.size));
    files.truncate(max_items);
    Ok(Some(files))
}

#[tauri::command]
fn get_extension_summary(
    arena_cache: tauri::State<'_, ArenaCacheState>,
    root_path: String,
    scope_path: String,
    limit: Option<usize>,
) -> Result<Option<Vec<ExtensionSummaryItem>>, String> {
    let guard = arena_cache.0.lock().map_err(|e| e.to_string())?;
    let Some(idx) = find_arena_index(&guard, &root_path) else {
        return Ok(None);
    };
    let cached = &guard[idx];
    let max_items = limit.unwrap_or(100).clamp(1, 300);

    let is_root_scope = normalize_root_key(&scope_path) == normalize_root_key(&root_path);
    if is_root_scope && !cached.ext_stats.is_empty() {
        let total_view = cached.arena.first().map(|n| n.total_size).unwrap_or(1).max(1);
        let mut items: Vec<ExtensionSummaryItem> = cached
            .ext_stats
            .iter()
            .filter(|(_, acc)| acc.total_bytes > 0)
            .enumerate()
            .map(|(i, (ext, acc))| {
                let label = if ext.is_empty() {
                    "(无后缀)".to_string()
                } else {
                    format!(".{}", ext)
                };
                ExtensionSummaryItem {
                    extension: ext.clone(),
                    label,
                    category: classify_ext(ext).to_string(),
                    file_count: acc.file_count,
                    total_bytes: acc.total_bytes,
                    percent_of_view: ((acc.total_bytes as f64 / total_view as f64) * 100.0)
                        .min(100.0),
                    largest_file: make_file_disk_node(
                        format!("ext-lf-{}", i + 1),
                        acc.largest_file.file_name.clone(),
                        &acc.largest_file.path,
                        acc.largest_file.size,
                        acc.largest_file.modified_secs,
                        cached.now_secs,
                    ),
                }
            })
            .collect();
        items.sort_unstable_by(|a, b| b.total_bytes.cmp(&a.total_bytes));
        items.truncate(max_items);
        return Ok(Some(items));
    }

    // Subdirectory scope: aggregate from cached subtree arena nodes
    let scope_buf = PathBuf::from(&scope_path);
    let Some(&start_id) = cached.dir_id_by_path.get(&scope_buf) else {
        return Ok(None);
    };
    if cached.arena[start_id].deleted {
        return Ok(Some(Vec::new()));
    }

    let total_view = cached.arena[start_id].total_size.max(1);
    let mut map: HashMap<String, ExtStatAcc> = HashMap::new();
    let mut stack = vec![start_id];
    while let Some(id) = stack.pop() {
        let dnode = &cached.arena[id];
        if dnode.deleted {
            continue;
        }
        for f in dnode.top_files.iter() {
            let fname = f.file_name.to_string_lossy().into_owned();
            let ext = Path::new(&fname)
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            let file_path = dnode.path.join(&f.file_name);
            map.entry(ext)
                .and_modify(|acc| {
                    acc.file_count = acc.file_count.saturating_add(1);
                    acc.total_bytes = acc.total_bytes.saturating_add(f.size);
                    if f.size > acc.largest_file.size {
                        acc.largest_file = GlobalFileRecord {
                            size: f.size,
                            modified_secs: f.modified_secs,
                            path: file_path.clone(),
                            file_name: fname.clone(),
                        };
                    }
                })
                .or_insert_with(|| ExtStatAcc {
                    file_count: 1,
                    total_bytes: f.size,
                    largest_file: GlobalFileRecord {
                        size: f.size,
                        modified_secs: f.modified_secs,
                        path: file_path,
                        file_name: fname,
                    },
                });
        }
        stack.extend(dnode.child_dirs.iter().copied());
    }

    let mut items: Vec<ExtensionSummaryItem> = map
        .into_iter()
        .enumerate()
        .map(|(i, (ext, acc))| {
            let label = if ext.is_empty() {
                "(无后缀)".to_string()
            } else {
                format!(".{}", ext)
            };
            ExtensionSummaryItem {
                category: classify_ext(&ext).to_string(),
                extension: ext,
                label,
                file_count: acc.file_count,
                total_bytes: acc.total_bytes,
                percent_of_view: ((acc.total_bytes as f64 / total_view as f64) * 100.0).min(100.0),
                largest_file: make_file_disk_node(
                    format!("sub-ext-lf-{}", i + 1),
                    acc.largest_file.file_name,
                    &acc.largest_file.path,
                    acc.largest_file.size,
                    acc.largest_file.modified_secs,
                    cached.now_secs,
                ),
            }
        })
        .collect();
    items.sort_unstable_by(|a, b| b.total_bytes.cmp(&a.total_bytes));
    items.truncate(max_items);
    Ok(Some(items))
}

#[tauri::command]
fn query_arena_files(
    arena_cache: tauri::State<'_, ArenaCacheState>,
    root_path: String,
    scope_path: String,
    rules: Vec<SerializedFilterRule>,
    limit: Option<usize>,
) -> Result<Option<Vec<DiskNode>>, String> {
    let guard = arena_cache.0.lock().map_err(|e| e.to_string())?;
    let Some(idx) = find_arena_index(&guard, &root_path) else {
        return Ok(None);
    };
    let cached = &guard[idx];

    let scope_buf = PathBuf::from(&scope_path);
    let start_id = cached
        .dir_id_by_path
        .get(&scope_buf)
        .copied()
        .unwrap_or(0);
    if cached.arena[start_id].deleted {
        return Ok(Some(Vec::new()));
    }

    let max_items = limit.unwrap_or(500).clamp(1, 1000);
    let mut matched: Vec<DiskNode> = Vec::new();
    let mut stack = vec![start_id];
    let mut seq: u64 = 80_000_000;

    while let Some(id) = stack.pop() {
        let dnode = &cached.arena[id];
        if dnode.deleted {
            continue;
        }
        for f in dnode.top_files.iter() {
            seq += 1;
            let file_path = dnode.path.join(&f.file_name);
            let node = make_file_disk_node(
                format!("qf-{}", seq),
                f.file_name.to_string_lossy().into_owned(),
                &file_path,
                f.size,
                f.modified_secs,
                cached.now_secs,
            );
            if matches_serialized_filter_rules(&node, &rules) {
                matched.push(node);
            }
        }
        for &cid in &dnode.child_dirs {
            stack.push(cid);
        }
    }

    matched.sort_unstable_by(|a, b| b.size.cmp(&a.size));
    matched.truncate(max_items);
    Ok(Some(matched))
}

#[tauri::command]
async fn scan_dev_caches(
    arena_cache: tauri::State<'_, ArenaCacheState>,
    target_path: String,
    custom_skip_names: Option<Vec<String>>,
) -> Result<Vec<DevCacheItem>, String> {
    // Reuse already discovered skipped cache directories from Arena if target matches
    let seed_paths: Vec<PathBuf> = {
        let guard = arena_cache.0.lock().map_err(|e| e.to_string())?;
        if let Some(idx) = find_arena_index(&guard, &target_path) {
            guard[idx].skipped_cache_paths.clone()
        } else {
            Vec::new()
        }
    };

    let custom_set: Option<HashSet<String>> = custom_skip_names.and_then(|list| {
        let cleaned: HashSet<String> = list
            .into_iter()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .collect();
        if cleaned.is_empty() {
            None
        } else {
            Some(cleaned)
        }
    });

    tauri::async_runtime::spawn_blocking(move || {
        let root_path = PathBuf::from(&target_path);
        if !root_path.exists() {
            return Err(format!("路径不存在或无访问权限: {}", target_path));
        }

        let mut seen_candidate_keys: HashSet<String> = HashSet::new();
        let mut candidate_dirs: Vec<PathBuf> = Vec::new();

        // 1. Always probe well-known high-impact OS/app space blackholes (Docker, WeChat, Xcode, Windows Update)
        for known in well_known_platform_blackhole_paths(&root_path) {
            let key = normalize_root_key(&known.to_string_lossy());
            if seen_candidate_keys.insert(key) {
                candidate_dirs.push(known);
            }
        }

        // 2. Include skipped dev cache dirs already recorded during main scan
        for p in seed_paths {
            if p.exists()
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| is_cleanable_dev_cache_name(n, custom_set.as_ref()))
                    .unwrap_or(false)
            {
                let key = normalize_root_key(&p.to_string_lossy());
                if seen_candidate_keys.insert(key) {
                    candidate_dirs.push(p);
                }
            }
        }

        // 3. Fast discovery pass (max depth 6) if no dev caches were seeded yet
        if candidate_dirs.len() < 8 {
            let custom_ref = Arc::new(custom_set.clone());
            let found_mutex = Arc::new(Mutex::new(Vec::<PathBuf>::new()));
            let found_worker = found_mutex.clone();
            let walker = WalkDirGeneric::<((), ())>::new(&root_path)
                .max_depth(6)
                .skip_hidden(false)
                .follow_links(false)
                .process_read_dir(move |_depth, dir_path, _state, children| {
                    children.retain_mut(|entry_res| {
                        let Ok(entry) = entry_res else { return false };
                        if entry.depth == 0
                            || !entry.file_type.is_dir()
                            || entry.file_type.is_symlink()
                        {
                            return false;
                        }
                        #[cfg(target_os = "macos")]
                        if dir_path == Path::new("/System/Volumes")
                            || (dir_path == Path::new("/")
                                && matches!(
                                    entry.file_name.to_str().unwrap_or(""),
                                    "dev" | "net" | "Volumes"
                                ))
                        {
                            entry.read_children_path = None;
                            return false;
                        }
                        #[cfg(not(target_os = "macos"))]
                        let _ = dir_path;
                        if let Some(name) = entry.file_name.to_str() {
                            if is_cleanable_dev_cache_name(name, custom_ref.as_ref().as_ref()) {
                                if let Some(p) = entry.read_children_path.take() {
                                    if let Ok(mut g) = found_worker.lock() {
                                        if g.len() < MAX_SKIPPED_CACHE_PATHS {
                                            g.push(p.to_path_buf());
                                        }
                                    }
                                }
                                return false;
                            }
                        }
                        true
                    });
                });
            for _ in walker {}
            if let Ok(g) = found_mutex.lock() {
                for p in g.iter() {
                    let key = normalize_root_key(&p.to_string_lossy());
                    if seen_candidate_keys.insert(key) {
                        candidate_dirs.push(p.clone());
                    }
                }
            };
        }

        let mut results: Vec<DevCacheItem> = Vec::with_capacity(candidate_dirs.len());
        for (idx, cache_dir) in candidate_dirs.into_iter().take(120).enumerate() {
            let mut total_size: u64 = 0;
            let mut file_count: u64 = 0;
            for entry in WalkDirGeneric::<((), ())>::new(&cache_dir)
                .skip_hidden(false)
                .follow_links(false)
                .into_iter()
                .flatten()
            {
                if entry.file_type.is_file() {
                    if let Ok(meta) = entry.metadata() {
                        if let Some(sz) = physical_file_size(&meta) {
                            total_size = total_size.saturating_add(sz);
                            file_count = file_count.saturating_add(1);
                        }
                    }
                }
            }

            if total_size == 0 {
                continue;
            }

            let name = cache_dir
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("cache")
                .to_string();
            let parent_project = cache_dir
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();
            let lower = name.to_ascii_lowercase();

            let (safety_tier, group_kind, description, kind_label) = match lower.as_str() {
                "com.docker.docker" | "wsl" => (
                    "caution",
                    "app-cache",
                    "Docker / 虚拟磁盘镜像体积易膨胀，清理前请确认无需本地容器数据",
                    "容器 / 虚拟磁盘",
                ),
                "com.tencent.xinwechat" | "wechat files" => (
                    "caution",
                    "app-cache",
                    "包含微信聊天图片、视频与文件缓存，建议确认已备份重要资料",
                    "聊天媒体缓存",
                ),
                "ios devicesupport" | "coresimulator" => (
                    "safe",
                    "system-junk",
                    "历史 iOS 调试符号或模拟器运行镜像，清理后按需自动重新下载",
                    "Xcode 调试符号",
                ),
                "softwaredistribution" | "download" | "temp" | "dxcache" | "glcache" | "caches" => (
                    "safe",
                    "system-junk",
                    "系统更新包、着色器缓存或临时文件，清理后系统会按需自动重建",
                    "系统/应用缓存",
                ),
                _ => (
                    "safe",
                    "dev-cache",
                    "可由包管理器或构建工具自动重建的开发依赖与缓存",
                    classify_dev_cache_kind(&lower),
                ),
            };

            results.push(DevCacheItem {
                id: format!("cache-{}", idx + 1),
                name,
                path: cache_dir.to_string_lossy().into_owned(),
                parent_project,
                size: total_size,
                file_count,
                cache_kind: kind_label.to_string(),
                safety_tier: safety_tier.to_string(),
                group_kind: group_kind.to_string(),
                description: description.to_string(),
            });
        }

        results.sort_unstable_by(|a, b| b.size.cmp(&a.size));
        Ok(results)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn scan_directory(
    window: tauri::Window,
    cancel_state: tauri::State<'_, ScanCancelState>,
    arena_cache: tauri::State<'_, ArenaCacheState>,
    target_path: String,
    max_tree_depth: Option<usize>,
    skip_dev_caches: Option<bool>,
    custom_skip_names: Option<Vec<String>>,
) -> Result<DiskNode, String> {
    let cancel_flag = {
        let fresh = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = cancel_state.0.lock() {
            guard.store(true, Ordering::SeqCst);
            *guard = fresh.clone();
        }
        fresh
    };

    let custom_skip_set: Option<Arc<HashSet<String>>> = custom_skip_names.and_then(|list| {
        let cleaned: HashSet<String> = list
            .into_iter()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .collect();
        if cleaned.is_empty() {
            None
        } else {
            Some(Arc::new(cleaned))
        }
    });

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
                permission_denied_dirs: 0,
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
            deleted: false,
        });

        let mut dir_id_by_path: HashMap<Arc<Path>, usize> = HashMap::with_capacity(16_384);
        dir_id_by_path.insert(root_arc.clone(), 0);

        let mut cached_parent_arc: Arc<Path> = root_arc;
        let mut cached_parent_id: usize = 0;

        let skipped_dirs_counter = Arc::new(AtomicU64::new(0));
        let denied_dirs_counter = Arc::new(AtomicU64::new(0));
        let skipped_paths_buf = Arc::new(Mutex::new(Vec::<PathBuf>::new()));

        let skipped_for_workers = skipped_dirs_counter.clone();
        let denied_for_workers = denied_dirs_counter.clone();
        let skipped_paths_for_workers = skipped_paths_buf.clone();
        let cancel_for_workers = cancel_flag.clone();
        let root_for_filter = root_path.clone();
        let custom_skip_for_workers = custom_skip_set.clone();

        let walker = WalkDirGeneric::<((), Option<(u64, u64, Option<(u64, u64)>)>)>::new(&root_path)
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
                    let Ok(entry) = entry_res else {
                        denied_for_workers.fetch_add(1, Ordering::Relaxed);
                        return false;
                    };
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
                            if matches!(name, "Data" | "VM" | "Preboot" | "Update") {
                                entry.read_children_path = None;
                                return false;
                            }
                        }
                    }

                    if ft.is_dir() {
                        if skip_caches {
                            if let Some(dir_name) = entry.file_name.to_str() {
                                if is_skippable_dir(
                                    dir_name,
                                    custom_skip_for_workers.as_deref(),
                                ) {
                                    if let Some(cache_arc) = entry.read_children_path.take() {
                                        if let Ok(mut buf) = skipped_paths_for_workers.lock() {
                                            if buf.len() < MAX_SKIPPED_CACHE_PATHS {
                                                buf.push(cache_arc.to_path_buf());
                                            }
                                        }
                                    }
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
                        #[cfg(unix)]
                        let inode_key: Option<(u64, u64)> = {
                            use std::os::unix::fs::MetadataExt;
                            if meta.nlink() > 1 {
                                Some((meta.dev(), meta.ino()))
                            } else {
                                None
                            }
                        };
                        #[cfg(not(unix))]
                        let inode_key: Option<(u64, u64)> = None;
                        entry.client_state = Some((size, mod_secs, inode_key));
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
        let mut global_heap: BinaryHeap<GlobalFileRecord> =
            BinaryHeap::with_capacity(MAX_GLOBAL_TOP_FILES + 1);
        let mut ext_stats: HashMap<String, ExtStatAcc> = HashMap::with_capacity(128);

        let mut seen_hardlinks: HashSet<(u64, u64)> = HashSet::new();

        for entry_res in walker {
            if cancel_flag.load(Ordering::Relaxed) {
                return Err("SCAN_CANCELLED".to_string());
            }

            let Ok(entry) = entry_res else {
                denied_dirs_counter.fetch_add(1, Ordering::Relaxed);
                continue;
            };
            if entry.depth == 0 {
                continue;
            }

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
                        deleted: false,
                    });
                    arena[parent_id].child_dirs.push(new_id);
                    dir_id_by_path.insert(dir_arc, new_id);
                }
                continue;
            }

            if ft.is_file() {
                let Some((len, mod_secs, inode_key)) = entry.client_state else {
                    continue;
                };
                // Deduplicate Unix hardlinks so shared physical blocks are never counted twice
                if let Some(key) = inode_key {
                    if !seen_hardlinks.insert(key) {
                        continue;
                    }
                }
                scanned_files = scanned_files.saturating_add(1);
                scanned_bytes = scanned_bytes.saturating_add(len);

                let mut cursor = Some(parent_id);
                while let Some(id) = cursor {
                    let dnode = &mut arena[id];
                    dnode.total_size = dnode.total_size.saturating_add(len);
                    dnode.total_files = dnode.total_files.saturating_add(1);
                    cursor = dnode.parent_id;
                }

                let ext_key = Path::new(&entry.file_name)
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if let Some(acc) = ext_stats.get_mut(&ext_key) {
                    acc.file_count = acc.file_count.saturating_add(1);
                    acc.total_bytes = acc.total_bytes.saturating_add(len);
                    if len > acc.largest_file.size {
                        acc.largest_file = GlobalFileRecord {
                            size: len,
                            modified_secs: mod_secs,
                            path: arena[parent_id].path.join(&entry.file_name),
                            file_name: entry.file_name.to_string_lossy().into_owned(),
                        };
                    }
                } else {
                    ext_stats.insert(
                        ext_key,
                        ExtStatAcc {
                            file_count: 1,
                            total_bytes: len,
                            largest_file: GlobalFileRecord {
                                size: len,
                                modified_secs: mod_secs,
                                path: arena[parent_id].path.join(&entry.file_name),
                                file_name: entry.file_name.to_string_lossy().into_owned(),
                            },
                        },
                    );
                }

                // Track global Top-500 largest files across all depths
                if global_heap.len() < MAX_GLOBAL_TOP_FILES
                    || global_heap.peek().map(|s| len > s.size).unwrap_or(true)
                {
                    if global_heap.len() >= MAX_GLOBAL_TOP_FILES {
                        global_heap.pop();
                    }
                    let fname_str = entry.file_name.to_string_lossy().into_owned();
                    let full_path = arena[parent_id].path.join(&entry.file_name);
                    global_heap.push(GlobalFileRecord {
                        size: len,
                        modified_secs: mod_secs,
                        path: full_path,
                        file_name: fname_str,
                    });
                }

                // Retain Top-48 largest files per directory at ALL depths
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

                if (scanned_files & 0x0F) == 0 && last_progress.elapsed().as_millis() >= 120 {
                    last_progress = Instant::now();
                    let _ = window.emit(
                        "scan-progress",
                        ScanProgressPayload {
                            files_scanned: scanned_files,
                            bytes_scanned: scanned_bytes,
                            current_path: entry.parent_path.to_string_lossy().into_owned(),
                            skipped_dirs: skipped_dirs_counter.load(Ordering::Relaxed),
                            permission_denied_dirs: denied_dirs_counter.load(Ordering::Relaxed),
                            estimated_total_bytes,
                        },
                    );
                }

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
                permission_denied_dirs: denied_dirs_counter.load(Ordering::Relaxed),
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

        let mut global_top_files: Vec<GlobalFileRecord> = global_heap.into_vec();
        global_top_files.sort_unstable_by(|a, b| b.size.cmp(&a.size));

        let skipped_cache_paths = skipped_paths_buf
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();

        Ok((
            final_tree,
            CachedScanArena {
                root_path: target_path_for_cache,
                now_secs,
                arena,
                dir_id_by_path: path_index,
                global_top_files,
                skipped_cache_paths,
                ext_stats,
            },
        ))
    })
    .await
    .map_err(|e| e.to_string())??;

    if let Ok(mut guard) = arena_cache.0.lock() {
        upsert_arena_lru(&mut guard, cached_arena);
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
                1,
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
fn open_full_disk_access_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", "ms-settings:storagesense"])
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        Ok(())
    }
}

#[tauri::command]
async fn move_to_trash(
    arena_cache: tauri::State<'_, ArenaCacheState>,
    target_path: String,
) -> Result<(), String> {
    let target_buf = PathBuf::from(&target_path);
    if is_protected_system_path(&target_buf) {
        return Err(format!(
            "安全保护：禁止直接删除系统关键目录或卷根目录 ({})",
            target_path
        ));
    }

    let work_buf = target_buf.clone();
    tauri::async_runtime::spawn_blocking(move || trash::delete(&work_buf).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())??;

    if let Ok(mut guard) = arena_cache.0.lock() {
        for cached in guard.iter_mut() {
            prune_path_from_arena(cached, &target_buf);
        }
    }

    Ok(())
}

#[tauri::command]
async fn move_items_to_trash(
    arena_cache: tauri::State<'_, ArenaCacheState>,
    target_paths: Vec<String>,
) -> Result<Vec<String>, String> {
    if target_paths.is_empty() {
        return Ok(Vec::new());
    }

    for p in &target_paths {
        if is_protected_system_path(Path::new(p)) {
            return Err(format!(
                "安全保护：批量删除包含系统关键路径，已拦截 ({})",
                p
            ));
        }
    }

    let (deleted, first_error) = tauri::async_runtime::spawn_blocking(move || {
        let mut deleted: Vec<String> = Vec::with_capacity(target_paths.len());
        let mut first_error: Option<String> = None;

        for p in target_paths {
            match trash::delete(&p) {
                Ok(()) => deleted.push(p),
                Err(err) => {
                    if first_error.is_none() {
                        first_error = Some(format!("{}: {}", p, err));
                    }
                }
            }
        }
        (deleted, first_error)
    })
    .await
    .map_err(|e| e.to_string())?;

    if !deleted.is_empty() {
        if let Ok(mut guard) = arena_cache.0.lock() {
            for cached in guard.iter_mut() {
                for p in &deleted {
                    prune_path_from_arena(cached, Path::new(p));
                }
            }
        }
    }

    if deleted.is_empty() {
        if let Some(err) = first_error {
            return Err(err);
        }
    }

    Ok(deleted)
}

#[tauri::command]
async fn find_duplicate_files(
    dup_cancel: tauri::State<'_, DupCancelState>,
    target_path: String,
    min_size_bytes: Option<u64>,
    max_groups: Option<usize>,
) -> Result<Vec<DuplicateGroup>, String> {
    let min_size = min_size_bytes.unwrap_or(1_048_576).max(4096);
    let cap_groups = max_groups.unwrap_or(80).clamp(1, 200);

    let cancel_flag = {
        let fresh = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = dup_cancel.0.lock() {
            guard.store(true, Ordering::SeqCst);
            *guard = fresh.clone();
        }
        fresh
    };

    tauri::async_runtime::spawn_blocking(move || {
        let root_path = PathBuf::from(&target_path);
        if !root_path.exists() {
            return Err(format!("路径不存在或无访问权限: {}", target_path));
        }

        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let logical_cpus = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(8);
        let io_threads = (logical_cpus * 2).clamp(4, 16);

        let cancel_worker = cancel_flag.clone();
        let root_for_filter = root_path.clone();

        // Stage 1: Parallel candidate scan >= min_size with full APFS / reparse / hardlink safety
        let walker = WalkDirGeneric::<((), Option<(u64, u64, Option<(u64, u64)>)>)>::new(&root_path)
            .skip_hidden(false)
            .follow_links(false)
            .parallelism(Parallelism::RayonNewPool(io_threads))
            .process_read_dir(move |_depth, dir_path, _state, children| {
                if cancel_worker.load(Ordering::Relaxed) {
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
                    if entry.file_type.is_symlink() {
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
                            if matches!(name, "Data" | "VM" | "Preboot" | "Update") {
                                entry.read_children_path = None;
                                return false;
                            }
                        }
                    }

                    if entry.file_type.is_dir() {
                        if let Some(name) = entry.file_name.to_str() {
                            if is_default_skippable_fragment_dir(name) {
                                entry.read_children_path = None;
                                return false;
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

                    if entry.file_type.is_file() {
                        let Ok(meta) = entry.metadata() else {
                            return false;
                        };
                        // Skip offline cloud placeholders & files below threshold inside worker threads
                        let Some(phys_sz) = physical_file_size(&meta) else {
                            return false;
                        };
                        let sz = meta.len();
                        if sz < min_size || phys_sz == 0 {
                            return false;
                        }
                        let mod_secs = meta
                            .modified()
                            .ok()
                            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                            .map(|d| d.as_secs())
                            .unwrap_or(now_secs);
                        #[cfg(unix)]
                        let inode_key: Option<(u64, u64)> = {
                            use std::os::unix::fs::MetadataExt;
                            if meta.nlink() > 1 {
                                Some((meta.dev(), meta.ino()))
                            } else {
                                None
                            }
                        };
                        #[cfg(not(unix))]
                        let inode_key: Option<(u64, u64)> = None;
                        entry.client_state = Some((sz, mod_secs, inode_key));
                        return true;
                    }

                    false
                });
            });

        let mut by_size: HashMap<u64, Vec<(PathBuf, u64)>> = HashMap::new();
        let mut seen_hardlinks: HashSet<(u64, u64)> = HashSet::new();

        for entry in walker.into_iter().flatten() {
            if cancel_flag.load(Ordering::Relaxed) {
                return Err("DUP_SCAN_CANCELLED".to_string());
            }
            if !entry.file_type.is_file() {
                continue;
            }
            let Some((sz, mod_secs, inode_key)) = entry.client_state else {
                continue;
            };
            // Never flag hardlinks sharing the same physical inode as reclaimable duplicates
            if let Some(key) = inode_key {
                if !seen_hardlinks.insert(key) {
                    continue;
                }
            }
            by_size.entry(sz).or_default().push((entry.path(), mod_secs));
        }

        // Prioritize largest size buckets first for maximum reclaimable impact
        let mut size_buckets: Vec<(u64, Vec<(PathBuf, u64)>)> = by_size
            .into_iter()
            .filter(|(_, list)| list.len() >= 2)
            .collect();
        size_buckets.sort_unstable_by(|a, b| b.0.cmp(&a.0));

        let mut groups: Vec<DuplicateGroup> = Vec::new();
        let mut group_seq: usize = 0;

        for (size, candidates) in size_buckets {
            if cancel_flag.load(Ordering::Relaxed) {
                return Err("DUP_SCAN_CANCELLED".to_string());
            }
            if groups.len() >= cap_groups {
                break;
            }

            // Stage 2: Fast 4KB head + 4KB tail fingerprint
            let mut by_quick: HashMap<String, Vec<(PathBuf, u64)>> = HashMap::new();
            for (path, mod_secs) in candidates {
                if cancel_flag.load(Ordering::Relaxed) {
                    return Err("DUP_SCAN_CANCELLED".to_string());
                }
                if let Some(qh) = quick_fingerprint_file(&path, size) {
                    by_quick.entry(qh).or_default().push((path, mod_secs));
                }
            }

            // Stage 3: Full streaming SHA-256 verification on quick-hash collisions
            for (_qh, colliding) in by_quick.into_iter().filter(|(_, v)| v.len() >= 2) {
                let mut by_full: HashMap<String, Vec<(PathBuf, u64)>> = HashMap::new();
                for (path, mod_secs) in colliding {
                    if cancel_flag.load(Ordering::Relaxed) {
                        return Err("DUP_SCAN_CANCELLED".to_string());
                    }
                    if let Some(fh) = full_sha256_file(&path) {
                        by_full.entry(fh).or_default().push((path, mod_secs));
                    }
                }

                for (full_hash, mut dupes) in by_full.into_iter().filter(|(_, v)| v.len() >= 2) {
                    dupes.sort_by(|a, b| {
                        // Newest first, then shortest path first
                        b.1.cmp(&a.1)
                            .then_with(|| a.0.as_os_str().len().cmp(&b.0.as_os_str().len()))
                    });
                    group_seq += 1;
                    let reclaimable = size.saturating_mul((dupes.len() - 1) as u64);
                    let files = dupes
                        .into_iter()
                        .enumerate()
                        .map(|(i, (path, mod_secs))| {
                            let name = path
                                .file_name()
                                .and_then(|n| n.to_str())
                                .unwrap_or("file")
                                .to_string();
                            let ext = path
                                .extension()
                                .and_then(|e| e.to_str())
                                .unwrap_or("")
                                .to_lowercase();
                            DuplicateFileEntry {
                                id: format!("dup-{}-{}", group_seq, i),
                                name,
                                path: path.to_string_lossy().into_owned(),
                                size,
                                modified_days_ago: now_secs.saturating_sub(mod_secs) / 86_400,
                                category: classify_ext(&ext).to_string(),
                                extension: ext,
                            }
                        })
                        .collect();

                    groups.push(DuplicateGroup {
                        id: format!("dup-group-{}", group_seq),
                        hash: full_hash[..16].to_string(),
                        file_size: size,
                        reclaimable_bytes: reclaimable,
                        files,
                    });
                }
            }
        }

        groups.sort_unstable_by(|a, b| b.reclaimable_bytes.cmp(&a.reclaimable_bytes));
        groups.truncate(cap_groups);
        Ok(groups)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn list_empty_dirs(
    arena_cache: tauri::State<'_, ArenaCacheState>,
    root_path: String,
    limit: Option<usize>,
) -> Result<Vec<EmptyDirItem>, String> {
    let guard = arena_cache.0.lock().map_err(|e| e.to_string())?;
    let Some(idx) = find_arena_index(&guard, &root_path) else {
        return Ok(Vec::new());
    };
    let cached = &guard[idx];

    let max_items = limit.unwrap_or(200).clamp(1, 500);
    let mut out = Vec::new();
    for (dir_idx, node) in cached.arena.iter().enumerate().skip(1) {
        if out.len() >= max_items {
            break;
        }
        if node.deleted {
            continue;
        }
        if node.total_size == 0
            && node.total_files == 0
            && node.child_dirs.is_empty()
            && !is_protected_system_path(&node.path)
        {
            let parent_path = node
                .path
                .parent()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_default();
            out.push(EmptyDirItem {
                id: format!("empty-{}", dir_idx),
                name: node.name.clone(),
                path: node.path.to_string_lossy().into_owned(),
                parent_path,
                is_broken_symlink: false,
            });
        }
    }
    Ok(out)
}

#[tauri::command]
async fn permanently_delete_items(
    arena_cache: tauri::State<'_, ArenaCacheState>,
    target_paths: Vec<String>,
) -> Result<Vec<String>, String> {
    if target_paths.is_empty() {
        return Ok(Vec::new());
    }
    for p in &target_paths {
        if is_protected_system_path(Path::new(p)) {
            return Err(format!(
                "安全保护：永久删除包含系统关键路径，已拦截 ({})",
                p
            ));
        }
    }

    let (deleted, first_err) = tauri::async_runtime::spawn_blocking(move || {
        let mut deleted = Vec::with_capacity(target_paths.len());
        let mut first_err: Option<String> = None;

        for p in target_paths {
            let path = Path::new(&p);
            let res = if path.is_dir() {
                std::fs::remove_dir_all(path)
            } else {
                std::fs::remove_file(path)
            };
            match res {
                Ok(()) => deleted.push(p),
                Err(err) => {
                    if first_err.is_none() {
                        first_err = Some(format!("{}: {}", p, err));
                    }
                }
            }
        }
        (deleted, first_err)
    })
    .await
    .map_err(|e| e.to_string())?;

    if !deleted.is_empty() {
        if let Ok(mut guard) = arena_cache.0.lock() {
            for cached in guard.iter_mut() {
                for p in &deleted {
                    prune_path_from_arena(cached, Path::new(p));
                }
            }
        }
    }

    if deleted.is_empty() {
        if let Some(err) = first_err {
            return Err(err);
        }
    }
    Ok(deleted)
}

#[tauri::command]
async fn archive_and_clean_path(
    arena_cache: tauri::State<'_, ArenaCacheState>,
    target_path: String,
) -> Result<ArchiveResult, String> {
    let target_buf = PathBuf::from(&target_path);
    if is_protected_system_path(&target_buf) {
        return Err(format!(
            "安全保护：禁止归档或移除系统关键路径 ({})",
            target_path
        ));
    }
    if !target_buf.exists() {
        return Err(format!("路径不存在: {}", target_path));
    }

    let target_for_work = target_buf.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let parent = target_for_work
            .parent()
            .ok_or_else(|| "无法解析父目录".to_string())?;
        let name = target_for_work
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| "无法解析文件/目录名".to_string())?;

        // Measure original size
        let mut original_bytes: u64 = 0;
        if target_for_work.is_dir() {
            for entry in WalkDirGeneric::<((), ())>::new(&target_for_work)
                .skip_hidden(false)
                .follow_links(false)
                .into_iter()
                .flatten()
            {
                if entry.file_type.is_file() {
                    if let Ok(meta) = entry.metadata() {
                        original_bytes = original_bytes.saturating_add(meta.len());
                    }
                }
            }
        } else if let Ok(meta) = std::fs::metadata(&target_for_work) {
            original_bytes = meta.len();
        }

        let archive_name = format!("{}.tar.gz", name);
        let archive_path = parent.join(&archive_name);
        if archive_path.exists() {
            return Err(format!(
                "目标归档文件已存在，请先重命名或删除: {}",
                archive_path.display()
            ));
        }

        let mut cmd = Command::new("tar");
        cmd.arg("-czf")
            .arg(&archive_path)
            .arg("-C")
            .arg(parent)
            .arg(name);

        // Prevent flashing a black console window on Windows
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let status = cmd
            .status()
            .map_err(|e| format!("无法调用系统归档工具 tar: {}", e))?;

        if !status.success() {
            let _ = std::fs::remove_file(&archive_path);
            return Err("压缩归档失败，已保留原始文件".to_string());
        }

        let archive_bytes = std::fs::metadata(&archive_path)
            .map(|m| m.len())
            .unwrap_or(0);
        if archive_bytes == 0 {
            let _ = std::fs::remove_file(&archive_path);
            return Err("生成的归档文件为空，已取消清理".to_string());
        }

        trash::delete(&target_for_work)
            .map_err(|e| format!("归档已生成，但移入回收站失败: {}", e))?;

        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let archive_node = make_file_disk_node(
            format!("arch-{}", now_secs),
            archive_name,
            &archive_path,
            archive_bytes,
            now_secs,
            now_secs,
        );

        Ok(ArchiveResult {
            archive_path: archive_path.to_string_lossy().into_owned(),
            archive_bytes,
            original_bytes,
            saved_bytes: original_bytes.saturating_sub(archive_bytes),
            archive_node: Some(archive_node),
        })
    })
    .await
    .map_err(|e| e.to_string())??;

    if let Ok(mut guard) = arena_cache.0.lock() {
        for cached in guard.iter_mut() {
            prune_path_from_arena(cached, &target_buf);
        }
    }

    Ok(result)
}

#[tauri::command]
async fn rescan_subtree(
    arena_cache: tauri::State<'_, ArenaCacheState>,
    root_path: Option<String>,
    target_path: String,
    skip_dev_caches: Option<bool>,
    custom_skip_names: Option<Vec<String>>,
) -> Result<DiskNode, String> {
    let custom_skip_set: Option<Arc<HashSet<String>>> = custom_skip_names.and_then(|list| {
        let cleaned: HashSet<String> = list
            .into_iter()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .collect();
        if cleaned.is_empty() {
            None
        } else {
            Some(Arc::new(cleaned))
        }
    });

    let target_for_sync = PathBuf::from(&target_path);
    let (subtree, fresh_total_size, fresh_total_files) = tauri::async_runtime::spawn_blocking(move || {
        let scan_root = PathBuf::from(&target_path);
        if !scan_root.exists() || !scan_root.is_dir() {
            return Err(format!("无效目录: {}", target_path));
        }

        let skip_caches = skip_dev_caches.unwrap_or(true);
        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let root_arc: Arc<Path> = Arc::from(scan_root.as_path());
        let mut arena: Vec<DirArenaNode> = Vec::with_capacity(256);
        arena.push(DirArenaNode {
            path: root_arc.clone(),
            name: dir_display_name(&scan_root),
            parent_id: None,
            total_size: 0,
            total_files: 0,
            child_dirs: Vec::new(),
            top_files: BinaryHeap::new(),
            deleted: false,
        });

        let mut dir_id_by_path: HashMap<Arc<Path>, usize> = HashMap::with_capacity(256);
        dir_id_by_path.insert(root_arc, 0);

        let custom_ref = custom_skip_set.clone();
        let walker = WalkDirGeneric::<((), Option<(u64, u64)>)>::new(&scan_root)
            .skip_hidden(false)
            .follow_links(false)
            .process_read_dir(move |_depth, _dir_path, _state, children| {
                children.retain_mut(|entry_res| {
                    let Ok(entry) = entry_res else { return false };
                    if entry.depth == 0 {
                        return true;
                    }
                    if entry.file_type.is_symlink() {
                        return false;
                    }
                    if entry.file_type.is_dir() && skip_caches {
                        if let Some(name) = entry.file_name.to_str() {
                            if is_skippable_dir(name, custom_ref.as_deref()) {
                                entry.read_children_path = None;
                                return false;
                            }
                        }
                    }
                    if entry.file_type.is_file() {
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
                    }
                    true
                });
            });

        for entry in walker.into_iter().flatten() {
            if entry.depth == 0 {
                continue;
            }
            let parent_id = dir_id_by_path
                .get(entry.parent_path.as_ref())
                .copied()
                .unwrap_or(0);
            if entry.file_type.is_dir() {
                if let Some(dir_arc) = entry.read_children_path {
                    let new_id = arena.len();
                    arena.push(DirArenaNode {
                        path: dir_arc.clone(),
                        name: entry.file_name.to_string_lossy().into_owned(),
                        parent_id: Some(parent_id),
                        total_size: 0,
                        total_files: 0,
                        child_dirs: Vec::new(),
                        top_files: BinaryHeap::new(),
                        deleted: false,
                    });
                    arena[parent_id].child_dirs.push(new_id);
                    dir_id_by_path.insert(dir_arc, new_id);
                }
            } else if entry.file_type.is_file() {
                let Some((len, mod_secs)) = entry.client_state else {
                    continue;
                };
                let mut cursor = Some(parent_id);
                while let Some(id) = cursor {
                    let dnode = &mut arena[id];
                    dnode.total_size = dnode.total_size.saturating_add(len);
                    dnode.total_files = dnode.total_files.saturating_add(1);
                    cursor = dnode.parent_id;
                }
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
        }

        let total_sz = arena[0].total_size;
        let total_fl = arena[0].total_files;
        let mut seq: u64 = 90_000_000;
        let tree = build_tree_from_arena(
            &arena,
            0,
            DEFAULT_MAX_TREE_DEPTH,
            0,
            MAX_FINAL_CHILDREN,
            now_secs,
            &mut seq,
        );
        Ok((tree, total_sz, total_fl))
    })
    .await
    .map_err(|e| e.to_string())??;

    // Sync refreshed subtree size/file deltas back into the cached Arena ancestors
    if let Some(root_p) = root_path {
        if let Ok(mut guard) = arena_cache.0.lock() {
            if let Some(idx) = find_arena_index(&guard, &root_p) {
                let cached = &mut guard[idx];
                if let Some(&dir_id) = cached.dir_id_by_path.get(&target_for_sync) {
                    let old_size = cached.arena[dir_id].total_size;
                    let old_files = cached.arena[dir_id].total_files;
                    cached.arena[dir_id].total_size = fresh_total_size;
                    cached.arena[dir_id].total_files = fresh_total_files;
                    let mut cursor = cached.arena[dir_id].parent_id;
                    while let Some(id) = cursor {
                        let dnode = &mut cached.arena[id];
                        dnode.total_size = dnode
                            .total_size
                            .saturating_sub(old_size)
                            .saturating_add(fresh_total_size);
                        dnode.total_files = dnode
                            .total_files
                            .saturating_sub(old_files)
                            .saturating_add(fresh_total_files);
                        cursor = dnode.parent_id;
                    }
                }
            }
        }
    }

    Ok(subtree)
}

fn main() {
    tauri::Builder::default()
        .manage(ScanCancelState::default())
        .manage(DupCancelState::default())
        .manage(ArenaCacheState::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            list_volumes,
            pick_directory,
            cancel_scan,
            cancel_duplicate_scan,
            scan_directory,
            get_subtree_at_path,
            get_largest_files,
            get_extension_summary,
            query_arena_files,
            scan_dev_caches,
            find_duplicate_files,
            list_empty_dirs,
            rescan_subtree,
            open_item,
            reveal_in_folder,
            open_full_disk_access_settings,
            move_to_trash,
            move_items_to_trash,
            permanently_delete_items,
            archive_and_clean_path,
            uninstaller::list_installed_apps,
            uninstaller::enrich_installed_apps,
            uninstaller::run_standard_uninstall,
            uninstaller::scan_app_leftovers,
            uninstaller::clean_app_leftovers,
            uninstaller::force_uninstall_app,
            uninstaller::open_app_install_location
        ])
        .run(tauri::generate_context!())
        .expect("error while running TinyDisk application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mini_sha256_matches_nist_test_vectors() {
        // Empty input ""
        let h_empty = MiniSha256::new().finalize_hex();
        assert_eq!(
            h_empty,
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );

        // "abc"
        let mut h_abc = MiniSha256::new();
        h_abc.update(b"abc");
        assert_eq!(
            h_abc.finalize_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );

        // Multi-block streaming update (> 64 bytes)
        let msg = b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
        let mut h_multi = MiniSha256::new();
        h_multi.update(&msg[..19]);
        h_multi.update(&msg[19..]);
        assert_eq!(
            h_multi.finalize_hex(),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn protected_system_paths_block_roots_and_os_dirs() {
        assert!(is_protected_system_path(Path::new("")));
        assert!(is_protected_system_path(Path::new("/")));
        assert!(is_protected_system_path(Path::new("C:\\")));
        assert!(is_protected_system_path(Path::new("D:")));
        assert!(!is_protected_system_path(Path::new("/Users/alex/Downloads/old.zip")));
        assert!(!is_protected_system_path(Path::new("C:\\Projects\\demo\\node_modules")));
    }

    #[test]
    fn glob_and_serialized_filter_rules_work_accurately() {
        assert!(glob_match_ci("*.mp4", "Vacation_4K.MP4"));
        assert!(!glob_match_ci("*.mp4", "Vacation.mov"));
        assert!(glob_match_ci("test_?.log", "test_1.log"));

        let sample = DiskNode {
            id: "f-1".into(),
            name: "render_4k.mov".into(),
            path: "/Users/alex/Movies/render_4k.mov".into(),
            size: 2_500_000_000,
            is_dir: false,
            modified_days_ago: 120,
            extension: "mov".into(),
            category: "media".into(),
            file_count: 1,
            children: None,
            has_more_children: false,
        };

        let rules = vec![
            SerializedFilterRule {
                negate: false,
                kind: "size".into(),
                op: Some(">".into()),
                threshold: Some(1_000_000_000.0),
                glob: None,
                text: None,
            },
            SerializedFilterRule {
                negate: false,
                kind: "age".into(),
                op: Some(">".into()),
                threshold: Some(90.0),
                glob: None,
                text: None,
            },
            SerializedFilterRule {
                negate: false,
                kind: "glob".into(),
                op: None,
                threshold: None,
                glob: Some("*.mov".into()),
                text: None,
            },
        ];
        assert!(matches_serialized_filter_rules(&sample, &rules));
    }

    #[test]
    fn cleanable_space_blackholes_include_docker_wechat_and_xcode() {
        assert!(is_cleanable_dev_cache_name("com.docker.docker", None));
        assert!(is_cleanable_dev_cache_name("com.tencent.xinWeChat", None));
        assert!(is_cleanable_dev_cache_name("iOS DeviceSupport", None));
        assert!(is_cleanable_dev_cache_name("node_modules", None));
        assert!(!is_cleanable_dev_cache_name(".git", None));
    }

    #[test]
    fn arena_lru_evicts_oldest_and_prune_deducts_ancestor_bytes() {
        let make_arena = |root: &str| {
            let root_p: Arc<Path> = Arc::from(Path::new(root));
            let child_p: Arc<Path> = Arc::from(Path::new(root).join("sub"));
            let mut heap = BinaryHeap::new();
            heap.push(MinSizeFileEntry {
                size: 500,
                modified_secs: 10,
                file_name: OsString::from("big.bin"),
            });
            let arena = vec![
                DirArenaNode {
                    path: root_p.clone(),
                    name: root.to_string(),
                    parent_id: None,
                    total_size: 500,
                    total_files: 1,
                    child_dirs: vec![1],
                    top_files: BinaryHeap::new(),
                    deleted: false,
                },
                DirArenaNode {
                    path: child_p.clone(),
                    name: "sub".to_string(),
                    parent_id: Some(0),
                    total_size: 500,
                    total_files: 1,
                    child_dirs: Vec::new(),
                    top_files: heap,
                    deleted: false,
                },
            ];
            let mut map = HashMap::new();
            map.insert(root_p.to_path_buf(), 0);
            map.insert(child_p.to_path_buf(), 1);
            CachedScanArena {
                root_path: root.to_string(),
                now_secs: 100,
                arena,
                dir_id_by_path: map,
                global_top_files: Vec::new(),
                skipped_cache_paths: Vec::new(),
                ext_stats: HashMap::new(),
            }
        };

        let mut cache = Vec::new();
        upsert_arena_lru(&mut cache, make_arena("/vol1"));
        upsert_arena_lru(&mut cache, make_arena("/vol2"));
        upsert_arena_lru(&mut cache, make_arena("/vol3"));
        upsert_arena_lru(&mut cache, make_arena("/vol4"));
        assert_eq!(cache.len(), MAX_CACHED_ARENAS);
        assert!(find_arena_index(&cache, "/vol1").is_none());
        assert!(find_arena_index(&cache, "/vol4").is_some());

        let idx = find_arena_index(&cache, "/vol4").unwrap();
        prune_path_from_arena(&mut cache[idx], Path::new("/vol4/sub/big.bin"));
        assert_eq!(cache[idx].arena[0].total_size, 0);
        assert_eq!(cache[idx].arena[0].total_files, 0);
    }
}

