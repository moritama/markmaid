//! パスの判定。標準ライブラリだけを使う（総合チェックが単独でコンパイルして試す）
use std::path::Path;

/// 開ける拡張子（大文字小文字は区別しない）
const OPENABLE: [&str; 3] = ["md", "markdown", "txt"];

/// 対象の拡張子で、実在するファイルなら true。フォルダは、拡張子が付いていても false
pub fn is_openable_file(path: &Path) -> bool {
    let openable = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| OPENABLE.iter().any(|o| e.eq_ignore_ascii_case(o)));
    openable && path.is_file()
}
