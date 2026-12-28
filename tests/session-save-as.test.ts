// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createSession, windowTitle } from '../src/core/session';
import { isDirty, type DocumentState } from '../src/core/state';
import { decodeTextFile, mixedEolNotice } from '../src/core/text-file';
import type { ExternalChanges } from '../src/ports/external-changes';
import type { FileAccess } from '../src/ports/file-access';
import type { Prompts } from '../src/ports/prompts';

// 指示書 §5.1 の Session.saveAs と、§6 T04 の受け入れ条件（1 つの文書の側）を、
// src/ports/ の形の偽物（メモリ上のファイル・ダイアログ・外での変更の印）で確かめる。

type Answer = 'save' | 'discard' | 'cancel';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array | undefined): string | undefined =>
  b === undefined ? undefined : new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
const bytesOf = (b: Uint8Array | undefined): number[] | undefined => (b === undefined ? undefined : [...b]);
/** setTimeout を 1 回まわす（偽の非同期処理を進めるため。時間の長さでは判定しない） */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const BOM = [0xef, 0xbb, 0xbf];

function setup(init: Record<string, string | Uint8Array> = {}) {
  const disk = new Map<string, Uint8Array>(
    Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? enc(v) : v]),
  );
  let clock = 0;
  const stamps = new Map<string, number>(Object.keys(init).map((k) => [k, ++clock]));
  const log: string[] = [];
  const ctl = {
    savePath: null as string | null,
    reload: false,
    /** true なら pickSavePath が、手で進めるまで終わらない */
    gatePick: false,
  };
  const pickGates: ((path: string | null) => void)[] = [];
  const writeGates: (() => void)[] = [];
  let gateWrites = false;

  const files = {
    pickOpenPath: vi.fn(async (): Promise<string | null> => null),
    pickSavePath: vi.fn(async (_suggestedName: string): Promise<string | null> => {
      log.push('pickSave');
      if (ctl.gatePick) return new Promise<string | null>((r) => pickGates.push(r));
      return ctl.savePath;
    }),
    read: vi.fn(async (path: string): Promise<Uint8Array> => {
      log.push(`read ${path}`);
      const b = disk.get(path);
      if (b === undefined) throw new Error('ファイルが見つかりません');
      return b;
    }),
    write: vi.fn(async (path: string, bytes: Uint8Array): Promise<void> => {
      log.push(`write ${path}`);
      if (gateWrites) await new Promise<void>((r) => writeGates.push(r));
      disk.set(path, bytes);
      stamps.set(path, ++clock);
    }),
  } satisfies FileAccess;

  const prompts = {
    confirmUnsaved: vi.fn(async (_fileName: string | null): Promise<Answer> => 'cancel'),
    notify: vi.fn(async (_message: string): Promise<void> => {
      log.push('notify');
    }),
  } satisfies Prompts;

  const external = {
    stamp: vi.fn(async (path: string): Promise<string | null> => {
      const s = stamps.get(path);
      return s === undefined ? null : String(s);
    }),
    confirmReload: vi.fn(async (_fileName: string): Promise<boolean> => {
      log.push('confirmReload');
      return ctl.reload;
    }),
  } satisfies ExternalChanges;

  const onChange = vi.fn((_s: DocumentState): void => {});
  const session = createSession({ files, prompts, onChange, external });
  /** 外のアプリが書いた（印が変わる） */
  const touch = (p: string, text: string): void => {
    disk.set(p, enc(text));
    stamps.set(p, ++clock);
  };
  const messages = (): string[] => prompts.notify.mock.calls.map((c: [string]) => c[0]);
  const doc = () => {
    const s = session.state();
    return { path: s.path, text: s.text, dirty: isDirty(s) };
  };
  /** 開いている保存先のダイアログで path を選ぶ（開くまで少し待つ） */
  const pick = async (path: string | null): Promise<void> => {
    for (let i = 0; i < 20 && pickGates.length === 0; i++) await tick();
    const r = pickGates.shift();
    if (r === undefined) throw new Error('保存先のダイアログが開いていない');
    r(path);
  };
  const holdWrites = (): void => {
    gateWrites = true;
  };
  /** 書いている途中のものを 1 つ終わらせる（始まるまで少し待つ） */
  const releaseWrite = async (): Promise<void> => {
    for (let i = 0; i < 20 && writeGates.length === 0; i++) await tick();
    const r = writeGates.shift();
    if (r === undefined) throw new Error('書いている途中のものが無い');
    r();
  };
  return { disk, files, prompts, external, onChange, session, ctl, log, touch, messages, doc, pick, holdWrites, releaseWrite };
}

// ---------------------------------------------------------------- うまくいく場合

describe('保存先のすすめ（§5.1「今のパス（無ければ 無題.md）を渡す」）', () => {
  it('ファイルの文書では、今のパスをそのまま渡す（フォルダと名前が初めから入る。§7.1）', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    await s.session.saveAs();
    expect(s.files.pickSavePath).toHaveBeenCalledTimes(1);
    expect(s.files.pickSavePath).toHaveBeenCalledWith('/docs/a.md');
  });

  it('Windows のパスでも、今のパスをそのまま渡す', async () => {
    const s = setup({ 'C:\\docs\\a.md': 'A' });
    await s.session.openPath('C:\\docs\\a.md');
    await s.session.saveAs();
    expect(s.files.pickSavePath).toHaveBeenCalledWith('C:\\docs\\a.md');
  });

  it('新規の文書（無題）では「無題.md」を渡す', async () => {
    const s = setup();
    s.session.edit('x');
    await s.session.saveAs();
    expect(s.files.pickSavePath).toHaveBeenCalledWith('無題.md');
  });
});

describe('別の名前で保存できたとき（§6 T04「タブと題名が新しい名前になり、元のファイルは前のまま残る」）', () => {
  it('新しいファイルに今の内容を書き、文書は新しいパスのものになる。元のファイルは変えない', async () => {
    const s = setup({ '/docs/a.md': 'A\n' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('A\nB\n');
    s.ctl.savePath = '/other/b.md';
    expect(await s.session.saveAs()).toBe(true);
    expect(dec(s.disk.get('/other/b.md'))).toBe('A\nB\n');
    expect(dec(s.disk.get('/docs/a.md'))).toBe('A\n');
    expect(s.files.write).toHaveBeenCalledTimes(1);
    expect(s.doc()).toEqual({ path: '/other/b.md', text: 'A\nB\n', dirty: false });
    expect(s.onChange.mock.calls.at(-1)?.[0]).toEqual(s.session.state());
    expect(windowTitle(s.session.state())).toContain('b.md');
    expect(windowTitle(s.session.state())).not.toContain('●');
  });

  it('未保存の変更が無くても、別の名前で保存できる（中身の写し）', async () => {
    const s = setup({ '/docs/a.md': 'A\n' });
    await s.session.openPath('/docs/a.md');
    s.ctl.savePath = '/docs/copy.md';
    expect(await s.session.saveAs()).toBe(true);
    expect(dec(s.disk.get('/docs/copy.md'))).toBe('A\n');
    expect(s.doc()).toEqual({ path: '/docs/copy.md', text: 'A\n', dirty: false });
  });

  it('モードは変えない（編集モードなら編集モードのまま）', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.ctl.savePath = '/docs/b.md';
    await s.session.saveAs();
    expect(s.session.state().mode).toBe('edit');
  });

  it('CRLF と BOM を保って書く（§5.1「改行コード・BOM は save と同じ」）', async () => {
    const original = new Uint8Array([...BOM, ...enc('a\r\nb\r\n')]);
    const s = setup({ '/docs/a.md': original });
    await s.session.openPath('/docs/a.md');
    s.session.edit('a\nc\n');
    s.ctl.savePath = '/docs/b.md';
    expect(await s.session.saveAs()).toBe(true);
    expect(bytesOf(s.disk.get('/docs/b.md'))).toEqual([...BOM, ...enc('a\r\nc\r\n')]);
    expect(bytesOf(s.disk.get('/docs/a.md'))).toEqual([...original]);
  });

  it('新規の文書（無題）は LF・BOM なしで書き、そのパスの文書になる。次の保存では保存先を聞かない', async () => {
    const s = setup();
    s.session.edit('a\nb\n');
    s.ctl.savePath = '/docs/n.md';
    expect(await s.session.saveAs()).toBe(true);
    expect(bytesOf(s.disk.get('/docs/n.md'))).toEqual([...enc('a\nb\n')]);
    expect(s.doc()).toEqual({ path: '/docs/n.md', text: 'a\nb\n', dirty: false });
    s.session.edit('a\nb\nc\n');
    expect(await s.session.save()).toBe(true);
    expect(s.files.pickSavePath).toHaveBeenCalledTimes(1);
    expect(dec(s.disk.get('/docs/n.md'))).toBe('a\nb\nc\n');
  });

  it('保存した後のいつもの保存は、新しいファイルに書き、元のファイルには書かない', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.ctl.savePath = '/docs/b.md';
    await s.session.saveAs();
    s.session.edit('B2');
    expect(await s.session.save()).toBe(true);
    expect(dec(s.disk.get('/docs/b.md'))).toBe('B2');
    expect(dec(s.disk.get('/docs/a.md'))).toBe('A');
    expect(s.files.pickSavePath).toHaveBeenCalledTimes(1);
  });

  it('改行が混ざっていたら、書く前に mixedEolNotice の文を知らせ、そろえて書く。次の保存では知らせない', async () => {
    const original = 'a\r\nb\r\nc\n';
    const s = setup({ '/docs/a.md': original });
    await s.session.openPath('/docs/a.md');
    const decoded = decodeTextFile(enc(original));
    if (!decoded.ok) throw new Error('見本が読めない');
    const notice = mixedEolNotice(decoded.format);
    if (notice === null) throw new Error('見本の改行が混ざっていない');
    s.ctl.savePath = '/docs/b.md';
    s.log.length = 0;
    expect(await s.session.saveAs()).toBe(true);
    expect(s.messages()).toEqual([notice]);
    expect(s.log.indexOf('notify')).toBeLessThan(s.log.indexOf('write /docs/b.md'));
    expect(dec(s.disk.get('/docs/b.md'))).toBe('a\r\nb\r\nc\r\n');
    expect(dec(s.disk.get('/docs/a.md'))).toBe(original);
    expect(s.session.state().format.mixedEol).toBe(false);
    s.session.edit('z\n');
    await s.session.save();
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
  });

  it('改行が混ざっていなければ、知らせない', async () => {
    const s = setup({ '/docs/a.md': 'a\r\nb\r\n' });
    await s.session.openPath('/docs/a.md');
    s.ctl.savePath = '/docs/b.md';
    expect(await s.session.saveAs()).toBe(true);
    expect(s.prompts.notify).not.toHaveBeenCalled();
  });
});

describe('外での変更の見張りは、新しいファイルへ移る（§5.1「外での変更の見張り」）', () => {
  it('保存した直後に調べても、自分の保存を外での変更と思わない', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.session.edit('B');
    s.ctl.savePath = '/docs/b.md';
    await s.session.saveAs();
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).not.toHaveBeenCalled();
    expect(s.files.read).toHaveBeenCalledTimes(1);
    expect(s.doc()).toEqual({ path: '/docs/b.md', text: 'B', dirty: false });
  });

  it('元のファイルが外で変わっても、何もしない', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('B');
    s.ctl.savePath = '/docs/b.md';
    await s.session.saveAs();
    s.touch('/docs/a.md', '外で書いた');
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).not.toHaveBeenCalled();
    expect(s.doc()).toEqual({ path: '/docs/b.md', text: 'B', dirty: false });
  });

  it('新しいファイルが外で変わったら、気づく（閲覧モードで未保存が無ければ、黙って読み直す）', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.ctl.savePath = '/docs/b.md';
    await s.session.saveAs();
    s.touch('/docs/b.md', '外で書いた');
    await s.session.checkExternalChange();
    expect(s.doc()).toEqual({ path: '/docs/b.md', text: '外で書いた', dirty: false });
  });

  it('新しいファイルが外で変わったら、編集モードでは読み直すか確かめる', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.ctl.savePath = '/docs/b.md';
    await s.session.saveAs();
    s.touch('/docs/b.md', '外で書いた');
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    expect(s.external.confirmReload).toHaveBeenCalledWith('b.md');
  });
});

describe('今と同じファイルを選んだら、いつもの保存と同じ（§5.1「外での変更の確かめを飛ばさない」）', () => {
  it('外で変わっていなければ、そのファイルに書いて true', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('A2');
    s.ctl.savePath = '/docs/a.md';
    expect(await s.session.saveAs()).toBe(true);
    expect(dec(s.disk.get('/docs/a.md'))).toBe('A2');
    expect(s.doc()).toEqual({ path: '/docs/a.md', text: 'A2', dirty: false });
    expect(s.external.confirmReload).not.toHaveBeenCalled();
  });

  it('外で変わっていて「読み直す」なら、書かずに false。外の内容になる（save と同じ）', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('自分');
    s.touch('/docs/a.md', '外');
    s.ctl.savePath = '/docs/a.md';
    s.ctl.reload = true;
    expect(await s.session.saveAs()).toBe(false);
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    expect(s.files.write).not.toHaveBeenCalled();
    expect(s.doc()).toEqual({ path: '/docs/a.md', text: '外', dirty: false });
  });

  it('外で変わっていて「読み直さない」なら、確かめた後に自分の内容で書く（save と同じ）', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('自分');
    s.touch('/docs/a.md', '外');
    s.ctl.savePath = '/docs/a.md';
    s.ctl.reload = false;
    expect(await s.session.saveAs()).toBe(true);
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    expect(s.log.indexOf('confirmReload')).toBeLessThan(s.log.indexOf('write /docs/a.md'));
    expect(dec(s.disk.get('/docs/a.md'))).toBe('自分');
  });

  it.each([true, false])('save と saveAs（同じファイルを選ぶ）の結果がそろう（読み直す=%s）', async (reload) => {
    const run = async (as: boolean) => {
      const s = setup({ '/docs/a.md': 'A' });
      await s.session.openPath('/docs/a.md');
      s.session.edit('自分');
      s.touch('/docs/a.md', '外');
      s.ctl.savePath = '/docs/a.md';
      s.ctl.reload = reload;
      const ok = await (as ? s.session.saveAs() : s.session.save());
      return {
        ok,
        disk: dec(s.disk.get('/docs/a.md')),
        doc: s.doc(),
        reloadAsked: s.external.confirmReload.mock.calls.length,
        notified: s.prompts.notify.mock.calls.length,
      };
    };
    expect(await run(true)).toEqual(await run(false));
  });
});

// ---------------------------------------------------------------- うまくいかない場合

describe('取り消し・書けない（§6 T04「名前も未保存の印も変わらない」、H10）', () => {
  it('保存先を選ぶのを取り消したら false。何も書かず、知らせず、状態も変えない', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('A2');
    const before = s.session.state();
    const changes = s.onChange.mock.calls.length;
    s.ctl.savePath = null;
    expect(await s.session.saveAs()).toBe(false);
    expect(s.files.write).not.toHaveBeenCalled();
    expect(s.prompts.notify).not.toHaveBeenCalled();
    expect(s.session.state()).toEqual(before);
    expect(s.onChange.mock.calls.length).toBe(changes);
    expect(windowTitle(s.session.state())).toBe(windowTitle(before));
  });

  it('新規の文書で取り消しても、無題のまま、未保存のまま', async () => {
    const s = setup();
    s.session.edit('x');
    s.ctl.savePath = null;
    expect(await s.session.saveAs()).toBe(false);
    expect(s.doc()).toEqual({ path: null, text: 'x', dirty: true });
  });

  it.each([
    ['Error', new Error('アクセスが拒否されました')],
    ['文字列', 'アクセスが拒否されました'],
  ])('書けなかったら（%s で失敗）、理由を知らせて false。パス・内容・未保存の印は前のまま', async (_kind, error) => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('A2');
    s.ctl.savePath = '/locked/b.md';
    s.files.write.mockRejectedValueOnce(error);
    expect(await s.session.saveAs()).toBe(false);
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(s.messages()[0]).toContain('アクセスが拒否されました');
    expect(s.doc()).toEqual({ path: '/docs/a.md', text: 'A2', dirty: true });
    expect(s.disk.has('/locked/b.md')).toBe(false);
    expect(dec(s.disk.get('/docs/a.md'))).toBe('A');
  });

  it('書けなかった後も、外での変更は元のファイルで見張る', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.ctl.savePath = '/locked/b.md';
    s.files.write.mockRejectedValueOnce(new Error('書けない'));
    await s.session.saveAs();
    s.touch('/docs/a.md', '外');
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).toHaveBeenCalledWith('a.md');
  });

  it('新規の文書で書けなかったら、無題のまま', async () => {
    const s = setup();
    s.session.edit('x');
    s.ctl.savePath = '/locked/n.md';
    s.files.write.mockRejectedValueOnce(new Error('書けない'));
    expect(await s.session.saveAs()).toBe(false);
    expect(s.doc()).toEqual({ path: null, text: 'x', dirty: true });
  });
});

// ---------------------------------------------------------------- 終わる順番

describe('終わる順番（§5.1「開く・閉じる・保存と、1 つずつ順に行う」）', () => {
  it('書いている間に進んだ編集は、未保存のまま残る（パスは新しいもの）', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('A2');
    s.ctl.savePath = '/docs/b.md';
    s.files.write.mockImplementationOnce(async (path: string, bytes: Uint8Array) => {
      s.session.edit('A3');
      s.disk.set(path, bytes);
    });
    expect(await s.session.saveAs()).toBe(true);
    expect(dec(s.disk.get('/docs/b.md'))).toBe('A2');
    expect(s.doc()).toEqual({ path: '/docs/b.md', text: 'A3', dirty: true });
  });

  it('保存先を選んでいる間に頼んだ保存は、選び終わって書いた後に、新しいファイルへ書く', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('A2');
    s.ctl.gatePick = true;
    const as = s.session.saveAs();
    await tick();
    s.session.edit('A3');
    const save = s.session.save();
    await tick();
    expect(s.files.write).not.toHaveBeenCalled();
    await s.pick('/docs/b.md');
    expect(await as).toBe(true);
    expect(await save).toBe(true);
    expect(s.files.write.mock.calls.map((c) => c[0])).toEqual(['/docs/b.md', '/docs/b.md']);
    expect(dec(s.disk.get('/docs/b.md'))).toBe('A3');
    expect(dec(s.disk.get('/docs/a.md'))).toBe('A');
    expect(s.doc()).toEqual({ path: '/docs/b.md', text: 'A3', dirty: false });
  });

  it('保存の途中で頼んだ saveAs は、保存が終わってから保存先を聞く', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('A2');
    s.holdWrites();
    const save = s.session.save();
    await tick();
    s.ctl.savePath = '/docs/b.md';
    const as = s.session.saveAs();
    await tick();
    expect(s.files.pickSavePath).not.toHaveBeenCalled();
    await s.releaseWrite();
    expect(await save).toBe(true);
    await tick();
    expect(s.files.pickSavePath).toHaveBeenCalledWith('/docs/a.md');
    await s.releaseWrite();
    expect(await as).toBe(true);
    expect(s.doc().path).toBe('/docs/b.md');
  });

  it('saveAs を続けて 2 回頼むと、2 回目は 1 回目の保存先をすすめる', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.ctl.gatePick = true;
    const first = s.session.saveAs();
    const second = s.session.saveAs();
    await tick();
    await s.pick('/docs/b.md');
    expect(await first).toBe(true);
    await s.pick('/docs/c.md');
    expect(await second).toBe(true);
    expect(s.files.pickSavePath.mock.calls.map((c) => c[0])).toEqual(['/docs/a.md', '/docs/b.md']);
    expect(s.doc().path).toBe('/docs/c.md');
    expect(dec(s.disk.get('/docs/a.md'))).toBe('A');
  });

  it('開いている途中で頼んだ saveAs は、開き終わってから、開いた文書のパスをすすめる', async () => {
    const s = setup({ '/docs/a.md': 'A', '/docs/b.md': 'B' });
    await s.session.openPath('/docs/a.md');
    const open = s.session.openPath('/docs/b.md');
    const as = s.session.saveAs();
    await open;
    await as;
    expect(s.files.pickSavePath).toHaveBeenCalledWith('/docs/b.md');
  });
});
