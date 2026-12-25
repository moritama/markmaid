// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// T06（指示書 §3.4・§5.4・§5.5・§5.6・H4・H5）のうち、設定・Rust・画面のつなぎの、文字を読んで確かめられる部分。
// 動き（Finder から開く、起動中に開く、窓が前に出たときの確かめ）は目視で確かめる（設計メモ T06「目視確認」）。

// Vitest の実行場所（リポジトリ直下）から数える
const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
  );

/** Rust のコメント（行・ブロック）を除く */
const stripRustComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
/** TypeScript のコメント（行・ブロック）を除く。文字列の中の // までは気にしない（判定はゆるい側にしか倒れない） */
const stripTsComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const rustSources = (): { paths: string; others: string } => {
  const dir = path.resolve(repo, 'src-tauri', 'src');
  const files = walk(dir).filter((f) => f.endsWith('.rs'));
  return {
    paths: stripRustComments(readFileSync(path.join(dir, 'paths.rs'), 'utf8')),
    others: files
      .filter((f) => path.basename(f) !== 'paths.rs')
      .map((f) => stripRustComments(readFileSync(f, 'utf8')))
      .join('\n'),
  };
};

describe('ファイルの関連付け（§5.6）', () => {
  type Association = { ext?: unknown; role?: unknown; rank?: unknown };
  const associations = (): Association[] => {
    const conf = JSON.parse(read('src-tauri', 'tauri.conf.json')) as { bundle?: { fileAssociations?: unknown } };
    const list = conf.bundle?.fileAssociations;
    expect(Array.isArray(list), 'bundle.fileAssociations が配列でない').toBe(true);
    return list as Association[];
  };

  it('bundle.fileAssociations の拡張子は md と markdown（ドットなし）だけ', () => {
    const exts = associations().flatMap((a) => (Array.isArray(a.ext) ? (a.ext as unknown[]) : [a.ext]));
    expect([...new Set(exts.map((e) => String(e).toLowerCase()))].sort()).toEqual(['markdown', 'md']);
  });

  it('どの関連付けも role は Editor、rank は Alternate（既定のアプリを奪わない）', () => {
    const list = associations();
    expect(list.length).toBeGreaterThan(0);
    for (const a of list) {
      expect(a.role, JSON.stringify(a)).toBe('Editor');
      expect(a.rank, JSON.stringify(a)).toBe('Alternate');
    }
  });

  it('関連付けのほかの bundle の設定と、CSP の img-src は変えていない（H4）', () => {
    const conf = JSON.parse(read('src-tauri', 'tauri.conf.json')) as {
      bundle?: { targets?: unknown };
      app?: { security?: { csp?: Record<string, unknown> } };
      plugins?: { fs?: { scopeDroppedPaths?: unknown } };
    };
    expect(conf.bundle?.targets).toEqual(['app']);
    expect(conf.app?.security?.csp?.['img-src']).toBe("'self' data:");
    expect(conf.plugins?.fs?.scopeDroppedPaths).toBe(false);
  });
});

describe('権限（§3.4 の T06 の行）', () => {
  it('fs:allow-stat がある', () => {
    const json = JSON.parse(read('src-tauri', 'capabilities', 'default.json')) as { permissions?: unknown[] };
    expect(json.permissions).toContain('fs:allow-stat');
  });
});

describe('Rust 側（§5.5・§5.6）', () => {
  it('paths.rs に pub fn resolve_image(document: &Path, relative: &str) -> Option<PathBuf> がある', () => {
    expect(rustSources().paths).toMatch(
      /pub\s+fn\s+resolve_image\s*\(\s*\w+\s*:\s*&\s*(std::path::)?Path\s*,\s*\w+\s*:\s*&\s*str\s*\)\s*->\s*Option\s*<\s*(std::path::)?PathBuf\s*>/,
    );
  });

  it('画像を読むコマンドは resolve_image を通し、文書が fs プラグインの範囲にあるか（is_allowed）を確かめる', () => {
    const { others } = rustSources();
    expect(others).toMatch(/#\s*\[\s*tauri::command\s*\]/);
    expect(others).toMatch(/resolve_image\s*\(/);
    expect(others).toMatch(/\.is_allowed\s*\(/);
    expect(others).toMatch(/generate_handler!\s*\[/);
  });

  it('起動の引数と、macOS の RunEvent::Opened を受け、is_openable_file のものだけを allow_file する', () => {
    const { others } = rustSources();
    expect(others).toMatch(/\benv::args(_os)?\b/);
    expect(others).toMatch(/\bOpened\s*\{/);
    expect(others).toMatch(/target_os\s*=\s*"macos"/);
    expect(others).toMatch(/is_openable_file\s*\(/);
    expect(others).toMatch(/\.allow_file\s*\(/);
  });

  it('allow_directory を使わず、Cargo.toml の依存を足していない（H2・H5）', () => {
    const { paths, others } = rustSources();
    expect(`${paths}\n${others}`).not.toMatch(/allow_directory/);
    const cargo = read('src-tauri', 'Cargo.toml');
    expect(cargo).toMatch(/tauri-plugin-fs\s*=\s*"2\.8"/);
    expect(cargo).not.toMatch(/watch/);
  });
});

describe('画面のつなぎ（§5.4・§5.5）', () => {
  const sources = (): [string, string][] =>
    walk(path.resolve(repo, 'src'))
      .filter((f) => f.endsWith('.ts'))
      .map((f) => [path.relative(repo, f), stripTsComments(readFileSync(f, 'utf8'))]);

  it('fs プラグインの watch を使わない', () => {
    for (const [f, text] of sources()) {
      expect(text, f).not.toMatch(/\bwatch(Immediate)?\s*\(/);
      expect(text, f).not.toMatch(/import\s*\{[^}]*\bwatch(Immediate)?\b[^}]*\}\s*from\s*['"]@tauri-apps\/plugin-fs['"]/);
    }
  });

  it('main.ts は checkExternalChange と loadImage をつなぐ', () => {
    const main = stripTsComments(read('src', 'main.ts'));
    expect(main).toMatch(/checkExternalChange\s*\(/);
    expect(main).toMatch(/\bexternal\b/);
    expect(main).toMatch(/\bloadImage\b/);
  });

  it('Tauri を import するのは src/platform/ だけ（H1）', () => {
    for (const [f, text] of sources()) {
      if (f.split(path.sep).includes('platform')) continue;
      expect(text, f).not.toMatch(/from\s*['"]@tauri-apps\//);
    }
  });
});
