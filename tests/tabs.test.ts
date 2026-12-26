// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createTabs, type TabInfo, type Tabs, type TabsDeps } from '../src/core/tabs';
import { isDirty } from '../src/core/state';
import { openFailureMessage } from '../src/core/text-file';
import type { ExternalChanges } from '../src/ports/external-changes';
import type { FileAccess } from '../src/ports/file-access';
import type { Prompts } from '../src/ports/prompts';

// 指示書 §3.1（createTabs）と §6 T01 の受け入れ条件を、src/ports/ の形の偽物（メモリ上のファイル・ダイアログ）と、
// 偽の fileKey で確かめる。偽の fileKey は「別の書き方（大文字小文字・リンク）→ 本当のパス」の対応 aliases を使い、
// 本当のパスが同じなら同じ印を返す（OS の挙動の代わり。Rust 側の file_key は tests/file-key-rust.test.ts）。

type Answer = 'save' | 'discard' | 'cancel';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array | undefined): string | undefined =>
  b === undefined ? undefined : new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
/** setTimeout を 1 回まわす（偽の非同期処理を進めるため。時間の長さでは判定しない） */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const ticks = async (n = 20): Promise<void> => {
  for (let i = 0; i < n; i++) await tick();
};

interface Options {
  /** 別の書き方 → 本当のパス（read・write・stamp・fileKey がたどる） */
  aliases?: Record<string, string>;
  /** false なら external を渡さない */
  external?: boolean;
}

/** 手で進めるまで終わらない処理の記録 */
interface Gate {
  path: string;
  release: () => void;
}

function setup(init: Record<string, string | Uint8Array> = {}, opts: Options = {}) {
  const aliases = opts.aliases ?? {};
  const real = (p: string): string => aliases[p] ?? p;
  const disk = new Map<string, Uint8Array>(
    Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? enc(v) : v]),
  );
  let clock = 0;
  const stamps = new Map<string, number>(Object.keys(init).map((k) => [k, ++clock]));
  /** 外のアプリが書いた（印が変わる） */
  const touch = (p: string, text: string): void => {
    disk.set(real(p), enc(text));
    stamps.set(real(p), ++clock);
  };
  const ctl = { openPath: null as string | null, savePath: null as string | null, gateReads: false, gateWrites: false };
  const readGates: Gate[] = [];
  const writeGates: Gate[] = [];

  const files = {
    pickOpenPath: vi.fn(async (): Promise<string | null> => ctl.openPath),
    pickSavePath: vi.fn(async (_suggestedName: string): Promise<string | null> => ctl.savePath),
    read: vi.fn(async (path: string): Promise<Uint8Array> => {
      if (ctl.gateReads) await new Promise<void>((r) => readGates.push({ path, release: r }));
      const b = disk.get(real(path));
      if (b === undefined) throw new Error('ファイルが見つかりません');
      return b;
    }),
    write: vi.fn(async (path: string, bytes: Uint8Array): Promise<void> => {
      if (ctl.gateWrites) await new Promise<void>((r) => writeGates.push({ path, release: r }));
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
    confirmReload: vi.fn(async (_fileName: string): Promise<boolean> => false),
  } satisfies ExternalChanges;

  /** 本当のパスが同じなら同じ印。無いファイルは null */
  const fileKey = vi.fn(async (path: string): Promise<string | null> =>
    disk.has(real(path)) ? `key:${real(path)}` : null,
  );
  const onChange = vi.fn((): void => {});

  const deps: TabsDeps = { files, prompts, fileKey, onChange };
  if (opts.external !== false) deps.external = external;
  const tabs: Tabs = createTabs(deps);

  const names = (): string[] => tabs.list().map((t: TabInfo) => t.name);
  const paths = (): (string | null)[] => tabs.list().map((t: TabInfo) => t.path);
  const ids = (): number[] => tabs.list().map((t: TabInfo) => t.id);
  const idOf = (path: string): number => {
    const t = tabs.list().find((x: TabInfo) => x.path === path);
    if (t === undefined) throw new Error(`${path} のタブがありません`);
    return t.id;
  };
  const infoOf = (id: number): TabInfo | undefined => tabs.list().find((t: TabInfo) => t.id === id);
  const messages = (): string[] => prompts.notify.mock.calls.map((c) => c[0]);
  const readPaths = (): string[] => files.read.mock.calls.map((c) => c[0]);

  /** 待たせている read を、prefer の順に 1 つずつ終わらせる（prefer に無いものは古い順） */
  const drainReads = async (prefer: string[] = []): Promise<void> => {
    for (let i = 0; i < 40; i++) {
      await tick();
      const k = prefer.findIndex((p) => readGates.some((g) => g.path === p));
      const idx = k >= 0 ? readGates.findIndex((g) => g.path === prefer[k]) : readGates.length > 0 ? 0 : -1;
      if (idx >= 0) readGates.splice(idx, 1)[0]?.release();
    }
  };
  /** 待たせている write を終わらせる */
  const drainWrites = async (): Promise<void> => {
    for (let i = 0; i < 40; i++) {
      await tick();
      writeGates.shift()?.release();
    }
  };

  return {
    disk,
    files,
    prompts,
    external,
    fileKey,
    onChange,
    tabs,
    ctl,
    touch,
    names,
    paths,
    ids,
    idOf,
    infoOf,
    messages,
    readPaths,
    readGates,
    writeGates,
    drainReads,
    drainWrites,
  };
}

describe('最初の状態', () => {
  it('空の「無題」が 1 つ。path は null、閲覧モード、未保存の変更なし、hint は null', () => {
    const s = setup();
    expect(s.tabs.list()).toEqual([{ id: s.tabs.activeId(), name: '無題', hint: null, path: null, dirty: false }]);
    expect(s.tabs.state()).toMatchObject({ mode: 'view', path: null, text: '' });
    expect(isDirty(s.tabs.state())).toBe(false);
  });
});

describe('開く（§3.1「開く」）', () => {
  it('手つかずの「無題」は、開いたファイルに置き換わる（増えない）。開いたファイルを見ている', async () => {
    const s = setup({ '/docs/a.md': '# A' });
    await s.tabs.openPaths(['/docs/a.md']);
    expect(s.tabs.list()).toMatchObject([{ name: 'a.md', path: '/docs/a.md', dirty: false, hint: null }]);
    expect(s.tabs.activeId()).toBe(s.idOf('/docs/a.md'));
    expect(s.tabs.state()).toMatchObject({ path: '/docs/a.md', text: '# A', mode: 'view' });
  });

  it('続けて開くとタブが増え、開いたものは右端で、それを見ている。id はすべて違う', async () => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B', '/d/c.md': 'C' });
    await s.tabs.openPaths(['/d/a.md']);
    s.ctl.openPath = '/d/b.md';
    await s.tabs.openWithDialog();
    expect(s.paths()).toEqual(['/d/a.md', '/d/b.md']);
    expect(s.tabs.activeId()).toBe(s.idOf('/d/b.md'));
    s.tabs.activate(s.idOf('/d/a.md'));
    await s.tabs.openPaths(['/d/c.md']);
    expect(s.paths()).toEqual(['/d/a.md', '/d/b.md', '/d/c.md']);
    expect(s.tabs.state()).toMatchObject({ path: '/d/c.md', text: 'C' });
    expect(new Set(s.ids()).size).toBe(3);
  });

  it('未保存の「無題」は置き換えない。開くときに未保存を確かめず、前の文書はタブに残る', async () => {
    const s = setup({ '/b.md': 'B' });
    s.tabs.edit('書きかけ');
    await s.tabs.openPaths(['/b.md']);
    expect(s.prompts.confirmUnsaved).not.toHaveBeenCalled();
    expect(s.tabs.list()).toMatchObject([
      { name: '無題', path: null, dirty: true },
      { name: 'b.md', path: '/b.md', dirty: false },
    ]);
    s.tabs.previous();
    expect(s.tabs.state()).toMatchObject({ path: null, text: '書きかけ' });
  });

  it('未保存のファイルのタブがあっても、別のファイルを開くときに確かめない', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md']);
    s.tabs.edit('A2');
    await s.tabs.openPaths(['/b.md']);
    s.ctl.openPath = '/a.md';
    await s.tabs.openWithDialog();
    expect(s.prompts.confirmUnsaved).not.toHaveBeenCalled();
    expect(s.files.write).not.toHaveBeenCalled();
    expect(s.tabs.list()).toMatchObject([{ path: '/a.md', dirty: true }, { path: '/b.md', dirty: false }]);
  });

  it('新しいタブは閲覧モードで開く（見ているタブが編集モードでも）', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md']);
    s.tabs.toggleMode();
    expect(s.tabs.state().mode).toBe('edit');
    await s.tabs.openPaths(['/b.md']);
    expect(s.tabs.state()).toMatchObject({ path: '/b.md', mode: 'view' });
  });

  it('名前は、パスの最後の部分（/ と \\ の両方で区切る）', async () => {
    const s = setup({ '/docs/sub/メモ.markdown': 'x', 'C:\\docs\\a b.TXT': 'y' });
    await s.tabs.openPaths(['/docs/sub/メモ.markdown', 'C:\\docs\\a b.TXT']);
    expect(s.names()).toEqual(['メモ.markdown', 'a b.TXT']);
  });

  it('ダイアログを取り消したら、何も変えない', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.tabs.openPaths(['/a.md']);
    const before = s.tabs.list();
    s.ctl.openPath = null;
    await s.tabs.openWithDialog();
    expect(s.tabs.list()).toEqual(before);
    expect(s.readPaths()).toEqual(['/a.md']);
    expect(s.prompts.notify).not.toHaveBeenCalled();
  });
});

describe('同じファイルなら増やさない（§3.1「開く」、§6 T01 うまくいく場合）', () => {
  it('同じパスなら、増やさずにそのタブへ移る。内容も未保存の変更もそのまま', async () => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B' });
    await s.tabs.openPaths(['/d/a.md', '/d/b.md']);
    s.tabs.activate(s.idOf('/d/a.md'));
    s.tabs.edit('A2');
    s.tabs.activate(s.idOf('/d/b.md'));
    const aId = s.idOf('/d/a.md');
    await s.tabs.openPaths(['/d/a.md']);
    expect(s.paths()).toEqual(['/d/a.md', '/d/b.md']);
    expect(s.tabs.activeId()).toBe(aId);
    expect(s.tabs.state()).toMatchObject({ path: '/d/a.md', text: 'A2' });
    expect(s.infoOf(aId)?.dirty).toBe(true);
    // ダイアログから選んでも同じ
    s.tabs.activate(s.idOf('/d/b.md'));
    s.ctl.openPath = '/d/a.md';
    await s.tabs.openWithDialog();
    expect(s.paths()).toEqual(['/d/a.md', '/d/b.md']);
    expect(s.tabs.activeId()).toBe(aId);
    expect(s.tabs.state().text).toBe('A2');
  });

  it('すでに開いているファイルに移るとき、ファイルが外で変わっていても内容はそのまま（読み直さない）', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    s.touch('/a.md', 'A9');
    await s.tabs.openPaths(['/a.md']);
    expect(s.tabs.list()).toHaveLength(2);
    expect(s.tabs.state()).toMatchObject({ path: '/a.md', text: 'A' });
  });

  it('大文字小文字だけ違うパスでも、fileKey が同じなら同じタブ（パスは最初に開いたもののまま）', async () => {
    const s = setup({ '/d/a.md': 'A', '/d/b.md': 'B' }, { aliases: { '/D/A.MD': '/d/a.md' } });
    await s.tabs.openPaths(['/d/a.md', '/d/b.md']);
    s.tabs.activate(s.idOf('/d/a.md'));
    s.tabs.edit('A2');
    s.tabs.activate(s.idOf('/d/b.md'));
    await s.tabs.openPaths(['/D/A.MD']);
    expect(s.paths()).toEqual(['/d/a.md', '/d/b.md']);
    expect(s.tabs.state()).toMatchObject({ path: '/d/a.md', text: 'A2' });
  });

  it('リンク経由のパスでも、fileKey が同じなら同じタブ（ダイアログ・逆の順番でも）', async () => {
    const s = setup({ '/real/a.md': 'A', '/b.md': 'B' }, { aliases: { '/link/a.md': '/real/a.md' } });
    await s.tabs.openPaths(['/link/a.md', '/b.md']);
    s.ctl.openPath = '/real/a.md';
    await s.tabs.openWithDialog();
    expect(s.paths()).toEqual(['/link/a.md', '/b.md']);
    expect(s.tabs.state().path).toBe('/link/a.md');
  });

  it('fileKey が null を返すとき、別々のファイルを同じとみなさない（null どうしを同じにしない）。同じパスなら同じタブ', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    s.fileKey.mockResolvedValue(null);
    await s.tabs.openPaths(['/a.md', '/b.md', '/a.md']);
    expect(s.paths()).toEqual(['/a.md', '/b.md']);
    expect(s.tabs.state().path).toBe('/a.md');
  });

  it('fileKey が失敗しても開ける。パスだけで比べる', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' }, { aliases: { '/A.md': '/a.md' } });
    s.fileKey.mockRejectedValue(new Error('印を取れません'));
    await s.tabs.openPaths(['/a.md', '/b.md']);
    expect(s.paths()).toEqual(['/a.md', '/b.md']);
    await s.tabs.openPaths(['/a.md']);
    expect(s.paths()).toEqual(['/a.md', '/b.md']);
    expect(s.tabs.state().path).toBe('/a.md');
    // 別の書き方は、印が分からないので別のタブになる
    await s.tabs.openPaths(['/A.md']);
    expect(s.paths()).toEqual(['/a.md', '/b.md', '/A.md']);
  });

  it('片方の fileKey だけが null なら、パスが違えば別のタブ', async () => {
    const s = setup({ '/a.md': 'A' }, { aliases: { '/A.md': '/a.md' } });
    s.fileKey.mockImplementation(async (p: string) => (p === '/a.md' ? 'key:/a.md' : null));
    await s.tabs.openPaths(['/a.md', '/A.md']);
    expect(s.paths()).toEqual(['/a.md', '/A.md']);
  });

  it('fileKey は比べるたびに求める（前に求めた印を使い回さない）', async () => {
    // /a.md を開いた後、/a.md の場所に別のファイルが置かれ（印が変わり）、/b.md が前の /a.md と同じ印になった場合
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md']);
    s.fileKey.mockImplementation(async (p: string) => (p === '/a.md' ? 'key:new' : p === '/b.md' ? 'key:/a.md' : null));
    await s.tabs.openPaths(['/b.md']);
    expect(s.paths()).toEqual(['/a.md', '/b.md']);
    // 今度は /c.md が今の /a.md と同じ印 → /a.md のタブへ移る
    s.disk.set('/c.md', enc('C'));
    s.fileKey.mockImplementation(async (p: string) => (p === '/a.md' || p === '/c.md' ? 'key:same' : `key:${p}`));
    await s.tabs.openPaths(['/c.md']);
    expect(s.paths()).toEqual(['/a.md', '/b.md']);
    expect(s.tabs.state().path).toBe('/a.md');
  });
});

describe('openPaths の件数と、開けないもの（§3.1「開く」、§6 T01 うまくいかない場合）', () => {
  it('0 件なら何もしない（読まない・知らせない・タブも見ているタブも変わらない）', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.tabs.openPaths(['/a.md']);
    const before = { list: s.tabs.list(), active: s.tabs.activeId() };
    s.files.read.mockClear();
    await s.tabs.openPaths([]);
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.prompts.notify).not.toHaveBeenCalled();
    expect({ list: s.tabs.list(), active: s.tabs.activeId() }).toEqual(before);
  });

  it('2 件以上は順に開き、最後に開けたものを見ている', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B', '/c.md': 'C' });
    await s.tabs.openPaths(['/c.md', '/a.md', '/b.md']);
    expect(s.paths()).toEqual(['/c.md', '/a.md', '/b.md']);
    expect(s.tabs.state().path).toBe('/b.md');
    expect(s.readPaths()).toEqual(['/c.md', '/a.md', '/b.md']);
  });

  it('最後が開けなければ、その前に開けたものを見ている', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md', '/none.md']);
    expect(s.paths()).toEqual(['/a.md', '/b.md']);
    expect(s.tabs.state().path).toBe('/b.md');
  });

  it('読めないファイル（1 件）では、タブが増えず、見ているタブも変わらない。今までの文で知らせる', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    s.tabs.activate(s.idOf('/a.md'));
    const before = { list: s.tabs.list(), active: s.tabs.activeId() };
    await s.tabs.openPaths(['/none.md']);
    expect({ list: s.tabs.list(), active: s.tabs.activeId() }).toEqual(before);
    expect(s.messages()).toHaveLength(1);
    expect(s.messages()[0]).toContain('ファイルが見つかりません');
  });

  it('UTF-8 でないファイルでは、タブが増えず、openFailureMessage の文で知らせる', async () => {
    const s = setup({ '/a.md': 'A', '/sjis.md': Uint8Array.of(0x82, 0xa0, 0x82, 0xa2) });
    await s.tabs.openPaths(['/a.md']);
    const before = { list: s.tabs.list(), active: s.tabs.activeId() };
    await s.tabs.openPaths(['/sjis.md']);
    expect({ list: s.tabs.list(), active: s.tabs.activeId() }).toEqual(before);
    expect(s.messages()).toEqual([openFailureMessage('not-utf8')]);
  });

  it('手つかずの「無題」だけのときに開けなくても、「無題」はそのまま', async () => {
    const s = setup();
    const before = { list: s.tabs.list(), active: s.tabs.activeId() };
    await s.tabs.openPaths(['/none.md']);
    expect({ list: s.tabs.list(), active: s.tabs.activeId() }).toEqual(before);
    expect(s.tabs.state()).toMatchObject({ path: null, text: '' });
  });

  it('対象外の拡張子は読まずに、まとめて 1 回だけ知らせる。残りは開く', async () => {
    const s = setup({ '/a.md': 'A', '/b.MD': 'B', '/x.png': 'x', '/y.html': 'y' });
    await s.tabs.openPaths(['/x.png', '/a.md', '/y.html', '/b.MD']);
    expect(s.paths()).toEqual(['/a.md', '/b.MD']);
    expect(s.tabs.state().path).toBe('/b.MD');
    expect(s.readPaths()).not.toContain('/x.png');
    expect(s.readPaths()).not.toContain('/y.html');
    expect(s.messages()).toHaveLength(1);
    expect(s.messages()[0]).toContain('x.png');
    expect(s.messages()[0]).toContain('y.html');
  });

  it('対象外の拡張子 1 件だけなら、読まずに 1 回知らせ、何も変えない', async () => {
    const s = setup({ '/x.png': 'x' });
    const before = { list: s.tabs.list(), active: s.tabs.activeId() };
    await s.tabs.openPaths(['/x.png']);
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.messages()).toHaveLength(1);
    expect({ list: s.tabs.list(), active: s.tabs.activeId() }).toEqual(before);
  });

  it('対象外・読めない・UTF-8 でないが混ざっても、開けるものは開き、知らせは 対象外 1 回 + 失敗 1 件ごとに 1 回', async () => {
    const s = setup({ '/a.md': 'A', '/b.txt': 'B', '/x.png': 'x', '/s.md': Uint8Array.of(0x82, 0xa0) });
    await s.tabs.openPaths(['/x.png', '/a.md', '/none.md', '/s.md', '/z.pdf', '/b.txt']);
    expect(s.paths()).toEqual(['/a.md', '/b.txt']);
    expect(s.tabs.state().path).toBe('/b.txt');
    // 対象外（x.png・z.pdf）で 1 回、/none.md で 1 回、/s.md で 1 回
    expect(s.prompts.notify).toHaveBeenCalledTimes(3);
    expect(s.messages()).toContain(openFailureMessage('not-utf8'));
  });

  it('ダイアログで対象外の拡張子を選んだら、読まずに知らせ、何も変えない', async () => {
    const s = setup({ '/x.png': 'x' });
    s.ctl.openPath = '/x.png';
    await s.tabs.openWithDialog();
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(s.tabs.list()).toMatchObject([{ name: '無題', path: null }]);
  });

  it('ダイアログで読めないファイルを選んだら、タブを増やさず、見ているタブも変わらない', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.tabs.openPaths(['/a.md']);
    const before = { list: s.tabs.list(), active: s.tabs.activeId() };
    s.ctl.openPath = '/none.md';
    await s.tabs.openWithDialog();
    expect({ list: s.tabs.list(), active: s.tabs.activeId() }).toEqual(before);
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
  });
});

describe('重ねて開く（§3.1「そのほか」1 つずつ順に、§6 T01 うまくいかない場合）', () => {
  it('同じファイルを待たずに重ねて開いても、タブは 1 つ。最後に頼んだものを見ている', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await Promise.all([s.tabs.openPaths(['/a.md']), s.tabs.openPaths(['/b.md']), s.tabs.openPaths(['/a.md'])]);
    expect(s.paths()).toEqual(['/a.md', '/b.md']);
    expect(s.tabs.state().path).toBe('/a.md');
  });

  it('別の書き方の同じファイルを、読み込みの途中に重ねて開いても、タブは 1 つ', async () => {
    const s = setup({ '/d/a.md': 'A' }, { aliases: { '/D/A.md': '/d/a.md' } });
    s.ctl.gateReads = true;
    const p1 = s.tabs.openPaths(['/d/a.md']);
    const p2 = s.tabs.openPaths(['/D/A.md']);
    await s.drainReads();
    await Promise.all([p1, p2]);
    expect(s.tabs.list()).toHaveLength(1);
    expect(s.tabs.state()).toMatchObject({ path: '/d/a.md', text: 'A' });
  });

  it('逆の順番（別の書き方を先に）でも、タブは 1 つ。ダイアログと openPaths を重ねても同じ', async () => {
    const s = setup({ '/d/a.md': 'A' }, { aliases: { '/D/A.md': '/d/a.md' } });
    s.ctl.gateReads = true;
    s.ctl.openPath = '/d/a.md';
    const p1 = s.tabs.openPaths(['/D/A.md']);
    const p2 = s.tabs.openWithDialog();
    const p3 = s.tabs.openPaths(['/d/a.md']);
    // 後から頼んだ方の読み込みを先に終わらせようとしても、1 つずつ順に行う
    await s.drainReads(['/d/a.md', '/D/A.md']);
    await Promise.all([p1, p2, p3]);
    expect(s.tabs.list()).toHaveLength(1);
    expect(s.tabs.state()).toMatchObject({ path: '/D/A.md', text: 'A' });
  });

  it('開いている途中でも activate・edit・toggleMode は待たずにその場で効く', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md']);
    s.ctl.gateReads = true;
    const opening = s.tabs.openPaths(['/b.md']);
    await tick();
    s.tabs.edit('A2');
    expect(s.tabs.state().text).toBe('A2');
    s.tabs.toggleMode();
    expect(s.tabs.state().mode).toBe('edit');
    await s.drainReads();
    await opening;
    expect(s.tabs.state().path).toBe('/b.md');
    s.tabs.activate(s.idOf('/a.md'));
    expect(s.tabs.state()).toMatchObject({ path: '/a.md', text: 'A2', mode: 'edit' });
  });
});

describe('タブごとの状態と切り替え（§3.1「そのほか」、H9）', () => {
  it('モードと未保存の変更はタブごとに残る。edit・toggleMode は見ているタブだけを変える', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    s.tabs.toggleMode();
    s.tabs.edit('B2');
    s.tabs.activate(s.idOf('/a.md'));
    expect(s.tabs.state()).toMatchObject({ path: '/a.md', text: 'A', mode: 'view' });
    expect(isDirty(s.tabs.state())).toBe(false);
    s.tabs.activate(s.idOf('/b.md'));
    expect(s.tabs.state()).toMatchObject({ path: '/b.md', text: 'B2', mode: 'edit' });
    expect(isDirty(s.tabs.state())).toBe(true);
    expect(s.tabs.list().map((t: TabInfo) => t.dirty)).toEqual([false, true]);
  });

  it('next は右へ、端では左端へ。previous は左へ、端では右端へ', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B', '/c.md': 'C' });
    await s.tabs.openPaths(['/a.md', '/b.md', '/c.md']);
    const [a, b, c] = s.ids();
    expect(s.tabs.activeId()).toBe(c);
    s.tabs.next();
    expect(s.tabs.activeId()).toBe(a);
    s.tabs.next();
    expect(s.tabs.activeId()).toBe(b);
    s.tabs.previous();
    expect(s.tabs.activeId()).toBe(a);
    s.tabs.previous();
    expect(s.tabs.activeId()).toBe(c);
    expect(s.tabs.state().path).toBe('/c.md');
  });

  it('タブが 1 つなら、next・previous でもそのまま', () => {
    const s = setup();
    const id = s.tabs.activeId();
    s.tabs.next();
    s.tabs.previous();
    expect(s.tabs.activeId()).toBe(id);
  });

  it('list・state が変わる操作の後に onChange が呼ばれる', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    const called = async (fn: () => unknown): Promise<void> => {
      s.onChange.mockClear();
      await fn();
      expect(s.onChange).toHaveBeenCalled();
    };
    await called(() => s.tabs.openPaths(['/a.md']));
    await called(() => s.tabs.openPaths(['/b.md']));
    await called(() => s.tabs.activate(s.idOf('/a.md')));
    await called(() => s.tabs.next());
    await called(() => s.tabs.previous());
    await called(() => s.tabs.edit('A2'));
    await called(() => s.tabs.toggleMode());
    await called(() => s.tabs.save());
    await called(() => s.tabs.close(s.idOf('/b.md')));
  });
});

describe('閉じる（§3.1「閉じる」）', () => {
  it('見ているタブを閉じたら右隣を見る。右が無ければ左隣', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B', '/c.md': 'C' });
    await s.tabs.openPaths(['/a.md', '/b.md', '/c.md']);
    const [a, b, c] = s.ids() as [number, number, number];
    s.tabs.activate(b);
    expect(await s.tabs.close(b)).toBe(true);
    expect(s.ids()).toEqual([a, c]);
    expect(s.tabs.activeId()).toBe(c);
    expect(await s.tabs.close(c)).toBe(true);
    expect(s.tabs.activeId()).toBe(a);
    expect(s.tabs.state().path).toBe('/a.md');
    expect(s.prompts.confirmUnsaved).not.toHaveBeenCalled();
  });

  it('見ていないタブを閉じても、見ているタブは変わらない', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B', '/c.md': 'C' });
    await s.tabs.openPaths(['/a.md', '/b.md', '/c.md']);
    const [a, b, c] = s.ids() as [number, number, number];
    s.tabs.activate(b);
    expect(await s.tabs.close(a)).toBe(true);
    expect(s.tabs.activeId()).toBe(b);
    expect(await s.tabs.close(c)).toBe(true);
    expect(s.tabs.activeId()).toBe(b);
    expect(s.paths()).toEqual(['/b.md']);
  });

  it('最後の 1 つを閉じたら、空の「無題」に戻る。id は使い回さない', async () => {
    const s = setup({ '/a.md': 'A' });
    const first = s.tabs.activeId();
    await s.tabs.openPaths(['/a.md']);
    s.tabs.toggleMode();
    const a = s.idOf('/a.md');
    expect(await s.tabs.close(a)).toBe(true);
    expect(s.tabs.list()).toMatchObject([{ name: '無題', hint: null, path: null, dirty: false }]);
    expect(s.tabs.state()).toMatchObject({ mode: 'view', path: null, text: '' });
    expect(s.tabs.activeId()).toBe(s.ids()[0]);
    expect(s.ids()[0]).not.toBe(a);
    expect(s.ids()[0]).not.toBe(first);
    // 閉じたファイルをもう一度開いても、前の id にならない
    await s.tabs.openPaths(['/a.md']);
    expect(s.idOf('/a.md')).not.toBe(a);
  });

  it('未保存のタブで「キャンセル」なら閉じない（false）。内容は残る', async () => {
    const s = setup({ '/d/a.md': 'A' });
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.edit('A2');
    const a = s.idOf('/d/a.md');
    s.prompts.confirmUnsaved.mockResolvedValue('cancel');
    expect(await s.tabs.close(a)).toBe(false);
    expect(s.prompts.confirmUnsaved.mock.calls).toEqual([['a.md']]);
    expect(s.paths()).toEqual(['/d/a.md']);
    expect(s.tabs.state()).toMatchObject({ text: 'A2' });
    expect(s.files.write).not.toHaveBeenCalled();
  });

  it('未保存のタブで「保存しない」なら、書かずに閉じる', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    s.tabs.edit('B2');
    s.prompts.confirmUnsaved.mockResolvedValue('discard');
    expect(await s.tabs.close(s.idOf('/b.md'))).toBe(true);
    expect(s.files.write).not.toHaveBeenCalled();
    expect(dec(s.disk.get('/b.md'))).toBe('B');
    expect(s.paths()).toEqual(['/a.md']);
  });

  it('未保存のタブで「保存する」なら、書いてから閉じる', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    s.tabs.edit('B2');
    s.prompts.confirmUnsaved.mockResolvedValue('save');
    expect(await s.tabs.close(s.idOf('/b.md'))).toBe(true);
    expect(dec(s.disk.get('/b.md'))).toBe('B2');
    expect(s.paths()).toEqual(['/a.md']);
  });

  it('「保存する」で保存に失敗したら閉じない（false）。知らせて、未保存のまま残る', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.tabs.openPaths(['/a.md']);
    s.tabs.edit('A2');
    s.prompts.confirmUnsaved.mockResolvedValue('save');
    s.files.write.mockRejectedValueOnce(new Error('書けません'));
    expect(await s.tabs.close(s.idOf('/a.md'))).toBe(false);
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(s.tabs.list()).toMatchObject([{ path: '/a.md', dirty: true }]);
    expect(s.tabs.state().text).toBe('A2');
    expect(dec(s.disk.get('/a.md'))).toBe('A');
  });

  it('未保存の「無題」は、ファイル名 null で確かめる。保存先の選択を取り消したら閉じない', async () => {
    const s = setup({ '/a.md': 'A' });
    s.tabs.edit('新');
    await s.tabs.openPaths(['/a.md']);
    const untitled = s.ids()[0] as number;
    s.prompts.confirmUnsaved.mockResolvedValue('save');
    s.ctl.savePath = null;
    expect(await s.tabs.close(untitled)).toBe(false);
    expect(s.prompts.confirmUnsaved.mock.calls).toEqual([[null]]);
    expect(s.files.write).not.toHaveBeenCalled();
    expect(s.tabs.list()).toMatchObject([{ path: null, dirty: true }, { path: '/a.md' }]);
  });

  it('見ていない未保存のタブを閉じるときは、そのタブを見ている状態にしてから確かめる', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md']);
    s.tabs.edit('A2');
    await s.tabs.openPaths(['/b.md']);
    const a = s.idOf('/a.md');
    const seen: { active: number; text: string }[] = [];
    s.prompts.confirmUnsaved.mockImplementation(async () => {
      seen.push({ active: s.tabs.activeId(), text: s.tabs.state().text });
      return 'cancel';
    });
    expect(await s.tabs.close(a)).toBe(false);
    expect(seen).toEqual([{ active: a, text: 'A2' }]);
    expect(s.paths()).toEqual(['/a.md', '/b.md']);
  });
});

describe('ウィンドウを閉じる前の確かめ（confirmCloseAll）', () => {
  it('未保存のタブが無ければ、確かめずに true。タブは閉じない', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    expect(await s.tabs.confirmCloseAll()).toBe(true);
    expect(s.prompts.confirmUnsaved).not.toHaveBeenCalled();
    expect(s.paths()).toEqual(['/a.md', '/b.md']);
  });

  it('未保存のタブ 1 つ: 「保存しない」なら true', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.tabs.openPaths(['/a.md']);
    s.tabs.edit('A2');
    s.prompts.confirmUnsaved.mockResolvedValue('discard');
    expect(await s.tabs.confirmCloseAll()).toBe(true);
    expect(s.prompts.confirmUnsaved.mock.calls).toEqual([['a.md']]);
    expect(s.files.write).not.toHaveBeenCalled();
  });

  it('未保存のタブを左から順に、そのタブを見せて確かめる。キャンセルでそこで止まり false。タブは閉じない', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B', '/c.md': 'C', '/d.md': 'D' });
    await s.tabs.openPaths(['/a.md', '/b.md', '/c.md', '/d.md']);
    // 右から順に未保存にする（確かめる順番が、未保存にした順ではなく左からであることを見る）
    s.tabs.edit('D2');
    s.tabs.activate(s.idOf('/c.md'));
    s.tabs.edit('C2');
    s.tabs.activate(s.idOf('/a.md'));
    s.tabs.edit('A2');
    s.tabs.activate(s.idOf('/b.md'));
    const seen: string[] = [];
    s.prompts.confirmUnsaved.mockImplementation(async (name: string | null) => {
      seen.push(`${name} @${s.tabs.state().path}`);
      return seen.length === 1 ? 'save' : 'cancel';
    });
    expect(await s.tabs.confirmCloseAll()).toBe(false);
    expect(seen).toEqual(['a.md @/a.md', 'c.md @/c.md']);
    expect(dec(s.disk.get('/a.md'))).toBe('A2');
    expect(dec(s.disk.get('/c.md'))).toBe('C');
    expect(dec(s.disk.get('/d.md'))).toBe('D');
    expect(s.paths()).toEqual(['/a.md', '/b.md', '/c.md', '/d.md']);
    expect(s.tabs.list().map((t: TabInfo) => t.dirty)).toEqual([false, false, true, true]);
  });

  it('保存に失敗したら、そこで止まって false', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    s.tabs.edit('B2');
    s.tabs.activate(s.idOf('/a.md'));
    s.tabs.edit('A2');
    s.prompts.confirmUnsaved.mockResolvedValue('save');
    s.files.write.mockRejectedValueOnce(new Error('書けません'));
    expect(await s.tabs.confirmCloseAll()).toBe(false);
    expect(s.prompts.confirmUnsaved).toHaveBeenCalledTimes(1);
    expect(dec(s.disk.get('/b.md'))).toBe('B');
    expect(s.paths()).toEqual(['/a.md', '/b.md']);
  });

  it('未保存の「無題」で「保存する」を選び、保存先の選択を取り消したら、そこで止まって false。残りは確かめない', async () => {
    const s = setup({ '/a.md': 'A' });
    s.tabs.edit('新');
    await s.tabs.openPaths(['/a.md']);
    s.tabs.edit('A2');
    const untitled = s.ids()[0] as number;
    s.prompts.confirmUnsaved.mockResolvedValue('save');
    s.ctl.savePath = null;
    expect(await s.tabs.confirmCloseAll()).toBe(false);
    expect(s.prompts.confirmUnsaved.mock.calls).toEqual([[null]]);
    expect(s.files.pickSavePath).toHaveBeenCalledTimes(1);
    expect(s.files.write).not.toHaveBeenCalled();
    expect(dec(s.disk.get('/a.md'))).toBe('A');
    expect(s.ids()[0]).toBe(untitled);
    expect(s.tabs.list()).toMatchObject([
      { path: null, dirty: true },
      { path: '/a.md', dirty: true },
    ]);
  });

  it('すべて「保存しない」・「保存する」で進めば true', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    s.tabs.edit('B2');
    s.tabs.activate(s.idOf('/a.md'));
    s.tabs.edit('A2');
    s.prompts.confirmUnsaved.mockResolvedValueOnce('discard').mockResolvedValueOnce('save');
    expect(await s.tabs.confirmCloseAll()).toBe(true);
    expect(s.prompts.confirmUnsaved.mock.calls).toEqual([['a.md'], ['b.md']]);
    expect(dec(s.disk.get('/a.md'))).toBe('A');
    expect(dec(s.disk.get('/b.md'))).toBe('B2');
    expect(s.paths()).toEqual(['/a.md', '/b.md']);
  });
});

describe('保存（§3.1「保存」、§6 T01 うまくいかない場合）', () => {
  it('見ているタブを保存する。ほかのタブは書かない', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    s.tabs.edit('B2');
    s.tabs.activate(s.idOf('/a.md'));
    s.tabs.edit('A2');
    expect(await s.tabs.save()).toBe(true);
    expect(dec(s.disk.get('/a.md'))).toBe('A2');
    expect(dec(s.disk.get('/b.md'))).toBe('B');
    expect(s.tabs.list().map((t: TabInfo) => t.dirty)).toEqual([false, true]);
  });

  it('「無題」を新しいファイルに保存すると、タブの名前と path が変わる', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.tabs.openPaths(['/a.md']);
    expect(await s.tabs.close(s.idOf('/a.md'))).toBe(true);
    s.tabs.edit('新');
    s.ctl.savePath = '/docs/n.md';
    expect(await s.tabs.save()).toBe(true);
    expect(s.tabs.list()).toMatchObject([{ name: 'n.md', path: '/docs/n.md', dirty: false }]);
    expect(dec(s.disk.get('/docs/n.md'))).toBe('新');
  });

  it('「無題」の保存先に、別のタブで開いているファイル（同じパス）を選んだら、保存せずに知らせる（false）', async () => {
    const s = setup({ '/a.md': 'A' });
    s.tabs.edit('新');
    await s.tabs.openPaths(['/a.md']);
    s.tabs.previous();
    s.ctl.savePath = '/a.md';
    expect(await s.tabs.save()).toBe(false);
    expect(s.files.write).not.toHaveBeenCalled();
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(dec(s.disk.get('/a.md'))).toBe('A');
    expect(s.tabs.state()).toMatchObject({ path: null, text: '新' });
    expect(s.tabs.list()).toMatchObject([{ path: null, dirty: true }, { path: '/a.md', dirty: false }]);
  });

  it('別の書き方（fileKey が同じ）でも、別のタブで開いているファイルには上書きしない', async () => {
    const s = setup({ '/d/a.md': 'A' }, { aliases: { '/D/A.MD': '/d/a.md', '/link.md': '/d/a.md' } });
    s.tabs.edit('新');
    await s.tabs.openPaths(['/d/a.md']);
    s.tabs.previous();
    for (const p of ['/D/A.MD', '/link.md']) {
      s.ctl.savePath = p;
      expect(await s.tabs.save()).toBe(false);
    }
    expect(s.files.write).not.toHaveBeenCalled();
    expect(s.prompts.notify).toHaveBeenCalledTimes(2);
    expect(dec(s.disk.get('/d/a.md'))).toBe('A');
    expect(s.tabs.state()).toMatchObject({ path: null, text: '新' });
  });

  it('開いていないファイル（fileKey が null どうし）になら保存できる', async () => {
    const s = setup({ '/a.md': 'A' });
    s.fileKey.mockResolvedValue(null);
    s.tabs.edit('新');
    await s.tabs.openPaths(['/a.md']);
    s.tabs.previous();
    s.ctl.savePath = '/n.md';
    expect(await s.tabs.save()).toBe(true);
    expect(dec(s.disk.get('/n.md'))).toBe('新');
    expect(dec(s.disk.get('/a.md'))).toBe('A');
  });

  it('保存に失敗したら false。知らせて、未保存のまま', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.tabs.openPaths(['/a.md']);
    s.tabs.edit('A2');
    s.files.write.mockRejectedValueOnce(new Error('書けません'));
    expect(await s.tabs.save()).toBe(false);
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(s.tabs.list()).toMatchObject([{ path: '/a.md', dirty: true }]);
  });

  it('保存の対象は、呼んだ時点で見ているタブ。書き込みを待つ間に切り替えて編集しても変わらない', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    s.tabs.activate(s.idOf('/a.md'));
    s.tabs.edit('A2');
    s.ctl.gateWrites = true;
    const saving = s.tabs.save();
    s.tabs.activate(s.idOf('/b.md'));
    s.tabs.edit('B2');
    await s.drainWrites();
    expect(await saving).toBe(true);
    expect(s.files.write.mock.calls.map((c) => c[0])).toEqual(['/a.md']);
    expect(dec(s.disk.get('/a.md'))).toBe('A2');
    expect(dec(s.disk.get('/b.md'))).toBe('B');
    expect(s.tabs.state()).toMatchObject({ path: '/b.md', text: 'B2' });
    expect(s.tabs.list().map((t: TabInfo) => t.dirty)).toEqual([false, true]);
  });

  it('保存の前に切り替えても（逆の順番: 切り替えてから戻る）、対象は呼んだ時点のタブ', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    s.tabs.edit('B2');
    s.tabs.activate(s.idOf('/a.md'));
    s.tabs.edit('A2');
    s.ctl.gateWrites = true;
    const saving = s.tabs.save();
    s.tabs.next();
    s.tabs.previous();
    s.tabs.next();
    await s.drainWrites();
    expect(await saving).toBe(true);
    expect(s.files.write.mock.calls.map((c) => c[0])).toEqual(['/a.md']);
    expect(s.tabs.list().map((t: TabInfo) => t.dirty)).toEqual([false, true]);
    expect(s.tabs.state().path).toBe('/b.md');
  });

  it('「無題」の保存先を選ぶ間に切り替えても、保存されるのは「無題」の内容で、そのタブに path が付く', async () => {
    const s = setup({ '/a.md': 'A' });
    s.tabs.edit('新');
    await s.tabs.openPaths(['/a.md']);
    s.tabs.previous();
    const untitled = s.tabs.activeId();
    let choose: (p: string | null) => void = () => {};
    s.files.pickSavePath.mockImplementationOnce(() => new Promise<string | null>((r) => (choose = r)));
    const saving = s.tabs.save();
    await ticks();
    s.tabs.next();
    s.tabs.edit('A2');
    choose('/n.md');
    expect(await saving).toBe(true);
    expect(dec(s.disk.get('/n.md'))).toBe('新');
    expect(dec(s.disk.get('/a.md'))).toBe('A');
    expect(s.infoOf(untitled)).toMatchObject({ name: 'n.md', path: '/n.md', dirty: false });
    expect(s.tabs.state()).toMatchObject({ path: '/a.md', text: 'A2' });
  });
});

describe('同じ名前の見分け（hint）', () => {
  it('同じ name が 1 つだけなら null', async () => {
    const s = setup({ '/w/x/a.md': '1', '/w/b.md': '2' });
    await s.tabs.openPaths(['/w/x/a.md', '/w/b.md']);
    expect(s.tabs.list().map((t: TabInfo) => t.hint)).toEqual([null, null]);
  });

  it('同じ name が 2 つ以上なら、見分けの付くいちばん短いフォルダの並び（/w/x/a.md と /w/y/a.md → x と y）', async () => {
    const s = setup({ '/w/x/a.md': '1', '/w/y/a.md': '2', '/w/b.md': '3' });
    await s.tabs.openPaths(['/w/x/a.md', '/w/b.md', '/w/y/a.md']);
    expect(s.tabs.list().map((t: TabInfo) => t.hint)).toEqual(['x', null, 'y']);
  });

  it('Windows のパスでも / でつなぐ（C:\\p\\docs\\a.md と C:\\q\\docs\\a.md → p/docs と q/docs）', async () => {
    const s = setup({ 'C:\\p\\docs\\a.md': '1', 'C:\\q\\docs\\a.md': '2' });
    await s.tabs.openPaths(['C:\\p\\docs\\a.md', 'C:\\q\\docs\\a.md']);
    expect(s.tabs.list().map((t: TabInfo) => t.hint)).toEqual(['p/docs', 'q/docs']);
  });

  it('同じ name が 3 つで、すぐ上のフォルダで見分けが付くなら、それぞれのフォルダ（x・y・z）', async () => {
    const s = setup({ '/w/x/a.md': '1', '/w/y/a.md': '2', '/w/z/a.md': '3' });
    await s.tabs.openPaths(['/w/x/a.md', '/w/y/a.md', '/w/z/a.md']);
    expect(s.tabs.list().map((t: TabInfo) => t.hint)).toEqual(['x', 'y', 'z']);
  });

  it('同じ name が 3 つで、見分けに要る段数が違っても、すべてに hint が付き、互いに違い、フォルダの並びの末尾である', async () => {
    const ps = ['/p/docs/a.md', '/q/docs/a.md', '/r/notes/a.md'];
    const s = setup({ [ps[0] as string]: '1', [ps[1] as string]: '2', [ps[2] as string]: '3' });
    await s.tabs.openPaths(ps);
    const hints = s.tabs.list().map((t: TabInfo) => t.hint);
    // 段数を全員でそろえるか（p/docs・q/docs・r/notes）、タブごとに変えるか（p/docs・q/docs・notes）は指示書に無いので決めない
    expect(hints.every((h: string | null) => typeof h === 'string' && h.length > 0)).toBe(true);
    expect(new Set(hints).size).toBe(3);
    ps.forEach((p, i) => {
      const folders = p.split('/').slice(1, -1).join('/');
      const h = hints[i] as string;
      expect(folders === h || folders.endsWith(`/${h}`), `${p} の hint ${h}`).toBe(true);
    });
    expect(hints.slice(0, 2)).toEqual(['p/docs', 'q/docs']);
  });

  it('片方がもう片方の途中のフォルダにあるとき（/docs/a.md と /w/docs/a.md → docs と w/docs）', async () => {
    const s = setup({ '/docs/a.md': '1', '/w/docs/a.md': '2' });
    await s.tabs.openPaths(['/docs/a.md', '/w/docs/a.md']);
    expect(s.tabs.list().map((t: TabInfo) => t.hint)).toEqual(['docs', 'w/docs']);
  });

  it('片方がいちばん上のフォルダにあるとき（/a.md と /docs/a.md）、もう片方は docs で、2 つは違う', async () => {
    const s = setup({ '/a.md': '1', '/docs/a.md': '2' });
    await s.tabs.openPaths(['/a.md', '/docs/a.md']);
    const [top, docs] = s.tabs.list().map((t: TabInfo) => t.hint);
    // いちばん上のフォルダの hint の文字（'' か '/' かなど）は指示書に無いので決めない
    expect(docs).toBe('docs');
    expect(top).not.toBe(docs);
  });

  it('フォルダの並びが同じ別のパス（区切りだけ違う）でも、止まらずに hint を返す', async () => {
    // fileKey が別（別のファイルとして開く）だが、/ と \ の両方で区切るとフォルダの並びが同じになる
    const s = setup({ '/w/x/a.md': '1', '/w\\x\\a.md': '2' });
    await s.tabs.openPaths(['/w/x/a.md', '/w\\x\\a.md']);
    expect(s.tabs.list()).toHaveLength(2);
    const hints = s.tabs.list().map((t: TabInfo) => t.hint);
    expect(hints.every((h: string | null) => typeof h === 'string')).toBe(true);
  });

  it('同じ名前のタブを閉じて 1 つになったら、null に戻る', async () => {
    const s = setup({ '/w/x/a.md': '1', '/w/y/a.md': '2' });
    await s.tabs.openPaths(['/w/x/a.md', '/w/y/a.md']);
    expect(s.tabs.list().map((t: TabInfo) => t.hint)).toEqual(['x', 'y']);
    expect(await s.tabs.close(s.idOf('/w/y/a.md'))).toBe(true);
    expect(s.tabs.list().map((t: TabInfo) => t.hint)).toEqual([null]);
  });
});

describe('外での変更（見ているタブだけを調べる）', () => {
  it('見ていないタブのファイルが外で変わっても、そのタブを見るまで読み直さない', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    s.touch('/a.md', 'A9');
    await s.tabs.checkExternalChange();
    s.tabs.activate(s.idOf('/a.md'));
    expect(s.tabs.state().text).toBe('A');
    await s.tabs.checkExternalChange();
    // 閲覧モードで未保存の変更が無いので、確かめずに読み直す（v0.2.0 のまま）
    expect(s.tabs.state().text).toBe('A9');
    expect(s.external.confirmReload).not.toHaveBeenCalled();
  });

  it('見ているタブが未保存なら確かめ、断ったら内容を残す。ほかのタブは変わらない', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.tabs.openPaths(['/a.md', '/b.md']);
    s.tabs.edit('B2');
    s.touch('/b.md', 'B9');
    s.external.confirmReload.mockResolvedValue(false);
    await s.tabs.checkExternalChange();
    expect(s.external.confirmReload.mock.calls).toEqual([['b.md']]);
    expect(s.tabs.state()).toMatchObject({ path: '/b.md', text: 'B2' });
    s.tabs.activate(s.idOf('/a.md'));
    expect(s.tabs.state().text).toBe('A');
  });

  it('external が無くても、開く・保存・閉じるが使える', async () => {
    const s = setup({ '/a.md': 'A' }, { external: false });
    await s.tabs.openPaths(['/a.md']);
    s.tabs.edit('A2');
    expect(await s.tabs.save()).toBe(true);
    await s.tabs.checkExternalChange();
    expect(dec(s.disk.get('/a.md'))).toBe('A2');
    expect(await s.tabs.close(s.idOf('/a.md'))).toBe(true);
  });
});
