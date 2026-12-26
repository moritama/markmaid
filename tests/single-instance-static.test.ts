// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// T06（指示書 §6 T06、§7.1、H2・H4）のうち、Windows だけのコードと起動のつなぎ（src-tauri/src/main.rs）を、
// ソースの文字を読んで確かめる（tests/tabs-static.test.ts・tests/folders-wiring.test.ts と同じやり方）。
// macOS の cargo check では #[cfg(windows)] の中を検査できないので、ここで形を見る。
// 動き（2 つ目の起動が 1 つ目のタブに足す、前に出る）は目視で確かめる（設計メモ T06「目視確認」）。
// 引数の選び方そのものは tests/files-from-args-rust.test.ts。

// Vitest の実行場所（リポジトリ直下）から数える
const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');
/** コメントを除く。文字列（"…"）の中の // は残す */
const stripRustComments = (src: string): string =>
  src.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m.startsWith('/') ? '' : m));
const mainRs = (): string => stripRustComments(read('src-tauri', 'src', 'main.rs'));
const pathsRs = (): string => stripRustComments(read('src-tauri', 'src', 'paths.rs'));

/**
 * src[from] から後ろで最初の open（"(" か "{"）から、対になる閉じかっこまでの中身。
 * 文字列（"…"）の中のかっこは数えない。見つからなければ null
 */
const balanced = (src: string, from: number, open: '(' | '{'): string | null => {
  const close = open === '(' ? ')' : '}';
  const start = src.indexOf(open, from);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < src.length; i += 1) {
    const c = src[i]!;
    if (c === '"') {
      i += 1;
      while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
      continue;
    }
    if (c === open) depth += 1;
    if (c === close) {
      depth -= 1;
      if (depth === 0) return src.slice(start + 1, i);
    }
  }
  return null;
};

const INIT = 'tauri_plugin_single_instance::init';

/** single-instance の init に渡すもの（かっこの中身） */
const initSource = (): string => {
  const src = mainRs();
  const at = src.indexOf(INIT);
  expect(at, `main.rs に ${INIT} が無い`).toBeGreaterThanOrEqual(0);
  const body = balanced(src, at + INIT.length, '(');
  expect(body, `${INIT}( の閉じかっこが無い`).not.toBeNull();
  return body ?? '';
};

/** .setup( に渡すもの（かっこの中身） */
const setupSource = (): string => {
  const src = mainRs();
  const m = /\.setup\s*\(/.exec(src);
  expect(m, 'main.rs に .setup( が無い').not.toBeNull();
  const body = balanced(src, m?.index ?? 0, '(');
  expect(body, '.setup( の閉じかっこが無い').not.toBeNull();
  return body ?? '';
};

// ---------------------------------------------------------------- paths.rs
describe('files_from_args の形（§6 T06、src-tauri/src/paths.rs）', () => {
  it('pub fn files_from_args(args: &[std::ffi::OsString], cwd: &Path) -> Vec<PathBuf> がある', () => {
    expect(pathsRs()).toMatch(
      /pub\s+fn\s+files_from_args\s*\(\s*args\s*:\s*&\s*\[\s*(std::ffi::)?OsString\s*\]\s*,\s*cwd\s*:\s*&\s*(std::path::)?Path\s*,?\s*\)\s*->\s*Vec\s*<\s*(std::path::)?PathBuf\s*>/,
    );
  });

  it('paths.rs は標準ライブラリだけを使う（総合チェックが単独でコンパイルする）', () => {
    const src = pathsRs();
    expect(src).not.toMatch(/\b(use\s+)?tauri(_plugin_\w+)?::/);
    expect(src).not.toMatch(/\bextern\s+crate\b/);
  });
});

// ---------------------------------------------------------------- 2 つ目の起動（Windows）
describe('2 つ目の起動を 1 つ目に渡す（§6 T06、src-tauri/src/main.rs）', () => {
  it('single-instance の init を 1 回だけ登録し、その文に #[cfg(windows)] が付いている', () => {
    const src = mainRs();
    expect(src.split(INIT).length - 1, `${INIT} の数`).toBe(1);
    const before = src.slice(0, src.indexOf(INIT));
    // 例: #[cfg(windows)] let builder = builder.plugin(tauri_plugin_single_instance::init(
    expect(before).toMatch(
      /#\s*\[\s*cfg\s*\(\s*(windows|target_os\s*=\s*"windows")\s*\)\s*\]\s*let\s+(mut\s+)?\w+\s*=\s*[\w:]+(\s*\(\s*\))?\s*\.\s*plugin\s*\(\s*$/,
    );
  });

  it('ほかのプラグイン（dialog・fs・opener）より先に登録する', () => {
    const src = mainRs();
    const at = src.indexOf(INIT);
    expect(at).toBeGreaterThanOrEqual(0);
    for (const other of ['tauri_plugin_dialog::init', 'tauri_plugin_fs::init', 'tauri_plugin_opener::init']) {
      const o = src.indexOf(other);
      expect(o, `${other} が無い`).toBeGreaterThanOrEqual(0);
      expect(at, `${other} より後に登録している`).toBeLessThan(o);
    }
  });

  it('受け取った引数と作業フォルダを files_from_args に渡し、出てきたものを 1 つずつ queue_open に渡す', () => {
    const init = initSource();
    // |app, args, cwd| の 3 つを受ける
    expect(init).toMatch(/^\s*(move\s+)?\|\s*\w+\s*,\s*\w+\s*,\s*\w+\s*\|/);
    expect(init).toMatch(/for\s+\w+\s+in\s+(paths::)?files_from_args\s*\(/);
    const loop = /for\s+\w+\s+in\s+(paths::)?files_from_args\s*\(/.exec(init);
    const args = balanced(init, loop?.index ?? 0, '(');
    // 作業フォルダ（cwd）を渡す。std::env::current_dir（1 つ目の起動の今のフォルダ）を使わない
    expect(args ?? '').toMatch(/\bcwd\b/);
    expect(init).not.toMatch(/current_dir/);
    const forBody = balanced(init, loop?.index ?? 0, '{');
    expect(forBody ?? '').toMatch(/queue_open\s*\(/);
  });

  it('ファイルがあっても無くても、メインのウィンドウを最小化から戻して前に出す', () => {
    const init = initSource();
    expect(init).toMatch(/get_webview_window\s*\(\s*"main"\s*\)/);
    const loop = /for\s+\w+\s+in\s+(paths::)?files_from_args\s*\(/.exec(init);
    expect(loop).not.toBeNull();
    const forBody = balanced(init, loop?.index ?? 0, '{') ?? '';
    // for の中（ファイルがあるときだけ）ではなく、その外で呼ぶ
    const outside = init.replace(forBody, '');
    expect(outside).toMatch(/\.\s*unminimize\s*\(\s*\)/);
    expect(outside).toMatch(/\.\s*set_focus\s*\(\s*\)/);
    expect(forBody).not.toMatch(/set_focus|unminimize/);
  });

  it('2 つ目の起動を受けても、アプリを終わらせない（exit を呼ばない）', () => {
    expect(initSource()).not.toMatch(/\bexit\s*\(/);
  });
});

// ---------------------------------------------------------------- 最初の起動
describe('最初の起動（§6 T06「最初の起動（setup）と 2 つ目の起動の両方で使う」）', () => {
  it('setup は、起動の引数のすべてと今のフォルダを files_from_args に渡し、出てきたものを queue_open に渡す', () => {
    const setup = setupSource();
    expect(setup).toMatch(/\bargs_os\s*\(\s*\)/);
    expect(setup).toMatch(/files_from_args\s*\(/);
    expect(setup).toMatch(/current_dir\s*\(\s*\)/);
    expect(setup).toMatch(/queue_open\s*\(/);
    // 2 つ目の引数だけを見る、今までの形（args_os().nth(1)）は残さない
    expect(setup).not.toMatch(/\.\s*nth\s*\(/);
  });

  it('setup には #[cfg] を付けない（macOS でも Windows でも、最初の起動の引数を開く）', () => {
    const src = mainRs();
    const m = /\.setup\s*\(/.exec(src);
    expect(m).not.toBeNull();
    // setup の直前の、ひとつながりの式の中に #[cfg が入っていない
    const before = src.slice(0, m?.index ?? 0);
    const stmt = before.slice(before.lastIndexOf(';') + 1);
    expect(stmt).not.toMatch(/#\s*\[\s*cfg/);
  });

  it('macOS は今までどおり RunEvent::Opened で受け、その処理は #[cfg(target_os = "macos")] の中にある', () => {
    const src = mainRs();
    const at = src.search(/RunEvent::Opened\s*\{/);
    expect(at, 'RunEvent::Opened が無い').toBeGreaterThanOrEqual(0);
    expect(src.slice(Math.max(0, at - 200), at)).toMatch(/#\s*\[\s*cfg\s*\(\s*target_os\s*=\s*"macos"\s*\)\s*\]/);
  });
});

// ---------------------------------------------------------------- 依存と権限（H2・H4）
describe('依存と権限を変えない（H2・H4）', () => {
  it('single-instance は Windows だけの依存（[target.\'cfg(windows)\'.dependencies]）にある', () => {
    const toml = read('src-tauri', 'Cargo.toml');
    const sections = toml.split(/^(?=\[)/m);
    const holders = sections.filter((s) => /^tauri-plugin-single-instance\s*=/m.test(s)).map((s) => s.split('\n')[0]!.trim());
    expect(holders).toEqual(["[target.'cfg(windows)'.dependencies]"]);
  });

  it('single-instance のための権限・設定を足さない（JS 側の権限は要らない）', () => {
    expect(read('src-tauri', 'capabilities', 'default.json')).not.toMatch(/single-instance|single_instance/);
    const conf = JSON.parse(read('src-tauri', 'tauri.conf.json')) as { plugins?: Record<string, unknown> };
    expect(Object.keys(conf.plugins ?? {})).not.toContain('single-instance');
  });

  it('npm の依存に single-instance を足さない（2 つ目の起動は Rust 側だけで受ける）', () => {
    const pkg = JSON.parse(read('package.json')) as { dependencies?: Record<string, string> };
    expect(Object.keys(pkg.dependencies ?? {}).filter((d) => d.includes('single-instance'))).toEqual([]);
  });
});
