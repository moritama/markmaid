//! 開いているタブと最近使ったファイル・フォルダの記録。標準ライブラリだけを使う

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

/// 最近使ったファイル・フォルダの保存件数上限
pub const MAX_RECENT: usize = 10;

/// 記録ファイルの 1 行目ヘッダ
const HEADER: &str = "markmaid-history 1";

/// 起動時に復元・保持する履歴データ
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct History {
    pub tabs: Vec<String>,
    pub active: Option<String>,
    pub files: Vec<String>,
    pub folders: Vec<String>,
}

/// 記録に書き出せる安全なパス（制御文字を含まず絶対パス）かを判定する
fn is_valid_path(path: &str) -> bool {
    !path.chars().any(char::is_control) && Path::new(path).is_absolute()
}

/// 重複と上限を確認してパスをリストの末尾へ追加する
fn push_unique<'a>(
    list: &mut Vec<String>,
    seen: &mut HashSet<&'a str>,
    path: &'a str,
    limit: Option<usize>,
) {
    if limit.is_some_and(|max| list.len() >= max) {
        return;
    }
    if seen.insert(path) {
        list.push(path.to_string());
    }
}

/// 記録の 1 行を書き出す（書き出せないパスは無視する）
fn write_line(out: &mut String, kind: &str, path: &str) {
    if is_valid_path(path) {
        out.push_str(kind);
        out.push('\t');
        out.push_str(path);
        out.push('\n');
    }
}

impl History {
    /// テキスト形式の記録を解析する。壊れた入力でもパニックせず読める部分だけを返す
    pub fn parse(text: &str) -> History {
        let mut lines = text
            .split('\n')
            .map(|line| line.strip_suffix('\r').unwrap_or(line));
        if lines.next() != Some(HEADER) {
            return History::default();
        }

        let mut history = History::default();
        let mut seen_tabs = HashSet::new();
        let mut seen_files = HashSet::new();
        let mut seen_folders = HashSet::new();

        for line in lines {
            let Some((kind, path)) = line.split_once('\t') else {
                continue;
            };
            if !is_valid_path(path) {
                continue;
            }
            match kind {
                "tab" => push_unique(&mut history.tabs, &mut seen_tabs, path, None),
                "active" => {
                    if history.active.is_none() {
                        history.active = Some(path.to_string());
                    }
                }
                "file" => push_unique(&mut history.files, &mut seen_files, path, Some(MAX_RECENT)),
                "folder" => {
                    push_unique(&mut history.folders, &mut seen_folders, path, Some(MAX_RECENT))
                }
                _ => {}
            }
        }

        history.active = history.active.filter(|a| history.tabs.contains(a));
        history
    }

    /// 記録をテキスト形式へ変換する
    pub fn to_text(&self) -> String {
        let mut out = String::from(HEADER);
        out.push('\n');
        for path in &self.tabs {
            write_line(&mut out, "tab", path);
        }
        if let Some(active) = &self.active {
            write_line(&mut out, "active", active);
        }
        for path in &self.files {
            write_line(&mut out, "file", path);
        }
        for path in &self.folders {
            write_line(&mut out, "folder", path);
        }
        out
    }
}

#[derive(Default)]
struct Inner {
    file: Option<PathBuf>,
    history: History,
}

/// 履歴ファイルを排他制御しながら読み書きするストア
#[derive(Default)]
pub struct Store(Mutex<Inner>);

/// 隣の一時ファイルへ書いてから rename で置き換える（失敗してもパニックしない）
fn write_atomically(file: &Path, content: &str) {
    if let Some(parent) = file.parent() {
        if !parent.as_os_str().is_empty() && std::fs::create_dir_all(parent).is_err() {
            return;
        }
    }
    let mut tmp_name = file.file_name().unwrap_or_default().to_os_string();
    tmp_name.push(".tmp");
    let tmp = file.with_file_name(tmp_name);
    if std::fs::write(&tmp, content).is_err() {
        return;
    }
    let _ = std::fs::rename(&tmp, file);
}

impl Store {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 記録ファイルの場所を覚え、あれば読み込んで内容を置き換える
    pub fn open(&self, file: PathBuf) {
        let history = std::fs::read_to_string(&file)
            .map(|text| History::parse(&text))
            .unwrap_or_default();
        let mut inner = self.lock();
        inner.file = Some(file);
        inner.history = history;
    }

    /// 現在の履歴の写しを返す
    pub fn read(&self) -> History {
        self.lock().history.clone()
    }

    /// 履歴を更新し、変化があればファイルへ保存して true を返す
    pub fn update(&self, change: impl FnOnce(&mut History)) -> bool {
        let mut inner = self.lock();
        let mut next = inner.history.clone();
        change(&mut next);
        if next == inner.history {
            return false;
        }
        inner.history = next;
        if let Some(ref file) = inner.file {
            write_atomically(file, &inner.history.to_text());
        }
        true
    }
}

/// 最近使った項目リストの先頭へパスを追加し、重複と件数上限を整理する
pub fn push_recent(list: &mut Vec<String>, path: &str, same: impl Fn(&str) -> bool) {
    if !is_valid_path(path) {
        return;
    }
    list.retain(|p| p != path && !same(p));
    list.insert(0, path.to_string());
    list.truncate(MAX_RECENT);
}

/// パスを `/` と `\` で分割し、空でない要素だけを取り出す
fn parts(path: &str) -> Vec<&str> {
    path.split(['/', '\\']).filter(|p| !p.is_empty()).collect()
}

/// メニューに表示する各パスの見出しを作成する（同名重複の区別と `&` のエスケープを行う）
pub fn labels(paths: &[String]) -> Vec<String> {
    let name = |p: &str| p.rsplit(['/', '\\']).next().unwrap_or(p).to_string();
    let parent = |p: &str| {
        let v = parts(p);
        if v.len() >= 2 {
            Some(v[v.len() - 2].to_string())
        } else {
            None
        }
    };
    let names: Vec<String> = paths.iter().map(|p| name(p)).collect();
    let first: Vec<Option<String>> = paths
        .iter()
        .enumerate()
        .map(|(i, p)| {
            if names.iter().filter(|n| **n == names[i]).count() < 2 {
                return Some(names[i].clone());
            }
            parent(p).map(|d| format!("{} — {}", names[i], d))
        })
        .collect();
    paths
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let label = match &first[i] {
                Some(l) if first.iter().filter(|x| x.as_deref() == Some(l.as_str())).count() < 2 => {
                    l.clone()
                }
                _ => format!("{} — {}", names[i], p),
            };
            label.replace('&', "&&")
        })
        .collect()
}
