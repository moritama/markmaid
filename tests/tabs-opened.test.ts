// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createTabs, type Tabs, type TabsDeps } from '../src/core/tabs';
import type { ExternalChanges } from '../src/ports/external-changes';
import type { FileAccess } from '../src/ports/file-access';
import type { Prompts } from '../src/ports/prompts';

// T03（指示書 §4.3「onOpened を呼ぶとき・呼ばないとき」）を、src/core/tabs.ts を src/ports/ の形の偽物
// （メモリ上のファイル・知らせ・外での変更）と、偽の fileKey で動かして確かめる（tests/tabs-restore.test.ts と同じやり方）。
// 偽の fileKey は「別の書き方 → 本当のパス」の対応 aliases をたどり、本当のパスが同じなら同じ印を返す。
// 時間の長さでは判定しない。

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
/** setTimeout を 1 回まわす（偽の非同期処理を進めるため） */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const ticks = async (n = 20): Promise<void> => {
  for (let i = 0; i < n; i++) await tick();
};

function setup(init: Record<string, string | Uint8Array>, aliases: Record<string, string> = {}) {
  const real = (p: string): string => aliases[p] ?? p;
  const disk = new Map<string, Uint8Array>(
    Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? enc(v) : v]),
  );
  const ctl = { failWrite: false };

  const files = {
    pickOpenPath: vi.fn(async (): Promise<string | null> => null),
    pickSavePath: vi.fn(async (_suggestedName: string): Promise<string | null> => null),
    read: vi.fn(async (path: string): Promise<Uint8Array> => {
      const b = disk.get(real(path));
      if (b === undefined) throw new Error('ファイルが見つかりません');
      return b;
    }),
    write: vi.fn(async (path: string, bytes: Uint8Array): Promise<void> => {
      if (ctl.failWrite) throw new Error('書けません');
      disk.set(real(path), bytes);
    }),
  } satisfies FileAccess;

  const prompts = {
    confirmUnsaved: vi.fn(async (_fileName: string | null): Promise<'save' | 'discard' | 'cancel'> => 'cancel'),
    notify: vi.fn(async (_message: string): Promise<void> => {}),
  } satisfies Prompts;

  // 外での変更: stamp は版の数。touch で中身と版を変える
  const versions = new Map<string, number>();
  const external = {
    stamp: vi.fn(async (path: string): Promise<string | null> =>
      disk.has(real(path)) ? `v${versions.get(real(path)) ?? 0}` : null,
    ),
    confirmReload: vi.fn(async (_fileName: string): Promise<boolean> => true),
  } satisfies ExternalChanges;

  const fileKey = vi.fn(async (path: string): Promise<string | null> =>
    disk.has(real(path)) ? `key:${real(path)}` : null,
  );

  const onOpened = vi.fn((_path: string): void => {});
  const onChange = vi.fn((): void => {});
  const deps: TabsDeps = { files, prompts, fileKey, onChange, external, onOpened };
  const tabs: Tabs = createTabs(deps);

  /** これまでに onOpened に渡されたパス（取り出して空にする） */
  const opened = (): string[] => onOpened.mock.calls.splice(0).map((c) => c[0]);
  const touch = (path: string, text: string): void => {
    disk.set(real(path), enc(text));
    versions.set(real(path), (versions.get(real(path)) ?? 0) + 1);
  };
  const names = (): string[] => tabs.list().map((t) => t.name);
  return { tabs, files, prompts, external, onOpened, opened, touch, names, ctl, disk };
}

const A = '/docs/a.md';
const B = '/docs/b.md';
const C = '/docs/c.md';

// ================================================================ 呼ぶとき
describe('onOpened を呼ぶ: ファイルを開いたとき（どの開き方でも。§4.3）', () => {
  it('openPaths で 1 件開くと、そのパスで 1 回呼ぶ（初めの手つかずの無題を置き換えても）', async () => {
    const s = setup({ [A]: '# a' });
    await s.tabs.openPaths([A]);
    expect(s.names()).toEqual(['a.md']);
    expect(s.opened()).toEqual([A]);
  });

  it('2 件以上をまとめて開くと、開いた順に 1 回ずつ呼ぶ（並びを入れ替えても、その順）', async () => {
    const s = setup({ [A]: 'a', [B]: 'b', [C]: 'c' });
    await s.tabs.openPaths([B, A, C]);
    expect(s.opened()).toEqual([B, A, C]);
    const t = setup({ [A]: 'a', [B]: 'b', [C]: 'c' });
    await t.tabs.openPaths([C, A, B]);
    expect(t.opened()).toEqual([C, A, B]);
  });

  it('続けて呼んだ openPaths は、呼んだ順に呼ぶ（待たずに 2 回）', async () => {
    const s = setup({ [A]: 'a', [B]: 'b' });
    const p1 = s.tabs.openPaths([B]);
    const p2 = s.tabs.openPaths([A]);
    await Promise.all([p1, p2]);
    expect(s.opened()).toEqual([B, A]);
  });

  it('ダイアログ（openWithDialog）で開くと呼ぶ', async () => {
    const s = setup({ [A]: 'a' });
    s.files.pickOpenPath.mockResolvedValueOnce(A);
    await s.tabs.openWithDialog();
    expect(s.names()).toEqual(['a.md']);
    expect(s.opened()).toEqual([A]);
  });

  it('すでに開いているファイルを開いて、そのタブへ移ったときも呼ぶ（タブは増えない）', async () => {
    const s = setup({ [A]: 'a', [B]: 'b' });
    await s.tabs.openPaths([A, B]);
    s.opened();
    await s.tabs.openPaths([A]);
    expect(s.names()).toEqual(['a.md', 'b.md']);
    expect(s.tabs.state().path).toBe(A);
    expect(s.opened()).toEqual([A]);
    // 見ているタブをもう一度開いても呼ぶ（メニューの先頭へ移すため）
    await s.tabs.openPaths([A]);
    expect(s.opened()).toEqual([A]);
  });

  it('別の書き方の同じファイル（fileKey が同じ）を開いて移ったときも、1 回だけ呼ぶ', async () => {
    const s = setup({ [A]: 'a' }, { '/DOCS/A.md': A });
    await s.tabs.openPaths([A]);
    s.opened();
    await s.tabs.openPaths(['/DOCS/A.md']);
    expect(s.names()).toEqual(['a.md']);
    const got = s.opened();
    expect(got).toHaveLength(1);
    // どちらの書き方を渡すかは決めない（Rust の push_recent が file_key で 1 件にする）
    expect([A, '/DOCS/A.md']).toContain(got[0]);
  });

  it('開けたものと開けなかったものがまざると、開けたものだけを、開いた順に呼ぶ', async () => {
    const s = setup({ [A]: 'a', [C]: 'c' });
    await s.tabs.openPaths([A, '/docs/gone.md', '/docs/x.png', C]);
    expect(s.opened()).toEqual([A, C]);
  });
});

describe('onOpened を呼ぶ: 新しい場所に保存したとき（§4.3）', () => {
  it('「無題」を初めて保存すると、保存した場所で呼ぶ', async () => {
    const s = setup({});
    s.tabs.newTab();
    s.tabs.edit('新しい');
    s.files.pickSavePath.mockResolvedValueOnce('/docs/new.md');
    expect(await s.tabs.save()).toBe(true);
    expect(s.opened()).toEqual(['/docs/new.md']);
  });

  it('名前を付けて保存で別の場所に保存すると、新しい場所で呼ぶ', async () => {
    const s = setup({ [A]: 'a' });
    await s.tabs.openPaths([A]);
    s.opened();
    s.files.pickSavePath.mockResolvedValueOnce('/docs/copy.md');
    expect(await s.tabs.saveAs()).toBe(true);
    expect(s.tabs.state().path).toBe('/docs/copy.md');
    expect(s.opened()).toEqual(['/docs/copy.md']);
  });

  it('「無題」に名前を付けて保存すると呼ぶ', async () => {
    const s = setup({});
    s.tabs.edit('メモ');
    s.files.pickSavePath.mockResolvedValueOnce('/docs/memo.md');
    expect(await s.tabs.saveAs()).toBe(true);
    expect(s.opened()).toEqual(['/docs/memo.md']);
  });

  it('タブを閉じる前の確かめから「無題」を保存したときも呼ぶ', async () => {
    const s = setup({ [A]: 'a' });
    await s.tabs.openPaths([A]);
    s.tabs.newTab();
    s.tabs.edit('閉じる前に保存');
    s.opened();
    s.prompts.confirmUnsaved.mockResolvedValueOnce('save');
    s.files.pickSavePath.mockResolvedValueOnce('/docs/closed.md');
    expect(await s.tabs.close(s.tabs.activeId())).toBe(true);
    expect(s.opened()).toEqual(['/docs/closed.md']);
  });

  it('ウィンドウを閉じる前の確かめ（confirmCloseAll）から「無題」を保存したときも呼ぶ。2 つあれば、保存した順に', async () => {
    const s = setup({});
    s.tabs.edit('一つ目');
    s.tabs.newTab(); // 手つかずの無題が無いので、新しい無題
    s.tabs.edit('二つ目');
    s.prompts.confirmUnsaved.mockResolvedValueOnce('save').mockResolvedValueOnce('save');
    s.files.pickSavePath.mockResolvedValueOnce('/docs/one.md').mockResolvedValueOnce('/docs/two.md');
    expect(await s.tabs.confirmCloseAll()).toBe(true);
    expect(s.opened()).toEqual(['/docs/one.md', '/docs/two.md']);
  });
});

// ================================================================ 呼ばないとき
describe('onOpened を呼ばない（§4.3「呼ばないとき」）', () => {
  it('復元（restore）では呼ばない（0 件・1 件・2 件以上）', async () => {
    const s = setup({ [A]: 'a', [B]: 'b', [C]: 'c' });
    expect(await s.tabs.restore([], null)).toBe(0);
    expect(await s.tabs.restore([A], A)).toBe(0);
    expect(await s.tabs.restore([B, C], B)).toBe(0);
    expect(s.names()).toHaveLength(3);
    expect(s.opened()).toEqual([]);
  });

  it('開けなかったとき（無い・UTF-8 でない・対象外の拡張子）は呼ばない', async () => {
    // 0xc3 0x28 は UTF-8 として読めない
    const s = setup({ '/docs/bad.md': new Uint8Array([0xc3, 0x28]) });
    await s.tabs.openPaths(['/docs/gone.md']);
    await s.tabs.openPaths(['/docs/bad.md']);
    await s.tabs.openPaths(['/docs/x.png']);
    expect(s.names()).toEqual(['無題']);
    expect(s.opened()).toEqual([]);
  });

  it('ダイアログを取り消したときは呼ばない', async () => {
    const s = setup({ [A]: 'a' });
    s.files.pickOpenPath.mockResolvedValueOnce(null);
    await s.tabs.openWithDialog();
    expect(s.opened()).toEqual([]);
  });

  it('いつもの上書き保存では呼ばない', async () => {
    const s = setup({ [A]: 'a' });
    await s.tabs.openPaths([A]);
    s.opened();
    s.tabs.edit('変えた');
    expect(await s.tabs.save()).toBe(true);
    expect(s.opened()).toEqual([]);
  });

  it('名前を付けて保存で同じ場所（同じ文字・別の書き方の同じファイル）を選んだときは呼ばない', async () => {
    const s = setup({ [A]: 'a' }, { '/DOCS/A.md': A });
    await s.tabs.openPaths([A]);
    s.opened();
    s.tabs.edit('変えた');
    s.files.pickSavePath.mockResolvedValueOnce(A);
    expect(await s.tabs.saveAs()).toBe(true);
    s.tabs.edit('また変えた');
    s.files.pickSavePath.mockResolvedValueOnce('/DOCS/A.md');
    expect(await s.tabs.saveAs()).toBe(true);
    expect(s.tabs.state().path).toBe(A);
    expect(s.opened()).toEqual([]);
  });

  it('保存を取り消した・書けなかった・別のタブで開いているファイルを選んだときは呼ばない', async () => {
    const s = setup({ [A]: 'a', [B]: 'b' });
    await s.tabs.openPaths([A, B]);
    s.opened();
    // 取り消し（名前を付けて保存）
    s.files.pickSavePath.mockResolvedValueOnce(null);
    expect(await s.tabs.saveAs()).toBe(false);
    // 別のタブで開いているファイル（a）を選ぶ
    s.files.pickSavePath.mockResolvedValueOnce(A);
    expect(await s.tabs.saveAs()).toBe(false);
    // 書けない
    s.ctl.failWrite = true;
    s.files.pickSavePath.mockResolvedValueOnce('/docs/copy.md');
    expect(await s.tabs.saveAs()).toBe(false);
    // 「無題」の初めての保存を取り消す・書けない
    s.tabs.newTab();
    s.tabs.edit('無題');
    s.files.pickSavePath.mockResolvedValueOnce(null);
    expect(await s.tabs.save()).toBe(false);
    s.files.pickSavePath.mockResolvedValueOnce('/docs/new.md');
    expect(await s.tabs.save()).toBe(false);
    expect(s.opened()).toEqual([]);
  });

  it('閉じる前の確かめで「保存しない」「キャンセル」を選んだときは呼ばない', async () => {
    const s = setup({});
    s.tabs.edit('メモ');
    s.prompts.confirmUnsaved.mockResolvedValueOnce('cancel');
    expect(await s.tabs.confirmCloseAll()).toBe(false);
    s.prompts.confirmUnsaved.mockResolvedValueOnce('discard');
    expect(await s.tabs.close(s.tabs.activeId())).toBe(true);
    expect(s.opened()).toEqual([]);
  });

  it('すでに場所のあるタブを、閉じる前の確かめから上書き保存したときは呼ばない（close・confirmCloseAll）', async () => {
    // タブを閉じる前の確かめ（close）
    const s = setup({ [A]: 'a', [B]: 'b' });
    await s.tabs.openPaths([A, B]);
    s.opened();
    s.tabs.edit('閉じる前に上書き');
    s.prompts.confirmUnsaved.mockResolvedValueOnce('save');
    expect(await s.tabs.close(s.tabs.activeId())).toBe(true);
    expect(new TextDecoder().decode(s.disk.get(B)), '上書き保存した').toBe('閉じる前に上書き');
    expect(s.files.pickSavePath).not.toHaveBeenCalled();
    expect(s.opened()).toEqual([]);

    // ウィンドウを閉じる前の確かめ（confirmCloseAll）。場所のあるタブと「無題」がまざると、「無題」の保存だけで呼ぶ
    const t = setup({ [A]: 'a' });
    await t.tabs.openPaths([A]);
    t.tabs.edit('a を変えた');
    t.tabs.newTab();
    t.tabs.edit('無題を書いた');
    t.opened();
    t.prompts.confirmUnsaved.mockResolvedValue('save');
    t.files.pickSavePath.mockResolvedValueOnce('/docs/untitled.md');
    expect(await t.tabs.confirmCloseAll()).toBe(true);
    expect(new TextDecoder().decode(t.disk.get(A)), '上書き保存した').toBe('a を変えた');
    expect(t.opened()).toEqual(['/docs/untitled.md']);
  });

  it('外での変更の読み直しでは呼ばない', async () => {
    const s = setup({ [A]: 'a' });
    await s.tabs.openPaths([A]);
    s.opened();
    s.touch(A, '外で変えた');
    await s.tabs.checkExternalChange();
    await ticks();
    expect(s.tabs.state().text).toBe('外で変えた');
    expect(s.opened()).toEqual([]);
  });

  it('タブの切り替え・新規作成・タブを閉じるでは呼ばない', async () => {
    const s = setup({ [A]: 'a', [B]: 'b', [C]: 'c' });
    await s.tabs.openPaths([A, B, C]);
    s.opened();
    s.tabs.next();
    s.tabs.previous();
    s.tabs.activate(s.tabs.list()[0]!.id);
    s.tabs.newTab();
    expect(await s.tabs.close(s.tabs.list()[1]!.id)).toBe(true);
    expect(s.opened()).toEqual([]);
  });
});

describe('onOpened は任意（§2「TabsDeps に足す項目は任意」）', () => {
  it('onOpened を渡さなくても、開く・保存が今までどおり動く', async () => {
    const disk = new Map<string, Uint8Array>([[A, enc('a')]]);
    const files: FileAccess = {
      pickOpenPath: async () => null,
      pickSavePath: async () => '/docs/copy.md',
      read: async (p) => {
        const b = disk.get(p);
        if (b === undefined) throw new Error('無い');
        return b;
      },
      write: async (p, b) => {
        disk.set(p, b);
      },
    };
    const prompts: Prompts = { confirmUnsaved: async () => 'cancel', notify: async () => {} };
    const tabs = createTabs({ files, prompts, fileKey: async (p) => p, onChange: () => {} });
    await tabs.openPaths([A]);
    expect(await tabs.saveAs()).toBe(true);
    expect(tabs.state().path).toBe('/docs/copy.md');
  });
});
