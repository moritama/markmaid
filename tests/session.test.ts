// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createSession, windowTitle, type Session, type SessionDeps } from '../src/core/session';
import { initialState, isDirty, type DocumentState } from '../src/core/state';
import { decodeTextFile, mixedEolNotice } from '../src/core/text-file';
import type { FileAccess } from '../src/ports/file-access';
import type { Prompts } from '../src/ports/prompts';

// 指示書 §5.2（createSession・windowTitle）と §6 T05 の受け入れ条件を、
// src/ports/ の形の偽物（メモリ上のファイル・ダイアログ）で確かめる。

type Answer = 'save' | 'discard' | 'cancel';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array | undefined): string | undefined =>
  b === undefined ? undefined : new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
const bytesOf = (b: Uint8Array | undefined): number[] | undefined => (b === undefined ? undefined : [...b]);
/** setTimeout を 1 回まわす（偽の非同期処理を進めるため。時間の長さでは判定しない） */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

interface SetupOptions {
  /** フォルダとして扱うパス（読むと失敗する） */
  dirs?: string[];
  /** true なら read が、手で進めるまで終わらない */
  gateReads?: boolean;
  /** true なら write が、手で進めるまで終わらない（ディスクに入るのは終わるとき） */
  gateWrites?: boolean;
}

function setup(init: Record<string, string | Uint8Array> = {}, opts: SetupOptions = {}) {
  const disk = new Map<string, Uint8Array>(
    Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? enc(v) : v]),
  );
  const dirs = new Set(opts.dirs ?? []);
  /** 呼ばれた順番の記録 */
  const log: string[] = [];
  const ctl = { answer: 'cancel' as Answer, openPath: null as string | null, savePath: null as string | null };
  const pendingReads = new Map<string, () => void>();
  const pendingWrites: { text: string; release: () => void }[] = [];

  const files = {
    pickOpenPath: vi.fn(async (): Promise<string | null> => {
      log.push('pickOpen');
      return ctl.openPath;
    }),
    pickSavePath: vi.fn(async (_suggestedName: string): Promise<string | null> => {
      log.push('pickSave');
      return ctl.savePath;
    }),
    read: vi.fn(async (path: string): Promise<Uint8Array> => {
      log.push(`read ${path}`);
      if (opts.gateReads) await new Promise<void>((r) => pendingReads.set(path, r));
      if (dirs.has(path)) throw new Error('フォルダは読めません');
      const b = disk.get(path);
      if (b === undefined) throw new Error('ファイルが見つかりません');
      return b;
    }),
    write: vi.fn(async (path: string, bytes: Uint8Array): Promise<void> => {
      log.push(`write ${path}`);
      if (opts.gateWrites) {
        await new Promise<void>((r) => pendingWrites.push({ text: dec(bytes) ?? '', release: r }));
      }
      disk.set(path, bytes);
    }),
  } satisfies FileAccess;

  const prompts = {
    confirmUnsaved: vi.fn(async (_fileName: string | null): Promise<Answer> => {
      log.push('confirm');
      return ctl.answer;
    }),
    notify: vi.fn(async (_message: string): Promise<void> => {
      log.push('notify');
    }),
  } satisfies Prompts;

  const onChange = vi.fn((_s: DocumentState): void => {});
  const deps: SessionDeps = { files, prompts, onChange };
  const session = createSession(deps);
  const messages = (): string[] => prompts.notify.mock.calls.map((c: [string]) => c[0]);
  const lastChange = (): DocumentState | undefined => onChange.mock.calls.at(-1)?.[0];

  /** 待たせている read を進める。prefer の順に、待っているものを 1 つずつ終わらせる */
  const drainReads = async (prefer: string[]): Promise<void> => {
    for (let i = 0; i < 30; i++) {
      await tick();
      const k = prefer.find((p) => pendingReads.has(p));
      if (k !== undefined) {
        const release = pendingReads.get(k)!;
        pendingReads.delete(k);
        release();
      }
    }
  };
  /** 待たせている write を進める。newestFirst なら後から始まったものを先に終わらせる */
  const drainWrites = async (newestFirst: boolean): Promise<void> => {
    for (let i = 0; i < 30; i++) {
      await tick();
      const w = newestFirst ? pendingWrites.pop() : pendingWrites.shift();
      w?.release();
    }
  };

  return { disk, files, prompts, onChange, session, log, ctl, messages, lastChange, drainReads, drainWrites };
}

/** 開いた後の状態（path・text）を確かめるための形 */
const docOf = (session: Session): { path: string | null; text: string; dirty: boolean } => {
  const s = session.state();
  return { path: s.path, text: s.text, dirty: isDirty(s) };
};

describe('最初の状態と編集', () => {
  it('空の新しい文書・閲覧モード・未保存の変更なしで始まる', () => {
    const { session } = setup();
    expect(session.state()).toMatchObject({ mode: 'view', path: null, text: '' });
    expect(isDirty(session.state())).toBe(false);
  });

  it('edit で文字が変わり未保存になる。保存した内容に戻すと未保存でなくなる。変わるたびに onChange に今の状態が届く', () => {
    const { session, onChange, lastChange } = setup();
    session.edit('a');
    expect(docOf(session)).toEqual({ path: null, text: 'a', dirty: true });
    expect(onChange).toHaveBeenCalled();
    expect(lastChange()).toEqual(session.state());
    session.edit('');
    expect(isDirty(session.state())).toBe(false);
    expect(lastChange()).toEqual(session.state());
  });

  it('toggleMode で閲覧と編集が入れ替わり、onChange に届く', () => {
    const { session, lastChange } = setup();
    session.toggleMode();
    expect(session.state().mode).toBe('edit');
    expect(lastChange()?.mode).toBe('edit');
    session.toggleMode();
    expect(session.state().mode).toBe('view');
    expect(lastChange()?.mode).toBe('view');
  });
});

describe('開く', () => {
  it('ダイアログで選んだファイルを開く。改行は LF にした文字になり、未保存の変更は無い', async () => {
    const s = setup({ '/docs/a.md': '\uFEFF# A\r\nb\r\n' });
    s.ctl.openPath = '/docs/a.md';
    await s.session.openWithDialog();
    expect(s.files.pickOpenPath).toHaveBeenCalledTimes(1);
    expect(docOf(s.session)).toEqual({ path: '/docs/a.md', text: '# A\nb\n', dirty: false });
    expect(s.lastChange()).toEqual(s.session.state());
    expect(s.prompts.notify).not.toHaveBeenCalled();
  });

  it('ダイアログを取り消したら、何も読まず、今の文書を変えない', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.session.openPath('/a.md');
    s.session.edit('A2');
    s.ctl.openPath = null;
    s.files.read.mockClear();
    await s.session.openWithDialog();
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.files.write).not.toHaveBeenCalled();
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A2', dirty: true });
  });

  it.each(['/docs/a.md', '/docs/a.MD', '/docs/a.Markdown', '/docs/a.markdown', '/docs/a.txt', '/docs/a.TXT', 'C:\\docs\\a.MD'])(
    '対象の拡張子は大文字小文字を区別せずに開ける: %s',
    async (path) => {
      const s = setup({ [path]: 'x' });
      await s.session.openPath(path);
      expect(docOf(s.session)).toEqual({ path, text: 'x', dirty: false });
      expect(s.prompts.notify).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['BOM 付き・CRLF', '\uFEFFa\r\nb\r\n', '\uFEFFa\r\nb\r\nc\r\n'],
    ['BOM なし・CRLF', 'a\r\nb\r\n', 'a\r\nb\r\nc\r\n'],
    ['BOM なし・LF', 'a\nb\n', 'a\nb\nc\n'],
    ['BOM 付き・LF', '\uFEFFa\nb\n', '\uFEFFa\nb\nc\n'],
  ])('開いて、直して、保存すると、改行と BOM が元のまま書かれる（%s）', async (_name, original, expected) => {
    const s = setup({ '/docs/a.md': original });
    await s.session.openPath('/docs/a.md');
    expect(s.session.state().text).toBe('a\nb\n');
    s.session.edit('a\nb\nc\n');
    expect(isDirty(s.session.state())).toBe(true);
    expect(await s.session.save()).toBe(true);
    expect(bytesOf(s.disk.get('/docs/a.md'))).toEqual([...enc(expected)]);
    expect(s.files.pickSavePath).not.toHaveBeenCalled();
    expect(docOf(s.session)).toEqual({ path: '/docs/a.md', text: 'a\nb\nc\n', dirty: false });
    expect(s.lastChange()).toEqual(s.session.state());
  });
});

describe('開けないもの', () => {
  it.each(['/x.png', '/docs/a.md.png', '/docs/md', '/docs/a.mdx', '/docs/a.html', 'C:\\docs\\a.PNG'])(
    '対象外の拡張子（%s）は、読まずに知らせ、今の文書を変えない。未保存の変更があっても確かめない',
    async (path) => {
      const s = setup({ '/a.md': 'A', [path]: 'x' });
      await s.session.openPath('/a.md');
      s.session.edit('A2');
      s.files.read.mockClear();
      await s.session.openPath(path);
      expect(s.files.read).not.toHaveBeenCalled();
      expect(s.prompts.notify).toHaveBeenCalledTimes(1);
      expect(s.prompts.confirmUnsaved).not.toHaveBeenCalled();
      expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A2', dirty: true });
    },
  );

  it('ダイアログで対象外のファイルが選ばれても、読まずに知らせる', async () => {
    const s = setup({ '/x.png': 'x' });
    s.ctl.openPath = '/x.png';
    await s.session.openWithDialog();
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(docOf(s.session)).toEqual({ path: null, text: '', dirty: false });
  });

  it('読めないファイルでは、知らせて、今の文書が残る', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.session.openPath('/a.md');
    await s.session.openPath('/none.md');
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A', dirty: false });
  });

  it.each([
    ['Shift_JIS', Uint8Array.of(0x82, 0xa0, 0x82, 0xa2)],
    ['NUL を含む', enc('a\0b')],
    ['BOM の無い UTF-16LE', Uint8Array.of(0x61, 0x00, 0x62, 0x00)],
  ])('UTF-8 でないファイル（%s）では、UTF-8 の語を含む文で知らせ、今の文書が残る', async (_name, bytes) => {
    const s = setup({ '/a.md': 'A', '/s.txt': bytes });
    await s.session.openPath('/a.md');
    s.session.edit('A2');
    s.ctl.answer = 'discard';
    await s.session.openPath('/s.txt');
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(s.messages()[0]).toContain('UTF-8');
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A2', dirty: true });
  });

  it('「保存しない」で進めても、読めなければ、未保存の変更を持った今の文書が残る', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.session.openPath('/a.md');
    s.session.edit('A2');
    s.ctl.answer = 'discard';
    await s.session.openPath('/none.md');
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A2', dirty: true });
    expect(s.lastChange()).toEqual(s.session.state());
  });
});

describe('未保存の確かめ（開く）', () => {
  it('未保存の変更が無ければ確かめずに開く', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.session.openPath('/a.md');
    await s.session.openPath('/b.md');
    expect(s.prompts.confirmUnsaved).not.toHaveBeenCalled();
    expect(docOf(s.session)).toEqual({ path: '/b.md', text: 'B', dirty: false });
  });

  it.each([
    ['/docs/sub/a.md', 'a.md'],
    ['C:\\docs\\sub\\メモ.md', 'メモ.md'],
  ])('「キャンセル」なら、ファイルを読みも書きもせず、今の文書が残る。確かめにはファイル名（%s → %s）を渡す', async (path, name) => {
    const s = setup({ [path]: 'A', '/b.md': 'B' });
    await s.session.openPath(path);
    s.session.edit('A2');
    s.files.read.mockClear();
    s.ctl.answer = 'cancel';
    await s.session.openPath('/b.md');
    expect(s.prompts.confirmUnsaved).toHaveBeenCalledTimes(1);
    expect(s.prompts.confirmUnsaved).toHaveBeenLastCalledWith(name);
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.files.write).not.toHaveBeenCalled();
    expect(docOf(s.session)).toEqual({ path, text: 'A2', dirty: true });
  });

  it('新規の文書なら、確かめに null を渡す', async () => {
    const s = setup({ '/b.md': 'B' });
    s.session.edit('x');
    await s.session.openPath('/b.md');
    expect(s.prompts.confirmUnsaved).toHaveBeenLastCalledWith(null);
    expect(s.files.read).not.toHaveBeenCalled();
  });

  it('ダイアログから開くときも、「キャンセル」ならファイルを読まない', async () => {
    const s = setup({ '/b.md': 'B' });
    s.session.edit('x');
    s.ctl.openPath = '/b.md';
    await s.session.openWithDialog();
    expect(s.files.read).not.toHaveBeenCalled();
    expect(docOf(s.session)).toEqual({ path: null, text: 'x', dirty: true });
  });

  it('「保存する」なら、元の形式で保存してから読んで開く', async () => {
    const s = setup({ '/a.md': '\uFEFFA\r\n', '/b.md': 'B' });
    await s.session.openPath('/a.md');
    s.session.edit('A\nA2\n');
    s.ctl.answer = 'save';
    s.log.length = 0;
    await s.session.openPath('/b.md');
    expect(s.log.indexOf('confirm')).toBeGreaterThanOrEqual(0);
    expect(s.log.indexOf('confirm')).toBeLessThan(s.log.indexOf('write /a.md'));
    expect(s.log.indexOf('write /a.md')).toBeLessThan(s.log.indexOf('read /b.md'));
    expect(dec(s.disk.get('/a.md'))).toBe('\uFEFFA\r\nA2\r\n');
    expect(docOf(s.session)).toEqual({ path: '/b.md', text: 'B', dirty: false });
  });

  it('「保存する」を選んで保存に失敗したら、理由を知らせ、開かない（読みもしない）', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.session.openPath('/a.md');
    s.session.edit('A2');
    s.ctl.answer = 'save';
    s.files.write.mockRejectedValueOnce(new Error('ディスクがいっぱいです'));
    s.files.read.mockClear();
    await s.session.openPath('/b.md');
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.messages().join('\n')).toContain('ディスクがいっぱいです');
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A2', dirty: true });
    expect(dec(s.disk.get('/a.md'))).toBe('A');
  });

  it('「保存する」を選んだ新規の文書で、保存先を取り消したら、開かない', async () => {
    const s = setup({ '/b.md': 'B' });
    s.session.edit('x');
    s.ctl.answer = 'save';
    s.ctl.savePath = null;
    await s.session.openPath('/b.md');
    expect(s.files.pickSavePath).toHaveBeenCalledTimes(1);
    expect(s.files.write).not.toHaveBeenCalled();
    expect(s.files.read).not.toHaveBeenCalled();
    expect(docOf(s.session)).toEqual({ path: null, text: 'x', dirty: true });
  });

  it('「保存する」を選んだ新規の文書で、保存先を選んだら、保存してから開く', async () => {
    const s = setup({ '/b.md': 'B' });
    s.session.edit('x\ny');
    s.ctl.answer = 'save';
    s.ctl.savePath = '/n.md';
    await s.session.openPath('/b.md');
    expect(dec(s.disk.get('/n.md'))).toBe('x\ny');
    expect(docOf(s.session)).toEqual({ path: '/b.md', text: 'B', dirty: false });
  });

  it('「保存しない」なら、書かずに開く', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.session.openPath('/a.md');
    s.session.edit('A2');
    s.ctl.answer = 'discard';
    await s.session.openPath('/b.md');
    expect(s.files.write).not.toHaveBeenCalled();
    expect(dec(s.disk.get('/a.md'))).toBe('A');
    expect(docOf(s.session)).toEqual({ path: '/b.md', text: 'B', dirty: false });
  });
});

describe('ドロップ', () => {
  it('0 件なら、何も読まず、今の文書を変えない', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.session.openPath('/a.md');
    s.files.read.mockClear();
    await s.session.openDropped([]);
    expect(s.files.read).not.toHaveBeenCalled();
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A', dirty: false });
  });

  it('対象のファイルが 1 件なら、それを開き、知らせない', async () => {
    const s = setup({ '/docs/a.MD': 'A' });
    await s.session.openDropped(['/docs/a.MD']);
    expect(docOf(s.session)).toEqual({ path: '/docs/a.MD', text: 'A', dirty: false });
    expect(s.prompts.notify).not.toHaveBeenCalled();
  });

  it('対象外のファイルが 1 件なら、読まずに知らせる', async () => {
    const s = setup({ '/x.png': 'x' });
    await s.session.openDropped(['/x.png']);
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.prompts.notify).toHaveBeenCalled();
    expect(docOf(s.session)).toEqual({ path: null, text: '', dirty: false });
  });

  it.each([
    [['/x.png', '/b.txt', '/a.md'], '/b.txt'],
    [['/a.md', '/b.txt'], '/a.md'],
    [['/b.txt', '/x.png', '/a.md'], '/b.txt'],
  ])('何件か落とされたら、対象の最初の 1 件（%j → %s）だけを読んで開き、ほかを開いていないことを知らせる', async (paths, opened) => {
    const s = setup({ '/a.md': 'A', '/b.txt': 'B', '/x.png': 'x' });
    await s.session.openDropped(paths);
    expect(s.files.read).toHaveBeenCalledTimes(1);
    expect(s.files.read).toHaveBeenCalledWith(opened);
    expect(s.session.state().path).toBe(opened);
    expect(s.prompts.notify).toHaveBeenCalled();
  });

  it('対象が 1 件も無ければ、知らせるだけ', async () => {
    const s = setup({ '/a.md': 'A', '/x.png': 'x', '/y.pdf': 'y' });
    await s.session.openPath('/a.md');
    s.files.read.mockClear();
    await s.session.openDropped(['/x.png', '/docs', '/y.pdf']);
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.prompts.notify).toHaveBeenCalled();
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A', dirty: false });
  });

  it('拡張子の付いたフォルダは、読み込みの失敗として知らせ、今の文書が残る', async () => {
    const s = setup({ '/a.md': 'A' }, { dirs: ['/docs/folder.md'] });
    await s.session.openPath('/a.md');
    await s.session.openDropped(['/docs/folder.md']);
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A', dirty: false });
  });

  it('未保存の変更があれば確かめ、「キャンセル」なら読まない', async () => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' });
    await s.session.openPath('/a.md');
    s.session.edit('A2');
    s.files.read.mockClear();
    await s.session.openDropped(['/b.md']);
    expect(s.prompts.confirmUnsaved).toHaveBeenCalledTimes(1);
    expect(s.files.read).not.toHaveBeenCalled();
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A2', dirty: true });
  });
});

describe('保存', () => {
  it('新規の文書は保存先を選んでもらう。取り消したら false で、何も書かず、何も変えない', async () => {
    const s = setup();
    s.session.edit('x');
    const before = s.session.state();
    s.ctl.savePath = null;
    expect(await s.session.save()).toBe(false);
    expect(s.files.pickSavePath).toHaveBeenCalledTimes(1);
    expect(typeof s.files.pickSavePath.mock.calls[0]?.[0]).toBe('string');
    expect(s.files.write).not.toHaveBeenCalled();
    expect(s.session.state()).toEqual(before);
  });

  it('新規の文書を保存すると、LF・BOM なしで書き、そのパスの文書になる。次の保存では保存先を聞かない', async () => {
    const s = setup();
    s.session.edit('a\nb\n');
    s.ctl.savePath = '/docs/n.md';
    expect(await s.session.save()).toBe(true);
    expect(bytesOf(s.disk.get('/docs/n.md'))).toEqual([...enc('a\nb\n')]);
    expect(docOf(s.session)).toEqual({ path: '/docs/n.md', text: 'a\nb\n', dirty: false });
    expect(s.lastChange()).toEqual(s.session.state());
    s.session.edit('a\nb\nc\n');
    expect(await s.session.save()).toBe(true);
    expect(s.files.pickSavePath).toHaveBeenCalledTimes(1);
    expect(dec(s.disk.get('/docs/n.md'))).toBe('a\nb\nc\n');
  });

  it.each([
    ['Error', new Error('アクセスが拒否されました')],
    ['文字列', 'アクセスが拒否されました'],
  ])('書けなかったら（%s で失敗）、理由を知らせて false。内容も未保存の印も残る', async (_kind, error) => {
    const s = setup({ '/a.md': 'A' });
    await s.session.openPath('/a.md');
    s.session.edit('A2');
    s.files.write.mockRejectedValueOnce(error);
    expect(await s.session.save()).toBe(false);
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(s.messages()[0]).toContain('アクセスが拒否されました');
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A2', dirty: true });
    expect(dec(s.disk.get('/a.md'))).toBe('A');
    expect(s.lastChange()).toEqual(s.session.state());
  });

  it('新規の文書で書けなかったら、パスも新規のまま（未保存の印も残る）', async () => {
    const s = setup();
    s.session.edit('x');
    s.ctl.savePath = '/n.md';
    s.files.write.mockRejectedValueOnce(new Error('書けません'));
    expect(await s.session.save()).toBe(false);
    expect(docOf(s.session)).toEqual({ path: null, text: 'x', dirty: true });
  });

  it.each([
    ['CRLF が多い', 'a\r\nb\r\nc\n', 'a\r\nb\r\nc\r\n'],
    ['CR だけの改行', 'a\rb\n', 'a\nb\n'],
  ])('改行が混ざっていたら（%s）、書く前に mixedEolNotice の文を知らせ、そろえて書く。2 回目の保存では知らせない', async (_name, original, expected) => {
    const s = setup({ '/a.md': original });
    await s.session.openPath('/a.md');
    const decoded = decodeTextFile(enc(original));
    if (!decoded.ok) throw new Error('見本が読めない');
    const notice = mixedEolNotice(decoded.format);
    if (notice === null) throw new Error('見本の改行が混ざっていない');
    s.log.length = 0;
    expect(await s.session.save()).toBe(true);
    expect(s.log.indexOf('notify')).toBeGreaterThanOrEqual(0);
    expect(s.log.indexOf('notify')).toBeLessThan(s.log.indexOf('write /a.md'));
    expect(s.messages().join('\n')).toContain(notice);
    expect(bytesOf(s.disk.get('/a.md'))).toEqual([...enc(expected)]);
    expect(s.session.state().format.mixedEol).toBe(false);
    await s.session.save();
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
  });

  it('改行が混ざっていなければ、保存で知らせない', async () => {
    const s = setup({ '/a.md': 'a\r\nb\r\n' });
    await s.session.openPath('/a.md');
    s.session.edit('a\nb\nc\n');
    expect(await s.session.save()).toBe(true);
    expect(s.prompts.notify).not.toHaveBeenCalled();
  });

  it('書いている間に進んだ編集は、未保存のまま残る', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.session.openPath('/a.md');
    s.session.edit('A2');
    s.files.write.mockImplementationOnce(async (path: string, bytes: Uint8Array) => {
      s.session.edit('A3');
      s.disk.set(path, bytes);
    });
    expect(await s.session.save()).toBe(true);
    expect(dec(s.disk.get('/a.md'))).toBe('A2');
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A3', dirty: true });
    expect(s.lastChange()).toEqual(s.session.state());
  });

  it.each([
    ['先に始めた方が先に終わる', false],
    ['後から始めた方が先に終わる', true],
  ])('保存を続けて 2 回頼んでも、最後にディスクにあるのは新しい内容で、未保存の印は消える（%s）', async (_name, newestFirst) => {
    const s = setup({ '/a.md': 'A' }, { gateWrites: true });
    await s.session.openPath('/a.md');
    s.session.edit('A2');
    const first = s.session.save();
    await tick();
    s.session.edit('A3');
    const second = s.session.save();
    await s.drainWrites(newestFirst);
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(dec(s.disk.get('/a.md'))).toBe('A3');
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A3', dirty: false });
  });
});

describe('閉じる', () => {
  it('未保存の変更が無ければ、確かめずに true（新規の文書でも、開いた文書でも）', async () => {
    const s = setup({ '/a.md': 'A' });
    expect(await s.session.confirmClose()).toBe(true);
    await s.session.openPath('/a.md');
    expect(await s.session.confirmClose()).toBe(true);
    expect(s.prompts.confirmUnsaved).not.toHaveBeenCalled();
  });

  it('「キャンセル」なら false。書かず、内容も残る', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('A2');
    s.ctl.answer = 'cancel';
    expect(await s.session.confirmClose()).toBe(false);
    expect(s.prompts.confirmUnsaved).toHaveBeenLastCalledWith('a.md');
    expect(s.files.write).not.toHaveBeenCalled();
    expect(docOf(s.session)).toEqual({ path: '/docs/a.md', text: 'A2', dirty: true });
  });

  it('「保存しない」なら、書かずに true', async () => {
    const s = setup();
    s.session.edit('x');
    s.ctl.answer = 'discard';
    expect(await s.session.confirmClose()).toBe(true);
    expect(s.prompts.confirmUnsaved).toHaveBeenLastCalledWith(null);
    expect(s.files.write).not.toHaveBeenCalled();
  });

  it('「保存する」で保存できたら true', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.session.openPath('/a.md');
    s.session.edit('A2');
    s.ctl.answer = 'save';
    expect(await s.session.confirmClose()).toBe(true);
    expect(dec(s.disk.get('/a.md'))).toBe('A2');
  });

  it('「保存する」で保存に失敗したら、理由を知らせて false。内容も未保存の印も残る', async () => {
    const s = setup({ '/a.md': 'A' });
    await s.session.openPath('/a.md');
    s.session.edit('A2');
    s.ctl.answer = 'save';
    s.files.write.mockRejectedValueOnce(new Error('ディスクがいっぱいです'));
    expect(await s.session.confirmClose()).toBe(false);
    expect(s.messages().join('\n')).toContain('ディスクがいっぱいです');
    expect(docOf(s.session)).toEqual({ path: '/a.md', text: 'A2', dirty: true });
  });

  it('「保存する」を選んだ新規の文書で、保存先を取り消したら false', async () => {
    const s = setup();
    s.session.edit('x');
    s.ctl.answer = 'save';
    s.ctl.savePath = null;
    expect(await s.session.confirmClose()).toBe(false);
    expect(s.files.write).not.toHaveBeenCalled();
    expect(docOf(s.session)).toEqual({ path: null, text: 'x', dirty: true });
  });
});

describe('終わる順番', () => {
  it.each([
    ['先に頼んだ方が先に読み終わる', ['/a.md', '/b.md']],
    ['後から頼んだ方が先に読み終わる', ['/b.md', '/a.md']],
  ])('続けて 2 つ開くと、後から頼んだ方の文書になる（%s）', async (_name, prefer) => {
    const s = setup({ '/a.md': 'A', '/b.md': 'B' }, { gateReads: true });
    const first = s.session.openPath('/a.md');
    await tick();
    const second = s.session.openPath('/b.md');
    await s.drainReads(prefer);
    await first;
    await second;
    expect(docOf(s.session)).toEqual({ path: '/b.md', text: 'B', dirty: false });
    expect(s.lastChange()).toEqual(s.session.state());
  });
});

describe('windowTitle', () => {
  const clean = (path: string | null): DocumentState => ({ ...initialState, path, text: 'a', savedText: 'a' });
  const dirty = (path: string | null): DocumentState => ({ ...initialState, path, text: 'b', savedText: 'a' });

  it.each([
    ['/home/someone/docs/a.md', 'a.md', ['home', 'someone', 'docs', '/']],
    ['C:\\Users\\someone\\メモ.md', 'メモ.md', ['Users', 'someone', '\\', 'C:']],
    ['/docs\\mixed/b.markdown', 'b.markdown', ['docs', 'mixed', '/', '\\']],
  ])('ファイル名（%s → %s）を含み、フォルダのパスは出さない', (path, name, hidden) => {
    for (const st of [clean(path), dirty(path)]) {
      const title = windowTitle(st);
      expect(title).toContain(name);
      for (const h of hidden) expect(title).not.toContain(h);
    }
  });

  it('未保存の変更が無ければ ● を付けない', () => {
    expect(windowTitle(clean('/docs/a.md'))).not.toContain('●');
    expect(windowTitle(initialState)).not.toContain('●');
  });

  it('未保存なら先頭に「● 」を付ける', () => {
    expect(windowTitle(dirty('/docs/a.md'))).toMatch(/^● .*a\.md/);
    expect(windowTitle(dirty(null))).toMatch(/^● .*無題/);
  });

  it('新規の文書は「無題」を含む', () => {
    expect(windowTitle(initialState)).toContain('無題');
  });
});
