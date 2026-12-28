import { describe, expect, it } from 'vitest';
import { dirtyMarks, samePath, type RowMark } from '../src/core/dirty-marks';
import type { TreeNote, TreeRow } from '../src/core/folder-tree';

// 指示書 §3 の dirtyMarks・samePath と、§6 T01 の受け入れ条件のうち、画面に頼らない判定。
// 行は手で作る（src/core/folder-tree.ts の動きには頼らない）。設計メモ T01「テスト一覧」。

/** root の下の relative の行。path は sep でつなぐ（Windows の形を作るため） */
const row = (relative: string, kind: 'folder' | 'file', expanded = false, root = '/d', sep = '/'): TreeRow => {
  const parts = relative.split('/');
  return {
    name: parts[parts.length - 1] ?? relative,
    relative,
    path: `${root}${sep}${parts.join(sep)}`,
    kind,
    depth: parts.length - 1,
    expanded,
  };
};
const note = (relative: string, depth: number): TreeNote => ({ relative, depth, message: '読み込めませんでした' });
const marks = (rows: readonly (TreeRow | TreeNote)[], paths: readonly string[]): Record<string, RowMark> =>
  Object.fromEntries(dirtyMarks(rows, paths));

const nfc = (s: string): string => s.normalize('NFC');
const nfd = (s: string): string => s.normalize('NFD');

describe('samePath（§3「NFC・NFD の違いだけなら同じ。大文字小文字は区別する」）', () => {
  it('同じ文字列は同じ', () => {
    expect(samePath('/d/a.md', '/d/a.md')).toBe(true);
    expect(samePath('C:\\d\\a.md', 'C:\\d\\a.md')).toBe(true);
  });

  it('濁点の持ち方（NFC・NFD）だけが違うなら同じ。どちら向きでも', () => {
    const name = 'がぎぐ/パ.md';
    expect(nfc(name)).not.toBe(nfd(name));
    expect(samePath(`/d/${nfc(name)}`, `/d/${nfd(name)}`)).toBe(true);
    expect(samePath(`/d/${nfd(name)}`, `/d/${nfc(name)}`)).toBe(true);
  });

  it('大文字小文字が違えば別', () => {
    expect(samePath('/d/A.md', '/d/a.md')).toBe(false);
    expect(samePath('/D/a.md', '/d/a.md')).toBe(false);
  });

  it('別の名前・名前の途中まで同じ・片方が親フォルダなら別', () => {
    expect(samePath('/d/a.md', '/d/b.md')).toBe(false);
    expect(samePath('/d/a.md', '/d/a.md.bak')).toBe(false);
    expect(samePath('/d/a', '/d/a/x.md')).toBe(false);
    expect(samePath(`/d/${nfc('が')}.md`, `/d/${nfc('か')}.md`)).toBe(false);
  });
});

describe('dirtyMarks: うまくいく場合（§3、§6 T01）', () => {
  const rows = [
    row('a', 'folder'),
    row('b', 'folder', true),
    row('b/c', 'folder'),
    row('b/x.md', 'file'),
    row('y.md', 'file'),
  ];

  it('Map を返し、キーは行の relative', () => {
    const result = dirtyMarks(rows, ['/d/y.md']);
    expect(result).toBeInstanceOf(Map);
    expect([...result.keys()]).toEqual(['y.md']);
  });

  it('未保存が 0 件なら、印は無い（行が 0 件でも落ちない）', () => {
    expect(marks(rows, [])).toEqual({});
    expect(marks([], [])).toEqual({});
    expect(marks([], ['/d/y.md'])).toEqual({});
  });

  it('未保存のファイルが 1 件: その行が dirty', () => {
    expect(marks(rows, ['/d/y.md'])).toEqual({ 'y.md': 'dirty' });
  });

  it('閉じたフォルダの直下に未保存があれば、そのフォルダが inside', () => {
    expect(marks(rows, ['/d/a/z.md'])).toEqual({ a: 'inside' });
  });

  it('何段下でも inside。拡張子の大文字小文字は問わない（.MD・.Markdown）', () => {
    expect(marks(rows, ['/d/a/p/q/z.MARKDOWN'])).toEqual({ a: 'inside' });
    expect(marks(rows, ['/d/a/p/z.MD'])).toEqual({ a: 'inside' });
    expect(marks(rows, ['/d/a/z.Markdown'])).toEqual({ a: 'inside' });
  });

  it('広げたフォルダには付けず、中の行（ファイル・閉じたフォルダ）に付ける', () => {
    expect(marks(rows, ['/d/b/x.md'])).toEqual({ 'b/x.md': 'dirty' });
    expect(marks(rows, ['/d/b/c/z.md'])).toEqual({ 'b/c': 'inside' });
  });

  it('2 件以上: それぞれに付き、同じ閉じたフォルダの中の 2 件は 1 つの inside', () => {
    const paths = ['/d/b/x.md', '/d/b/c/z.md', '/d/y.md', '/d/a/1.md', '/d/a/sub/2.md'];
    const expected = { 'b/x.md': 'dirty', 'b/c': 'inside', 'y.md': 'dirty', a: 'inside' };
    expect(marks(rows, paths)).toEqual(expected);
    // 並びを入れ替えても同じ
    expect(marks(rows, [...paths].reverse())).toEqual(expected);
    expect(marks([...rows].reverse(), paths)).toEqual(expected);
  });

  it('同じパスが 2 回あっても同じ結果', () => {
    expect(marks(rows, ['/d/y.md', '/d/y.md'])).toEqual({ 'y.md': 'dirty' });
  });

  it('Windows の区切り（\\）でも同じ', () => {
    const win = [row('a', 'folder', false, 'C:\\d', '\\'), row('b', 'folder', true, 'C:\\d', '\\'), row('b/x.md', 'file', false, 'C:\\d', '\\'), row('x.md', 'file', false, 'C:\\d', '\\')];
    expect(win[2]!.path).toBe('C:\\d\\b\\x.md');
    expect(marks(win, ['C:\\d\\a\\s\\y.md', 'C:\\d\\x.md', 'C:\\d\\b\\x.md'])).toEqual({ a: 'inside', 'x.md': 'dirty', 'b/x.md': 'dirty' });
  });

  it('濁点の持ち方（NFC・NFD）が一覧とタブで違っても付く（ファイル・フォルダとも、どちら向きでも）', () => {
    const fileName = 'がぎ.md';
    expect(marks([row(nfd(fileName), 'file')], [`/d/${nfc(fileName)}`])).toEqual({ [nfd(fileName)]: 'dirty' });
    expect(marks([row(nfc(fileName), 'file')], [`/d/${nfd(fileName)}`])).toEqual({ [nfc(fileName)]: 'dirty' });
    expect(marks([row(nfd('ガイド'), 'folder')], [`/d/${nfc('ガイド')}/x.md`])).toEqual({ [nfd('ガイド')]: 'inside' });
    expect(marks([row(nfc('ガイド'), 'folder')], [`/d/${nfd('ガイド')}/${nfd('ぶ')}.md`])).toEqual({ [nfc('ガイド')]: 'inside' });
  });

  it('. で始まる名前は、フォルダの行より上にあるだけなら数える', () => {
    const rowsInHidden = [row('a', 'folder', false, '/h/.cfg'), row('x.md', 'file', false, '/h/.cfg')];
    expect(marks(rowsInHidden, ['/h/.cfg/a/y.md', '/h/.cfg/x.md'])).toEqual({ a: 'inside', 'x.md': 'dirty' });
  });

  it('node_modules と名前が同じでないフォルダ（node_modules_x）の中は数える', () => {
    expect(marks([row('a', 'folder')], ['/d/a/node_modules_x/y.md'])).toEqual({ a: 'inside' });
  });

  it('入力の配列を変えない', () => {
    const input = [...rows];
    const paths = ['/d/y.md'];
    dirtyMarks(input, paths);
    expect(input).toEqual(rows);
    expect(paths).toEqual(['/d/y.md']);
  });
});

describe('dirtyMarks: うまくいかない場合（§3、§6 T01）', () => {
  const rows: (TreeRow | TreeNote)[] = [row('a', 'folder'), note('a', 1), row('x.md', 'file')];

  it('.txt など、.md・.markdown でないファイルは数えない', () => {
    for (const p of ['/d/a/x.txt', '/d/a/x.md.bak', '/d/a/x.markdown.txt', '/d/a/md', '/d/a/x.mdx']) {
      expect(marks(rows, [p]), p).toEqual({});
    }
    expect(marks([row('n.txt', 'file')], ['/d/n.txt'])).toEqual({});
  });

  it('フォルダの外のファイルは数えない（別のフォルダ・親のフォルダ）', () => {
    for (const p of ['/e/a/x.md', '/e/x.md', '/x.md', '/d/z.md', '/d/a.md']) {
      expect(marks(rows, [p]), p).toEqual({});
    }
  });

  it('名前の途中まで同じ別のフォルダには付けない（/d/ab は /d/a の中ではない）', () => {
    expect(marks(rows, ['/d/ab/x.md'])).toEqual({});
    expect(marks(rows, ['/d/a b/x.md'])).toEqual({});
    expect(marks(rows, ['/d/a.d/x.md'])).toEqual({});
    const win = [row('a', 'folder', false, 'C:\\d', '\\')];
    expect(marks(win, ['C:\\d\\ab\\x.md'])).toEqual({});
  });

  it('フォルダの行より下に、. で始まる名前・node_modules があれば数えない（一覧に出ない）', () => {
    for (const p of ['/d/a/.git/x.md', '/d/a/node_modules/x.md', '/d/a/.x.md', '/d/a/p/.hidden/q/x.md', '/d/a/p/node_modules/x.md']) {
      expect(marks(rows, [p]), p).toEqual({});
    }
  });

  it('大文字小文字が違うパスには付けない', () => {
    expect(marks(rows, ['/d/X.md'])).toEqual({});
    expect(marks(rows, ['/d/A/y.md'])).toEqual({});
  });

  it('知らせの行（TreeNote）には付けない。同じ relative のフォルダの行にだけ付く', () => {
    expect(marks([note('a', 1)], ['/d/a/y.md'])).toEqual({});
    expect(marks(rows, ['/d/a/y.md'])).toEqual({ a: 'inside' });
  });

  it('フォルダそのもののパスは、中のファイルではない', () => {
    expect(marks([row('a.md', 'folder')], ['/d/a.md'])).toEqual({});
  });
});
