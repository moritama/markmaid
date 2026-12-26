//! パスの判定。標準ライブラリだけを使う（総合チェックが単独でコンパイルして試す）
use std::path::{Component, Path, PathBuf};

/// 開ける拡張子（大文字小文字は区別しない）
const OPENABLE: [&str; 3] = ["md", "markdown", "txt"];
/// プレビューで許可する画像の拡張子（大文字小文字は区別しない）
const IMAGES: [&str; 6] = ["png", "jpg", "jpeg", "gif", "webp", "svg"];

fn has_ext(path: &Path, exts: &[&str]) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| exts.iter().any(|x| e.eq_ignore_ascii_case(x)))
}

/// 対象の拡張子で、実在するファイルなら true。フォルダは、拡張子が付いていても false
pub fn is_openable_file(path: &Path) -> bool {
    has_ext(path, &OPENABLE) && path.is_file()
}

/// 文書のフォルダより下にある実在する画像ファイルだけを解決する。
/// リンク（symlink）はたどり、フォルダ外や相対パス以外・画像以外の拡張子は None を返す。
pub fn resolve_image(document: &Path, relative: &str) -> Option<PathBuf> {
    if relative.is_empty() || relative.contains('\\') || relative.contains(':') {
        return None;
    }
    let rel = Path::new(relative);
    // 相対パスで .. や . やルート要素を含まないものだけを許可する
    if !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return None;
    }
    if !has_ext(rel, &IMAGES) {
        return None;
    }
    let dir = document.parent()?.canonicalize().ok()?;
    let target = dir.join(rel).canonicalize().ok()?;
    if !target.starts_with(&dir) || !target.is_file() || !has_ext(&target, &IMAGES) {
        return None;
    }
    Some(target)
}

/// 同じファイルなら同じ文字列。無いファイルは None。
/// Unix では device:inode（リンク・大文字小文字の違いをたどった先の実体）
#[cfg(unix)]
pub fn file_key(path: &Path) -> Option<String> {
    use std::os::unix::fs::MetadataExt;
    let meta = std::fs::metadata(path).ok()?;
    Some(format!("{}:{}", meta.dev(), meta.ino()))
}

/// それ以外（Windows）では、canonicalize した文字列
#[cfg(not(unix))]
pub fn file_key(path: &Path) -> Option<String> {
    let real = std::fs::canonicalize(path).ok()?;
    real.to_str().map(str::to_string)
}

/// 起動の引数（1 つ目はアプリ自身）から、開けるファイルを取り出す。相対のパスは cwd から見る
pub fn files_from_args(args: &[std::ffi::OsString], cwd: &Path) -> Vec<PathBuf> {
    args.iter()
        .skip(1)
        .filter(|arg| !arg.is_empty())
        .map(|arg| {
            let p = PathBuf::from(arg);
            // 相対パスは canonicalize せず cwd からの結合にとどめる（Windows で \\?\ が付くのを防ぐ）
            if p.is_relative() {
                cwd.join(&p)
            } else {
                p
            }
        })
        .filter(|p| is_openable_file(p))
        .collect()
}
