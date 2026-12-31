// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isCommand } from '../src/core/commands';
import type { FolderInfo } from '../src/ports/folders';
import type { MissingItem, Recent } from '../src/ports/recent';

// T03（指示書 §4.2・§4.3、H6・H12、§6 T03 の「注意」）のうち、Tauri を動かさないと試せない部分
// （src-tauri/src/main.rs のコマンド・メニュー・スレッド、src/platform/tauri-recent.ts）を、
// ソースの文字を読んで確かめる（tests/menu-rust.test.ts・tests/history-wiring.test.ts と同じやり方）。
// macOS の夜間の cargo check では #[cfg(windows)] の中を検査できないので、形はここで見る。
// メニューの並び・灰色・押したときの動きは目視で確かめる（設計メモ T03「目視確認」）。
// 関数の分け方は任せるので、「その関数か、そこから呼ぶ関数の中」を見る（expand）。

const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');
/** コメントを除く。文字列（"…"）の中の // は残す */
const stripRustComments = (src: string): string =>
  src.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m.startsWith('/') ? '' : m));
const stripTsComments = (src: string): string =>
  src.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m.startsWith('/') ? '' : m));
const mainRs = (): string => stripRustComments(read('src-tauri', 'src', 'main.rs'));
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** src[from] から後ろで最初の open から、対になる閉じかっこまでの中身。文字列の中のかっこは数えない */
const balanced = (src: string, from: number, open: '(' | '{' | '['): string | null => {
  const close = open === '(' ? ')' : open === '{' ? '}' : ']';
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

/**
 * かっこの中身を、いちばん外側のカンマで分ける。
 * < > は型の引数（`None::<&str>`・`Submenu<tauri::Wry>` のように、:: か名前の直後に空白なしで続く <）だけを数える。
 * 比べる演算子（a < b・a > b）や -> ・ => の > は数えない
 */
const splitArgs = (inner: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let angle = 0;
  let cur = '';
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < inner.length && inner[j] !== '"') j += inner[j] === '\\' ? 2 : 1;
      cur += inner.slice(i, j + 1);
      i = j;
      continue;
    }
    if ('([{'.includes(c)) depth += 1;
    if (')]}'.includes(c)) depth -= 1;
    const prev = inner[i - 1] ?? '';
    if (c === '<' && /[\w:]/.test(prev) && inner[i + 1] !== '=' && inner[i + 1] !== '<') angle += 1;
    if (c === '>' && angle > 0 && prev !== '-' && prev !== '=') angle -= 1;
    if (c === ',' && depth === 0 && angle === 0) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim() !== '') out.push(cur.trim());
  return out;
};

/** fn name の位置（無ければ -1） */
const fnAt = (src: string, name: string): number => src.search(new RegExp(`\\bfn\\s+${name}\\b`));
/** fn name の引数の部分 */
const paramsOf = (src: string, name: string): string => {
  const at = fnAt(src, name);
  return at < 0 ? '' : (balanced(src, at, '(') ?? '');
};
/** fn name の戻り値の型（-> から { まで） */
const returnOf = (src: string, name: string): string => {
  const at = fnAt(src, name);
  if (at < 0) return '';
  const params = balanced(src, at, '(') ?? '';
  const after = src.indexOf(params, at) + params.length + 1;
  const brace = src.indexOf('{', after);
  return src.slice(after, brace < 0 ? undefined : brace);
};
/** fn name の本体（{ … } の中身）。無ければ '' */
const fnBody = (src: string, name: string): string => {
  const at = fnAt(src, name);
  if (at < 0) return '';
  const params = balanced(src, at, '(') ?? '';
  return balanced(src, src.indexOf(params, at) + params.length, '{') ?? '';
};
/** fn の直前の属性（#[…] の並び） */
const attrsBefore = (src: string, at: number): string => {
  const tail = /((?:\s*#\s*\[[^\]]*\]\s*)*)\s*(?:pub\s+)?(?:async\s+)?$/.exec(src.slice(0, at));
  return tail?.[1] ?? '';
};
/** main.rs で定義している fn の名前 */
const fnNames = (src: string): string[] => [...src.matchAll(/\bfn\s+(\w+)/g)].map((m) => m[1]!);

/** 本体から spawn( … ) の引数（別のスレッドで動く所）を除いたもの */
const withoutSpawned = (body: string): string => {
  let out = body;
  for (;;) {
    const m = /\bspawn(?:_blocking)?\s*(?:::<[^>]*>\s*)?\(/.exec(out);
    if (m === null) return out;
    const inner = balanced(out, m.index + m[0].length - 1, '(') ?? '';
    const end = m.index + m[0].length + inner.length + 1;
    out = `${out.slice(0, m.index)}__spawned__${out.slice(end)}`;
  }
};

/**
 * body と、そこから呼ぶ main.rs の fn の本体を depth 段までつないだもの。
 * skipSpawned なら、spawn の中で呼ぶ fn はたどらない（その本体は別のスレッドで動く）
 */
const expand = (src: string, body: string, depth: number, skipSpawned = false): string => {
  const names = new Set(fnNames(src));
  const seen = new Set<string>();
  let out = body;
  let frontier = [body];
  for (let d = 0; d < depth; d += 1) {
    const next: string[] = [];
    for (const b of frontier) {
      const visible = skipSpawned ? withoutSpawned(b) : b;
      for (const m of visible.matchAll(/\b(\w+)\s*(?:::<[^>]*>\s*)?\(/g)) {
        const n = m[1]!;
        if (!names.has(n) || seen.has(n)) continue;
        seen.add(n);
        const nb = fnBody(src, n);
        next.push(nb);
        out += `\n${nb}`;
      }
    }
    frontier = next;
  }
  return out;
};

/** "text" か、その値を持つ const の名前のどれかを表す正規表現の部分 */
const literalOrConst = (src: string, text: string, prefix = false): string => {
  const value = prefix ? `${esc(text)}[^"]*` : esc(text);
  const consts = [...src.matchAll(new RegExp(`const\\s+(\\w+)\\s*:\\s*&(?:'static\\s+)?str\\s*=\\s*"${value}"\\s*;`, 'g'))].map((m) => `\\b${m[1]}\\b`);
  return [`"${value}`, ...consts].join('|');
};

// ================================================================ コマンド
describe('main.rs のコマンド（§4.2、H6）', () => {
  it('generate_handler! に remember_file・take_recent_folder を足し、今までのコマンドも残す', () => {
    const list = /generate_handler!\s*\[([^\]]*)\]/.exec(mainRs())?.[1] ?? '';
    const names = list.split(',').map((s) => s.trim().split('::').pop());
    for (const n of [
      'remember_file',
      'take_recent_folder',
      'restore_tabs',
      'remember_tabs',
      'read_image',
      'take_opened_files',
      'file_key',
      'choose_folder',
      'restore_folder',
      'list_folder',
      'allow_folder_file',
      // T08 で set_folder_menu を消した（§5.6。設計メモ T08）
    ]) {
      expect(names, n).toContain(n);
    }
  });

  it('remember_file は #[tauri::command] の非同期のコマンドで、path: String を受ける', () => {
    const src = mainRs();
    const at = fnAt(src, 'remember_file');
    expect(at, 'fn remember_file が無い').toBeGreaterThanOrEqual(0);
    const attrs = attrsBefore(src, at);
    expect(attrs).toMatch(/#\s*\[\s*tauri::command/);
    // ファイルに触るので、画面のスレッドで動かさない（async fn か #[tauri::command(async)]）
    const head = src.slice(at - 20, at + 40);
    expect(/\basync\s+fn\s+remember_file\b/.test(head) || /#\s*\[\s*tauri::command\s*\(\s*async\s*\)\s*\]/.test(attrs)).toBe(true);
    expect(paramsOf(src, 'remember_file')).toMatch(/\bpath\s*:\s*String\b/);
  });

  it('remember_file は is_allowed のパスだけを記録に入れ、許可を足さない（H6）。同じファイルかは file_key で比べ、push_recent で入れる', () => {
    const src = mainRs();
    const body = fnBody(src, 'remember_file');
    expect(body, 'fn remember_file が無い').not.toBe('');
    const deep = expand(src, body, 2);
    expect(deep).toMatch(/\bis_allowed\s*\(/);
    expect(deep).toMatch(/\bfile_key\s*\(/);
    expect(deep).toMatch(/\bpush_recent\s*\(/);
    expect(deep).toMatch(/\.\s*update\s*\(/);
    expect(deep).not.toMatch(/\ballow_(?:file|directory)\s*\(/);
  });

  it('take_recent_folder は引数（画面からのパス）を受けず、FolderInfo か null を返す', () => {
    const src = mainRs();
    const at = fnAt(src, 'take_recent_folder');
    expect(at, 'fn take_recent_folder が無い').toBeGreaterThanOrEqual(0);
    expect(attrsBefore(src, at)).toMatch(/#\s*\[\s*tauri::command/);
    // 受けてよいのは AppHandle・State・Window などだけ
    expect(paramsOf(src, 'take_recent_folder')).not.toMatch(/\bString\b|\bVec\b|\bPathBuf\b|&\s*str\b|\bOption\b|\bu64\b/);
    const ret = returnOf(src, 'take_recent_folder');
    expect(ret).toMatch(/\bOption\s*<\s*FolderInfo\s*>/);
  });

  it('allow_file を呼ぶ関数は、今までの所と restore_tabs だけ（最近使ったファイルは queue_open で許可する。H6）', () => {
    const src = mainRs();
    const starts = [...src.matchAll(/\bfn\s+(\w+)/g)].map((m) => ({ name: m[1] ?? '', at: m.index ?? 0 }));
    const callers = new Set<string>();
    for (const m of src.matchAll(/\ballow_file\s*\(/g)) callers.add(starts.filter((f) => f.at < (m.index ?? 0)).pop()?.name ?? '');
    expect([...callers].sort()).toEqual(['allow_folder_file', 'main', 'queue_open', 'restore_tabs']);
    expect(src).not.toMatch(/\ballow_directory\b/);
  });

  it('Store の鍵を持ったまま（update の中で）ファイルを調べない', () => {
    const src = mainRs();
    const re = /\.\s*update\s*\(/g;
    let count = 0;
    for (let m = re.exec(src); m !== null; m = re.exec(src)) {
      const inner = balanced(src, m.index + m[0].length - 1, '(') ?? '';
      const deep = expand(src, inner, 2);
      expect(deep, `update の中: ${inner.slice(0, 120)}`).not.toMatch(
        /\b(?:file_key|is_file|is_dir|is_openable_file|metadata|symlink_metadata|canonicalize|exists|read_dir|is_allowed|try_exists)\s*\(/,
      );
      count += 1;
    }
    // remember_tabs（T01）と、最近使ったものの変更（載せる・外す・消去）
    expect(count).toBeGreaterThanOrEqual(2);
  });

  it('ファイルの削除と外部コマンドの実行をしない（H5）', () => {
    const src = mainRs();
    expect(src).not.toMatch(/\bremove_(?:file|dir|dir_all)\s*\(/);
    expect(src).not.toMatch(/\bCommand::new\s*\(/);
  });
});

// ================================================================ メニュー
describe('「ファイル」メニューの「最近使ったファイル」「最近使ったフォルダ」（§4.2、H12）', () => {
  it('項目の id（recent-file:・recent-folder:・clear-recent-files・clear-recent-folders）と文字（最近使ったファイル・最近使ったフォルダ・一覧を消去）がある', () => {
    const src = mainRs();
    for (const t of ['"recent-file:', '"recent-folder:', '"clear-recent-files"', '"clear-recent-folders"', '"最近使ったファイル"', '"最近使ったフォルダ"', '"一覧を消去"']) {
      expect(src, t).toContain(t);
    }
  });

  it('項目の文字は labels で作る（同じ名前の見分けと & の扱い）。記録には push_recent で入れる', () => {
    const src = mainRs();
    expect(src).toMatch(/\blabels\s*\(/);
    expect(src).toMatch(/\bpush_recent\s*\(/);
  });

  it.each(['windows_menu', 'macos_menu'])('%s の「ファイル」で、「フォルダを開く...」のすぐ下に、区切り線でない項目が 2 つ並ぶ', (name) => {
    const src = mainRs();
    const body = fnBody(src, name);
    expect(body, `fn ${name} が無い`).not.toBe('');
    const m = /Submenu::with_items\s*\(\s*app\s*,\s*"ファイル"\s*,/.exec(body);
    expect(m, '「ファイル」の Submenu::with_items が無い').not.toBeNull();
    const args = splitArgs(balanced(body, m?.index ?? 0, '(') ?? '');
    const list = splitArgs(balanced(args[3] ?? '', 0, '[') ?? '');
    // 「フォルダを開く...」の項目: id が "open-folder" の MenuItem を入れた変数か、その場で作ったもの
    const varName = /let\s+(\w+)\s*=\s*MenuItem::with_id\s*\(\s*app\s*,\s*"open-folder"/.exec(body)?.[1];
    const idx = list.findIndex((e) => (varName !== undefined && new RegExp(`^&\\s*${varName}$`).test(e)) || /"open-folder"/.test(e));
    expect(idx, '「フォルダを開く...」が「ファイル」に無い').toBeGreaterThanOrEqual(0);
    const next = list.slice(idx + 1, idx + 3);
    expect(next).toHaveLength(2);
    for (const e of next) expect(e, '「フォルダを開く...」のすぐ下').not.toMatch(/separator/);
    // メニューの関数か、そこから呼ぶ関数で、2 つのサブメニューを作る
    const deep = expand(src, body, 2);
    expect(deep).toContain('"最近使ったファイル"');
    expect(deep).toContain('"最近使ったフォルダ"');
  });

  it('最近使ったものを扱う関数・型に #[cfg] を付けない（macOS の cargo check で Windows の分も確かめるため。§6 T03 注意）', () => {
    const src = mainRs();
    const touched = fnNames(src).filter((n) => {
      if (n === 'macos_menu' || n === 'main') return false;
      return /recent|最近使った|\bpush_recent\b|\blabels\s*\(/i.test(fnBody(src, n));
    });
    expect(touched.length, '最近使ったものを扱う関数が無い').toBeGreaterThan(0);
    for (const n of touched) {
      expect(attrsBefore(src, fnAt(src, n)), n).not.toMatch(/#\s*\[\s*cfg\s*\(/);
    }
    for (const m of src.matchAll(/\b(?:struct|enum|const|static)\s+(\w*(?:Recent|RECENT)\w*)/g)) {
      expect(attrsBefore(src, m.index ?? 0), m[1]).not.toMatch(/#\s*\[\s*cfg\s*\(/);
    }
  });

  it('最近使ったものの項目に、キーを登録しない（Windows・macOS とも。H12）', () => {
    const src = mainRs();
    const touched = fnNames(src).filter((n) => n !== 'macos_menu' && n !== 'windows_menu' && /recent|最近使った/i.test(fnBody(src, n)));
    for (const n of touched) {
      const b = fnBody(src, n);
      expect(b, n).not.toMatch(/CmdOrCtrl|CommandOrControl|\.accelerator\s*\(/);
      const re = /\bMenuItem::with_id\s*(?:::<[^>]*>\s*)?\(/g;
      for (let m = re.exec(b); m !== null; m = re.exec(b)) {
        const args = splitArgs(balanced(b, m.index + m[0].length - 1, '(') ?? '');
        expect(args[4] ?? '', `${n} の MenuItem の accelerator`).toMatch(/^None(?:\s*::\s*<[^>]*>)?$/);
      }
    }
  });

  it('空のときは使えない（灰色の）状態にする（set_enabled か、作るときの enabled を中身で決める）', () => {
    const src = mainRs();
    const bodies = fnNames(src)
      .filter((n) => n !== 'set_folder_menu')
      .map((n) => fnBody(src, n));
    // (1) set_enabled に中身から決めた値を渡す（set_enabled(!list.is_empty()) など）
    const byValue = bodies.some((b) => /\.set_enabled\s*\(\s*(?!true\s*\)|false\s*\))/.test(b));
    // (2) 中身が空かで分けて、set_enabled(false) を呼ぶ（if list.is_empty() { …set_enabled(false) } else { …set_enabled(true) } など）
    const byBranch = bodies.some(
      (b) => /\.set_enabled\s*\(\s*false\s*\)/.test(b) && /\bis_empty\s*\(\s*\)|\.len\s*\(\s*\)/.test(b),
    );
    // (3) 作るときの enabled を中身で決める
    const byCreate = bodies.some((b) => /Submenu::\w+\s*\([^;]*\bis_empty\s*\(\s*\)/.test(b));
    expect(byValue || byBranch || byCreate).toBe(true);
  });
});

// ================================================================ 作り直しとイベント
describe('作り直し・選んだとき・イベント（§4.2）', () => {
  it('作り直しは run_on_main_thread の中で、そのときの Store を読んで行う', () => {
    const src = mainRs();
    const re = /\brun_on_main_thread\s*\(/g;
    const insides: string[] = [];
    for (let m = re.exec(src); m !== null; m = re.exec(src)) {
      insides.push(expand(src, balanced(src, m.index + m[0].length - 1, '(') ?? '', 2));
    }
    expect(insides.length, 'run_on_main_thread が無い').toBeGreaterThan(0);
    expect(
      insides.some((t) => /\bStore\b/.test(t) && /\.\s*read\s*\(\s*\)/.test(t) && /\blabels\s*\(/.test(t)),
      'run_on_main_thread の中で Store を読み、labels で項目を作っていない',
    ).toBe(true);
  });

  /** root の fn から depth 段までに呼ぶ main.rs の fn の名前（root を含む。spawn の中で呼ぶものも含む） */
  const reachable = (src: string, root: string, depth: number): Set<string> => {
    const names = new Set(fnNames(src));
    const reach = new Set<string>([root]);
    let frontier = [root];
    for (let d = 0; d < depth; d += 1) {
      const next: string[] = [];
      for (const n of frontier) {
        for (const m of fnBody(src, n).matchAll(/\b(\w+)\s*(?:::<[^>]*>\s*)?\(/g)) {
          const c = m[1]!;
          if (names.has(c) && !reach.has(c)) {
            reach.add(c);
            next.push(c);
          }
        }
      }
      frontier = next;
    }
    return reach;
  };
  /** n を（reach の中で、何段かを経て）呼ぶ fn の名前 */
  const ancestors = (src: string, reach: Set<string>, n: string): Set<string> => {
    const out = new Set<string>();
    let frontier = [n];
    while (frontier.length > 0) {
      const next: string[] = [];
      for (const t of frontier) {
        for (const c of reach) {
          if (c === t || out.has(c) || c === n) continue;
          if (new RegExp(`\\b${t}\\s*(?:::<[^>]*>\\s*)?\\(`).test(fnBody(src, c))) {
            out.add(c);
            next.push(c);
          }
        }
      }
      frontier = next;
    }
    return out;
  };
  /** update( … ) の中（記録を書き換える所。push_recent に渡す same など）を除いたもの */
  const withoutUpdates = (text: string): string => {
    let out = text;
    for (let m = /\.\s*update\s*\(/.exec(out); m !== null; m = /\.\s*update\s*\(/.exec(out)) {
      const inner = balanced(out, m.index + m[0].length - 1, '(') ?? '';
      out = `${out.slice(0, m.index)}.__updated__${out.slice(m.index + m[0].length + inner.length + 1)}`;
    }
    return out;
  };

  /** run_on_main_thread を（その関数の中か、呼ぶ先で）使う、作り直しの関数の名前 */
  const rebuilders = (src: string): string[] => fnNames(src).filter((n) => n !== 'main' && /\brun_on_main_thread\s*\(/.test(fnBody(src, n)));
  const callsRebuild = (src: string, text: string): boolean =>
    /\brun_on_main_thread\s*\(/.test(text) || rebuilders(src).some((n) => new RegExp(`\\b${n}\\s*\\(`).test(text));

  it('setup で記録を open した後に、メニューを作り直す（メニューは setup より前に作られ、そのときは記録がまだ空）', () => {
    const src = mainRs();
    const start = src.search(/\.setup\s*\(/);
    expect(start).toBeGreaterThanOrEqual(0);
    const setup = balanced(src, start, '(') ?? '';
    const open = setup.search(/\.\s*open\s*\(/);
    expect(open, 'setup の中で Store の open を呼んでいない').toBeGreaterThanOrEqual(0);
    expect(callsRebuild(src, expand(src, setup.slice(open), 1))).toBe(true);
  });

  it('記録を変える所（remember_file・choose_folder）で作り直す。choose_folder は選んだフォルダを最近使ったフォルダに入れる', () => {
    const src = mainRs();
    expect(callsRebuild(src, expand(src, fnBody(src, 'remember_file'), 2)), 'remember_file').toBe(true);
    const choose = expand(src, fnBody(src, 'choose_folder'), 2);
    expect(choose).toMatch(/\bpush_recent\s*\(/);
    expect(callsRebuild(src, choose), 'choose_folder').toBe(true);
  });

  it('メニューで選んで記録が変わる所（最近使ったフォルダを先頭へ・無くなったものを外す・一覧を消去）でも作り直す', () => {
    // §4.2「記録が変わるたびに作り直す」。on_menu からたどれる fn のうち、記録を書き換える（.update( を呼ぶ）ものは、
    // その fn の中か、そこから呼ぶ fn で作り直す
    const src = mainRs();
    const reach = reachable(src, 'on_menu', 4);
    const changers = [...reach].filter((n) => n !== 'main' && /\.\s*update\s*\(/.test(fnBody(src, n)));
    expect(changers.length, 'on_menu からたどれる所で記録を書き換えていない').toBeGreaterThan(0);
    // 作り直すのは、その fn（か、そこから呼ぶ fn）でも、その fn を呼ぶ fn の本体でもよい（if forget(…) { 作り直し } など）。
    // 呼ぶ fn の側は、ほかの所で作り直していることで代わりにしないよう、本体だけを見る
    for (const n of changers) {
      const callers = [...reach].filter((c) => c !== n && new RegExp(`\\b${n}\\s*\\(`).test(fnBody(src, c)));
      const ok = callsRebuild(src, expand(src, fnBody(src, n), 1)) || callers.some((c) => callsRebuild(src, fnBody(src, c)));
      expect(ok, n).toBe(true);
    }
    // その種類の記録を空にする・外す・先頭に入れる
    const all = expand(src, fnBody(src, 'on_menu'), 5);
    expect(all, 'files を空にする').toMatch(/\.\s*files\s*(?:\.\s*clear\s*\(|=\s*(?:Vec::new|vec!|Default::default))/);
    expect(all, 'folders を空にする').toMatch(/\.\s*folders\s*(?:\.\s*clear\s*\(|=\s*(?:Vec::new|vec!|Default::default))/);
    expect(all, '無くなったものを外す').toMatch(/\.\s*(?:retain|remove|swap_remove)\s*\(/);
  });

  it('on_menu（か、そこから呼ぶ関数）が recent-file:・recent-folder:・clear-recent-files・clear-recent-folders を Rust の中で受ける', () => {
    const src = mainRs();
    const body = fnBody(src, 'on_menu');
    expect(body, 'fn on_menu が無い').not.toBe('');
    const deep = expand(src, body, 2);
    for (const t of ['recent-file:', 'recent-folder:']) expect(deep, t).toMatch(new RegExp(literalOrConst(src, t, true)));
    for (const t of ['clear-recent-files', 'clear-recent-folders']) expect(deep, t).toMatch(new RegExp(literalOrConst(src, t)));
  });

  it('選んだものの確かめ（is_openable_file・is_dir）は、メニューのイベントを受けたスレッドで行わず、spawn した先で行う', () => {
    const src = mainRs();
    const body = fnBody(src, 'on_menu');
    const all = expand(src, body, 4);
    expect(all, 'spawn が無い').toMatch(/\bspawn(?:_blocking)?\s*(?:::<[^>]*>\s*)?\(/);
    expect(all).toMatch(/\bis_openable_file\s*\(/);
    expect(all).toMatch(/\bis_dir\s*\(/);
    // ファイルは今の queue_open に渡す（許可して markmaid://open-files を送る）。フォルダは最近使ったフォルダの先頭へ
    expect(all).toMatch(/\bqueue_open\s*\(/);
    expect(all).toMatch(/\bpush_recent\s*\(/);
    // spawn の外（イベントを受けたスレッド）でたどれる所に、ファイルを調べる呼び出しが無い
    const onThread = withoutSpawned(expand(src, body, 3, true));
    expect(onThread).not.toMatch(/\b(?:is_openable_file|is_dir|is_file|queue_open|file_key|metadata|canonicalize|exists|try_exists)\s*\(/);
  });

  it('選んだパスは、そのときの記録（files・folders）にあるときだけ扱う（画面が作ったメニューの id では許可しない。H6）', () => {
    // core:default に core:menu:default が入っていて、画面からもメニューを作れるため（設計メモ T03「外部の事実」）
    const src = mainRs();
    const all = expand(src, fnBody(src, 'on_menu'), 4);
    expect(all).toMatch(/\bStore\b/);
    expect(all).toMatch(/\.\s*read\s*\(\s*\)/);
    // 書き方は任せる（.files.contains(…) でも、let list = if … { &saved.files } else { &saved.folders }; list.contains(…) でも、
    // 変数に入れてから調べても、iter().any / position / find でもよい）。
    // update( … ) の中（記録を書き換える所。push_recent に渡す same など）は数えない
    const outside = withoutUpdates(all);
    expect(outside, '記録の files を見ていない').toMatch(/\.\s*files\b(?!\s*\.\s*(?:clear|retain|push|insert|truncate)\s*\()/);
    expect(outside, '記録の folders を見ていない').toMatch(/\.\s*folders\b(?!\s*\.\s*(?:clear|retain|push|insert|truncate)\s*\()/);
    // ファイルを開く所（queue_open を呼ぶ fn）と、フォルダを確かめる所（is_dir を呼ぶ fn）は、その fn か、
    // それを呼ぶ（on_menu からたどれる）fn で、記録の中にあるかを調べる
    const member = /\.\s*(?:contains|iter\s*\(\s*\)\s*\.\s*(?:any|position|find))\s*\(/;
    const reach = reachable(src, 'on_menu', 4);
    for (const [what, use] of [
      ['ファイルを開く所（queue_open）', /\bqueue_open\s*\(/],
      ['フォルダを確かめる所（is_dir）', /\bis_dir\s*\(/],
    ] as const) {
      const users = [...reach].filter((n) => use.test(fnBody(src, n)));
      expect(users.length, `${what}が on_menu からたどれない`).toBeGreaterThan(0);
      for (const n of users) {
        const guarded = [n, ...ancestors(src, reach, n)].some((c) => member.test(withoutUpdates(fnBody(src, c))));
        expect(guarded, `${what}（${n}）の前に、記録の中にあるかを調べていない`).toBe(true);
      }
    }
  });

  it('無いものは markmaid://recent-missing、フォルダは markmaid://recent-folder を送る（emit）', () => {
    const src = mainRs();
    for (const e of ['markmaid://recent-folder', 'markmaid://recent-missing']) {
      expect(src, e).toContain(`"${e}"`);
      expect(src, `${e} を emit していない`).toMatch(new RegExp(`\\.emit\\s*\\(\\s*(?:${literalOrConst(src, e)})`));
    }
  });

  it('最近使ったフォルダを開くときも folder.json を書き換える（次の起動で戻るのは、最後に開いたフォルダ）', () => {
    const src = mainRs();
    const all = expand(src, fnBody(src, 'on_menu'), 5);
    expect(all).toMatch(/\bfolder_file\s*\(|\bFOLDER_FILE\b/);
  });
});

// ================================================================ 画面側の部品
describe('画面側の部品（§4.3）', () => {
  it('src/ports/recent.ts の形（型だけ）', () => {
    // 型検査（npx tsc --noEmit）で形を確かめる
    const info: FolderInfo = { id: 1, name: 'docs' };
    const items: MissingItem[] = [
      { kind: 'file', name: 'a.md' },
      { kind: 'folder', name: 'docs' },
    ];
    const fake: Recent = {
      rememberFile: async (_path: string) => {},
      takeFolder: async () => info,
      onFolder: async (_handler: () => void) => {},
      onMissing: async (handler: (item: MissingItem) => void) => {
        for (const i of items) handler(i);
      },
    };
    expect(typeof fake.rememberFile).toBe('function');
    expect(typeof fake.takeFolder).toBe('function');
  });

  const recentFile = path.resolve(repo, 'src', 'platform', 'tauri-recent.ts');
  const recentSrc = (): string => {
    expect(existsSync(recentFile), 'src/platform/tauri-recent.ts が無い').toBe(true);
    return existsSync(recentFile) ? stripTsComments(readFileSync(recentFile, 'utf8')) : '';
  };

  it('src/platform/tauri-recent.ts が tauriRecent（Recent の形）を export する', () => {
    expect(recentSrc()).toMatch(/export\s+const\s+tauriRecent\s*(?::\s*Recent\b|=[\s\S]*?\bsatisfies\s+Recent\b)/);
  });

  it('rememberFile は remember_file を { path } で、takeFolder は take_recent_folder を引数なしで呼ぶ', () => {
    const src = recentSrc();
    expect(src).toMatch(/import\s*\{[^}]*\binvoke\b[^}]*\}\s*from\s*['"]@tauri-apps\/api\/core['"]/);
    const m = /invoke\s*(?:<[^>]*>)?\s*\(\s*['"]remember_file['"]\s*,\s*\{([^}]*)\}\s*\)/.exec(src);
    expect(m, "invoke('remember_file', { … }) が無い").not.toBeNull();
    const keys = (m?.[1] ?? '')
      .split(',')
      .map((s) => s.trim().split(/\s*:/)[0])
      .filter((s) => s !== '');
    expect(keys).toEqual(['path']);
    expect(src).toMatch(/invoke\s*(?:<[^>]*>)?\s*\(\s*['"]take_recent_folder['"]\s*\)/);
  });

  it('onFolder は markmaid://recent-folder、onMissing は markmaid://recent-missing を listen し、中身（payload）を渡す', () => {
    const src = recentSrc();
    expect(src).toMatch(/import\s*\{[^}]*\blisten\b[^}]*\}\s*from\s*['"]@tauri-apps\/api\/event['"]/);
    expect(src).toMatch(/['"]markmaid:\/\/recent-folder['"]/);
    expect(src).toMatch(/['"]markmaid:\/\/recent-missing['"]/);
    expect(src).toMatch(/\.payload\b/);
    expect(src).not.toMatch(/\bfetch\s*\(|WebSocket|XMLHttpRequest|sendBeacon/);
  });

  it('今ある src/platform/ のファイルには足さない（§2「今あるテストを壊さない」）', () => {
    const dir = path.resolve(repo, 'src', 'platform');
    for (const f of readdirSync(dir)) {
      if (f === 'tauri-recent.ts' || !f.endsWith('.ts')) continue;
      expect(read('src', 'platform', f), f).not.toMatch(/remember_file|take_recent_folder|recent-folder|recent-missing|tauriRecent/);
    }
  });

  it('main.ts は tauriRecent を ./platform/tauri-recent から使い、openFrom で一覧を替える', () => {
    const src = stripTsComments(read('src', 'main.ts'));
    expect(src).toMatch(/import\s*\{[^}]*\btauriRecent\b[^}]*\}\s*from\s*['"]\.\/platform\/tauri-recent['"]/);
    for (const f of ['rememberFile', 'takeFolder', 'onFolder', 'onMissing', 'openFrom']) expect(src, f).toMatch(new RegExp(`\\.${f}\\s*\\(`));
    expect(src).toMatch(/\bonOpened\b/);
  });

  it('最近使ったものの id は、画面の操作（markmaid://menu の名前）にならない', () => {
    for (const id of ['recent-file:/docs/a.md', 'recent-folder:/docs', 'clear-recent-files', 'clear-recent-folders']) {
      expect(isCommand(id), id).toBe(false);
    }
  });
});
