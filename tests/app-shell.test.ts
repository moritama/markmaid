import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// T05（指示書 §3.4・§4.4・§5.3・H5）のうち、画面・Rust・設定の、文字を読んで確かめられる部分。
// 動き（ドロップの許可、閉じる前の確かめ、メニュー）は目視で確かめる（設計メモ T05「目視確認」）。

// jsdom の環境では import.meta.url が file: でないので、リポジトリ直下（Vitest の実行場所）から数える
const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');

/** dir の下のファイルを、再帰的にすべて返す */
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
  );

/** Rust のコメント（行・ブロック）を除く。文字列の中の // までは気にしない（判定はゆるい側にしか倒れない） */
const stripRustComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

describe('権限（§3.4 の T05 の行）', () => {
  it('core:window:allow-set-title・core:window:allow-destroy・dialog:allow-message がある', () => {
    const json = JSON.parse(read('src-tauri', 'capabilities', 'default.json')) as { permissions?: unknown };
    expect(Array.isArray(json.permissions)).toBe(true);
    const ids = (json.permissions as unknown[]).map((p) =>
      typeof p === 'string' ? p : typeof p === 'object' && p !== null && 'identifier' in p ? p.identifier : p,
    );
    for (const id of ['core:window:allow-set-title', 'core:window:allow-destroy', 'dialog:allow-message']) {
      expect(ids).toContain(id);
    }
  });
});

describe('ドロップしたファイルの許可（§5.3・H5）', () => {
  it('scopeDroppedPaths は false のまま', () => {
    const conf = JSON.parse(read('src-tauri', 'tauri.conf.json')) as { plugins?: { fs?: { scopeDroppedPaths?: unknown } } };
    expect(conf.plugins?.fs?.scopeDroppedPaths).toBe(false);
  });

  it('src-tauri/src/paths.rs に pub fn is_openable_file(path: &Path) -> bool があり、標準ライブラリだけを使う', () => {
    const file = path.resolve(repo, 'src-tauri', 'src', 'paths.rs');
    expect(existsSync(file)).toBe(true);
    const src = stripRustComments(readFileSync(file, 'utf8'));
    expect(src).toMatch(/pub\s+fn\s+is_openable_file\s*\(\s*\w+\s*:\s*&\s*(std::path::)?Path\s*\)\s*->\s*bool/);
    // 総合チェックが単独でコンパイルするので、tauri・crate の中のほかのモジュールに頼らない
    // （paths.rs の中のテストの `use super::*;` はよい）
    expect(src).not.toMatch(/\btauri\w*::|\bcrate::|\bextern\s+crate\b/);
  });

  it('Rust 側は paths を使い、is_openable_file のものだけを allow_file する。allow_directory は使わない', () => {
    const dir = path.resolve(repo, 'src-tauri', 'src');
    const others = walk(dir)
      .filter((f) => f.endsWith('.rs') && path.basename(f) !== 'paths.rs')
      .map((f) => stripRustComments(readFileSync(f, 'utf8')))
      .join('\n');
    expect(others).toMatch(/\bmod\s+paths\s*;/);
    expect(others).toMatch(/is_openable_file\s*\(/);
    expect(others).toMatch(/\.allow_file\s*\(/);
    const all = walk(dir)
      .filter((f) => f.endsWith('.rs'))
      .map((f) => stripRustComments(readFileSync(f, 'utf8')))
      .join('\n');
    expect(all).not.toMatch(/allow_directory/);
  });
});

describe('画面（§4.4・§6 T05）', () => {
  it('ツールバーに「開く」のボタン #open がある（type="button"、文字がある）', () => {
    const doc = new DOMParser().parseFromString(read('index.html'), 'text/html');
    const open = doc.querySelector('#open');
    expect(open?.tagName).toBe('BUTTON');
    expect(open?.getAttribute('type')).toBe('button');
    expect(open?.textContent?.trim()).not.toBe('');
    expect(doc.querySelector('#toggle-mode')).not.toBeNull();
  });

  it('サンプルの文書（sample.md）を画面に出さない（src/ と index.html から参照しない）', () => {
    const sources = walk(path.resolve(repo, 'src'))
      .filter((f) => /\.(ts|html|css)$/.test(f))
      .map((f) => [f, readFileSync(f, 'utf8')] as const);
    for (const [f, text] of [...sources, ['index.html', read('index.html')] as const]) {
      expect(text, path.relative(repo, f)).not.toMatch(/sample\.md/);
    }
  });
});
