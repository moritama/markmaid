//! フォルダの読み取りと、開いているフォルダの状態管理。標準ライブラリだけで書く。

use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

/// 一覧で返す最大件数
pub const MAX_ENTRIES: usize = 2000;

/// フォルダ一覧の 1 項目
pub struct Entry {
    pub name: String,
    pub relative: String,
    pub path: PathBuf,
    pub is_dir: bool,
}

/// 選んだフォルダの名前（パスの最後の名前。無ければパス全体）。空にしない
pub fn folder_name(root: &Path) -> String {
    if let Some(name) = root.file_name().and_then(|n| n.to_str()) {
        if !name.is_empty() {
            return name.to_string();
        }
    }
    let text = root.to_string_lossy();
    if text.is_empty() {
        "フォルダ".to_string()
    } else {
        text.into_owned()
    }
}

/// 開いているフォルダと、その番号。main.rs で .manage(folders::OpenFolder::default()) する
#[derive(Default)]
pub struct OpenFolder(Mutex<(u64, Option<PathBuf>)>);

impl OpenFolder {
    /// id を 1 増やして root を持ち、新しい id を返す
    pub fn open(&self, root: PathBuf) -> u64 {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.0 = guard.0.saturating_add(1);
        let id = guard.0;
        guard.1 = Some(root);
        id
    }

    /// 今の id なら root を返す。違う id・まだ開いていないときは Err（利用者向けの短い文）
    pub fn root(&self, id: u64) -> Result<PathBuf, String> {
        let guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        match (&guard.1, guard.0 == id) {
            (Some(path), true) => Ok(path.clone()),
            _ => Err("フォルダが開かれていないか、古い番号です".into()),
        }
    }
}

/// 隠す対象（ドット始まり・node_modules）なら true
fn skipped(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules"
}

/// 一覧・開き対象にする拡張子（.md / .markdown、大文字小文字を区別しない）なら true
fn listed_ext(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
}

/// relative を `/` 区切りの正常な名前セグメント列へ分解する（不正・対象外が含まれれば None）
fn segments(relative: &str) -> Option<Vec<&str>> {
    if relative.is_empty() {
        return Some(Vec::new());
    }
    let mut out = Vec::new();
    for seg in relative.split('/') {
        if seg.is_empty() || skipped(seg) {
            return None;
        }
        let mut comps = Path::new(seg).components();
        // Windows での `\` 区切りや `C:` などのプレフィックス・`..` を 1 つのセグメントとして通さない
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(os)), None) if os == OsStr::new(seg) => out.push(seg),
            _ => return None,
        }
    }
    Some(out)
}

/// root にセグメント列を 1 つずつ push して結合する（OS 標準の区切りになる）
fn join_segments(root: &Path, segs: &[&str]) -> PathBuf {
    let mut path = root.to_path_buf();
    for seg in segs {
        path.push(seg);
    }
    path
}

/// リンクをたどった実体が root_real の中にあり、途中に隠し要素や非 UTF-8 を含まなければ実体パスを返す
fn inside(root_real: &Path, target: &Path) -> Option<PathBuf> {
    let real = target.canonicalize().ok()?;
    let rel = real.strip_prefix(root_real).ok()?;
    for comp in rel.components() {
        match comp {
            Component::Normal(os) => {
                let s = os.to_str()?;
                if skipped(s) {
                    return None;
                }
            }
            _ => return None,
        }
    }
    Some(real)
}

/// フォルダの 1 段分を読み取る。最大 MAX_ENTRIES 件まで返し、まだ残っていれば bool を true にする
pub fn list_folder(root: &Path, relative: &str) -> Result<(Vec<Entry>, bool), String> {
    let segs = segments(relative).ok_or_else(|| "指定された場所は読めません".to_string())?;
    let root_real = root
        .canonicalize()
        .map_err(|e| format!("フォルダを開けません: {e}"))?;
    let dir = join_segments(root, &segs);
    let dir_real = inside(&root_real, &dir).ok_or_else(|| "フォルダが見つかりません".to_string())?;
    if !dir_real.is_dir() {
        return Err("フォルダではありません".to_string());
    }
    let read = std::fs::read_dir(&dir).map_err(|e| format!("フォルダを読めません: {e}"))?;

    let mut entries = Vec::new();
    for item in read {
        let Ok(entry) = item else {
            continue;
        };
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if skipped(&name) {
            continue;
        }
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        let entry_path = dir.join(&name);
        let is_dir = if ft.is_symlink() {
            let Some(real) = inside(&root_real, &entry_path) else {
                continue;
            };
            if real.is_dir() {
                true
            } else if real.is_file() {
                if !listed_ext(&name) {
                    continue;
                }
                false
            } else {
                continue;
            }
        } else if ft.is_dir() {
            true
        } else if ft.is_file() {
            if !listed_ext(&name) {
                continue;
            }
            false
        } else {
            continue;
        };

        if entries.len() == MAX_ENTRIES {
            return Ok((entries, true));
        }
        let entry_rel = if relative.is_empty() {
            name.clone()
        } else {
            format!("{relative}/{name}")
        };
        entries.push(Entry {
            name,
            relative: entry_rel,
            path: entry_path,
            is_dir,
        });
    }
    Ok((entries, false))
}

/// 一覧に出してよい実在の Markdown ファイルであれば、root に relative をつないだパスを返す
pub fn resolve_file(root: &Path, relative: &str) -> Option<PathBuf> {
    let segs = segments(relative)?;
    let last = segs.last()?;
    if !listed_ext(last) {
        return None;
    }
    let root_real = root.canonicalize().ok()?;
    let path = join_segments(root, &segs);
    let real = inside(&root_real, &path)?;
    if real.is_file() {
        Some(path)
    } else {
        None
    }
}
