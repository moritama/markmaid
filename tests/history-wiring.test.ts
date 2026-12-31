// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RestoredTabs, TabHistory } from '../src/ports/history';

// T01（指示書 §3.2・§3.3、H6）のうち、Tauri を動かさないと試せない部分
// （main.rs のコマンド restore_tabs・remember_tabs と登録、src/platform/tauri-history.ts）を、
// ソースの文字を読んで確かめる（tests/file-key-wiring.test.ts と同じやり方）。
// 動き（cargo check が通る）は夜間のスクリプトが確かめる。

const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');

/** コメントを除く。文字列（"…" など）の中の // は残す */
const stripComments = (src: string, quotes: RegExp): string =>
  src.replace(new RegExp(`${quotes.source}|\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*`, 'g'), (m) => (m.startsWith('/') ? '' : m));
const stripRustComments = (src: string): string => stripComments(src, /"(?:\\.|[^"\\])*"/);
const stripTsComments = (src: string): string => stripComments(src, /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/);

const mainRs = (): string => stripRustComments(read('src-tauri', 'src', 'main.rs'));

/** main.rs の、#[tauri::command] の fn name（行頭の } まで） */
const commandSource = (name: string): string => {
  const src = mainRs();
  const m = new RegExp(`#\\[tauri::command[^\\]]*\\]\\s*(?:pub\\s+)?(async\\s+)?fn\\s+${name}\\s*(?:<[^>]*>)?\\s*\\(`).exec(src);
  expect(m, `main.rs に #[tauri::command] の fn ${name} が無い`).not.toBeNull();
  const start = m?.index ?? 0;
  const end = src.indexOf('\n}', start);
  return src.slice(start, end < 0 ? undefined : end + 2);
};
/** 関数の引数の部分（最初の ( から、対応する ) まで） */
const paramsOf = (fn: string): string => {
  const open = fn.indexOf('(');
  let depth = 0;
  for (let i = open; i < fn.length; i += 1) {
    if (fn[i] === '(') depth += 1;
    if (fn[i] === ')') {
      depth -= 1;
      if (depth === 0) return fn.slice(open + 1, i);
    }
  }
  return fn.slice(open + 1);
};

describe('main.rs のコマンド（§3.2）', () => {
  it('mod history を持ち、history::Store を manage する', () => {
    const src = mainRs();
    expect(src).toMatch(/^\s*mod\s+history\s*;/m);
    expect(src).toMatch(/\.manage\s*\(\s*(?:history::)?Store\s*::\s*default\s*\(\s*\)\s*\)/);
  });

  it('generate_handler! に restore_tabs と remember_tabs を足し、今までのコマンドも残す', () => {
    const m = /generate_handler!\s*\[([^\]]*)\]/.exec(mainRs());
    expect(m, 'generate_handler! が無い').not.toBeNull();
    const names = (m?.[1] ?? '').split(',').map((s) => s.trim().split('::').pop());
    expect(names).toEqual(
      expect.arrayContaining([
        'restore_tabs',
        'remember_tabs',
        'read_image',
        'take_opened_files',
        'file_key',
        'choose_folder',
        'restore_folder',
        'list_folder',
        'allow_folder_file',
        // T08 で set_folder_menu を消した（§5.6「使わなくなる set_folder_menu…を消す」。設計メモ T08）
      ]),
    );
  });

  it('setup で、起動の引数を読むより前に、app_config_dir の history.txt を open する', () => {
    const src = mainRs();
    expect(src).toMatch(/"history\.txt"/);
    const start = src.search(/\.setup\s*\(/);
    expect(start, '.setup が無い').toBeGreaterThanOrEqual(0);
    const setup = src.slice(start);
    const open = setup.search(/\.\s*open\s*\(/);
    const args = setup.search(/files_from_args/);
    expect(open, 'setup の中で Store の open を呼んでいない').toBeGreaterThanOrEqual(0);
    expect(args).toBeGreaterThanOrEqual(0);
    expect(open, 'open が起動の引数を読むより後').toBeLessThan(args);
    // history.txt を組み立てる所（"history.txt" か、それを入れた const の名前を join する所）と同じ関数
    // （または setup の中）で、その前に app_config_dir() を使う。folder.json の app_config_dir は数えない
    const names = ['"history\\.txt"'];
    for (const m of src.matchAll(/\bconst\s+(\w+)\s*:\s*&\s*(?:'static\s+)?str\s*=\s*"history\.txt"\s*;/g)) names.push(`\\b${m[1]}\\b`);
    const join = new RegExp(`\\.\\s*join\\s*\\(\\s*&?\\s*(?:${names.join('|')})`, 'g');
    const joins = [...src.matchAll(join)].map((m) => m.index ?? 0);
    expect(joins.length, 'history.txt を join する所が無い').toBeGreaterThan(0);
    const withConfigDir = joins.filter((at) => {
      const before = src.slice(0, at);
      const last = (re: RegExp): number => [...before.matchAll(re)].pop()?.index ?? 0;
      const fnStart = Math.max(last(/\bfn\s+\w+/g), last(/\.setup\s*\(/g));
      return /app_config_dir\s*\(\s*\)/.test(src.slice(fnStart, at));
    });
    expect(withConfigDir.length, 'history.txt の場所を app_config_dir() から作っていない').toBeGreaterThan(0);
  });

  it('restore_tabs は async で引数を受けない。is_openable_file のものだけ allow_file し、paths・active・missing を返す', () => {
    const f = commandSource('restore_tabs');
    expect(f).toMatch(/^#\[tauri::command[^\]]*\]\s*(?:pub\s+)?async\s+fn/);
    // 画面からパスを受け取らない（H6）。受けてよいのは AppHandle・State・Window などだけ
    expect(paramsOf(f)).not.toMatch(/\bString\b|\bVec\b|\bPathBuf\b|&\s*str\b/);
    expect(f).toMatch(/is_openable_file\s*\(/);
    expect(f).toMatch(/fs_scope\s*\(\s*\)\s*\.\s*allow_file\s*\(/);
    expect(f).not.toMatch(/allow_directory/);
    // 戻り値の形
    const src = mainRs();
    const s = /#\[derive\([^\]]*Serialize[^\]]*\)\]\s*(?:pub\s+)?struct\s+\w+\s*\{([^}]*)\}/g;
    const bodies = [...src.matchAll(s)].map((m) => m[1] ?? '');
    const found = bodies.find((b) => /\bpaths\s*:/.test(b) && /\bactive\s*:/.test(b) && /\bmissing\s*:/.test(b));
    expect(found, 'paths・active・missing を持つ Serialize の struct が無い').toBeDefined();
    expect(found).toMatch(/\bpaths\s*:\s*Vec\s*<\s*String\s*>/);
    expect(found).toMatch(/\bactive\s*:\s*Option\s*<\s*String\s*>/);
    expect(found).toMatch(/\bmissing\s*:\s*(?:usize|u32|u64)\b/);
  });

  it('remember_tabs は async で paths・active を受け、is_allowed のものだけを記録する。許可を足さない（H6）', () => {
    const f = commandSource('remember_tabs');
    expect(f).toMatch(/^#\[tauri::command[^\]]*\]\s*(?:pub\s+)?async\s+fn/);
    const params = paramsOf(f);
    expect(params).toMatch(/\bpaths\s*:\s*Vec\s*<\s*String\s*>/);
    expect(params).toMatch(/\bactive\s*:\s*Option\s*<\s*String\s*>/);
    expect(f).toMatch(/fs_scope\s*\(\s*\)\s*\.\s*is_allowed\s*\(/);
    expect(f).toMatch(/\.\s*update\s*\(/);
    expect(f).not.toMatch(/allow_(?:file|directory)\s*\(/);
  });

  it('allow_file を呼ぶ関数は、今までの所と restore_tabs だけ（画面から受け取ったパスを許可しない）', () => {
    const src = mainRs();
    const fnStarts = [...src.matchAll(/\bfn\s+(\w+)/g)].map((m) => ({ name: m[1] ?? '', at: m.index ?? 0 }));
    const callers = new Set<string>();
    for (const m of src.matchAll(/\ballow_file\s*\(/g)) {
      const at = m.index ?? 0;
      const owner = fnStarts.filter((f) => f.at < at).pop();
      callers.add(owner?.name ?? '');
    }
    // queue_open・allow_folder_file・main（落とされたファイル）と、restore_tabs（記録から読んだパス）
    expect([...callers].sort()).toEqual(['allow_folder_file', 'main', 'queue_open', 'restore_tabs']);
  });
});

describe('画面側の部品（§3.3）', () => {
  it('src/ports/history.ts の形（型だけ）', () => {
    // 型検査（npx tsc --noEmit）で形を確かめる。動きは無い
    const restored: RestoredTabs = { paths: ['/docs/a.md'], active: null, missing: 0 };
    const fake: TabHistory = {
      restoreTabs: async () => restored,
      rememberTabs: async (_paths: string[], _active: string | null) => {},
    };
    expect(typeof fake.restoreTabs).toBe('function');
    expect(typeof fake.rememberTabs).toBe('function');
  });

  it('src/platform/tauri-history.ts が tauriHistory を export し、restore_tabs と remember_tabs（{ paths, active }）を呼ぶ', () => {
    const file = path.resolve(repo, 'src', 'platform', 'tauri-history.ts');
    expect(existsSync(file), 'src/platform/tauri-history.ts が無い').toBe(true);
    const src = stripTsComments(readFileSync(file, 'utf8'));
    // 型は TabHistory（注釈でも satisfies でもよい）
    expect(src).toMatch(/export\s+const\s+tauriHistory\s*(?::\s*TabHistory\b|=[\s\S]*?\bsatisfies\s+TabHistory\b)/);
    expect(src).toMatch(/invoke\s*(?:<[^>]*>)?\s*\(\s*['"]restore_tabs['"]\s*\)/);
    // remember_tabs の引数は、キー paths と active を持つオブジェクト（順番・省略記法は問わない）
    const m = /invoke\s*(?:<[^>]*>)?\s*\(\s*['"]remember_tabs['"]\s*,\s*\{([^}]*)\}\s*\)/.exec(src);
    expect(m, "invoke('remember_tabs', { … }) が無い").not.toBeNull();
    const keys = (m?.[1] ?? '')
      .split(',')
      .map((s) => s.trim().split(/\s*:/)[0])
      .filter((s) => s !== '')
      .sort();
    expect(keys).toEqual(['active', 'paths']);
  });

  it('今ある src/platform/ のファイルには足さない（§2「今あるテストを壊さない」）', () => {
    const dir = path.resolve(repo, 'src', 'platform');
    for (const f of readdirSync(dir)) {
      if (f === 'tauri-history.ts' || !f.endsWith('.ts')) continue;
      expect(read('src', 'platform', f), f).not.toMatch(/restore_tabs|remember_tabs|tauriHistory/);
    }
  });

  it('src/core/tab-memory.ts は Tauri と画面に頼らない（H1）', () => {
    const file = path.resolve(repo, 'src', 'core', 'tab-memory.ts');
    expect(existsSync(file), 'src/core/tab-memory.ts が無い').toBe(true);
    const src = stripTsComments(readFileSync(file, 'utf8'));
    expect(src).not.toMatch(/@tauri-apps|\/platform\/|\/ui\//);
    expect(src).not.toMatch(/\b(?:document|window)\s*\./);
  });
});
