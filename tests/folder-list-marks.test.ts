import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RowMark } from '../src/core/dirty-marks';
import type { TreeNote, TreeRow } from '../src/core/folder-tree';
import { createFolderList, type FolderList } from '../src/ui/folder-list';
import { rulesFor, stripCssComments } from './helpers/css-rules';

// 指示書 §3 の FolderList.render の 4 つ目の引数（marks）と、style.css の印の見た目。§6 T01 の受け入れ条件と注意。
// 行と印は手で作る（dirtyMarks の判定には頼らない）。設計メモ T01「テスト一覧」。

const row = (relative: string, kind: 'folder' | 'file', expanded = false, name?: string): TreeRow => {
  const parts = relative.split('/');
  return {
    name: name ?? parts[parts.length - 1] ?? relative,
    relative,
    path: `/d/${relative}`,
    kind,
    depth: parts.length - 1,
    expanded,
  };
};
const note = (relative: string, depth: number, message: string): TreeNote => ({ relative, depth, message });
const marksOf = (entries: [string, RowMark][]): ReadonlyMap<string, RowMark> => new Map(entries);

const ROWS: (TreeRow | TreeNote)[] = [row('a', 'folder'), row('b', 'folder', true), row('b/x.md', 'file'), row('y.md', 'file')];

let root: HTMLElement;
let list: FolderList;

beforeEach(() => {
  root = document.createElement('nav');
  document.body.append(root);
  list = createFolderList(root, { onToggle: () => {}, onOpen: () => {} });
});

afterEach(() => {
  document.body.replaceChildren();
});

const buttons = (): HTMLButtonElement[] => [...root.querySelectorAll('button')];
const byRelative = (relative: string): HTMLButtonElement => {
  const found = buttons().filter((b) => b.dataset['relative'] === relative);
  if (found.length !== 1) throw new Error(`${relative} の行が ${found.length} 個`);
  return found[0]!;
};
const markOf = (relative: string): string | null => byRelative(relative).getAttribute('data-mark');
/** 行の要素が文書から外れたか（v0.3.0 の T09 の動き）を見るため、外れた要素を集める */
const watchRemoved = (): (() => Node[]) => {
  const removed: Node[] = [];
  const observer = new MutationObserver((records) => {
    for (const r of records) removed.push(...r.removedNodes);
  });
  observer.observe(root, { childList: true, subtree: true });
  return () => {
    for (const r of observer.takeRecords()) removed.push(...r.removedNodes);
    observer.disconnect();
    return removed;
  };
};

describe('render の marks: うまくいく場合（§3「data-mark を付け、印が無ければ属性を外す」）', () => {
  it('marks を渡さなければ、どの行にも data-mark は無い（今までの呼び方のまま）', () => {
    list.render('d', ROWS, null);
    expect(buttons()).toHaveLength(4);
    expect(buttons().map((b) => b.hasAttribute('data-mark'))).toEqual([false, false, false, false]);
  });

  it('dirty・inside が、relative の合う行の button に付き、ほかの行には付かない', () => {
    list.render('d', ROWS, null, marksOf([['a', 'inside'], ['b/x.md', 'dirty']]));
    expect(markOf('a')).toBe('inside');
    expect(markOf('b/x.md')).toBe('dirty');
    expect(markOf('b')).toBeNull();
    expect(markOf('y.md')).toBeNull();
  });

  it('印が付いても textContent は名前だけ。フォルダの行は data-kind="folder" のまま（▸ は CSS で出る）', () => {
    const japanese = row('が.md'.normalize('NFD'), 'file');
    list.render('d', [...ROWS, japanese], null, marksOf([['a', 'inside'], ['y.md', 'dirty'], [japanese.relative, 'dirty']]));
    expect(byRelative('a').textContent).toBe('a');
    expect(byRelative('y.md').textContent).toBe('y.md');
    expect(byRelative(japanese.relative).textContent).toBe(japanese.name);
    expect(byRelative('a').dataset['kind']).toBe('folder');
    expect(byRelative('a').getAttribute('aria-expanded')).toBe('false');
    expect(root.textContent).not.toContain('●');
  });

  it('同じ行のまま印だけを変えると、同じ要素の属性が変わる（行の要素を文書から外さない）', () => {
    list.render('d', ROWS, null);
    const before = buttons();
    const removed = watchRemoved();
    list.render('d', ROWS, null, marksOf([['a', 'inside'], ['y.md', 'dirty']]));
    expect(buttons()).toEqual(before);
    expect(markOf('a')).toBe('inside');
    expect(markOf('y.md')).toBe('dirty');
    list.render('d', ROWS, null, marksOf([['b/x.md', 'dirty']]));
    expect(buttons()).toEqual(before);
    expect(markOf('a')).toBeNull();
    expect(markOf('y.md')).toBeNull();
    expect(markOf('b/x.md')).toBe('dirty');
    expect(removed().filter((n) => before.includes(n as HTMLButtonElement))).toEqual([]);
  });

  it('見ているファイルの印（aria-current）は、濁点の持ち方（NFC・NFD）だけが違うパスでも付く', () => {
    const nfdRow = row('が.md'.normalize('NFD'), 'file');
    list.render('d', [nfdRow, row('y.md', 'file')], `/d/${'が.md'.normalize('NFC')}`, marksOf([[nfdRow.relative, 'dirty']]));
    expect(byRelative(nfdRow.relative).getAttribute('aria-current')).toBe('true');
    expect(byRelative(nfdRow.relative).getAttribute('data-mark')).toBe('dirty');
    expect(byRelative('y.md').hasAttribute('aria-current')).toBe(false);
  });

  it('aria-current の比較は大文字小文字を区別する', () => {
    list.render('d', [row('y.md', 'file')], '/d/Y.md');
    expect(byRelative('y.md').hasAttribute('aria-current')).toBe(false);
  });
});

describe('render の marks: うまくいかない場合（§6 T01「使い回した行に、前の印が残らない」）', () => {
  it('印が消えたら属性ごと外す（空の Map・marks を省いた呼び出しのどちらでも）', () => {
    list.render('d', ROWS, null, marksOf([['a', 'inside'], ['y.md', 'dirty']]));
    list.render('d', ROWS, null, new Map());
    expect(buttons().map((b) => b.hasAttribute('data-mark'))).toEqual([false, false, false, false]);
    list.render('d', ROWS, null, marksOf([['a', 'inside'], ['y.md', 'dirty']]));
    list.render('d', ROWS, null);
    expect(buttons().map((b) => b.hasAttribute('data-mark'))).toEqual([false, false, false, false]);
  });

  it('閉じたフォルダに inside が付いた後に広げると、使い回したフォルダの行から印が消え、中の行に付く', () => {
    list.render('d', [row('a', 'folder'), row('y.md', 'file')], null, marksOf([['a', 'inside']]));
    const folderEl = byRelative('a');
    list.render('d', [row('a', 'folder', true), row('a/z.md', 'file'), row('y.md', 'file')], null, marksOf([['a/z.md', 'dirty']]));
    expect(byRelative('a')).toBe(folderEl);
    expect(markOf('a')).toBeNull();
    expect(markOf('a/z.md')).toBe('dirty');
  });

  it('消えた行の印は、後から同じ位置に出た別の行に移らない', () => {
    list.render('d', [row('a', 'folder'), row('x.md', 'file'), row('y.md', 'file')], null, marksOf([['x.md', 'dirty']]));
    list.render('d', [row('a', 'folder'), row('w.md', 'file'), row('y.md', 'file')], null, new Map());
    expect(buttons().map((b) => b.hasAttribute('data-mark'))).toEqual([false, false, false]);
    // 同じ relative でも、種類が変わった行（ファイル → フォルダ）に印を持ち越さない
    list.render('d', [row('k', 'file')], null, marksOf([['k', 'dirty']]));
    list.render('d', [row('k', 'folder')], null, new Map());
    expect(markOf('k')).toBeNull();
  });

  it('知らせの行（p）には付けない。一覧に無い relative の印は無視する', () => {
    // §3「inside は閉じたフォルダの行」に合わせて、フォルダは閉じたまま（render が広げたフォルダの inside を捨てる実装も通す）
    const rows = [row('a', 'folder'), note('a', 1, '読み込めませんでした'), row('y.md', 'file')];
    expect(() => list.render('d', rows, null, marksOf([['a', 'inside'], ['nothing.md', 'dirty']]))).not.toThrow();
    expect(root.querySelectorAll('[data-mark]')).toHaveLength(1);
    expect(markOf('a')).toBe('inside');
    const noteEl = root.querySelector('.folder-note');
    expect(noteEl).not.toBeNull();
    expect(noteEl!.hasAttribute('data-mark')).toBe(false);
  });

  it('行が 0 件でも落ちない', () => {
    expect(() => list.render('d', [], null, marksOf([['a', 'inside']]))).not.toThrow();
    expect(buttons()).toHaveLength(0);
  });
});

describe('見た目（§3「印は CSS の ::before」・H6・H13）', () => {
  const css = stripCssComments(readFileSync(path.resolve(process.cwd(), 'src/ui/style.css'), 'utf8'));
  /** セレクタに data-mark="…"（引用符は ' " なしのどれでも）がある規則 */
  const markRules = (mark: string): string => rulesFor(css, new RegExp(`\\[data-mark=['"]?${mark}['"]?\\]`));
  const markBeforeRules = (mark: string): string =>
    rulesFor(css, (s) => s.split(',').some((one) => new RegExp(`\\[data-mark=['"]?${mark}['"]?\\][^,]*::before`).test(one)));
  const contentOf = (rules: string): string[] => [...rules.matchAll(/content\s*:\s*(['"])(.*?)\1/g)].map((m) => m[2]!);

  it('未保存のファイルの行は太字（700 か bold）', () => {
    expect(markRules('dirty')).toMatch(/font-weight\s*:\s*(700|bold)\b/);
  });

  it('未保存のファイルの行は、::before の content に ● がある', () => {
    expect(contentOf(markBeforeRules('dirty')).some((c) => c.includes('●'))).toBe(true);
  });

  it('閉じたフォルダの行は、::before の content に ▸ と ● の両方がある（▸ を残す）', () => {
    expect(contentOf(markBeforeRules('inside')).some((c) => c.includes('▸') && c.includes('●'))).toBe(true);
  });

  it('今のフォルダの ▸・▾ の規則は残っている', () => {
    const folderBefore = rulesFor(css, (s) => /data-kind=['"]?folder['"]?\][^,]*::before/.test(s) && !/data-mark/.test(s));
    const contents = contentOf(folderBefore);
    expect(contents.some((c) => c.includes('▸'))).toBe(true);
    expect(contents.some((c) => c.includes('▾'))).toBe(true);
  });

  it('印の規則で色を決めるなら、style.css の変数（var(--…)）を使う（暗い画面でも読める）', () => {
    for (const mark of ['dirty', 'inside']) {
      const rules = markRules(mark);
      for (const m of rules.matchAll(/(?:^|;|\s)(color|background(?:-color)?|opacity)\s*:\s*([^;]+)/g)) {
        const [, prop, value] = m;
        if (prop === 'opacity') continue;
        expect(value!.trim(), `${mark} の ${prop}`).toMatch(/^(var\(--[\w-]+\)|inherit|currentcolor|transparent)$/i);
      }
      expect(rules, mark).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i);
    }
  });
});
