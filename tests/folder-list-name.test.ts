import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TreeNote, TreeRow } from '../src/core/folder-tree';
import { createFolderList, type FolderList } from '../src/ui/folder-list';

// 指示書 §5.6「createFolderList の render は、名前が空文字なら頭の行を作らない（今の単体テストは変えない）」。
// フォルダの名前は段の見出し（#folder-header）に出すので、一覧の中の .folder-name は二重になる。
// 名前が空でないときの今の動き（頭の行を作る）は tests/folder-list.test.ts のまま。

const row = (relative: string, kind: 'folder' | 'file', depth = 0, expanded = false): TreeRow => ({
  name: relative.split('/').pop() ?? relative,
  relative,
  path: `/r/${relative}`,
  kind,
  depth,
  expanded,
});
const note = (relative: string, depth: number, message: string): TreeNote => ({ relative, depth, message });

let root: HTMLElement;
let onOpen: ReturnType<typeof vi.fn<(relative: string) => void>>;
let list: FolderList;

beforeEach(() => {
  root = document.createElement('nav');
  document.body.append(root);
  onOpen = vi.fn<(relative: string) => void>();
  list = createFolderList(root, { onToggle: () => {}, onOpen });
});

afterEach(() => {
  root.remove();
});

const kids = (): string[] => [...root.children].map((e) => `${e.tagName}.${e.className}:${e.textContent ?? ''}`);

describe('名前が空文字のとき（§5.6）', () => {
  it('頭の行（.folder-name）を作らず、行だけを並べる（行が 2 つ）', () => {
    list.render('', [row('s', 'folder'), row('a.md', 'file')], null);
    expect(root.querySelector('.folder-name')).toBeNull();
    expect(kids()).toEqual(['BUTTON.folder-row:s', 'BUTTON.folder-row:a.md']);
  });

  it('行が 1 つでも、0 でも、頭の行を作らない（0 なら中は空）', () => {
    list.render('', [row('a.md', 'file')], null);
    expect(kids()).toEqual(['BUTTON.folder-row:a.md']);
    list.render('', [], null);
    expect(kids()).toEqual([]);
  });

  it('知らせ（読めないフォルダの理由）は今までどおり出る', () => {
    list.render('', [row('s', 'folder', 0, true), note('s', 1, '権限がありません')], null);
    expect(kids()).toEqual(['BUTTON.folder-row:s', 'P.folder-note:権限がありません']);
  });

  it('名前ありで描いた後に空文字で描き直すと、頭の行が消え、行のボタンは使い回す', () => {
    list.render('d', [row('a.md', 'file')], null);
    expect(root.querySelector('.folder-name')?.textContent).toBe('d');
    const before = root.querySelector('button.folder-row');
    list.render('', [row('a.md', 'file')], '/r/a.md');
    expect(root.querySelector('.folder-name')).toBeNull();
    expect(root.querySelector('button.folder-row')).toBe(before);
    expect(before?.getAttribute('aria-current')).toBe('true');
  });

  it('空文字で描いた後に名前ありで描き直すと、頭の行が先頭に出る（今の動きのまま）', () => {
    list.render('', [row('a.md', 'file')], null);
    list.render('d', [row('a.md', 'file')], null);
    expect(kids()).toEqual(['DIV.folder-name:d', 'BUTTON.folder-row:a.md']);
  });

  it('名前が空でも、行を押すと開く', () => {
    list.render('', [row('a.md', 'file')], null);
    root.querySelector<HTMLButtonElement>('button.folder-row')!.click();
    expect(onOpen).toHaveBeenCalledWith('a.md');
  });
});
