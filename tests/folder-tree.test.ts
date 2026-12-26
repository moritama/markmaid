import { describe, expect, it, vi } from 'vitest';
import { createFolderTree, type FolderTree, type TreeNote, type TreeRow } from '../src/core/folder-tree';
import type { FolderEntry, FolderInfo, FolderListing, Folders } from '../src/ports/folders';

// 指示書 §4.4（src/core/folder-tree.ts）と §6 T04 の受け入れ条件のうち、一覧の中身に関わるもの。
// Folders（§4.3）は、結果を返す時を手で決められる偽物に差し替える。設計メモ T04「テスト一覧」。

// ---------------------------------------------------------------- 偽物

/** フォルダ id の中の relative にある項目。name は relative の最後の名前、path は /f<id>/<relative> */
const ent = (relative: string, kind: 'folder' | 'file' = 'file', id = 1): FolderEntry => ({
  name: relative.split('/').pop() ?? relative,
  relative,
  path: `/f${id}/${relative}`,
  kind,
});
const listing = (entries: FolderEntry[], truncated = false): FolderListing => ({ entries, truncated });

/** 1 回の list の呼び出し。hold のときは、テストが resolve・reject を呼ぶまで終わらない */
interface ListCall {
  id: number;
  relative: string;
  resolve(l: FolderListing): void;
  reject(e: unknown): void;
}

/** id 1 のフォルダの中身（並べる前の順） */
const BASIC: Record<string, FolderEntry[]> = {
  '': [ent('b10.md'), ent('z', 'folder'), ent('B2.md'), ent('a', 'folder'), ent('a1.md')],
  a: [ent('a/n.md'), ent('a/sub', 'folder')],
  'a/sub': [ent('a/sub/d.md')],
  z: [],
};

const setup = () => {
  let lastId = 0;
  const calls: ListCall[] = [];
  const state = {
    hold: false,
    /** list が返す中身。例外を投げると、その理由で失敗する */
    content: (_id: number, relative: string): FolderListing => {
      const entries = BASIC[relative];
      if (entries === undefined) throw `${relative} はありません`;
      return listing(entries);
    },
  };
  const folders = {
    choose: vi.fn(async (): Promise<FolderInfo | null> => {
      lastId += 1;
      return { id: lastId, name: `選んだ${lastId}` };
    }),
    restore: vi.fn(async (): Promise<FolderInfo | null> => {
      lastId += 1;
      return { id: lastId, name: `前の${lastId}` };
    }),
    list: vi.fn(
      (id: number, relative: string): Promise<FolderListing> =>
        new Promise<FolderListing>((resolve, reject) => {
          calls.push({ id, relative, resolve, reject });
          if (state.hold) return;
          try {
            resolve(state.content(id, relative));
          } catch (e) {
            reject(e);
          }
        }),
    ),
    allowFile: vi.fn(async (id: number, relative: string): Promise<string> => `/f${id}/${relative}`),
  } satisfies Folders;
  const onChange = vi.fn();
  const tree: FolderTree = createFolderTree({ folders, onChange });
  /** 見える行を、深さの分だけ字下げした名前にする。TreeNote は「! 」＋文 */
  const show = (): string[] =>
    tree.rows().map((r: TreeRow | TreeNote) => ('message' in r ? `${'  '.repeat(r.depth)}! ${r.message}` : `${'  '.repeat(r.depth)}${r.name}`));
  const rowOf = (relative: string): TreeRow | undefined =>
    tree.rows().find((r: TreeRow | TreeNote): r is TreeRow => !('message' in r) && r.relative === relative);
  const notes = (): TreeNote[] => tree.rows().filter((r: TreeRow | TreeNote): r is TreeNote => 'message' in r);
  /** 終わっていない呼び出しのうち、relative のもの（頼んだ順） */
  const pending = (relative: string): ListCall[] => calls.filter((c) => c.relative === relative);
  return { folders, onChange, tree, show, rowOf, notes, calls, pending, state };
};

/** 待っている処理を流しきる */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0));
};

const ROOT_SHOWN = ['a', 'z', 'a1.md', 'B2.md', 'b10.md'];

// ---------------------------------------------------------------- うまくいく場合

describe('開く（§4.4 choose・restore、§6 T04「フォルダを開く」で一覧が出る）', () => {
  it('開く前は、フォルダも行も無い', () => {
    const s = setup();
    expect(s.tree.folder()).toBeNull();
    expect(s.tree.rows()).toEqual([]);
  });

  it('choose で開くと true。folder() が選んだもので、待ち終えたときには一番上の段が見える。読むのは一番上の段だけ', async () => {
    const s = setup();
    expect(await s.tree.choose()).toBe(true);
    expect(s.tree.folder()).toEqual({ id: 1, name: '選んだ1' });
    expect(s.show()).toEqual(ROOT_SHOWN);
    expect(s.folders.list.mock.calls).toEqual([[1, '']]);
    expect(s.onChange).toHaveBeenCalled();
  });

  it('restore で前のフォルダを開くと true。一番上の段が見える', async () => {
    const s = setup();
    expect(await s.tree.restore()).toBe(true);
    expect(s.tree.folder()).toEqual({ id: 1, name: '前の1' });
    expect(s.show()).toEqual(ROOT_SHOWN);
    expect(s.folders.list.mock.calls).toEqual([[1, '']]);
  });

  it('行の形: name・relative・path・kind は読んだ項目のまま。一番上の段の depth は 0。expanded は初め false', async () => {
    const s = setup();
    await s.tree.choose();
    expect(s.rowOf('a')).toEqual({ name: 'a', relative: 'a', path: '/f1/a', kind: 'folder', depth: 0, expanded: false });
    expect(s.rowOf('B2.md')).toEqual({ name: 'B2.md', relative: 'B2.md', path: '/f1/B2.md', kind: 'file', depth: 0, expanded: false });
  });

  it('中身が 0 件のフォルダを開くと、行も知らせも無い', async () => {
    const s = setup();
    s.state.content = () => listing([]);
    expect(await s.tree.choose()).toBe(true);
    expect(s.tree.rows()).toEqual([]);
    expect(s.tree.folder()).not.toBeNull();
  });

  it('中身が 1 件なら、その 1 行', async () => {
    const s = setup();
    s.state.content = () => listing([ent('only.md')]);
    await s.tree.choose();
    expect(s.show()).toEqual(['only.md']);
  });
});

describe('並び（§4.4「フォルダが先、名前の順、数字は数として、大文字小文字を区別しない」）', () => {
  it('フォルダが先、その後にファイル。B2 が b10 より先。大文字小文字を区別しない', async () => {
    const s = setup();
    await s.tree.choose();
    expect(s.show()).toEqual(ROOT_SHOWN);
  });

  it('読んだ順を逆にしても、同じ並び', async () => {
    const s = setup();
    s.state.content = (_i, r) => listing([...(BASIC[r] ?? [])].reverse());
    await s.tree.choose();
    expect(s.show()).toEqual(ROOT_SHOWN);
  });

  it('日本語・数字・英字が混ざっても、Intl.Collator("ja", { numeric: true, sensitivity: "base" }) の順', async () => {
    const files = ['漢字.md', 'いろは.md', 'x10.md', 'X9.md', '10.md', '9.md', 'カタカナ.md', 'abc.md'];
    const dirs = ['資料', 'メモ', 'b2', 'B10', 'a'];
    const s = setup();
    s.state.content = () => listing([...files.map((f) => ent(f)), ...dirs.map((d) => ent(d, 'folder'))]);
    await s.tree.choose();
    const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });
    expect(s.show()).toEqual([...[...dirs].sort(collator.compare), ...[...files].sort(collator.compare)]);
    // 計算した期待値が、仕様の例（B2 が b10 より先、数字は数として）に合っていることも確かめる
    expect(s.show().slice(0, 3)).toEqual(['a', 'b2', 'B10']);
    expect(s.show().indexOf('9.md')).toBeLessThan(s.show().indexOf('10.md'));
    expect(s.show().indexOf('X9.md')).toBeLessThan(s.show().indexOf('x10.md'));
  });

  it('広げた中身も、同じ決まりで並ぶ', async () => {
    const s = setup();
    s.state.content = (_i, r) =>
      r === '' ? listing([ent('d', 'folder')]) : listing([ent('d/f10.md'), ent('d/F9.md'), ent('d/sub', 'folder')]);
    await s.tree.choose();
    await s.tree.toggle('d');
    expect(s.show()).toEqual(['d', '  sub', '  F9.md', '  f10.md']);
  });
});

describe('広げる・閉じる（§4.4「中身は、広げたときに 1 段ずつ読む」「閉じたフォルダの中身は含まない」）', () => {
  it('広げると、その 1 段だけを読み、フォルダのすぐ下に depth を 1 増やして出す', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    expect(s.folders.list.mock.calls).toEqual([
      [1, ''],
      [1, 'a'],
    ]);
    expect(s.show()).toEqual(['a', '  sub', '  n.md', 'z', 'a1.md', 'B2.md', 'b10.md']);
    expect(s.rowOf('a')?.expanded).toBe(true);
    expect(s.rowOf('a/sub')).toMatchObject({ depth: 1, expanded: false, kind: 'folder' });
    expect(s.rowOf('a/n.md')).toMatchObject({ depth: 1, path: '/f1/a/n.md' });
  });

  it('2 段目も広げられる（depth 2）', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    await s.tree.toggle('a/sub');
    expect(s.show().slice(0, 4)).toEqual(['a', '  sub', '    d.md', '  n.md']);
    expect(s.rowOf('a/sub/d.md')?.depth).toBe(2);
  });

  it('閉じると、中身が見えなくなり、expanded が false', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    await s.tree.toggle('a');
    expect(s.show()).toEqual(ROOT_SHOWN);
    expect(s.rowOf('a')?.expanded).toBe(false);
  });

  it('中身が 0 件のフォルダを広げると、expanded は true で、下に行も知らせも無い', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('z');
    expect(s.rowOf('z')?.expanded).toBe(true);
    expect(s.show()).toEqual(ROOT_SHOWN);
  });

  it('広げる・閉じると onChange が呼ばれる', async () => {
    const s = setup();
    await s.tree.choose();
    s.onChange.mockClear();
    await s.tree.toggle('a');
    expect(s.onChange).toHaveBeenCalled();
    s.onChange.mockClear();
    await s.tree.toggle('a');
    expect(s.onChange).toHaveBeenCalled();
  });
});

describe('読み直し（§4.4 refresh、§6 T04 の朝の確認 (4)）', () => {
  it('フォルダを開いていなければ、何もしない', async () => {
    const s = setup();
    await s.tree.refresh();
    expect(s.folders.list).not.toHaveBeenCalled();
    expect(s.tree.rows()).toEqual([]);
  });

  it('一番上の段と、広げているフォルダだけを読み直し、広げたままにする。足されたファイルが出る', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    await s.tree.toggle('a/sub');
    s.folders.list.mockClear();
    s.state.content = (_i, r) => {
      if (r === 'a/sub') return listing([ent('a/sub/d.md'), ent('a/sub/new.md')]);
      if (r === '') return listing([...(BASIC[''] ?? []), ent('added.md')]);
      return listing(BASIC[r] ?? []);
    };
    await s.tree.refresh();
    expect(s.folders.list.mock.calls.map((c) => c[1]).sort()).toEqual(['', 'a', 'a/sub']);
    expect(s.show()).toEqual(['a', '  sub', '    d.md', '    new.md', '  n.md', 'z', 'a1.md', 'added.md', 'B2.md', 'b10.md']);
    expect(s.rowOf('a')?.expanded).toBe(true);
    expect(s.rowOf('a/sub')?.expanded).toBe(true);
  });

  it('閉じたフォルダの中（見えないフォルダ）は読まない', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    await s.tree.toggle('a/sub');
    await s.tree.toggle('a');
    s.folders.list.mockClear();
    await s.tree.refresh();
    expect(s.folders.list.mock.calls.map((c) => c[1])).toEqual(['']);
    expect(s.show()).toEqual(ROOT_SHOWN);
  });

  it('消えたファイル・フォルダは一覧から消える。消えたフォルダの中身も出ない', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    s.state.content = (_i, r) => {
      if (r === '') return listing([ent('z', 'folder'), ent('b10.md')]);
      if (r === 'a') throw 'a はありません';
      return listing(BASIC[r] ?? []);
    };
    await s.tree.refresh();
    expect(s.show()).toEqual(['z', 'b10.md']);
  });

  it('読み直した後に、onChange が呼ばれる', async () => {
    const s = setup();
    await s.tree.choose();
    s.onChange.mockClear();
    s.state.content = () => listing([ent('x.md')]);
    await s.tree.refresh();
    expect(s.onChange).toHaveBeenCalled();
    expect(s.show()).toEqual(['x.md']);
  });
});

// ---------------------------------------------------------------- うまくいかない場合

describe('読めないフォルダ（§4.4「理由を含む TreeNote を 1 つ出す。ほかは使える」、§6 T04）', () => {
  it('広げたフォルダが読めないと、そのすぐ下に理由を含む TreeNote が 1 つ（depth はフォルダの 1 つ下）。ほかの行は残る', async () => {
    const s = setup();
    await s.tree.choose();
    s.state.content = (_i, r) => {
      if (r === 'a') throw '権限がありません';
      return listing(BASIC[r] ?? []);
    };
    await s.tree.toggle('a');
    const rows = s.tree.rows();
    const note = rows[1];
    expect(note !== undefined && 'message' in note).toBe(true);
    if (note === undefined || !('message' in note)) return;
    expect(note.message).toContain('権限がありません');
    expect(note.depth).toBe(1);
    expect(s.notes()).toHaveLength(1);
    expect(s.show().filter((x) => !x.includes('!'))).toEqual(ROOT_SHOWN);
    expect(s.rowOf('a')?.expanded).toBe(true);
  });

  it('Error で失敗しても、その文を理由に含む', async () => {
    const s = setup();
    await s.tree.choose();
    s.state.content = (_i, r) => {
      if (r === 'a') throw new Error('読み取りに失敗しました');
      return listing(BASIC[r] ?? []);
    };
    await s.tree.toggle('a');
    expect(s.notes()).toHaveLength(1);
    expect(s.notes()[0]?.message).toContain('読み取りに失敗しました');
  });

  it('読めないフォルダがあっても、ほかのフォルダは広げられる', async () => {
    const s = setup();
    await s.tree.choose();
    s.state.content = (_i, r) => {
      if (r === 'z') throw '権限がありません';
      return listing(BASIC[r] ?? []);
    };
    await s.tree.toggle('z');
    await s.tree.toggle('a');
    expect(s.show().slice(0, 3)).toEqual(['a', '  sub', '  n.md']);
    expect(s.notes()).toHaveLength(1);
    expect(s.notes()[0]?.relative).toBe('z');
  });

  it('2 段目の読めないフォルダの TreeNote は depth 2', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    s.state.content = (_i, r) => {
      if (r === 'a/sub') throw '権限がありません';
      return listing(BASIC[r] ?? []);
    };
    await s.tree.toggle('a/sub');
    expect(s.notes()).toHaveLength(1);
    expect(s.notes()[0]).toMatchObject({ relative: 'a/sub', depth: 2 });
    expect(s.show().slice(0, 4)).toEqual(['a', '  sub', `    ! ${s.notes()[0]?.message ?? ''}`, '  n.md']);
  });

  it('閉じると知らせも消え、読めるようになってから読み直すと、知らせが消えて中身が出る', async () => {
    const s = setup();
    await s.tree.choose();
    s.state.content = (_i, r) => {
      if (r === 'a') throw '権限がありません';
      return listing(BASIC[r] ?? []);
    };
    await s.tree.toggle('a');
    await s.tree.toggle('a');
    expect(s.notes()).toHaveLength(0);
    await s.tree.toggle('a');
    expect(s.notes()).toHaveLength(1);
    s.state.content = (_i, r) => listing(BASIC[r] ?? []);
    await s.tree.refresh();
    expect(s.notes()).toHaveLength(0);
    expect(s.show().slice(0, 3)).toEqual(['a', '  sub', '  n.md']);
  });

  it('一番上の段が読めないときは、開いたまま、depth 0 の TreeNote を 1 つ出す', async () => {
    const s = setup();
    s.state.content = () => {
      throw 'フォルダを読めません';
    };
    expect(await s.tree.choose()).toBe(true);
    expect(s.tree.folder()).toEqual({ id: 1, name: '選んだ1' });
    expect(s.tree.rows()).toHaveLength(1);
    expect(s.notes()[0]).toMatchObject({ relative: '', depth: 0 });
    expect(s.notes()[0]?.message).toContain('フォルダを読めません');
  });
});

describe('多すぎるとき（§4.4「truncated なら、中身の最後に TreeNote」）', () => {
  it('一番上の段が truncated なら、項目の後（最後）に depth 0 の TreeNote が 1 つ', async () => {
    const s = setup();
    s.state.content = (_i, r) => (r === '' ? listing([ent('b.md'), ent('a.md'), ent('d', 'folder')], true) : listing([]));
    await s.tree.choose();
    expect(s.show().slice(0, 3)).toEqual(['d', 'a.md', 'b.md']);
    expect(s.tree.rows()).toHaveLength(4);
    expect(s.notes()).toHaveLength(1);
    const last = s.tree.rows()[3];
    expect(last !== undefined && 'message' in last && last.depth === 0 && last.message.length > 0).toBe(true);
  });

  it('広げたフォルダが truncated なら、その中身の最後（次のフォルダの行の前）に TreeNote', async () => {
    const s = setup();
    await s.tree.choose();
    s.state.content = (_i, r) => (r === 'a' ? listing([ent('a/n.md'), ent('a/sub', 'folder')], true) : listing(BASIC[r] ?? []));
    await s.tree.toggle('a');
    const rows = s.tree.rows();
    expect(s.show().slice(0, 3)).toEqual(['a', '  sub', '  n.md']);
    const note = rows[3];
    expect(note !== undefined && 'message' in note).toBe(true);
    expect(note).toMatchObject({ depth: 1 });
    expect(s.show()[4]).toBe('z');
    expect(s.notes()).toHaveLength(1);
  });

  it('truncated でなければ、知らせは出ない', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    expect(s.notes()).toHaveLength(0);
  });
});

describe('選ぶのを取り消したとき・前のフォルダが無いとき（§4.4、§6 T04）', () => {
  it('前のフォルダが無ければ restore は false で、開かない', async () => {
    const s = setup();
    s.folders.restore.mockResolvedValueOnce(null);
    expect(await s.tree.restore()).toBe(false);
    expect(s.tree.folder()).toBeNull();
    expect(s.tree.rows()).toEqual([]);
    expect(s.folders.list).not.toHaveBeenCalled();
  });

  it('restore が失敗しても、開かない（false か失敗）', async () => {
    const s = setup();
    s.folders.restore.mockRejectedValueOnce(new Error('呼べません'));
    const result = await s.tree.restore().catch(() => false);
    expect(result).toBe(false);
    expect(s.tree.folder()).toBeNull();
    expect(s.tree.rows()).toEqual([]);
  });

  it('取り消したら false で、広げた状態も含めて今のまま', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    const before = s.show();
    s.folders.list.mockClear();
    s.folders.choose.mockResolvedValueOnce(null);
    expect(await s.tree.choose()).toBe(false);
    expect(s.tree.folder()).toEqual({ id: 1, name: '選んだ1' });
    expect(s.show()).toEqual(before);
    expect(s.rowOf('a')?.expanded).toBe(true);
    expect(s.folders.list).not.toHaveBeenCalled();
  });

  it('開いていないときに取り消しても、開かないまま', async () => {
    const s = setup();
    s.folders.choose.mockResolvedValueOnce(null);
    expect(await s.tree.choose()).toBe(false);
    expect(s.tree.folder()).toBeNull();
    expect(s.tree.rows()).toEqual([]);
  });

  it('choose が失敗しても、今のまま（true にならない）', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    const before = s.show();
    s.folders.choose.mockRejectedValueOnce('このフォルダは開けません');
    const result = await s.tree.choose().catch(() => false);
    expect(result).toBe(false);
    expect(s.tree.folder()).toEqual({ id: 1, name: '選んだ1' });
    expect(s.show()).toEqual(before);
  });

  it('別のフォルダを選ぶと、そのフォルダの一番上の段だけになり、広げた状態は引き継がない。list は新しい id で呼ぶ', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    s.folders.list.mockClear();
    expect(await s.tree.choose()).toBe(true);
    expect(s.tree.folder()).toEqual({ id: 2, name: '選んだ2' });
    expect(s.show()).toEqual(ROOT_SHOWN);
    expect(s.rowOf('a')?.expanded).toBe(false);
    expect(s.folders.list.mock.calls).toEqual([[2, '']]);
    await s.tree.toggle('a');
    expect(s.folders.list.mock.calls.at(-1)).toEqual([2, 'a']);
  });
});

describe('古い結果で上書きしない（§4.4）', () => {
  it('一番上の段を重ねて読み直し、後から頼んだ方が先に届いても、後から頼んだ方が残る', async () => {
    const s = setup();
    await s.tree.choose();
    s.state.hold = true;
    const first = s.tree.refresh();
    const second = s.tree.refresh();
    await settle();
    const [old, latest] = s.pending('').slice(-2);
    latest!.resolve(listing([ent('new.md')]));
    await settle();
    old!.resolve(listing([ent('old.md')]));
    await Promise.all([first, second]);
    expect(s.show()).toEqual(['new.md']);
  });

  it('前に頼んだ方が先に届いても、後から頼んだ方が残る', async () => {
    const s = setup();
    await s.tree.choose();
    s.state.hold = true;
    const first = s.tree.refresh();
    const second = s.tree.refresh();
    await settle();
    const [old, latest] = s.pending('').slice(-2);
    old!.resolve(listing([ent('old.md')]));
    await settle();
    latest!.resolve(listing([ent('new.md')]));
    await Promise.all([first, second]);
    expect(s.show()).toEqual(['new.md']);
  });

  it('広げたフォルダを重ねて読み直しても、後から頼んだ方の中身が残る（逆の順に届く）', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    s.state.hold = true;
    const first = s.tree.refresh();
    const second = s.tree.refresh();
    await settle();
    for (const c of s.pending('')) c.resolve(listing(BASIC[''] ?? []));
    const [old, latest] = s.pending('a').slice(-2);
    latest!.resolve(listing([ent('a/new.md')]));
    await settle();
    old!.resolve(listing([ent('a/old.md')]));
    await Promise.all([first, second]);
    expect(s.show().slice(0, 3)).toEqual(['a', '  new.md', 'z']);
  });

  it('前に頼んだ読み直しが失敗して後から届いても、後から頼んだ方の中身が残る', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('a');
    s.state.hold = true;
    const first = s.tree.refresh();
    const second = s.tree.refresh();
    await settle();
    for (const c of s.pending('')) c.resolve(listing(BASIC[''] ?? []));
    const [old, latest] = s.pending('a').slice(-2);
    latest!.resolve(listing([ent('a/new.md')]));
    await settle();
    old!.reject('権限がありません');
    await Promise.all([first, second]);
    expect(s.show().slice(0, 3)).toEqual(['a', '  new.md', 'z']);
    expect(s.notes()).toHaveLength(0);
  });

  it('別のフォルダに替えた後に届いた、前のフォルダの読み直しの結果は捨てる', async () => {
    const s = setup();
    await s.tree.choose();
    s.state.hold = true;
    const late = s.tree.refresh();
    const next = s.tree.choose();
    await settle();
    const prev = s.calls.find((c) => c.id === 1 && c.relative === '' && s.calls.indexOf(c) > 0)!;
    const root2 = s.calls.find((c) => c.id === 2 && c.relative === '')!;
    root2.resolve(listing([ent('next.md', 'file', 2)]));
    await settle();
    prev.resolve(listing([ent('prev.md')]));
    await Promise.all([late, next]);
    expect(s.tree.folder()?.id).toBe(2);
    expect(s.show()).toEqual(['next.md']);
  });

  it('新しいフォルダの一番上の段が届く前に、前のフォルダの結果が届いても、最後は新しいフォルダの中身', async () => {
    const s = setup();
    await s.tree.choose();
    s.state.hold = true;
    const late = s.tree.refresh();
    const next = s.tree.choose();
    await settle();
    const prev = s.calls.find((c) => c.id === 1 && c.relative === '' && s.calls.indexOf(c) > 0)!;
    const root2 = s.calls.find((c) => c.id === 2 && c.relative === '')!;
    prev.resolve(listing([ent('prev.md')]));
    await settle();
    root2.resolve(listing([ent('next.md', 'file', 2)]));
    await Promise.all([late, next]);
    expect(s.show()).toEqual(['next.md']);
  });

  it('前のフォルダで広げている途中に別のフォルダを選んだら、同じ名前のフォルダがあっても、前の中身を入れない', async () => {
    const s = setup();
    await s.tree.choose();
    s.state.hold = true;
    const opening = s.tree.toggle('a');
    await settle();
    const oldA = s.pending('a')[0]!;
    const next = s.tree.choose();
    await settle();
    s.calls.find((c) => c.id === 2 && c.relative === '')!.resolve(listing([ent('a', 'folder', 2), ent('x.md', 'file', 2)]));
    await settle();
    oldA.resolve(listing([ent('a/old.md')]));
    await Promise.all([opening, next]);
    expect(s.show()).toEqual(['a', 'x.md']);
    expect(s.rowOf('a')?.expanded).toBe(false);
    // 新しいフォルダの a を広げて、読み終わる前にも、読み終わった後にも、前のフォルダの中身が出ない
    const reopening = s.tree.toggle('a');
    await settle();
    expect(s.show()).not.toContain('  old.md');
    s.calls.find((c) => c.id === 2 && c.relative === 'a')!.resolve(listing([ent('a/new.md', 'file', 2)]));
    await reopening;
    expect(s.show()).toEqual(['a', '  new.md', 'x.md']);
  });

  it('restore の結果を待つ間に別のフォルダを選んだら、選んだ方が残る（restore が後に届く）', async () => {
    const s = setup();
    let finishRestore: (f: FolderInfo | null) => void = () => {};
    s.folders.restore.mockImplementationOnce(() => new Promise<FolderInfo | null>((r) => (finishRestore = r)));
    const restoring = s.tree.restore();
    s.folders.choose.mockResolvedValueOnce({ id: 8, name: '選んだ' });
    await s.tree.choose();
    finishRestore({ id: 7, name: '前の' });
    await restoring.catch(() => false);
    await settle();
    expect(s.tree.folder()).toEqual({ id: 8, name: '選んだ' });
    expect(s.show()).toEqual(ROOT_SHOWN);
  });

  it('restore の一覧を待つ間に別のフォルダを選んだら、選んだ方が残る（restore の一覧が後に届く）', async () => {
    const s = setup();
    s.folders.restore.mockResolvedValueOnce({ id: 7, name: '前の' });
    s.state.hold = true;
    const restoring = s.tree.restore();
    await settle();
    s.folders.choose.mockResolvedValueOnce({ id: 8, name: '選んだ' });
    const choosing = s.tree.choose();
    await settle();
    s.calls.find((c) => c.id === 8)!.resolve(listing([ent('chosen.md', 'file', 8)]));
    await settle();
    s.calls.find((c) => c.id === 7)!.resolve(listing([ent('restored.md', 'file', 7)]));
    await Promise.all([restoring.catch(() => false), choosing]);
    expect(s.tree.folder()).toEqual({ id: 8, name: '選んだ' });
    expect(s.show()).toEqual(['chosen.md']);
  });

  it('restore が先に届いてから選んでも、選んだ方になる', async () => {
    const s = setup();
    s.folders.restore.mockResolvedValueOnce({ id: 7, name: '前の' });
    expect(await s.tree.restore()).toBe(true);
    s.folders.choose.mockResolvedValueOnce({ id: 8, name: '選んだ' });
    expect(await s.tree.choose()).toBe(true);
    expect(s.tree.folder()).toEqual({ id: 8, name: '選んだ' });
  });
});
