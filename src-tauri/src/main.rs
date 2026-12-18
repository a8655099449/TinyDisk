#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use jwalk::WalkDir;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Emitter;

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

#[tauri::command]
fn list_volumes() -> Result<Vec<VolumeInfo>, String> {
    let mut volumes = Vec::new();

    #[cfg(target_os = "windows")]
    {
        for letter in b'A'..=b'Z' {
            let mount = format!("{}:\\", letter as char);
            let path = Path::new(&mount);
            if path.exists() {
                let total = fs2::total_space(path).unwrap_or(0);
                let free = fs2::available_space(path).unwrap_or(0);
                if total > 0 {
                    volumes.push(VolumeInfo {
                        name: format!("本地磁盘 ({}:)", letter as char),
                        mount_point: mount,
                        total_bytes: total,
                        free_bytes: free,
                    });
                }
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let root = Path::new("/");
        if let Ok(total) = fs2::total_space(root) {
            let free = fs2::available_space(root).unwrap_or(0);
            volumes.push(VolumeInfo {
                name: "Macintosh HD (/)".to_string(),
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
                        "用户主目录 ({})",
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

        let volumes_dir = Path::new("/Volumes");
        if let Ok(entries) = std::fs::read_dir(volumes_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                // Skip symlink pointing back to root "/"
                if p.is_dir() && !p.is_symlink() {
                    let total = fs2::total_space(&p).unwrap_or(0);
                    let free = fs2::available_space(&p).unwrap_or(0);
                    if total > 0 {
                        let label = p
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or("Volume")
                            .to_string();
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
async fn scan_directory(
    window: tauri::Window,
    target_path: String,
    max_tree_depth: Option<usize>,
) -> Result<DiskNode, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root_path = PathBuf::from(&target_path);
        if !root_path.exists() {
            return Err(format!("路径不存在或无访问权限: {}", target_path));
        }

        let export_depth = max_tree_depth.unwrap_or(7);
        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let mut dir_sizes: HashMap<PathBuf, (u64, u64)> = HashMap::new();
        let mut children_map: HashMap<PathBuf, Vec<DiskNode>> = HashMap::new();
        let mut seq_id: u64 = 1;
        let mut scanned_files: u64 = 0;
        let mut scanned_bytes: u64 = 0;

        let root_for_filter = root_path.clone();
        let walker = WalkDir::new(&root_path)
            .skip_hidden(false)
            .follow_links(false)
            .process_read_dir(move |_depth, dir_path, _state, children| {
                #[cfg(target_os = "macos")]
                {
                    let is_root_scan = root_for_filter == Path::new("/");
                    children.retain(|entry_res| {
                        let Ok(entry) = entry_res else { return false };
                        let p = entry.path();
                        // Avoid APFS firmlink double-counting (/System/Volumes/Data mirrors /Users, /Applications, /Library)
                        // and skip virtual kernel filesystems (/dev, /net)
                        if p == Path::new("/dev")
                            || p == Path::new("/net")
                            || p.starts_with("/System/Volumes/Data")
                            || p.starts_with("/System/Volumes/VM")
                            || p.starts_with("/System/Volumes/Preboot")
                            || p.starts_with("/System/Volumes/Update")
                        {
                            return false;
                        }
                        if is_root_scan && dir_path == Path::new("/") && p == Path::new("/Volumes")
                        {
                            return false;
                        }
                        true
                    });
                }
                #[cfg(not(target_os = "macos"))]
                {
                    let _ = (&root_for_filter, dir_path);
                    children.retain(|entry_res| {
                        let Ok(entry) = entry_res else { return false };
                        !entry.file_type().is_symlink()
                    });
                }
            });

        for entry in walker {
            let Ok(entry) = entry else { continue };
            if entry.file_type().is_symlink() {
                continue;
            }
            let path = entry.path();
            let Ok(meta) = entry.metadata() else { continue };

            if meta.is_file() {
                let len = meta.len();
                scanned_files += 1;
                scanned_bytes += len;

                if scanned_files % 2000 == 0 {
                    let _ = window.emit(
                        "scan-progress",
                        ScanProgressPayload {
                            files_scanned: scanned_files,
                            bytes_scanned: scanned_bytes,
                            current_path: path.to_string_lossy().into_owned(),
                        },
                    );
                }

                let mod_secs = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(now_secs);
                let days_ago = now_secs.saturating_sub(mod_secs) / 86_400;

                let mut ancestor = path.parent();
                while let Some(p) = ancestor {
                    let stat = dir_sizes.entry(p.to_path_buf()).or_insert((0, 0));
                    stat.0 += len;
                    stat.1 += 1;
                    if p == root_path {
                        break;
                    }
                    ancestor = p.parent();
                }

                let rel_depth = path
                    .strip_prefix(&root_path)
                    .map(|r| r.components().count())
                    .unwrap_or(1);

                if rel_depth <= export_depth {
                    if let Some(parent) = path.parent() {
                        let ext = path
                            .extension()
                            .and_then(|e| e.to_str())
                            .unwrap_or("")
                            .to_lowercase();
                        let name = path
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or("unknown")
                            .to_string();
                        seq_id += 1;
                        children_map
                            .entry(parent.to_path_buf())
                            .or_default()
                            .push(DiskNode {
                                id: format!("f-{}", seq_id),
                                name,
                                path: path.to_string_lossy().into_owned(),
                                size: len,
                                is_dir: false,
                                modified_days_ago: days_ago,
                                category: classify_ext(&ext).to_string(),
                                extension: ext,
                                file_count: 1,
                                children: None,
                            });
                    }
                }
            }
        }

        fn assemble_tree(
            dir: &Path,
            max_depth: usize,
            current_depth: usize,
            dir_sizes: &HashMap<PathBuf, (u64, u64)>,
            children_map: &mut HashMap<PathBuf, Vec<DiskNode>>,
            seq: &mut u64,
        ) -> DiskNode {
            let (total_size, total_files) = dir_sizes.get(dir).copied().unwrap_or((0, 0));
            let mut items = children_map.remove(dir).unwrap_or_default();

            if current_depth < max_depth {
                if let Ok(read_dir) = std::fs::read_dir(dir) {
                    for sub in read_dir.flatten() {
                        let Ok(ft) = sub.file_type() else { continue };
                        if ft.is_dir() && !ft.is_symlink() {
                            let sub_path = sub.path();
                            if let Some(&(sub_size, _)) = dir_sizes.get(&sub_path) {
                                if sub_size > 0 {
                                    items.push(assemble_tree(
                                        &sub_path,
                                        max_depth,
                                        current_depth + 1,
                                        dir_sizes,
                                        children_map,
                                        seq,
                                    ));
                                }
                            }
                        }
                    }
                }
            }

            items.sort_by(|a, b| b.size.cmp(&a.size));
            let dominant_cat = items
                .first()
                .map(|c| c.category.clone())
                .unwrap_or_else(|| "other".to_string());

            if items.len() > 100 {
                items.truncate(100);
            }

            *seq += 1;
            let name = dir
                .file_name()
                .and_then(|n| n.to_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| dir.to_string_lossy().into_owned());

            DiskNode {
                id: format!("d-{}", *seq),
                name,
                path: dir.to_string_lossy().into_owned(),
                size: total_size,
                is_dir: true,
                modified_days_ago: 0,
                extension: String::new(),
                category: dominant_cat,
                file_count: total_files,
                children: Some(items),
            }
        }

        Ok(assemble_tree(
            &root_path,
            export_depth,
            0,
            &dir_sizes,
            &mut children_map,
            &mut seq_id,
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn reveal_in_folder(target_path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(format!("/select,{}", target_path))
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
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            list_volumes,
            pick_directory,
            scan_directory,
            reveal_in_folder,
            move_to_trash
        ])
        .run(tauri::generate_context!())
        .expect("error while running SpaceSniffer application");
}
