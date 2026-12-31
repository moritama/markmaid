// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createFolderTree, type FolderTree, type TreeRow } from '../src/core/folder-tree';
import type { FolderInfo, FolderListing, Folders } from '../src/ports/folders';

// T03（指示書 §4.3「openFrom は、choose・restore と同じ道（後から開いたものが勝つ）で、渡された関数からフォルダを受け取る」）を、
// src/core/folder-tree.ts を src/ports/folders.ts の形の偽物で動かして確かめる。
// 答えを返す時は、手で終わらせる Promise（deferred）でテストが決める。時間の長さでは判定しない。

/** 手で終わらせる Promise */
function deferred<T>() {
  let resolve: (v: T) => void = () => {};
  let reject: (e: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const ticks = async (n = 10): Promise<void> => {
  for (let i = 0; i < n; i++) await tick();
};

const ONE: FolderInfo = { id: 1, name: 'one' };
const TWO: FolderInfo = { id: 2, name: 'two' };
const THREE: FolderInfo = { id: 3, name: 'three' };

/** フォルダ id ごとの中身。ルートに f<id>.md と、展開できるフォルダ sub がある */
const listingOf = (id: number, relative: string): FolderListing =>
  relative === ''
    ? {
        entries: [
          { name: 'sub', relative: 'sub', path: `/f${id}/sub`, kind: 'folder' },
          { name: `f${id}.md`, relative: `f${id}.md`, path: `/f${id}/f${id}.md`, kind: 'file' },
        ],
        truncated: false,
      }
    : { entries: [{ name: 'in.md', relative: 'sub/in.md', path: `/f${id}/sub/in.md`, kind: 'file' }], truncated: false };

function setup() {
  /** list を止めておくフォルダ id（テストが release で終わらせる） */
  const held = new Map<number, (() => void)[]>();
  const holdIds = new Set<number>();
  const folders = {
    choose: vi.fn(async (): Promise<FolderInfo | null> => ONE),
    restore: vi.fn(async (): Promise<FolderInfo | null> => null),
    list: vi.fn(
      (id: number, relative: string): Promise<FolderListing> =>
        new Promise<FolderListing>((resolve) => {
          const done = (): void => resolve(listingOf(id, relative));
          if (holdIds.has(id)) {
            const list = held.get(id) ?? [];
            list.push(done);
            held.set(id, list);
          } else done();
        }),
    ),
    allowFile: vi.fn(async (id: number, relative: string): Promise<string> => `/f${id}/${relative}`),
  } satisfies Folders;
  const onChange = vi.fn();
  const tree: FolderTree = createFolderTree({ folders, onChange });
  const names = (): string[] => tree.rows().map((r) => (r as TreeRow).name ?? '');
  const release = async (id: number): Promise<void> => {
    holdIds.delete(id);
    for (const done of held.get(id) ?? []) done();
    held.delete(id);
    await ticks();
  };
  return { folders, tree, onChange, names, holdIds, release };
}

// ================================================================ うまくいく場合
describe('openFrom: 受け取ったフォルダに替える（§4.3）', () => {
  it('フォルダが無いときに開くと true。そのフォルダの一番上を読み、一覧に出す', async () => {
    const s = setup();
    expect(await s.tree.openFrom(async () => TWO)).toBe(true);
    expect(s.tree.folder()).toEqual(TWO);
    expect(s.folders.list).toHaveBeenCalledWith(2, '');
    expect(s.names()).toEqual(['sub', 'f2.md']);
    expect(s.onChange).toHaveBeenCalled();
  });

  it('開いているフォルダを替えると true。前のフォルダの展開と中身は残らない', async () => {
    const s = setup();
    expect(await s.tree.choose()).toBe(true);
    await s.tree.toggle('sub');
    expect(s.names()).toEqual(['sub', 'in.md', 'f1.md']);
    expect(await s.tree.openFrom(async () => TWO)).toBe(true);
    expect(s.tree.folder()).toEqual(TWO);
    expect(s.names()).toEqual(['sub', 'f2.md']);
    expect(s.folders.list).toHaveBeenLastCalledWith(2, '');
  });

  it('渡された関数を 1 回だけ呼ぶ。choose・restore は呼ばない', async () => {
    const s = setup();
    const pick = vi.fn(async (): Promise<FolderInfo | null> => TWO);
    await s.tree.openFrom(pick);
    expect(pick).toHaveBeenCalledTimes(1);
    expect(s.folders.choose).not.toHaveBeenCalled();
    expect(s.folders.restore).not.toHaveBeenCalled();
  });
});

// ================================================================ うまくいかない場合
describe('openFrom: 受け取れなければ今のまま（§4.3、§6 T03「左の一覧は変わらない」）', () => {
  it('null なら false。開いているフォルダ・展開・中身はそのまま、読み直さない', async () => {
    const s = setup();
    await s.tree.choose();
    await s.tree.toggle('sub');
    const calls = s.folders.list.mock.calls.length;
    expect(await s.tree.openFrom(async () => null)).toBe(false);
    expect(s.tree.folder()).toEqual(ONE);
    expect(s.names()).toEqual(['sub', 'in.md', 'f1.md']);
    expect(s.folders.list.mock.calls.length).toBe(calls);
  });

  it('フォルダが無いときに null なら false で、フォルダは無いまま', async () => {
    const s = setup();
    expect(await s.tree.openFrom(async () => null)).toBe(false);
    expect(s.tree.folder()).toBeNull();
    expect(s.tree.rows()).toEqual([]);
  });

  it('渡された関数が失敗しても、開いているフォルダはそのまま（失敗を返すか false）', async () => {
    const s = setup();
    await s.tree.choose();
    const result = await s.tree.openFrom(async () => {
      throw new Error('受け取れません');
    }).catch(() => false);
    expect(result).toBe(false);
    expect(s.tree.folder()).toEqual(ONE);
    expect(s.names()).toEqual(['sub', 'f1.md']);
  });
});

// ================================================================ 終わる順番（後から開いたものが勝つ）
describe('openFrom と choose・restore: 後から開いたものが勝つ（§4.3「choose・restore と同じ道」）', () => {
  it('openFrom の答えを待つ間に choose で開くと、後で答えが来ても choose のフォルダのまま（openFrom は false）', async () => {
    const s = setup();
    const d = deferred<FolderInfo | null>();
    const late = s.tree.openFrom(() => d.promise);
    expect(await s.tree.choose()).toBe(true);
    d.resolve(TWO);
    expect(await late).toBe(false);
    expect(s.tree.folder()).toEqual(ONE);
    expect(s.names()).toEqual(['sub', 'f1.md']);
  });

  it('choose の答えを待つ間に openFrom で開くと、後で答えが来ても openFrom のフォルダのまま（順番を入れ替えた場合）', async () => {
    const s = setup();
    const d = deferred<FolderInfo | null>();
    s.folders.choose.mockImplementationOnce(() => d.promise);
    const late = s.tree.choose();
    expect(await s.tree.openFrom(async () => TWO)).toBe(true);
    d.resolve(ONE);
    expect(await late).toBe(false);
    expect(s.tree.folder()).toEqual(TWO);
    expect(s.names()).toEqual(['sub', 'f2.md']);
  });

  it('restore の答えを待つ間に openFrom で開くと、openFrom のフォルダのまま', async () => {
    const s = setup();
    const d = deferred<FolderInfo | null>();
    s.folders.restore.mockImplementationOnce(() => d.promise);
    const late = s.tree.restore();
    expect(await s.tree.openFrom(async () => TWO)).toBe(true);
    d.resolve(THREE);
    expect(await late).toBe(false);
    expect(s.tree.folder()).toEqual(TWO);
  });

  it('openFrom を 2 回続けて呼び、先の答えが後に来ても、後の openFrom のフォルダになる。答えが来る順を入れ替えても同じ', async () => {
    for (const firstAnswersLast of [true, false]) {
      const s = setup();
      const d1 = deferred<FolderInfo | null>();
      const d2 = deferred<FolderInfo | null>();
      const p1 = s.tree.openFrom(() => d1.promise);
      const p2 = s.tree.openFrom(() => d2.promise);
      if (firstAnswersLast) {
        d2.resolve(THREE);
        expect(await p2).toBe(true);
        d1.resolve(TWO);
        expect(await p1).toBe(false);
      } else {
        d1.resolve(TWO);
        await p1;
        d2.resolve(THREE);
        expect(await p2).toBe(true);
      }
      await ticks();
      expect(s.tree.folder(), `先の答えが${firstAnswersLast ? '後' : '先'}`).toEqual(THREE);
      expect(s.names()).toEqual(['sub', 'f3.md']);
    }
  });

  it('前のフォルダの一覧の読み取りが、替えた後に終わっても、新しいフォルダの一覧を上書きしない', async () => {
    const s = setup();
    s.holdIds.add(1);
    const first = s.tree.choose();
    await ticks();
    expect(await s.tree.openFrom(async () => TWO)).toBe(true);
    expect(s.names()).toEqual(['sub', 'f2.md']);
    await s.release(1);
    await first;
    expect(s.tree.folder()).toEqual(TWO);
    expect(s.names()).toEqual(['sub', 'f2.md']);
  });
});
