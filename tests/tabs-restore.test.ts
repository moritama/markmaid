// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createTabs, type TabInfo, type Tabs, type TabsDeps } from '../src/core/tabs';
import type { ExternalChanges } from '../src/ports/external-changes';
import type { FileAccess } from '../src/ports/file-access';
import type { Prompts } from '../src/ports/prompts';

// 指示書 §3.4（Tabs.restore）と §6 T02 の受け入れ条件のうち、src/core/tabs.ts で決まる部分を、
// src/ports/ の形の偽物（メモリ上のファイル・知らせ）と、偽の fileKey で確かめる。
// 偽の fileKey は「別の書き方 → 本当のパス」の対応 aliases をたどり、本当のパスが同じなら同じ印を返す。
// 読み取りの終わる順番は、手で終わらせる read（gateReads）でテストが決める。時間の長さでは判定しない。

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
/** setTimeout を 1 回まわす（偽の非同期処理を進めるため。時間の長さでは判定しない） */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const ticks = async (n = 20): Promise<void> => {
  for (let i = 0; i < n; i++) await tick();
};

interface Gate {
  path: string;
  release: () => void;
}

function setup(init: Record<string, string | Uint8Array>, aliases: Record<string, string> = {}) {
  const real = (p: string): string => aliases[p] ?? p;
  const disk = new Map<string, Uint8Array>(
    Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? enc(v) : v]),
  );
  const ctl = { gateReads: false };
  const readGates: Gate[] = [];

  const files = {
    pickOpenPath: vi.fn(async (): Promise<string | null> => null),
    pickSavePath: vi.fn(async (_suggestedName: string): Promise<string | null> => null),
    read: vi.fn(async (path: string): Promise<Uint8Array> => {
      if (ctl.gateReads) await new Promise<void>((r) => readGates.push({ path, release: r }));
      const b = disk.get(real(path));
      if (b === undefined) throw new Error('ファイルが見つかりません');
      return b;
    }),
    write: vi.fn(async (path: string, bytes: Uint8Array): Promise<void> => {
      disk.set(real(path), bytes);
    }),
  } satisfies FileAccess;

  const prompts = {
    confirmUnsaved: vi.fn(async (_fileName: string | null): Promise<'save' | 'discard' | 'cancel'> => 'cancel'),
    notify: vi.fn(async (_message: string): Promise<void> => {}),
  } satisfies Prompts;

  const external = {
    stamp: vi.fn(async (path: string): Promise<string | null> => (disk.has(real(path)) ? '1' : null)),
    confirmReload: vi.fn(async (_fileName: string): Promise<boolean> => false),
  } satisfies ExternalChanges;

  const fileKey = vi.fn(async (path: string): Promise<string | null> =>
    disk.has(real(path)) ? `key:${real(path)}` : null,
  );

  // onChange のたびに、そのときのタブの数と、見ているタブのパスを覚える
  const seen: { count: number; active: string | null }[] = [];
  let tabs: Tabs | null = null;
  const onChange = vi.fn((): void => {
    if (tabs === null) return;
    seen.push({ count: tabs.list().length, active: tabs.state().path });
  });

  const deps: TabsDeps = { files, prompts, fileKey, onChange, external };
  const created: Tabs = createTabs(deps);
  tabs = created;

  const names = (): string[] => created.list().map((t: TabInfo) => t.name);
  const paths = (): (string | null)[] => created.list().map((t: TabInfo) => t.path);
  const readPaths = (): string[] => files.read.mock.calls.map((c) => c[0]);
  /** 待たせている read を、パスを指定して終わらせる */
  const release = async (path: string): Promise<void> => {
    for (let i = 0; i < 40; i++) {
      const idx = readGates.findIndex((g) => g.path === path);
      if (idx >= 0) {
        readGates.splice(idx, 1)[0]!.release();
        await ticks();
        return;
      }
      await tick();
    }
    throw new Error(`${path} の読み取りが始まらない`);
  };
  /** 待たせている read を、始まった順にすべて終わらせる */
  const drainReads = async (): Promise<void> => {
    for (let i = 0; i < 60; i++) {
      await tick();
      readGates.shift()?.release();
    }
  };

  return { disk, ctl, readGates, files, prompts, fileKey, onChange, seen, tabs: created, names, paths, readPaths, release, drainReads };
}

const A = '/docs/a.md';
const B = '/docs/b.md';
const C = '/docs/c.md';
const X = '/docs/x.md';
const ABC = { [A]: '# あ', [B]: '# い', [C]: '# う', [X]: '# え' };

// ---------------------------------------------------------------- うまくいく場合
describe('並びと見ていたタブが戻る（§6 T02 うまくいく場合、§3.4）', () => {
  it('3 つを並びのとおりに戻し、見ていたタブを閲覧モードで見せる。初めの手つかずの無題は残らない', async () => {
    const s = setup(ABC);
    await expect(s.tabs.restore([A, B, C], B)).resolves.toBe(0);
    expect(s.paths()).toEqual([A, B, C]);
    expect(s.tabs.state()).toMatchObject({ path: B, text: '# い', mode: 'view' });
    // 戻したタブはそれぞれの内容を持つ
    for (const t of s.tabs.list()) {
      s.tabs.activate(t.id);
      expect(s.tabs.state().text).toBe(ABC[t.path as keyof typeof ABC]);
      expect(s.tabs.state().mode).toBe('view');
      expect(t.dirty).toBe(false);
    }
    expect(s.prompts.notify).not.toHaveBeenCalled();
  });

  it.each([
    { active: A, order: [A, C, B] },
    { active: B, order: [B, C, A] },
    { active: C, order: [C, B, A] },
  ])('見せるタブ（$active）を最初に読み、残りは右から順に読む', async ({ active, order }) => {
    const s = setup(ABC);
    await s.tabs.restore([A, B, C], active);
    expect(s.readPaths()).toEqual(order);
    expect(s.paths()).toEqual([A, B, C]);
    expect(s.tabs.state().path).toBe(active);
  });

  it('並びは、読む順番ではなく paths のとおり（並びを入れ替えた場合）', async () => {
    const s = setup(ABC);
    await s.tabs.restore([C, A, B], A);
    expect(s.paths()).toEqual([C, A, B]);
    expect(s.tabs.state().path).toBe(A);
  });

  it('active が null なら、いちばん右の開けたタブを見せる', async () => {
    const s = setup(ABC);
    await expect(s.tabs.restore([A, B, C], null)).resolves.toBe(0);
    expect(s.paths()).toEqual([A, B, C]);
    expect(s.tabs.state().path).toBe(C);
    expect(s.readPaths()).toEqual([C, B, A]);
  });

  it('1 件だけでも、無題に置き換えて見せる', async () => {
    const s = setup(ABC);
    await expect(s.tabs.restore([A], A)).resolves.toBe(0);
    expect(s.paths()).toEqual([A]);
    expect(s.tabs.state()).toMatchObject({ path: A, text: '# あ', mode: 'view' });
  });

  it('0 件なら、空の無題のまま。何も読まず、0 を返す', async () => {
    const s = setup(ABC);
    await expect(s.tabs.restore([], null)).resolves.toBe(0);
    expect(s.names()).toEqual(['無題']);
    expect(s.tabs.state()).toMatchObject({ path: null, text: '', mode: 'view' });
    expect(s.files.read).not.toHaveBeenCalled();
  });

  it('タブが 1 つ入るたびに onChange を呼び、その間、見ているタブは見せるタブのまま変わらない', async () => {
    const s = setup(ABC);
    await s.tabs.restore([A, B, C], B);
    const counts = s.seen.map((x) => x.count);
    // 無題を置き換えた 1 つ目（1 個）、2 つ目（2 個）、3 つ目（3 個）のそれぞれで呼ばれる
    expect(counts).toContain(1);
    expect(counts).toContain(2);
    expect(counts).toContain(3);
    // 見せるタブを最初に入れるので、ほかの戻したタブを見ることはない（main.ts は描き直さない）
    for (const x of s.seen) expect([null, B]).toContain(x.active);
  });

  it('戻したタブは、その後は普通のタブ: 保存の失敗は今までどおり知らせる', async () => {
    const s = setup(ABC);
    await s.tabs.restore([A, B], A);
    s.files.write.mockRejectedValueOnce(new Error('書けない'));
    s.tabs.edit('# 変えた');
    await expect(s.tabs.save()).resolves.toBe(false);
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    // 閉じる前の確かめも、今までどおり出る
    await expect(s.tabs.close(s.tabs.activeId())).resolves.toBe(false);
    expect(s.prompts.confirmUnsaved).toHaveBeenCalledWith('a.md');
  });

  it('戻したタブを、その後 openPaths で開いても増えない（すでに開いているタブへ移る）', async () => {
    const s = setup(ABC);
    await s.tabs.restore([A, B], A);
    await s.tabs.openPaths([B]);
    expect(s.paths()).toEqual([A, B]);
    expect(s.tabs.state().path).toBe(B);
  });
});

// ---------------------------------------------------------------- うまくいかない場合
describe('開けないファイルは飛ばして数える（§6 T02 うまくいかない場合、§3.4、H10）', () => {
  it('無い・UTF-8 でない・対象外の拡張子を飛ばし、その数を返す。知らせを出さない', async () => {
    const s = setup({ ...ABC, '/docs/bin.md': new Uint8Array([0xff, 0xfe, 0x00, 0x80]), '/docs/p.png': 'png' });
    const n = await s.tabs.restore([A, '/docs/gone.md', C, '/docs/bin.md', '/docs/p.png'], A);
    expect(n).toBe(3);
    expect(s.paths()).toEqual([A, C]);
    expect(s.tabs.state().path).toBe(A);
    expect(s.prompts.notify).not.toHaveBeenCalled();
  });

  it('見せるタブが開けなければ、いちばん右の開けたタブを見せる', async () => {
    const s = setup(ABC);
    await expect(s.tabs.restore([A, '/docs/gone.md', B, '/docs/gone2.md'], '/docs/gone.md')).resolves.toBe(2);
    expect(s.paths()).toEqual([A, B]);
    expect(s.tabs.state().path).toBe(B);
    expect(s.prompts.notify).not.toHaveBeenCalled();
    // 読む順番: 見せるタブ（gone.md）を最初に試し、残りは右から（gone2.md → b → a）。
    // 無いファイルを read で試すかは実装に任せるので、開けたファイルの順番と、試したなら gone.md が最初であることを見る
    const reads = s.readPaths();
    expect(reads.filter((p) => p === A || p === B)).toEqual([B, A]);
    if (reads.includes('/docs/gone.md')) expect(reads[0]).toBe('/docs/gone.md');
    if (reads.includes('/docs/gone2.md')) expect(reads.indexOf('/docs/gone2.md')).toBeLessThan(reads.indexOf(B));
  });

  it('1 件で開けなければ 1 を返し、空の無題のまま', async () => {
    const s = setup(ABC);
    await expect(s.tabs.restore(['/docs/gone.md'], '/docs/gone.md')).resolves.toBe(1);
    expect(s.names()).toEqual(['無題']);
    expect(s.tabs.state()).toMatchObject({ path: null, text: '', mode: 'view' });
    expect(s.prompts.notify).not.toHaveBeenCalled();
  });

  it('全部開けなければ、その数を返し、空の無題のまま', async () => {
    const s = setup(ABC);
    await expect(s.tabs.restore(['/docs/g1.md', '/docs/g2.md', '/docs/g3.txt'], null)).resolves.toBe(3);
    expect(s.names()).toEqual(['無題']);
    expect(s.prompts.notify).not.toHaveBeenCalled();
  });

  it('active が paths に無いときは、開かず、数えず、いちばん右を見せる', async () => {
    const s = setup(ABC);
    await expect(s.tabs.restore([A, B], X)).resolves.toBe(0);
    expect(s.paths()).toEqual([A, B]);
    expect(s.tabs.state().path).toBe(B);
    expect(s.readPaths()).not.toContain(X);
  });

  it('復元で知らせを止めても、後の普通の開く操作の失敗は今までどおり知らせる', async () => {
    const s = setup(ABC);
    await s.tabs.restore([A, '/docs/gone.md'], A);
    expect(s.prompts.notify).not.toHaveBeenCalled();
    await s.tabs.openPaths(['/docs/gone.md']);
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
  });
});

describe('すでに開いているファイル（§3.4、§6 T02 注意）', () => {
  it('同じパスで開いているものは増やさず、失敗にも数えない。前からあるタブは戻したタブの右に残る', async () => {
    const s = setup(ABC);
    await s.tabs.openPaths([B]);
    await expect(s.tabs.restore([A, B, C], A)).resolves.toBe(0);
    expect(s.paths()).toEqual([A, C, B]);
    expect(s.tabs.state().path).toBe(B);
  });

  it('別の書き方の同じファイル（fileKey が同じ）も増やさず、失敗にも数えない', async () => {
    const s = setup(ABC, { '/DOCS/B.md': B });
    await s.tabs.openPaths([B]);
    await expect(s.tabs.restore([A, '/DOCS/B.md'], '/DOCS/B.md')).resolves.toBe(0);
    expect(s.paths()).toEqual([A, B]);
    expect(s.tabs.state().path).toBe(B);
  });

  it('paths の中の重なりも増やさない', async () => {
    const s = setup(ABC);
    await expect(s.tabs.restore([A, B, A], B)).resolves.toBe(0);
    expect(s.names().filter((n) => n === 'a.md')).toHaveLength(1);
    expect(s.names()).toHaveLength(2);
    expect(s.tabs.state().path).toBe(B);
  });
});

describe('先に開いたファイルや新規作成があれば、見ているタブを変えない（§3.4、§6 T02 うまくいかない場合）', () => {
  it('先に開いたファイルがあれば、見ているタブを変えず、戻したタブをその左に並べる', async () => {
    const s = setup(ABC);
    await s.tabs.openPaths([X]);
    await expect(s.tabs.restore([A, B], A)).resolves.toBe(0);
    expect(s.paths()).toEqual([A, B, X]);
    expect(s.tabs.state().path).toBe(X);
  });

  it('前からあるタブが 2 つ以上でも、その並びのまま右に残る', async () => {
    const s = setup(ABC);
    await s.tabs.openPaths([X, C]);
    await s.tabs.restore([A, B], B);
    expect(s.paths()).toEqual([A, B, X, C]);
    expect(s.tabs.state().path).toBe(C);
  });

  it('復元の前に新規作成をしていれば、その無題（編集モード）を見せたまま、右に残す', async () => {
    const s = setup(ABC);
    s.tabs.newTab();
    await s.tabs.restore([A, B], A);
    expect(s.names()).toEqual(['a.md', 'b.md', '無題']);
    expect(s.tabs.state()).toMatchObject({ path: null, mode: 'edit' });
  });

  it('無題に文字を打っていれば（手つかずでない）、それを見せたまま、右に残す', async () => {
    const s = setup(ABC);
    s.tabs.edit('メモ');
    await s.tabs.restore([A, B], A);
    expect(s.names()).toEqual(['a.md', 'b.md', '無題']);
    expect(s.tabs.state()).toMatchObject({ path: null, text: 'メモ' });
  });

  it('見せるタブを読んでいる間に新規作成をしたら、見ているタブ（無題）を奪わない', async () => {
    const s = setup(ABC);
    s.ctl.gateReads = true;
    const restoring = s.tabs.restore([A, B, C], B);
    // 見せるタブの読み取りが始まった後で、新規作成
    await vi.waitFor(() => expect(s.readGates.some((g) => g.path === B)).toBe(true));
    s.tabs.newTab();
    expect(s.tabs.state()).toMatchObject({ path: null, mode: 'edit' });
    await s.drainReads();
    await expect(restoring).resolves.toBe(0);
    expect(s.names()).toEqual(['a.md', 'b.md', 'c.md', '無題']);
    expect(s.tabs.state()).toMatchObject({ path: null, mode: 'edit' });
  });

  it('見せるタブを入れた後、残りを読んでいる間に新規作成をしても、見ているタブ（無題）を奪わない', async () => {
    const s = setup(ABC);
    s.ctl.gateReads = true;
    const restoring = s.tabs.restore([A, B, C], B);
    await s.release(B);
    expect(s.tabs.state().path).toBe(B);
    s.tabs.newTab();
    await s.drainReads();
    await expect(restoring).resolves.toBe(0);
    expect(s.names()).toEqual(['a.md', 'b.md', 'c.md', '無題']);
    expect(s.tabs.state()).toMatchObject({ path: null, mode: 'edit' });
  });
});

describe('開く・閉じる・保存と 1 つずつ順に行う（§3.4）', () => {
  it('restore の後に openPaths を呼ぶと、戻し終えてから開き、開いたファイルを右に見せる', async () => {
    const s = setup(ABC);
    s.ctl.gateReads = true;
    const both = [s.tabs.restore([A, B], A), s.tabs.openPaths([X])];
    await s.drainReads();
    await Promise.all(both);
    expect(s.paths()).toEqual([A, B, X]);
    expect(s.tabs.state().path).toBe(X);
    // 戻すほうを先に読み終えてから、開くほうを読む
    expect(s.readPaths()).toEqual([A, B, X]);
  });

  it('openPaths の後に restore を呼ぶ（順番を入れ替えた場合）と、開いたファイルを見せたまま、その左に戻す', async () => {
    const s = setup(ABC);
    s.ctl.gateReads = true;
    const both = [s.tabs.openPaths([X]), s.tabs.restore([A, B], A)];
    await s.drainReads();
    await Promise.all(both);
    expect(s.paths()).toEqual([A, B, X]);
    expect(s.tabs.state().path).toBe(X);
    expect(s.readPaths()).toEqual([X, A, B]);
  });

  it('復元の途中で閉じる操作を呼んでも、戻し終えてから閉じる', async () => {
    const s = setup(ABC);
    s.ctl.gateReads = true;
    const restoring = s.tabs.restore([A, B], B);
    await s.release(B);
    const bId = s.tabs.activeId();
    const closing = s.tabs.close(bId);
    await s.drainReads();
    await expect(restoring).resolves.toBe(0);
    await expect(closing).resolves.toBe(true);
    expect(s.paths()).toEqual([A]);
    expect(s.tabs.state().path).toBe(A);
  });
});
