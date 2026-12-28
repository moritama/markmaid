// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createTabs, type TabInfo, type Tabs } from '../src/core/tabs';
import type { ExternalChanges } from '../src/ports/external-changes';
import type { FileAccess } from '../src/ports/file-access';
import type { Prompts } from '../src/ports/prompts';

// 指示書 §5.1 の Tabs.newTab・Tabs.saveAs と、H9・H10、§6 T04 の受け入れ条件（タブの側）を、
// src/ports/ の形の偽物（メモリ上のファイル・ダイアログ）と、偽の fileKey で確かめる。
// 偽の fileKey は「別の書き方（大文字小文字・リンク）→ 本当のパス」の対応 aliases をたどり、本当のパスが同じなら同じ印を返す。

type Answer = 'save' | 'discard' | 'cancel';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array | undefined): string | undefined =>
  b === undefined ? undefined : new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
/** setTimeout を 1 回まわす（偽の非同期処理を進めるため。時間の長さでは判定しない） */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function setup(init: Record<string, string> = {}, aliases: Record<string, string> = {}) {
  const real = (p: string): string => aliases[p] ?? p;
  const disk = new Map<string, Uint8Array>(Object.entries(init).map(([k, v]) => [k, enc(v)]));
  let clock = 0;
  const stamps = new Map<string, number>(Object.keys(init).map((k) => [k, ++clock]));
  const ctl = { reload: false, gatePick: false, openPath: null as string | null, gateOpen: false };
  const savePicks: (string | null)[] = [];
  const pickGates: ((path: string | null) => void)[] = [];
  const openGates: ((path: string | null) => void)[] = [];

  const files = {
    pickOpenPath: vi.fn(async (): Promise<string | null> => {
      if (ctl.gateOpen) return new Promise<string | null>((r) => openGates.push(r));
      return ctl.openPath;
    }),
    pickSavePath: vi.fn(async (_suggestedName: string): Promise<string | null> => {
      if (ctl.gatePick) return new Promise<string | null>((r) => pickGates.push(r));
      return savePicks.length > 0 ? (savePicks.shift() ?? null) : null;
    }),
    read: vi.fn(async (path: string): Promise<Uint8Array> => {
      const b = disk.get(real(path));
      if (b === undefined) throw new Error('ファイルが見つかりません');
      return b;
    }),
    write: vi.fn(async (path: string, bytes: Uint8Array): Promise<void> => {
      disk.set(real(path), bytes);
      stamps.set(real(path), ++clock);
    }),
  } satisfies FileAccess;

  const prompts = {
    confirmUnsaved: vi.fn(async (_fileName: string | null): Promise<Answer> => 'cancel'),
    notify: vi.fn(async (_message: string): Promise<void> => {}),
  } satisfies Prompts;

  const external = {
    stamp: vi.fn(async (path: string): Promise<string | null> => {
      const s = stamps.get(real(path));
      return s === undefined ? null : String(s);
    }),
    confirmReload: vi.fn(async (_fileName: string): Promise<boolean> => ctl.reload),
  } satisfies ExternalChanges;

  const fileKey = vi.fn(async (path: string): Promise<string | null> =>
    disk.has(real(path)) ? `key:${real(path)}` : null,
  );
  const onChange = vi.fn((): void => {});
  const tabs: Tabs = createTabs({ files, prompts, fileKey, onChange, external });

  const touch = (p: string, text: string): void => {
    disk.set(real(p), enc(text));
    stamps.set(real(p), ++clock);
  };
  const names = (): string[] => tabs.list().map((t: TabInfo) => t.name);
  const paths = (): (string | null)[] => tabs.list().map((t: TabInfo) => t.path);
  const ids = (): number[] => tabs.list().map((t: TabInfo) => t.id);
  const idOf = (path: string | null): number => {
    const t = tabs.list().find((x: TabInfo) => x.path === path);
    if (t === undefined) throw new Error(`${String(path)} のタブがありません`);
    return t.id;
  };
  const infoOf = (id: number): TabInfo | undefined => tabs.list().find((t: TabInfo) => t.id === id);
  /** 次の保存先のダイアログで選ぶものを決める（null は取り消し） */
  const willPick = (...p: (string | null)[]): void => {
    savePicks.push(...p);
  };
  /** 開いている保存先のダイアログで path を選ぶ（開くまで少し待つ） */
  const pick = async (path: string | null): Promise<void> => {
    for (let i = 0; i < 20 && pickGates.length === 0; i++) await tick();
    const r = pickGates.shift();
    if (r === undefined) throw new Error('保存先のダイアログが開いていない');
    r(path);
  };
  const pickOpen = async (path: string | null): Promise<void> => {
    for (let i = 0; i < 20 && openGates.length === 0; i++) await tick();
    const r = openGates.shift();
    if (r === undefined) throw new Error('開くダイアログが開いていない');
    r(path);
  };
  return { disk, files, prompts, external, fileKey, onChange, tabs, ctl, touch, names, paths, ids, idOf, infoOf, willPick, pick, pickOpen };
}

// ================================================================ newTab

describe('newTab: 空の「無題」を右端に、編集モードで（H9）', () => {
  it('起動したままの「無題」1 つだけなら、増やさずにそれを編集モードにする', () => {
    const s = setup();
    const id = s.tabs.activeId();
    expect(s.tabs.state().mode).toBe('view');
    s.tabs.newTab();
    expect(s.ids()).toEqual([id]);
    expect(s.tabs.activeId()).toBe(id);
    expect(s.tabs.state()).toMatchObject({ path: null, text: '', mode: 'edit' });
  });

  it('すでに編集モードの手つかずの「無題」なら、閲覧モードに戻さない', () => {
    const s = setup();
    s.tabs.newTab();
    s.tabs.newTab();
    expect(s.tabs.list()).toHaveLength(1);
    expect(s.tabs.state().mode).toBe('edit');
  });

  it('ファイルを 1 つ開いているとき、右端に「無題」を足して見る。開いていたタブはそのまま', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    const aId = s.idOf('/d/a.md');
    s.tabs.newTab();
    expect(s.names()).toEqual(['a.md', '無題']);
    expect(s.paths()).toEqual(['/d/a.md', null]);
    expect(s.tabs.activeId()).toBe(s.ids()[1]);
    expect(s.tabs.activeId()).not.toBe(aId);
    expect(s.tabs.state()).toMatchObject({ path: null, text: '', mode: 'edit' });
    expect(s.tabs.list().map((t) => t.dirty)).toEqual([false, false]);
  });

  it('ファイルを 2 つ開いていて左のタブを見ていても、足すのは右端', async () => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B' });
    await s.tabs.openPaths(['/d/a.md', '/d/b.md']);
    s.tabs.activate(s.idOf('/d/a.md'));
    s.tabs.newTab();
    expect(s.names()).toEqual(['a.md', 'b.md', '無題']);
    expect(s.tabs.activeId()).toBe(s.ids()[2]);
  });

  it('続けて押しても、手つかずの「無題」は増えない', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.newTab();
    const id = s.tabs.activeId();
    s.tabs.newTab();
    s.tabs.newTab();
    expect(s.names()).toEqual(['a.md', '無題']);
    expect(s.tabs.activeId()).toBe(id);
  });

  it('別のタブを見ているときに押すと、手つかずの「無題」へ移る（増やさない）', async () => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.newTab();
    const untitled = s.tabs.activeId();
    await s.tabs.openPaths(['/d/b.md']);
    expect(s.names()).toEqual(['a.md', '無題', 'b.md']);
    s.tabs.activate(s.idOf('/d/a.md'));
    s.tabs.newTab();
    expect(s.names()).toEqual(['a.md', '無題', 'b.md']);
    expect(s.tabs.activeId()).toBe(untitled);
    expect(s.tabs.state()).toMatchObject({ path: null, text: '', mode: 'edit' });
  });

  it('手つかずの「無題」が閲覧モードになっていたら、移って編集モードにする', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.newTab();
    s.tabs.toggleMode();
    expect(s.tabs.state().mode).toBe('view');
    s.tabs.activate(s.idOf('/d/a.md'));
    s.tabs.newTab();
    expect(s.tabs.list()).toHaveLength(2);
    expect(s.tabs.state()).toMatchObject({ path: null, mode: 'edit' });
  });

  it('文字を打った「無題」は手つかずではない。新しい「無題」を右端に足す。打った方は未保存のまま残る', () => {
    const s = setup();
    s.tabs.newTab();
    s.tabs.edit('打った');
    s.tabs.newTab();
    expect(s.tabs.list()).toHaveLength(2);
    expect(s.tabs.list().map((t) => t.dirty)).toEqual([true, false]);
    expect(s.tabs.activeId()).toBe(s.ids()[1]);
    expect(s.tabs.state()).toMatchObject({ path: null, text: '', mode: 'edit' });
  });

  it('打ってから全部消した「無題」は、内容が空なので手つかずとみなす（§5.1「path が無く、内容が空」）', () => {
    const s = setup();
    s.tabs.newTab();
    s.tabs.edit('x');
    s.tabs.edit('');
    s.tabs.newTab();
    expect(s.tabs.list()).toHaveLength(1);
  });

  it('空のファイル（path がある）は「無題」ではない。新しい「無題」を足す', async () => {
    const s = setup({ '/d/empty.md': '' });
    await s.tabs.openPaths(['/d/empty.md']);
    s.tabs.toggleMode();
    s.tabs.newTab();
    expect(s.names()).toEqual(['empty.md', '無題']);
    expect(s.tabs.state().path).toBeNull();
  });

  it('保存して名前の付いた元「無題」は、もう「無題」ではない', async () => {
    const s = setup();
    s.tabs.newTab();
    s.tabs.edit('x');
    s.willPick('/d/n.md');
    expect(await s.tabs.save()).toBe(true);
    s.tabs.edit('');
    expect(await s.tabs.save()).toBe(true);
    s.tabs.newTab();
    expect(s.names()).toEqual(['n.md', '無題']);
  });

  it('待たずにその場で行い、onChange を呼ぶ。未保存の確かめもダイアログも出さない', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.edit('未保存');
    const before = s.onChange.mock.calls.length;
    const result: unknown = s.tabs.newTab();
    expect(result).toBeUndefined();
    expect(s.names()).toEqual(['a.md', '無題']);
    expect(s.onChange.mock.calls.length).toBeGreaterThan(before);
    expect(s.prompts.confirmUnsaved).not.toHaveBeenCalled();
    expect(s.files.pickSavePath).not.toHaveBeenCalled();
    expect(s.files.pickOpenPath).not.toHaveBeenCalled();
    expect(s.infoOf(s.idOf('/d/a.md'))).toMatchObject({ dirty: true });
  });

  it('起動したままの「無題」を編集モードにするときも onChange を呼ぶ', () => {
    const s = setup();
    const before = s.onChange.mock.calls.length;
    s.tabs.newTab();
    expect(s.onChange.mock.calls.length).toBeGreaterThan(before);
  });

  it('開くダイアログを待っている間でも、その場で足す。後から開いたファイルはその右に並ぶ', async () => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B' });
    await s.tabs.openPaths(['/d/a.md']);
    s.ctl.gateOpen = true;
    const opening = s.tabs.openWithDialog();
    await tick();
    s.tabs.newTab();
    expect(s.names()).toEqual(['a.md', '無題']);
    await s.pickOpen('/d/b.md');
    await opening;
    expect(s.names()).toEqual(['a.md', '無題', 'b.md']);
  });

  it('新しい「無題」で打った文字は、そのタブだけに入る', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.newTab();
    s.tabs.edit('新');
    expect(s.tabs.list().map((t) => [t.name, t.dirty])).toEqual([
      ['a.md', false],
      ['無題', true],
    ]);
    s.tabs.activate(s.idOf('/d/a.md'));
    expect(s.tabs.state().text).toBe('A');
  });
});

// ================================================================ saveAs

describe('saveAs: 別の名前で保存できたとき（§6 T04「タブと題名が新しい名前になり、元のファイルは前のまま残る」）', () => {
  it('見ているタブの今のパスをすすめ、選んだファイルに書く。タブは新しい名前・パスになり、元のファイルは変わらない', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    const id = s.tabs.activeId();
    s.tabs.edit('A2');
    s.willPick('/e/b.md');
    expect(await s.tabs.saveAs()).toBe(true);
    expect(s.files.pickSavePath).toHaveBeenCalledWith('/d/a.md');
    expect(dec(s.disk.get('/e/b.md'))).toBe('A2');
    expect(dec(s.disk.get('/d/a.md'))).toBe('A');
    expect(s.tabs.list()).toEqual([{ id, name: 'b.md', hint: null, path: '/e/b.md', dirty: false }]);
    expect(s.tabs.activeId()).toBe(id);
  });

  it('タブの数・並び・ほかのタブは変わらない', async () => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B', '/d/c.md': 'C' });
    await s.tabs.openPaths(['/d/a.md', '/d/b.md', '/d/c.md']);
    s.tabs.activate(s.idOf('/d/b.md'));
    const before = s.ids();
    s.willPick('/d/x.md');
    expect(await s.tabs.saveAs()).toBe(true);
    expect(s.ids()).toEqual(before);
    expect(s.paths()).toEqual(['/d/a.md', '/d/x.md', '/d/c.md']);
    expect(dec(s.disk.get('/d/b.md'))).toBe('B');
  });

  it('同じ名前のタブができたら、区別のためのフォルダ（hint）を付け直す', async () => {
    const s = setup({ '/d/a.md': 'A', '/e/x.md': 'X' });
    await s.tabs.openPaths(['/d/a.md', '/e/x.md']);
    s.willPick('/f/a.md');
    expect(await s.tabs.saveAs()).toBe(true);
    expect(s.tabs.list().map((t) => [t.name, t.hint])).toEqual([
      ['a.md', 'd'],
      ['a.md', 'f'],
    ]);
  });

  it('「無題」では「無題.md」をすすめ、保存するとその名前のタブになる', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.newTab();
    s.tabs.edit('新');
    s.willPick('/d/n.md');
    expect(await s.tabs.saveAs()).toBe(true);
    expect(s.files.pickSavePath).toHaveBeenCalledWith('無題.md');
    expect(s.names()).toEqual(['a.md', 'n.md']);
    expect(dec(s.disk.get('/d/n.md'))).toBe('新');
  });

  it('保存できたら onChange を呼ぶ', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    const before = s.onChange.mock.calls.length;
    s.willPick('/d/b.md');
    await s.tabs.saveAs();
    expect(s.onChange.mock.calls.length).toBeGreaterThan(before);
  });

  it('保存した後は、新しいファイルの外での変更だけを見る', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.toggleMode();
    s.tabs.edit('B');
    s.willPick('/e/b.md');
    await s.tabs.saveAs();
    s.touch('/d/a.md', '外');
    await s.tabs.checkExternalChange();
    expect(s.external.confirmReload).not.toHaveBeenCalled();
    s.touch('/e/b.md', '外');
    await s.tabs.checkExternalChange();
    expect(s.external.confirmReload).toHaveBeenCalledWith('b.md');
  });

  it('保存した後は、元のファイルを開くと新しいタブになる（元のファイルの中身で）', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.edit('A2');
    s.willPick('/d/b.md');
    await s.tabs.saveAs();
    await s.tabs.openPaths(['/d/a.md']);
    expect(s.names()).toEqual(['b.md', 'a.md']);
    expect(s.tabs.state().text).toBe('A');
  });
});

describe('saveAs: 今と同じファイルを選んだら、いつもの保存と同じ（§5.1）', () => {
  const run = async (how: 'saveAs' | 'save' | 'saveAs-alias', reload: boolean) => {
    const s = setup({ '/d/a.md': 'A' }, { '/d/A.md': '/d/a.md' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.edit('自分');
    s.touch('/d/a.md', '外');
    s.ctl.reload = reload;
    s.willPick(how === 'saveAs-alias' ? '/d/A.md' : '/d/a.md');
    const ok = await (how === 'save' ? s.tabs.save() : s.tabs.saveAs());
    return {
      ok,
      disk: dec(s.disk.get('/d/a.md')),
      text: s.tabs.state().text,
      dirty: s.tabs.list()[0]?.dirty,
      reloadAsked: s.external.confirmReload.mock.calls.length,
      notified: s.prompts.notify.mock.calls.length,
      tabs: s.tabs.list().length,
    };
  };

  it.each([true, false])('save と結果がそろう（読み直す=%s）', async (reload) => {
    expect(await run('saveAs', reload)).toEqual(await run('save', reload));
  });

  it('外で変わっていて「読み直す」なら、書かずに false（外の内容になる）', async () => {
    expect(await run('saveAs', true)).toMatchObject({ ok: false, disk: '外', text: '外', reloadAsked: 1 });
  });

  it('別の書き方の同じファイル（大文字小文字・リンク）を選んでも、外での変更の確かめを飛ばさない', async () => {
    const r = await run('saveAs-alias', true);
    expect(r.reloadAsked).toBe(1);
    expect(r.ok).toBe(false);
    expect(r.disk).toBe('外');
    expect(r.tabs).toBe(1);
  });
});

describe('saveAs: 取り消し・書けない（H10「今の内容・パス・未保存の印を変えない」）', () => {
  it('取り消したら false。何も書かず、名前・パス・未保存の印・内容は前のまま', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.edit('A2');
    const before = s.tabs.list();
    s.willPick(null);
    expect(await s.tabs.saveAs()).toBe(false);
    expect(s.files.write).not.toHaveBeenCalled();
    expect(s.prompts.notify).not.toHaveBeenCalled();
    expect(s.tabs.list()).toEqual(before);
    expect(s.tabs.state().text).toBe('A2');
  });

  it('「無題」で取り消しても「無題」のまま、未保存のまま', async () => {
    const s = setup();
    s.tabs.newTab();
    s.tabs.edit('x');
    s.willPick(null);
    expect(await s.tabs.saveAs()).toBe(false);
    expect(s.tabs.list()).toEqual([expect.objectContaining({ name: '無題', path: null, dirty: true })]);
  });

  it('書けなかったら、知らせて false。名前・パス・未保存の印・内容は前のまま', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.edit('A2');
    const before = s.tabs.list();
    s.willPick('/locked/b.md');
    s.files.write.mockRejectedValueOnce(new Error('アクセスが拒否されました'));
    expect(await s.tabs.saveAs()).toBe(false);
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(s.prompts.notify.mock.calls[0]?.[0]).toContain('アクセスが拒否されました');
    expect(s.tabs.list()).toEqual(before);
    expect(s.tabs.state().text).toBe('A2');
    expect(dec(s.disk.get('/d/a.md'))).toBe('A');
  });
});

describe('saveAs: 別のタブで開いているファイル（§6 T04「保存せず、知らせる」）', () => {
  it.each([
    ['同じ書き方', '/d/b.md'],
    ['別の書き方（大文字小文字・リンク）', '/d/B.md'],
  ])('%s のパスを選んだら、書かずに知らせて false。どちらのタブも変わらない', async (_kind, picked) => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B' }, { '/d/B.md': '/d/b.md' });
    await s.tabs.openPaths(['/d/b.md', '/d/a.md']);
    s.tabs.edit('変更');
    const before = s.tabs.list();
    s.willPick(picked);
    expect(await s.tabs.saveAs()).toBe(false);
    expect(s.files.write).not.toHaveBeenCalled();
    expect(dec(s.disk.get('/d/b.md'))).toBe('B');
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    // 知らせの文には、どのファイルかが分かる名前を入れる（選んだ書き方のままでよい）
    expect(s.prompts.notify.mock.calls[0]?.[0].toLowerCase()).toContain('b.md');
    expect(s.tabs.list()).toEqual(before);
    expect(s.tabs.state()).toMatchObject({ path: '/d/a.md', text: '変更' });
    expect(s.tabs.activeId()).toBe(s.idOf('/d/a.md'));
  });

  it('別のタブの「無題」はファイルではないので、ぶつからない', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.newTab();
    s.tabs.edit('x');
    s.tabs.activate(s.idOf('/d/a.md'));
    s.willPick('/d/b.md');
    expect(await s.tabs.saveAs()).toBe(true);
    expect(s.names()).toEqual(['b.md', '無題']);
  });

  it('タブが 1 つだけなら、どのファイルを選んでもぶつからない', async () => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B' });
    await s.tabs.openPaths(['/d/a.md']);
    s.willPick('/d/b.md');
    expect(await s.tabs.saveAs()).toBe(true);
    expect(dec(s.disk.get('/d/b.md'))).toBe('A');
    expect(s.prompts.notify).not.toHaveBeenCalled();
  });
});

describe('saveAs: 終わる順番（§5.1「呼んだ時点で見ているタブ。開く・閉じる・保存と、1 つずつ順に」）', () => {
  it('保存先を選ぶ間に別のタブへ移っても、呼んだときのタブを保存する。見ているタブは移った先のまま', async () => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B' });
    await s.tabs.openPaths(['/d/a.md', '/d/b.md']);
    s.tabs.edit('B2');
    s.ctl.gatePick = true;
    const saving = s.tabs.saveAs();
    await tick();
    expect(s.files.pickSavePath).toHaveBeenCalledWith('/d/b.md');
    s.tabs.activate(s.idOf('/d/a.md'));
    await s.pick('/d/c.md');
    expect(await saving).toBe(true);
    expect(dec(s.disk.get('/d/c.md'))).toBe('B2');
    expect(dec(s.disk.get('/d/a.md'))).toBe('A');
    expect(s.paths()).toEqual(['/d/a.md', '/d/c.md']);
    expect(s.tabs.state().path).toBe('/d/a.md');
  });

  it('保存先を選ぶ間に新規作成しても、呼んだときのタブを保存する', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.ctl.gatePick = true;
    const saving = s.tabs.saveAs();
    await tick();
    s.tabs.newTab();
    await s.pick('/d/b.md');
    expect(await saving).toBe(true);
    expect(s.names()).toEqual(['b.md', '無題']);
    expect(s.tabs.state().path).toBeNull();
  });

  it('開いている途中で頼んだ saveAs は、開き終わってから聞く（そのとき見ているタブではなく、呼んだときのタブ）', async () => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B' });
    await s.tabs.openPaths(['/d/a.md']);
    s.ctl.gateOpen = true;
    const opening = s.tabs.openWithDialog();
    await tick();
    s.willPick('/d/x.md');
    const saving = s.tabs.saveAs();
    await tick();
    expect(s.files.pickSavePath).not.toHaveBeenCalled();
    await s.pickOpen('/d/b.md');
    await opening;
    expect(await saving).toBe(true);
    expect(s.files.pickSavePath).toHaveBeenCalledWith('/d/a.md');
    expect(s.paths()).toEqual(['/d/x.md', '/d/b.md']);
  });

  it('saveAs を続けて 2 回頼むと、順に行い、2 回目は 1 回目の保存先をすすめる', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.ctl.gatePick = true;
    const first = s.tabs.saveAs();
    const second = s.tabs.saveAs();
    await s.pick('/d/b.md');
    expect(await first).toBe(true);
    await s.pick('/d/c.md');
    expect(await second).toBe(true);
    expect(s.files.pickSavePath.mock.calls.map((c) => c[0])).toEqual(['/d/a.md', '/d/b.md']);
    expect(s.names()).toEqual(['c.md']);
  });

  it('saveAs の途中で頼んだ「閉じる」は、保存が終わってから行う（保存できたので確かめずに閉じる）', async () => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B' });
    await s.tabs.openPaths(['/d/a.md', '/d/b.md']);
    s.tabs.edit('B2');
    s.ctl.gatePick = true;
    const saving = s.tabs.saveAs();
    await tick();
    const closing = s.tabs.close(s.tabs.activeId());
    await tick();
    expect(s.names()).toEqual(['a.md', 'b.md']);
    await s.pick('/d/c.md');
    expect(await saving).toBe(true);
    expect(await closing).toBe(true);
    expect(s.prompts.confirmUnsaved).not.toHaveBeenCalled();
    expect(s.names()).toEqual(['a.md']);
    expect(dec(s.disk.get('/d/c.md'))).toBe('B2');
  });

  it('saveAs の途中で頼んだ「閉じる」は、取り消したら未保存の確かめをする（何も失わない）', async () => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B' });
    await s.tabs.openPaths(['/d/a.md', '/d/b.md']);
    s.tabs.edit('B2');
    s.ctl.gatePick = true;
    const saving = s.tabs.saveAs();
    await tick();
    const closing = s.tabs.close(s.tabs.activeId());
    await s.pick(null);
    expect(await saving).toBe(false);
    expect(await closing).toBe(false);
    expect(s.prompts.confirmUnsaved).toHaveBeenCalledWith('b.md');
    expect(s.names()).toEqual(['a.md', 'b.md']);
    expect(s.tabs.state().text).toBe('B2');
  });
});
