// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// T05（指示書 §5.3、H11、§6 T05 の「注意」）のうち、Tauri を動かさないと試せないメニュー（src-tauri/src/main.rs）を、
// ソースの文字を読んで確かめる（tests/tabs-static.test.ts・tests/single-instance-static.test.ts と同じやり方）。
// macOS の夜間の cargo check では #[cfg(windows)] の中を検査できないので、Windows のメニューの形はここで見る。
// 項目の並び・押したときの動き・灰色の見た目は目視で確かめる（設計メモ T05「目視確認」）。
// 項目の文言の細部（「開く...」の点の数など）は見ない。見るのは id・キーの文字・使える/使えない・登録の有無。

// Vitest の実行場所（リポジトリ直下）から数える
const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');
/** コメントを除く。文字列（"…"）の中の // は残す（"markmaid://menu" を壊さない） */
const stripRustComments = (src: string): string =>
  src.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m.startsWith('/') ? '' : m));
const mainRs = (): string => stripRustComments(read('src-tauri', 'src', 'main.rs'));

/**
 * src[from] から後ろで最初の open から、対になる閉じかっこまでの中身。
 * 文字列（"…"）の中のかっこは数えない。見つからなければ null
 */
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

/** かっこの中身を、いちばん外側のカンマで分ける（文字列・入れ子のかっこの中のカンマでは分けない） */
const splitArgs = (inner: string): string[] => {
  const out: string[] = [];
  let depth = 0;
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
    if ('([{<'.includes(c)) depth += 1;
    if (')]}>'.includes(c)) depth -= 1;
    if (c === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim() !== '') out.push(cur.trim());
  return out;
};

/** fn name の本体（{ … } の中身）。無ければ null */
const fnBody = (src: string, name: string): string | null => {
  const m = new RegExp(`\\bfn\\s+${name}\\b`).exec(src);
  if (m === null) return null;
  return balanced(src, m.index, '{');
};

/** fn name の直前の属性（#[…] の並び）。fn の前の、空白と属性だけの部分 */
const attrsBefore = (src: string, re: RegExp): string => {
  const m = re.exec(src);
  if (m === null) return '';
  const before = src.slice(0, m.index);
  const tail = /((?:\s*#\s*\[[^\]]*\]\s*)*)\s*$/.exec(before);
  return tail?.[1] ?? '';
};

interface Item {
  id: string;
  text: string;
  enabled: string;
  accel: string;
}
/** body の中の MenuItem::with_id( … ) を、引数ごとに読む */
const menuItems = (body: string): Item[] => {
  const items: Item[] = [];
  const re = /\bMenuItem::with_id\s*(?:::<[^>]*>\s*)?\(/g;
  for (let m = re.exec(body); m !== null; m = re.exec(body)) {
    const inner = balanced(body, m.index + m[0].length - 1, '(');
    if (inner === null) continue;
    const args = splitArgs(inner);
    items.push({ id: args[1] ?? '', text: args[2] ?? '', enabled: args[3] ?? '', accel: args[4] ?? '' });
  }
  return items;
};
const itemFor = (items: Item[], id: string): Item | undefined => items.find((i) => i.id === id);

/** const NAME: &str = "…"; の値 */
const constValue = (src: string, name: string): string | null =>
  new RegExp(`const\\s+${name}\\s*:\\s*&(?:'static\\s+)?str\\s*=\\s*("(?:\\\\.|[^"\\\\])*")\\s*;`).exec(src)?.[1] ?? null;

/** id の引数が、その名前（文字列）か、その値を持つ定数を指すか */
const idIs = (src: string, arg: string, constName: string): boolean => arg === constName || arg === constValue(src, constName);

const nonAscii = /[^\x00-\x7f]/;

/**
 * 「一覧を出す・隠す」の項目を FolderMenuItem に覚える所。メニューの関数の中に直接書くか、
 * FolderMenuItem を使う別の関数（set_folder_menu・main のほか）を呼ぶ
 */
const remembersFolderItem = (src: string, menuBody: string): boolean => {
  if (/\bFolderMenuItem\b/.test(menuBody)) return true;
  const helpers = [...src.matchAll(/\bfn\s+(\w+)/g)]
    .map((m) => m[1]!)
    .filter((n) => !['main', 'set_folder_menu', 'windows_menu', 'macos_menu'].includes(n))
    .filter((n) => /\bFolderMenuItem\b/.test(fnBody(src, n) ?? ''));
  return helpers.some((n) => new RegExp(`\\b${n}\\s*\\(`).test(menuBody));
};

// 操作の名前と、Windows で右に出すキーの文字（§5.3 の表）。null は、キーの文字を出さない項目
const WINDOWS_KEYS: [string, string | null][] = [
  ['new', 'Ctrl+N'],
  ['open', 'Ctrl+O'],
  ['open-folder', null],
  ['save', 'Ctrl+S'],
  ['save-as', 'Ctrl+Shift+S'],
  ['find', 'Ctrl+F'],
  ['toggle-mode', 'Ctrl+E'],
  ['toggle-sidebar', 'Ctrl+B'],
  ['next-tab', 'Ctrl+Tab'],
  ['previous-tab', 'Ctrl+Shift+Tab'],
];
// macOS で登録するキー（§5.3 の表。次のタブ・前のタブは macOS でも Ctrl）。null は、キーを登録しない項目
const MAC_KEYS: [string, string | null][] = [
  ['new', 'CmdOrCtrl+N'],
  ['open', 'CmdOrCtrl+O'],
  ['open-folder', null],
  ['save', 'CmdOrCtrl+S'],
  ['save-as', 'CmdOrCtrl+Shift+S'],
  ['find', 'CmdOrCtrl+F'],
  ['toggle-mode', 'CmdOrCtrl+E'],
  ['toggle-sidebar', 'CmdOrCtrl+B'],
  ['next-tab', 'Ctrl+Tab'],
  ['previous-tab', 'Ctrl+Shift+Tab'],
];
const NONE = /^None(?:\s*::\s*<[^>]*>)?$/;

// ================================================================ Windows
describe('windows_menu（§5.3、H11「Windows のメニューには、キーを登録しない」）', () => {
  const body = (): string => {
    const b = fnBody(mainRs(), 'windows_menu');
    expect(b, 'fn windows_menu が無い').not.toBeNull();
    return b ?? '';
  };

  it('#[cfg] を付けず（macOS の cargo check でも型を確かめる）、#[cfg_attr(not(windows), allow(dead_code))] を付ける', () => {
    const src = mainRs();
    const attrs = attrsBefore(src, /\bfn\s+windows_menu\b/);
    expect(src).toMatch(/\bfn\s+windows_menu\b/);
    expect(attrs).not.toMatch(/#\s*\[\s*cfg\s*\(/);
    expect(attrs).toMatch(/#\s*\[\s*cfg_attr\s*\(\s*not\s*\(\s*windows\s*\)\s*,\s*allow\s*\(\s*dead_code\s*\)\s*\)\s*\]/);
  });

  it('「ファイル」「編集」「表示」「ヘルプ」の 4 つがある', () => {
    const b = body();
    for (const name of ['ファイル', '編集', '表示', 'ヘルプ']) {
      expect(b, name).toMatch(new RegExp(`Submenu::with_items\\s*\\(\\s*app\\s*,\\s*"${name}"`));
    }
  });

  it.each(WINDOWS_KEYS)('%s の項目があり、文字の \\t の後ろにキーの文字（%s）を書き、accelerator は None', (id, keyText) => {
    const item = itemFor(menuItems(body()), `"${id}"`);
    expect(item, `MenuItem::with_id(app, "${id}", …) が無い`).toBeDefined();
    if (item === undefined) return;
    expect(item.accel, `${id} の accelerator`).toMatch(NONE);
    expect(item.text.startsWith('"') && item.text.endsWith('"'), `${id} の文字は文字列で直接書く`).toBe(true);
    const [label, after] = item.text.slice(1, -1).split('\\t');
    expect(label ?? '', `${id} の文字は日本語`).toMatch(nonAscii);
    if (keyText === null) expect(after, `${id} にはキーの文字を出さない`).toBeUndefined();
    else expect(after, `${id} の \\t の後ろ`).toBe(keyText);
  });

  it('「タブを閉じる」（今の id）は \\tCtrl+W、「終了」（今の id）は \\tAlt+F4。どちらも accelerator は None', () => {
    const src = mainRs();
    const items = menuItems(body());
    const close = items.find((i) => idIs(src, i.id, 'CLOSE_TAB_ID'));
    const quit = items.find((i) => idIs(src, i.id, 'QUIT_ID'));
    expect(close, 'CLOSE_TAB_ID の項目が無い').toBeDefined();
    expect(quit, 'QUIT_ID の項目が無い').toBeDefined();
    expect(close?.text).toMatch(/^"[^"\\]*[^\x00-\x7f][^"\\]*\\tCtrl\+W"$/);
    expect(quit?.text).toMatch(/^"[^"\\]*[^\x00-\x7f][^"\\]*\\tAlt\+F4"$/);
    expect(close?.accel).toMatch(NONE);
    expect(quit?.accel).toMatch(NONE);
  });

  it('どの MenuItem にも accelerator を登録しない。CmdOrCtrl も、builder の accelerator も使わない', () => {
    const b = body();
    const items = menuItems(b);
    expect(items.length).toBeGreaterThanOrEqual(12);
    for (const i of items) expect(i.accel, `${i.id} の accelerator`).toMatch(NONE);
    expect(b).not.toMatch(/CmdOrCtrl|CommandOrControl/);
    expect(b).not.toMatch(/\.accelerator\s*\(|MenuItemBuilder|CheckMenuItem|IconMenuItem/);
  });

  it('「一覧を出す・隠す」は、初めは使えない（enabled が false）。ほかの項目は使える', () => {
    const items = menuItems(body());
    expect(itemFor(items, '"toggle-sidebar"')?.enabled).toBe('false');
    for (const [id] of WINDOWS_KEYS.filter(([x]) => x !== 'toggle-sidebar')) {
      expect(itemFor(items, `"${id}"`)?.enabled, id).toBe('true');
    }
  });

  it('編集の項目（元に戻す・やり直す・切り取り・コピー・貼り付け・すべて選択）は PredefinedMenuItem で、文字は日本語', () => {
    const b = body();
    for (const k of ['undo', 'redo', 'cut', 'copy', 'paste', 'select_all']) {
      const m = new RegExp(`PredefinedMenuItem::${k}\\s*\\(`).exec(b);
      expect(m, `PredefinedMenuItem::${k} が無い`).not.toBeNull();
      const args = splitArgs(balanced(b, (m?.index ?? 0) + (m?.[0].length ?? 1) - 1, '(') ?? '');
      expect(args[1] ?? '', `${k} の文字`).toMatch(/^Some\s*\(\s*"[^"]*[^\x00-\x7f][^"]*"\s*\)$/);
    }
  });

  it('「バージョン情報」は PredefinedMenuItem::about で、文字は日本語。名前と版（AboutMetadata の version）を渡す', () => {
    // muda 0.22.3 の Windows は、AboutMetadata が None だと何も出さない（設計メモ T05「外部の事実」）
    const b = body();
    const m = /PredefinedMenuItem::about\s*\(/.exec(b);
    expect(m, 'PredefinedMenuItem::about が無い').not.toBeNull();
    const args = splitArgs(balanced(b, (m?.index ?? 0) + (m?.[0].length ?? 1) - 1, '(') ?? '');
    expect(args[1] ?? '').toMatch(/^Some\s*\(\s*"[^"]*[^\x00-\x7f][^"]*"\s*\)$/);
    expect(args[2] ?? '').toMatch(/^Some\s*\(/);
    // AboutMetadata は、引数の中に直に書いても、変数に入れても、AboutMetadataBuilder で作ってもよい（テストレビューへの対応）。
    // windows_menu の中のどこかで、名前と版を Some で渡していることを見る
    expect(b).toMatch(/\bversion\s*:\s*Some\s*\(|\.version\s*\(\s*Some\s*\(/);
    expect(b).toMatch(/\bname\s*:\s*Some\s*\(|\.name\s*\(\s*Some\s*\(/);
    // 名前と版は、アプリの情報（package_info()）から取る。版の文字を直に書かない
    expect(b).toMatch(/package_info\s*\(\s*\)/);
    expect(b).not.toMatch(/\bversion\s*:\s*Some\s*\(\s*"|\.version\s*\(\s*Some\s*\(\s*"/);
  });

  it('使わない項目（終了・窓を閉じる・フルスクリーンの PredefinedMenuItem）を置かない', () => {
    expect(body()).not.toMatch(/PredefinedMenuItem::(?:quit|close_window|fullscreen)\b/);
  });

  it('「一覧を出す・隠す」の項目を、manage した FolderMenuItem に覚える（直接か、FolderMenuItem を使う関数を呼ぶ）', () => {
    expect(remembersFolderItem(mainRs(), body())).toBe(true);
  });
});

// ================================================================ macOS
describe('macos_menu（§5.3）', () => {
  const body = (): string => {
    const b = fnBody(mainRs(), 'macos_menu');
    expect(b, 'fn macos_menu が無い').not.toBeNull();
    return b ?? '';
  };

  it('#[cfg(target_os = "macos")] は残す', () => {
    expect(attrsBefore(mainRs(), /\bfn\s+macos_menu\b/)).toMatch(/#\s*\[\s*cfg\s*\(\s*target_os\s*=\s*"macos"\s*\)\s*\]/);
  });

  it.each(MAC_KEYS)('%s の項目があり、キー（%s）を登録する。文字に \\t を入れない', (id, accel) => {
    const item = itemFor(menuItems(body()), `"${id}"`);
    expect(item, `MenuItem::with_id(app, "${id}", …) が無い`).toBeDefined();
    if (item === undefined) return;
    expect(item.text, `${id} の文字は日本語`).toMatch(nonAscii);
    expect(item.text).not.toMatch(/\\t/);
    if (accel === null) expect(item.accel, `${id} にはキーを登録しない`).toMatch(NONE);
    else expect(item.accel, `${id} の accelerator`).toMatch(new RegExp(`^Some\\s*\\(\\s*"${accel.replace(/\+/g, '\\+')}"\\s*\\)$`));
  });

  it('「一覧を出す・隠す」は、初めは使えない（enabled が false）', () => {
    expect(itemFor(menuItems(body()), '"toggle-sidebar"')?.enabled).toBe('false');
  });

  it('今までの項目（終了の CmdOrCtrl+Q、タブを閉じるの CmdOrCtrl+W、編集・フルスクリーン・ウインドウ）は残る', () => {
    const src = mainRs();
    const b = body();
    const items = menuItems(b);
    expect(items.find((i) => idIs(src, i.id, 'QUIT_ID'))?.accel).toMatch(/^Some\s*\(\s*"CmdOrCtrl\+Q"\s*\)$/);
    expect(items.find((i) => idIs(src, i.id, 'CLOSE_TAB_ID'))?.accel).toMatch(/^Some\s*\(\s*"CmdOrCtrl\+W"\s*\)$/);
    for (const k of ['about', 'undo', 'redo', 'cut', 'copy', 'paste', 'select_all', 'fullscreen', 'minimize']) {
      expect(b, k).toMatch(new RegExp(`PredefinedMenuItem::${k}\\s*\\(`));
    }
    expect(b).not.toMatch(/PredefinedMenuItem::(?:quit|close_window)\b/);
  });

  it('「一覧を出す・隠す」の項目を、manage した FolderMenuItem に覚える（直接か、FolderMenuItem を使う関数を呼ぶ）', () => {
    expect(remembersFolderItem(mainRs(), body())).toBe(true);
  });
});

// ================================================================ つなぎ
describe('main() のつなぎと、押されたときの道（§5.3）', () => {
  /** builder.menu(name) から始まる、ひとつながりの式（; まで）と、その直前の属性 */
  const menuStatement = (name: string): { attrs: string; stmt: string } => {
    const src = mainRs();
    const m = new RegExp(`let\\s+builder\\s*=\\s*builder\\s*\\.\\s*menu\\s*\\(\\s*${name}\\s*\\)`).exec(src);
    expect(m, `let builder = builder.menu(${name}) が無い`).not.toBeNull();
    const at = m?.index ?? 0;
    const end = src.indexOf(';', at);
    return { attrs: attrsBefore(src.slice(0, at) + 'fn __x', /fn __x/), stmt: src.slice(at, end < 0 ? undefined : end) };
  };

  it('Windows は #[cfg(windows)] で windows_menu と on_menu_event を付け、on_menu(app, event.id().as_ref()) に渡す', () => {
    const { attrs, stmt } = menuStatement('windows_menu');
    expect(attrs).toMatch(/#\s*\[\s*cfg\s*\(\s*(?:windows|target_os\s*=\s*"windows")\s*\)\s*\]/);
    expect(stmt).toMatch(/\.on_menu_event\s*\(/);
    expect(stmt).toMatch(/\bon_menu\s*\(\s*app\s*,\s*event\s*\.\s*id\s*\(\s*\)\s*\.\s*as_ref\s*\(\s*\)\s*\)/);
  });

  it('macOS は #[cfg(target_os = "macos")] で macos_menu と on_menu_event を付け、同じ on_menu に渡す', () => {
    const { attrs, stmt } = menuStatement('macos_menu');
    expect(attrs).toMatch(/#\s*\[\s*cfg\s*\(\s*target_os\s*=\s*"macos"\s*\)\s*\]/);
    expect(stmt).toMatch(/\.on_menu_event\s*\(/);
    expect(stmt).toMatch(/\bon_menu\s*\(\s*app\s*,\s*event\s*\.\s*id\s*\(\s*\)\s*\.\s*as_ref\s*\(\s*\)\s*\)/);
  });

  it('FolderMenuItem を manage する。中身は Mutex<Option<MenuItem<…Wry>>>', () => {
    const src = mainRs();
    expect(src).toMatch(/\.manage\s*\(\s*FolderMenuItem::default\s*\(\s*\)\s*\)/);
    expect(src).toMatch(/struct\s+FolderMenuItem\s*\(\s*(?:pub\s+)?(?:std::sync::)?Mutex\s*<\s*Option\s*<\s*(?:tauri::menu::)?MenuItem\s*<\s*(?:tauri::)?Wry\s*>\s*>\s*>\s*\)/);
    expect(attrsBefore(src, /struct\s+FolderMenuItem\b/)).toMatch(/derive\s*\([^)]*\bDefault\b/);
  });

  it('on_menu は、両方の OS で使う（#[cfg] を付けない）。終了は request_quit、タブを閉じるは markmaid://close-tab、ほかは markmaid://menu に id を送る', () => {
    const src = mainRs();
    expect(attrsBefore(src, /\bfn\s+on_menu\b/)).not.toMatch(/#\s*\[\s*cfg\s*\(/);
    const b = fnBody(src, 'on_menu');
    expect(b, 'fn on_menu が無い').not.toBeNull();
    const on = b ?? '';
    expect(on).toMatch(/\bQUIT_ID\b/);
    expect(on).toMatch(/\brequest_quit\s*\(/);
    expect(on).toMatch(/\bCLOSE_TAB_ID\b/);
    const closeConsts = [...src.matchAll(/const\s+(\w+)\s*:\s*&(?:'static\s+)?str\s*=\s*"markmaid:\/\/close-tab"\s*;/g)].map((m) => m[1]!);
    const menuConsts = [...src.matchAll(/const\s+(\w+)\s*:\s*&(?:'static\s+)?str\s*=\s*"markmaid:\/\/menu"\s*;/g)].map((m) => m[1]!);
    const alt = (names: string[]): string => names.map((n) => n.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|');
    expect(on).toMatch(new RegExp(`\\.emit\\s*\\(\\s*(?:${alt(['"markmaid://close-tab"', ...closeConsts])})\\s*,`));
    expect(on).toMatch(new RegExp(`\\.emit\\s*\\(\\s*(?:${alt(['"markmaid://menu"', ...menuConsts])})\\s*,`));
  });

  it('request_quit・QUIT_ID・CLOSE_TAB_ID・CLOSE_TAB_EVENT には #[cfg(target_os = "macos")] を付けない（Windows でも使う）', () => {
    const src = mainRs();
    for (const re of [/\bfn\s+request_quit\b/, /\bconst\s+QUIT_ID\b/, /\bconst\s+CLOSE_TAB_ID\b/, /\bconst\s+CLOSE_TAB_EVENT\b/]) {
      expect(src, String(re)).toMatch(re);
      expect(attrsBefore(src, re), String(re)).not.toMatch(/#\s*\[\s*cfg\s*\(\s*target_os\s*=\s*"macos"\s*\)\s*\]/);
    }
  });

  it('RunEvent::Opened の #[cfg(target_os = "macos")] は残す', () => {
    const src = mainRs();
    const at = src.search(/RunEvent::Opened\s*\{/);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(src.slice(Math.max(0, at - 200), at)).toMatch(/#\s*\[\s*cfg\s*\(\s*target_os\s*=\s*"macos"\s*\)\s*\]/);
  });
});

describe('コマンド set_folder_menu（§5.3）', () => {
  it('#[tauri::command] で、引数 open: bool を受け、FolderMenuItem の項目を set_enabled(open) で変える', () => {
    const src = mainRs();
    const m = /\bfn\s+set_folder_menu\s*(?:<[^>]*>)?\s*\(/.exec(src);
    expect(m, 'fn set_folder_menu が無い').not.toBeNull();
    const params = balanced(src, (m?.index ?? 0) + (m?.[0].length ?? 1) - 1, '(') ?? '';
    expect(params).toMatch(/\bopen\s*:\s*bool\b/);
    expect(attrsBefore(src, /(?:async\s+)?fn\s+set_folder_menu\b/)).toMatch(/#\s*\[\s*tauri::command\s*\]/);
    const body = fnBody(src, 'set_folder_menu') ?? '';
    // State<'_, FolderMenuItem> で受けるか、app.state::<FolderMenuItem>() で取る
    expect(`${params}\n${body}`).toMatch(/\bFolderMenuItem\b/);
    expect(body).toMatch(/\.set_enabled\s*\(\s*open\s*\)/);
  });

  it('generate_handler! に登録し、今までのコマンドも残す', () => {
    const list = /generate_handler!\s*\[([^\]]*)\]/.exec(mainRs())?.[1] ?? '';
    const names = list.split(',').map((s) => s.trim()).filter(Boolean);
    for (const n of ['set_folder_menu', 'read_image', 'take_opened_files', 'file_key', 'choose_folder', 'restore_folder', 'list_folder', 'allow_folder_file']) {
      expect(names, n).toContain(n);
    }
  });

  it('権限と設定は変えない（自分のコマンドは権限を書かなくても呼べる。§7.1、H4）', () => {
    expect(read('src-tauri', 'capabilities', 'default.json')).not.toMatch(/set_folder_menu|menu/);
  });
});
