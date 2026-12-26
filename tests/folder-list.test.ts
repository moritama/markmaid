import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TreeNote, TreeRow } from '../src/core/folder-tree';
import { createFolderList, type FolderList } from '../src/ui/folder-list';

// 指示書 §4.5 の createFolderList（一覧の画面）と H3（名前は textContent）。
// 行は手で作る（src/core/folder-tree.ts の動きには頼らない）。設計メモ T04「テスト一覧」。

const row = (relative: string, kind: 'folder' | 'file', depth: number, expanded = false): TreeRow => ({
  name: relative.split('/').pop() ?? relative,
  relative,
  path: `/r/${relative}`,
  kind,
  depth,
  expanded,
});
const note = (relative: string, depth: number, message: string): TreeNote => ({ relative, depth, message });

const ROWS: (TreeRow | TreeNote)[] = [
  row('a', 'folder', 0, true),
  row('a/sub', 'folder', 1, false),
  row('a/n.md', 'file', 1),
  row('z', 'folder', 0, false),
  row('n.md', 'file', 0),
  row('b.md', 'file', 0),
];

let root: HTMLElement;
let onToggle: ReturnType<typeof vi.fn<(relative: string) => void>>;
let onOpen: ReturnType<typeof vi.fn<(relative: string) => void>>;
let list: FolderList;

beforeEach(() => {
  root = document.createElement('nav');
  document.body.append(root);
  onToggle = vi.fn<(relative: string) => void>();
  onOpen = vi.fn<(relative: string) => void>();
  list = createFolderList(root, { onToggle, onOpen });
});

afterEach(() => {
  document.body.replaceChildren();
});

const buttons = (): HTMLButtonElement[] => [...root.querySelectorAll('button')];
const named = (name: string): HTMLButtonElement[] => buttons().filter((b) => b.textContent === name);
const only = (name: string): HTMLButtonElement => {
  const found = named(name);
  if (found.length !== 1) throw new Error(`${name} のボタンが ${found.length} 個`);
  return found[0]!;
};

// ---------------------------------------------------------------- うまくいく場合

describe('行（§4.5「行は button で、textContent は名前だけ」）', () => {
  it('先頭にフォルダの名前。TreeRow ごとに 1 つのボタンがあり、文字は名前だけ', () => {
    list.render('文書', ROWS, null);
    expect((root.textContent ?? '').trimStart().startsWith('文書')).toBe(true);
    for (const name of ['a', 'sub', 'z', 'b.md']) expect(named(name), name).toHaveLength(1);
    expect(named('n.md')).toHaveLength(2);
    // 名前と同じ文字のボタンが、行のほかに増えていない（フォルダの名前「文書」がボタンになっていてもよい）
    expect(buttons().filter((b) => b.textContent !== '文書')).toHaveLength(ROWS.length);
  });

  it('行は、渡した順に並ぶ', () => {
    list.render('文書', ROWS, null);
    const order = buttons()
      .map((b) => b.textContent)
      .filter((t) => t !== '文書');
    expect(order).toEqual(['a', 'sub', 'n.md', 'z', 'n.md', 'b.md']);
  });

  it('フォルダは aria-expanded（広げているものは "true"、ほかは "false"）。ファイルには aria-expanded が無い', () => {
    list.render('文書', ROWS, null);
    expect(only('a').getAttribute('aria-expanded')).toBe('true');
    expect(only('sub').getAttribute('aria-expanded')).toBe('false');
    expect(only('z').getAttribute('aria-expanded')).toBe('false');
    expect(only('b.md').hasAttribute('aria-expanded')).toBe(false);
  });

  it('フォルダを押すと onToggle、ファイルを押すと onOpen（relative で）。もう一方は呼ばない', () => {
    list.render('文書', ROWS, null);
    only('sub').click();
    expect(onToggle.mock.calls).toEqual([['a/sub']]);
    expect(onOpen).not.toHaveBeenCalled();
    named('n.md')[0]!.click();
    named('n.md')[1]!.click();
    expect(onOpen.mock.calls).toEqual([['a/n.md'], ['n.md']]);
    expect(onToggle.mock.calls).toHaveLength(1);
  });

  it('何回描き直しても、1 回押せば 1 回だけ呼ぶ', () => {
    list.render('文書', ROWS, null);
    list.render('文書', ROWS, null);
    list.render('文書', ROWS, '/r/b.md');
    only('z').click();
    only('b.md').click();
    expect(onToggle.mock.calls).toEqual([['z']]);
    expect(onOpen.mock.calls).toEqual([['b.md']]);
  });

  it('見ているファイル（path が同じ）だけ aria-current="true"。同じ名前のほかのファイルには付けない', () => {
    list.render('文書', ROWS, '/r/a/n.md');
    const current = buttons().filter((b) => b.getAttribute('aria-current') === 'true');
    expect(current).toHaveLength(1);
    current[0]!.click();
    expect(onOpen.mock.calls).toEqual([['a/n.md']]);
  });

  it('見ているファイルが変わると、印も移る。null や一覧に無いパスなら、どこにも付けない', () => {
    list.render('文書', ROWS, '/r/b.md');
    expect(only('b.md').getAttribute('aria-current')).toBe('true');
    list.render('文書', ROWS, '/r/n.md');
    expect(only('b.md').getAttribute('aria-current')).not.toBe('true');
    expect(buttons().filter((b) => b.getAttribute('aria-current') === 'true')).toHaveLength(1);
    list.render('文書', ROWS, null);
    expect(buttons().filter((b) => b.getAttribute('aria-current') === 'true')).toHaveLength(0);
    list.render('文書', ROWS, '/other/b.md');
    expect(buttons().filter((b) => b.getAttribute('aria-current') === 'true')).toHaveLength(0);
  });

  it('フォルダの path が見ているパスと同じでも、フォルダには aria-current を付けない', () => {
    list.render('文書', ROWS, '/r/z');
    expect(only('z').getAttribute('aria-current')).not.toBe('true');
  });

  it('行が 0 件でも描ける（名前だけ）。名前を替えて描き直すと、前の行・名前は残らない', () => {
    list.render('文書', ROWS, null);
    list.render('別の', [], null);
    expect(buttons().filter((b) => b.textContent !== '別の')).toHaveLength(0);
    expect(root.textContent).toContain('別の');
    expect(root.textContent).not.toContain('文書');
  });

  it('行が 1 件', () => {
    list.render('文書', [row('one.md', 'file', 0)], null);
    expect(named('one.md')).toHaveLength(1);
    only('one.md').click();
    expect(onOpen.mock.calls).toEqual([['one.md']]);
  });
});

describe('知らせ（§4.5「TreeNote はボタンにしない」）', () => {
  it('TreeNote の文は出すが、ボタンではない', () => {
    list.render('文書', [row('a', 'folder', 0, true), note('a', 1, '権限がありません'), row('b.md', 'file', 0)], null);
    expect(root.textContent).toContain('権限がありません');
    expect(buttons().some((b) => (b.textContent ?? '').includes('権限がありません'))).toBe(false);
    expect(buttons().filter((b) => b.textContent !== '文書')).toHaveLength(2);
  });

  it('知らせは、渡した位置（フォルダの行と次の行の間）に出る', () => {
    list.render('文書', [row('a', 'folder', 0, true), note('a', 1, '権限がありません'), row('b.md', 'file', 0)], null);
    const noteEl = [...root.querySelectorAll('*')].find((e) => e.children.length === 0 && (e.textContent ?? '').includes('権限がありません'));
    expect(noteEl).toBeDefined();
    if (noteEl === undefined) return;
    expect(only('a').compareDocumentPosition(noteEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(noteEl.compareDocumentPosition(only('b.md')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('フォーカス（§4.5「描き直しても、押していたボタンのフォーカスを残す」）', () => {
  it('同じ行で描き直しても、フォーカスしていたボタンにフォーカスが残る', () => {
    list.render('文書', ROWS, null);
    only('z').focus();
    list.render('文書', ROWS, null);
    expect(document.activeElement?.textContent).toBe('z');
  });

  it('行の位置が変わっても（上のフォルダを広げた）、同じ relative のボタンにフォーカスが残る', () => {
    const closed = [row('a', 'folder', 0, false), row('n.md', 'file', 0)];
    const opened = [row('a', 'folder', 0, true), row('a/n.md', 'file', 1), row('a/x.md', 'file', 1), row('n.md', 'file', 0)];
    list.render('文書', closed, null);
    only('n.md').focus();
    list.render('文書', opened, null);
    expect(document.activeElement?.textContent).toBe('n.md');
    (document.activeElement as HTMLElement).click();
    expect(onOpen.mock.calls).toEqual([['n.md']]);
  });

  it('押したフォルダのボタンは、広げた後の描き直しでもフォーカスが残る（aria-expanded が変わる）', () => {
    list.render('文書', [row('a', 'folder', 0, false), row('b.md', 'file', 0)], null);
    only('a').focus();
    only('a').click();
    list.render('文書', [row('a', 'folder', 0, true), row('a/c.md', 'file', 1), row('b.md', 'file', 0)], '/r/b.md');
    expect(document.activeElement?.textContent).toBe('a');
    expect((document.activeElement as HTMLElement).getAttribute('aria-expanded')).toBe('true');
  });

  it('フォーカスしていた行が無くなっても、描き直せる（例外にならない）', () => {
    list.render('文書', ROWS, null);
    only('b.md').focus();
    expect(() => list.render('文書', [row('a', 'folder', 0)], null)).not.toThrow();
    expect(named('a')).toHaveLength(1);
  });

  it('一覧の外にフォーカスがあれば、描き直してもフォーカスを奪わない', () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    list.render('文書', ROWS, null);
    outside.focus();
    list.render('文書', ROWS, '/r/b.md');
    expect(document.activeElement).toBe(outside);
  });
});

// ---------------------------------------------------------------- うまくいかない場合

describe('名前の中の HTML（H3、§6 T04「フォルダ名・ファイル名は textContent」）', () => {
  it('フォルダの名前・ファイルの名前・知らせの文の中の HTML は、要素にならず、文字のまま出る', () => {
    const rows: (TreeRow | TreeNote)[] = [
      { name: '<i>x</i>.md', relative: 'q.md', path: '/r/q.md', kind: 'file', depth: 0, expanded: false },
      { name: '<img src=x onerror=alert(1)>', relative: 'd', path: '/r/d', kind: 'folder', depth: 0, expanded: true },
      note('d', 1, '<u>読めない</u>'),
    ];
    list.render('<b>名前</b>', rows, '/r/q.md');
    expect(root.querySelector('b, i, u, img')).toBeNull();
    expect(root.textContent).toContain('<b>名前</b>');
    expect(root.textContent).toContain('<u>読めない</u>');
    expect(named('<i>x</i>.md')).toHaveLength(1);
    expect(named('<img src=x onerror=alert(1)>')).toHaveLength(1);
    expect(only('<i>x</i>.md').getAttribute('aria-current')).toBe('true');
  });

  it('インラインのイベントハンドラ（on〜 の属性）を使わない', () => {
    list.render('文書', ROWS, '/r/b.md');
    for (const el of root.querySelectorAll('*')) {
      expect([...el.attributes].map((a) => a.name).filter((n) => n.startsWith('on'))).toEqual([]);
    }
  });
});
