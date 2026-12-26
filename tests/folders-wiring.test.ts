// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FolderEntry, FolderInfo, FolderListing, Folders } from '../src/ports/folders';

// T03（指示書 §4.2・§4.3、H1・H5・H6）のうち、Tauri を動かさないと試せない部分（コマンドの形と登録、
// Rust 側のダイアログ、画面側の呼び出し）を、ソースの文字を読んで確かめる（tests/file-key-wiring.test.ts と同じやり方）。
// 読み取りの判定そのものは tests/folders-rust.test.ts。

// Vitest の実行場所（リポジトリ直下）から数える
const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');
/** コメントを除く。文字列（"…"・'…'・`…`）の中の // は残す */
const stripComments = (src: string, quotes: RegExp): string =>
  src.replace(new RegExp(`${quotes.source}|\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*`, 'g'), (m) => (m.startsWith('/') ? '' : m));
const stripRustComments = (src: string): string => stripComments(src, /"(?:\\.|[^"\\])*"/);
const stripTsComments = (src: string): string => stripComments(src, /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/);
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

const COMMANDS = ['choose_folder', 'restore_folder', 'list_folder', 'allow_folder_file'] as const;

const mainRs = (): string => stripRustComments(read('src-tauri', 'src', 'main.rs'));

/** main.rs の、#[tauri::command] の fn name（属性から、行頭の } まで） */
const commandSource = (name: string): string => {
  const src = mainRs();
  const m = new RegExp(`#\\[tauri::command[^\\]]*\\]\\s*(?:pub\\s+)?(?:async\\s+)?fn\\s+${name}\\s*(?:<[^>]*>)?\\s*\\(`).exec(src);
  expect(m, `main.rs に #[tauri::command] の fn ${name} が無い`).not.toBeNull();
  const start = m?.index ?? 0;
  const end = src.indexOf('\n}', start);
  return src.slice(start, end < 0 ? undefined : end + 2);
};

/** fn の引数を、上の段のカンマで分けたもの（例: ["app: tauri::AppHandle", "id: u64", "relative: String"]） */
const paramsOf = (fnSource: string): string[] => {
  const open = fnSource.indexOf('(', fnSource.indexOf('fn '));
  let depth = 0;
  let cur = '';
  const out: string[] = [];
  for (let i = open + 1; i < fnSource.length; i += 1) {
    const c = fnSource[i]!;
    if (c === ')' && depth === 0) break;
    if (c === '(' || c === '<' || c === '[') depth += 1;
    if (c === ')' || c === '>' || c === ']') depth -= 1;
    if (c === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  if (cur.trim() !== '') out.push(cur.trim());
  return out;
};
/** 画面側から受け取る文字列・パスの引数（State・AppHandle・WebviewWindow などを除く） */
const textParams = (fnSource: string): string[] =>
  paramsOf(fnSource)
    .filter((p) => /:\s*(?:&\s*str|String|(?:std::path::)?PathBuf|&\s*(?:std::path::)?Path)\s*$/.test(p))
    .map((p) => p.split(':')[0]!.trim());

describe('コマンド（§4.2、src-tauri/src/main.rs）', () => {
  it('mod folders; があり、4 つのコマンドが #[tauri::command] の async fn である（メインのスレッドを止めない）', () => {
    expect(mainRs()).toMatch(/\bmod\s+folders\s*;/);
    for (const name of COMMANDS) {
      expect(commandSource(name), name).toMatch(new RegExp(`async\\s+fn\\s+${name}\\b`));
    }
  });

  it('generate_handler! に 4 つとも登録し、今までのコマンドも残す', () => {
    const m = /generate_handler!\s*\[([^\]]*)\]/.exec(mainRs());
    expect(m, 'generate_handler! が無い').not.toBeNull();
    const names = (m?.[1] ?? '').split(',').map((s) => s.trim().split('::').pop());
    expect(names).toEqual(expect.arrayContaining([...COMMANDS, 'read_image', 'take_opened_files', 'file_key']));
  });

  it('画面側からフォルダのパスを受け取らない: choose_folder・restore_folder は文字列を受けず、list_folder・allow_folder_file が受ける文字列は relative だけ', () => {
    expect(textParams(commandSource('choose_folder'))).toEqual([]);
    expect(textParams(commandSource('restore_folder'))).toEqual([]);
    for (const name of ['list_folder', 'allow_folder_file']) {
      const f = commandSource(name);
      expect(textParams(f), name).toEqual(['relative']);
      // 番号 id を整数で受ける
      expect(paramsOf(f).some((p) => /^id\s*:\s*(?:u8|u16|u32|u64|usize|i32|i64)$/.test(p)), `${name} に id: 整数 が無い`).toBe(true);
    }
  });

  it('choose_folder は Rust 側のダイアログ（blocking_pick_folder）で、ウィンドウを親にして選ぶ（H6・§7.1）', () => {
    const f = commandSource('choose_folder');
    expect(f).toMatch(/\.blocking_pick_folder\s*\(\s*\)/);
    expect(f).toMatch(/\.set_parent\s*\(/);
    expect(paramsOf(f).some((p) => /:\s*(?:tauri::)?WebviewWindow\b/.test(p)), 'tauri::WebviewWindow を引数で受けていない').toBe(true);
  });

  it('選んだフォルダは、アプリの設定フォルダ（app_config_dir）の folder.json に書き、restore_folder で読む', () => {
    const src = mainRs();
    expect(src).toMatch(/\bapp_config_dir\s*\(\s*\)/);
    expect(src).toMatch(/"folder\.json"/);
  });

  it('list_folder は folders::list_folder を通し、kind を "folder" か "file" で返す', () => {
    const src = mainRs();
    expect(commandSource('list_folder')).toMatch(/\bfolders::list_folder\s*\(|\blist_folder\s*\(\s*&/);
    expect(src).toMatch(/"folder"/);
    expect(src).toMatch(/"file"/);
    expect(src).toMatch(/\btruncated\b/);
  });

  it('allow_folder_file は resolve_file で確かめ、allow_file で 1 件だけ許可する（H5）', () => {
    const f = commandSource('allow_folder_file');
    expect(f).toMatch(/\bresolve_file\s*\(/);
    expect(f).toMatch(/\.allow_file\s*\(/);
  });

  it('どのコマンドも allow_directory を使わない。フォルダ・一覧を読むコマンドは許可を足さない', () => {
    const all = walk(path.resolve(repo, 'src-tauri', 'src'))
      .filter((f) => f.endsWith('.rs'))
      .map((f) => stripRustComments(readFileSync(f, 'utf8')))
      .join('\n');
    expect(all).not.toMatch(/allow_directory/);
    for (const name of ['choose_folder', 'restore_folder', 'list_folder']) {
      expect(commandSource(name), name).not.toMatch(/\.allow_file\s*\(/);
    }
  });

  it('開いているフォルダは Rust が持つ（folders::OpenFolder を manage する）', () => {
    // 作り方（::default()・::new()・変数を通す など）は問わない。.manage( の中に直接 OpenFolder を書くか、
    // OpenFolder で作った変数を .manage( に渡していればよい（テストレビューへの対応 4a）
    const src = mainRs();
    const direct = /\.manage\s*\(\s*(?:(?:crate::)?folders::)?OpenFolder\b/.test(src);
    const viaVar = [...src.matchAll(/\blet\s+(?:mut\s+)?(\w+)\s*(?::[^=;]*)?=\s*(?:(?:crate::)?folders::)?OpenFolder\b/g)].some((m) =>
      new RegExp(`\\.manage\\s*\\(\\s*${m[1]}\\s*\\)`).test(src),
    );
    expect(direct || viaVar, 'OpenFolder を .manage( に渡していない').toBe(true);
  });
});

describe('src-tauri/src/folders.rs（§4.1「標準ライブラリだけで書く」）', () => {
  it('あり、tauri・serde などの crate を使わない（crate::paths はよい）', () => {
    const file = path.resolve(repo, 'src-tauri', 'src', 'folders.rs');
    expect(existsSync(file), 'src-tauri/src/folders.rs が無い').toBe(true);
    const src = stripRustComments(readFileSync(file, 'utf8'));
    expect(src).not.toMatch(/\btauri\w*::|\bserde\w*::|\bextern\s+crate\b|#\[derive\([^)]*\bSerialize\b/);
    expect(src).toMatch(/pub\s+const\s+MAX_ENTRIES\s*:\s*usize\s*=\s*2_?000\s*;/);
  });
});

describe('画面側（§4.3）', () => {
  it('src/ports/folders.ts は形だけ（Tauri を import しない。H1）', () => {
    const file = path.resolve(repo, 'src', 'ports', 'folders.ts');
    expect(existsSync(file), 'src/ports/folders.ts が無い').toBe(true);
    const src = stripTsComments(readFileSync(file, 'utf8'));
    expect(src).not.toMatch(/@tauri-apps/);
    for (const name of ['FolderInfo', 'FolderEntry', 'FolderListing', 'Folders']) {
      expect(src, name).toMatch(new RegExp(`export\\s+(?:interface|type)\\s+${name}\\b`));
    }
  });

  it('Folders の形どおりの偽物が作れる（型検査で確かめる）', async () => {
    const info: FolderInfo = { id: 3, name: 'メモ 帳' };
    const entries: FolderEntry[] = [
      { name: 'a b.md', relative: 'sub/a b.md', path: '/docs/sub/a b.md', kind: 'file' },
      { name: 'sub', relative: 'sub', path: '/docs/sub', kind: 'folder' },
    ];
    const listing: FolderListing = { entries, truncated: false };
    const fake: Folders = {
      choose: async () => info,
      restore: async () => null,
      list: async (id: number, relative: string) => (id === info.id && relative === 'sub' ? listing : { entries: [], truncated: true }),
      allowFile: async (_id: number, relative: string) => `/docs/${relative}`,
    };
    expect(await fake.choose()).toEqual({ id: 3, name: 'メモ 帳' });
    expect(await fake.restore()).toBeNull();
    const got: FolderListing = await fake.list(3, 'sub');
    expect(got.entries.map((e: FolderEntry) => e.kind)).toEqual(['file', 'folder']);
    expect(await fake.allowFile(3, 'sub/a b.md')).toBe('/docs/sub/a b.md');
  });

  const platform = (): string => {
    const file = path.resolve(repo, 'src', 'platform', 'tauri-folders.ts');
    expect(existsSync(file), 'src/platform/tauri-folders.ts が無い').toBe(true);
    return stripTsComments(readFileSync(file, 'utf8'));
  };
  /** invoke('<cmd>' …) の、閉じかっこまで */
  const invokeOf = (src: string, cmd: string): string => {
    const m = new RegExp(`invoke\\s*(?:<[^(]*>)?\\s*\\(\\s*['"\`]${cmd}['"\`]`).exec(src);
    expect(m, `invoke('${cmd}', …) が無い`).not.toBeNull();
    const start = m?.index ?? 0;
    const end = src.indexOf(')', start + (m?.[0].length ?? 0));
    return src.slice(start, end < 0 ? undefined : end + 1);
  };

  it('src/platform/tauri-folders.ts は tauriFolders を export し、4 つのコマンドを invoke で呼ぶ', () => {
    const src = platform();
    expect(src).toMatch(/export\s+const\s+tauriFolders\b/);
    expect(src).toMatch(/from\s*['"]@tauri-apps\/api\/core['"]/);
    for (const cmd of COMMANDS) invokeOf(src, cmd);
  });

  it('tauriFolders は Folders の形（§4.3「export const tauriFolders: Folders」。型検査で確かめる）', () => {
    // 実行時には import しない（型だけ）。メソッドの名前・引数・戻り値の型が Folders と合わなければ、npx tsc --noEmit が失敗する
    type Actual = (typeof import('../src/platform/tauri-folders'))['tauriFolders'];
    const asFolders = (x: Actual): Folders => x;
    expect(typeof asFolders).toBe('function');
  });

  it('list_folder・allow_folder_file には id と relative を渡し、choose_folder・restore_folder にはパスを渡さない', () => {
    const src = platform();
    for (const cmd of ['list_folder', 'allow_folder_file']) {
      const call = invokeOf(src, cmd);
      expect(call, cmd).toMatch(/\bid\b/);
      expect(call, cmd).toMatch(/\brelative\b/);
    }
    for (const cmd of ['choose_folder', 'restore_folder']) {
      expect(invokeOf(src, cmd), cmd).not.toMatch(/\bpath\b|\broot\b|\bfolder\s*:/);
    }
  });

  it('JS のフォルダ選択（dialog の open({ directory: true })）を、src のどこでも使わない（H6）', () => {
    for (const f of walk(path.resolve(repo, 'src')).filter((x) => x.endsWith('.ts'))) {
      const src = stripTsComments(readFileSync(f, 'utf8'));
      expect(src, path.relative(repo, f)).not.toMatch(/\bdirectory\s*:\s*true\b/);
    }
    expect(platform()).not.toMatch(/@tauri-apps\/plugin-dialog/);
  });
});
