// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// 指示書 §5.4（T05）の「表示」メニューの「目次を出す・隠す」を、src-tauri/src/main.rs の文字を読んで確かめる
// （tests/menu-rust.test.ts と同じやり方。macOS の夜間の cargo check では #[cfg(windows)] の中を検査できない）。
// - 「一覧を出す・隠す」のすぐ下に「目次を出す・隠す」（id は toggle-outline）
// - macOS は Some("CmdOrCtrl+Shift+O")、Windows は文字の \tCtrl+Shift+O だけ（H12。accelerator は None）
// - フォルダを開いていなくても使える（enabled は true。FolderMenuItem に覚えない）
// 項目の文言の細部は見ない（日本語であることと、\t の後ろのキーの文字だけを見る）。

const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');
/** コメントを除く。文字列（"…"）の中の // は残す */
const stripRustComments = (src: string): string =>
  src.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m.startsWith('/') ? '' : m));
const mainRs = (): string => stripRustComments(read('src-tauri', 'src', 'main.rs'));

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

/** いちばん外側のカンマで分ける */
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

const fnBody = (src: string, name: string): string | null => {
  const m = new RegExp(`\\bfn\\s+${name}\\b`).exec(src);
  if (m === null) return null;
  return balanced(src, m.index, '{');
};

interface Item {
  id: string;
  text: string;
  enabled: string;
  accel: string;
}
const ITEM = /\bMenuItem::with_id\s*(?:::<[^>]*>\s*)?\(/g;
const parseItem = (body: string, index: number, length: number): Item | null => {
  const inner = balanced(body, index + length - 1, '(');
  if (inner === null) return null;
  const args = splitArgs(inner);
  return { id: args[1] ?? '', text: args[2] ?? '', enabled: args[3] ?? '', accel: args[4] ?? '' };
};
const menuItems = (body: string): Item[] => {
  const items: Item[] = [];
  const re = new RegExp(ITEM.source, 'g');
  for (let m = re.exec(body); m !== null; m = re.exec(body)) {
    const item = parseItem(body, m.index, m[0].length);
    if (item !== null) items.push(item);
  }
  return items;
};

/** let 名前 = MenuItem::with_id(app, "id", …) の名前（? の有無を問わない）。無ければ null */
const varFor = (body: string, id: string): string | null => {
  const re = /\blet\s+(?:mut\s+)?(\w+)\s*(?::[^=]+)?=\s*MenuItem::with_id\s*(?:::<[^>]*>\s*)?\(/g;
  for (let m = re.exec(body); m !== null; m = re.exec(body)) {
    const item = parseItem(body, m.index, m[0].length);
    if (item?.id === `"${id}"`) return m[1]!;
  }
  return null;
};

/** Submenu::with_items(app, "表示", …, &[ … ]) の並び（要素の文字） */
const viewEntries = (body: string): string[] => {
  const m = /Submenu::with_items\s*\(\s*app\s*,\s*"表示"/.exec(body);
  if (m === null) return [];
  const args = balanced(body, m.index, '(');
  if (args === null) return [];
  const list = splitArgs(args).find((a) => a.trim().startsWith('&['));
  if (list === undefined) return [];
  return splitArgs(list.trim().slice(2, -1));
};

/** 並びの要素が、id の項目を指すか（変数でも、その場で作る MenuItem::with_id でも） */
const entryIs = (body: string, entry: string, id: string): boolean => {
  const v = varFor(body, id);
  const e = entry.replace(/^&\s*/, '').replace(/\?$/, '').trim();
  if (v !== null && e === v) return true;
  const m = new RegExp(ITEM.source).exec(e);
  return m !== null && parseItem(e, m.index, m[0].length)?.id === `"${id}"`;
};

const NONE = /^None(?:\s*::\s*<[^>]*>)?$/;
const nonAscii = /[^\x00-\x7f]/;

describe.each([
  ['windows_menu', 'Windows'],
  ['macos_menu', 'macOS'],
] as const)('%s（%s）の「目次を出す・隠す」（§5.4）', (fn, os) => {
  const body = (): string => {
    const b = fnBody(mainRs(), fn);
    expect(b, `fn ${fn} が無い`).not.toBeNull();
    return b ?? '';
  };
  const item = (): Item | undefined => menuItems(body()).find((i) => i.id === '"toggle-outline"');

  it('id が toggle-outline の MenuItem が 1 つだけあり、文字は日本語', () => {
    const items = menuItems(body()).filter((i) => i.id === '"toggle-outline"');
    expect(items.length).toBe(1);
    const text = items[0]?.text ?? '';
    expect(text.startsWith('"') && text.endsWith('"'), '文字は文字列で直接書く').toBe(true);
    expect(text.slice(1, -1).split('\\t')[0] ?? '').toMatch(nonAscii);
  });

  it('「表示」の並びで、「一覧を出す・隠す」（toggle-sidebar）のすぐ下にある', () => {
    const b = body();
    const entries = viewEntries(b);
    const sidebarAt = entries.findIndex((e) => entryIs(b, e, 'toggle-sidebar'));
    expect(sidebarAt, '「表示」の並びに toggle-sidebar が無い').toBeGreaterThanOrEqual(0);
    expect(entryIs(b, entries[sidebarAt + 1] ?? '', 'toggle-outline'), `すぐ下が ${entries[sidebarAt + 1]}`).toBe(true);
  });

  it('フォルダを開いていなくても使える（enabled が true）。FolderMenuItem（一覧のための灰色の切り替え）に覚えない', () => {
    const b = body();
    expect(item()?.enabled).toBe('true');
    const v = varFor(b, 'toggle-outline');
    if (v !== null) {
      expect(b).not.toMatch(new RegExp(`remember_folder_item\\s*\\(\\s*app\\s*,\\s*&\\s*${v}\\s*\\)`));
    }
  });

  if (os === 'Windows') {
    it('キーを登録しない（accelerator は None）。文字の \\t の後ろが Ctrl+Shift+O（H12）', () => {
      const i = item();
      expect(i?.accel ?? '').toMatch(NONE);
      const after = (i?.text ?? '').slice(1, -1).split('\\t')[1];
      expect(after).toBe('Ctrl+Shift+O');
    });
  } else {
    it('キーは Some("CmdOrCtrl+Shift+O")。文字には \\t を書かない', () => {
      const i = item();
      expect(i?.accel ?? '').toMatch(/^Some\s*\(\s*"CmdOrCtrl\+Shift\+O"\s*\)$/);
      expect(i?.text ?? '').not.toContain('\\t');
    });
  }
});

describe('メニューの項目は、そのまま markmaid://menu に流れる（§5.4）', () => {
  it('on_menu が toggle-outline を特別に扱わない（終了・タブを閉じる・最近使ったもの以外は MENU_EVENT に送る）', () => {
    const b = fnBody(mainRs(), 'on_menu') ?? '';
    expect(b).toMatch(/MENU_EVENT/);
    expect(b).not.toContain('toggle-outline');
  });
});
