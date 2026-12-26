// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// 指示書 §3.2 のうち、Tauri を動かさないと試せない「コマンド file_key」と「tauriFileKey」のつなぎを、
// ソースの文字を読んで確かめる（tests/launch-config.test.ts と同じやり方）。
// file_key の判定そのものは tests/file-key-rust.test.ts、タブでの使い方は tests/tabs.test.ts。

// Vitest の実行場所（リポジトリ直下）から数える
const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');

/** Rust のコメント（行・ブロック）を除く */
const stripRustComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
/** TypeScript のコメント（行・ブロック）を除く */
const stripTsComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

/** main.rs の、コマンド file_key の関数（#[tauri::command] から、行頭の } まで） */
const commandSource = (): string => {
  const src = stripRustComments(read('src-tauri', 'src', 'main.rs'));
  const m = /#\[tauri::command[^\]]*\]\s*(?:pub\s+)?(?:async\s+)?fn\s+file_key\s*(?:<[^>]*>)?\s*\(/.exec(src);
  expect(m, 'main.rs に #[tauri::command] の fn file_key が無い').not.toBeNull();
  const start = m?.index ?? 0;
  const end = src.indexOf('\n}', start);
  return src.slice(start, end < 0 ? undefined : end + 2);
};

describe('コマンド file_key（src-tauri/src/main.rs）', () => {
  it('引数は path、戻り値は Option<String>。paths::file_key を使う', () => {
    const f = commandSource();
    expect(f).toMatch(/\bpath\s*:\s*(?:String|PathBuf|std::path::PathBuf)\b/);
    expect(f).toMatch(/->\s*Option\s*<\s*String\s*>/);
    expect(f).toMatch(/paths::file_key\s*\(/);
  });

  it('fs プラグインの範囲にある（is_allowed）パスだけに答える', () => {
    const f = commandSource();
    expect(f).toMatch(/fs_scope\s*\(\s*\)\s*\.\s*is_allowed\s*\(/);
    // 範囲を広げない（このコマンドで許可を足さない）
    expect(f).not.toMatch(/allow_(?:file|directory)\s*\(/);
  });

  it('generate_handler! に登録してある', () => {
    const src = stripRustComments(read('src-tauri', 'src', 'main.rs'));
    const m = /generate_handler!\s*\[([^\]]*)\]/.exec(src);
    expect(m, 'generate_handler! が無い').not.toBeNull();
    const names = (m?.[1] ?? '').split(',').map((s) => s.trim().split('::').pop());
    expect(names).toContain('file_key');
    // 今までのコマンドも残っている
    expect(names).toEqual(expect.arrayContaining(['read_image', 'take_opened_files']));
  });
});

describe('paths.rs の file_key（§3.2「#[cfg(unix)] と #[cfg(not(unix))] で分ける」）', () => {
  it('pub fn file_key(path: &Path) -> Option<String> があり、Unix とそれ以外で分けてある', () => {
    const src = stripRustComments(read('src-tauri', 'src', 'paths.rs'));
    expect(src).toMatch(/pub\s+fn\s+file_key\s*\(\s*\w+\s*:\s*&\s*Path\s*\)\s*->\s*Option\s*<\s*String\s*>/);
    expect(src).toMatch(/#\[cfg\(unix\)\]/);
    expect(src).toMatch(/#\[cfg\(not\(unix\)\)\]/);
    expect(src).toMatch(/MetadataExt/);
  });

  // 夜間の cargo check と tests/file-key-rust.test.ts は macOS（Unix）でしか動かないので、
  // それ以外（Windows）の側は、その関数の中身を文字で確かめる（resolve_image の canonicalize を数えない）
  /** paths.rs の、指定した cfg の直後の pub fn file_key（行頭の } まで） */
  const fileKeySource = (cfg: string): string => {
    const src = stripRustComments(read('src-tauri', 'src', 'paths.rs'));
    const re = new RegExp(`#\\[cfg\\(${cfg.replace(/[()]/g, '\\$&')}\\)\\]\\s*pub\\s+fn\\s+file_key\\s*\\(`);
    const m = re.exec(src);
    expect(m, `paths.rs に #[cfg(${cfg})] の pub fn file_key が無い`).not.toBeNull();
    const start = m?.index ?? 0;
    const end = src.indexOf('\n}', start);
    return src.slice(start, end < 0 ? undefined : end + 2);
  };

  it('#[cfg(unix)] の file_key は、metadata の dev と ino を使う', () => {
    const f = fileKeySource('unix');
    expect(f).toMatch(/\.\s*dev\s*\(\s*\)/);
    expect(f).toMatch(/\.\s*ino\s*\(\s*\)/);
  });

  it('#[cfg(not(unix))] の file_key は、canonicalize を使う（dev・ino は使わない）', () => {
    const f = fileKeySource('not(unix)');
    expect(f).toMatch(/canonicalize/);
    expect(f).not.toMatch(/\.\s*(?:dev|ino)\s*\(\s*\)/);
  });
});

describe('画面側の tauriFileKey（src/platform/tauri-file-key.ts）', () => {
  const file = path.resolve(repo, 'src', 'platform', 'tauri-file-key.ts');

  it('tauriFileKey を export し、コマンド file_key を { path } で呼ぶ', () => {
    expect(existsSync(file), 'src/platform/tauri-file-key.ts が無い').toBe(true);
    const src = stripTsComments(readFileSync(file, 'utf8'));
    expect(src).toMatch(/export\s+(?:async\s+function\s+tauriFileKey|function\s+tauriFileKey|const\s+tauriFileKey)\b/);
    expect(src).toMatch(/invoke\s*(?:<[^>]*>)?\s*\(\s*['"]file_key['"]\s*,\s*\{\s*path\b/);
  });

  it('tauri-launch.ts・tauri-window.ts には足さない（§2「今あるテストを壊さない」）', () => {
    for (const f of ['tauri-launch.ts', 'tauri-window.ts']) {
      expect(read('src', 'platform', f)).not.toMatch(/file_key|tauriFileKey/);
    }
  });
});
