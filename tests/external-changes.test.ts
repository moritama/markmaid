// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createSession } from '../src/core/session';
import { isDirty, type DocumentState } from '../src/core/state';
import type { ExternalChanges } from '../src/ports/external-changes';
import type { FileAccess } from '../src/ports/file-access';
import type { Prompts } from '../src/ports/prompts';

// 指示書 §5.4（外での変更）と §6 T06 の受け入れ条件のうち、セッションの部分を、
// src/ports/ の形の偽物で確かめる。偽物の「印」は、書き込み（外でも自分でも）のたびに増える数。

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array | undefined): string | undefined =>
  b === undefined ? undefined : new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
/** setTimeout を 1 回まわす（偽の非同期処理を進めるため。時間の長さでは判定しない） */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const ticks = async (n = 10): Promise<void> => {
  for (let i = 0; i < n; i++) await tick();
};

type Gate = { path: string; release: () => void };

interface Options {
  /** false なら external を渡さない（T05 と同じ形） */
  external?: boolean;
  /** true なら stamp が、手で進めるまで終わらない */
  gateStamps?: boolean;
  /** true なら read が、手で進めるまで終わらない */
  gateReads?: boolean;
}

function setup(init: Record<string, string> = {}, opts: Options = {}) {
  const disk = new Map<string, Uint8Array>(Object.entries(init).map(([k, v]) => [k, enc(v)]));
  let clock = 0;
  const stamps = new Map<string, number>(Object.keys(init).map((k) => [k, ++clock]));
  /** 外のアプリが書いた（印が変わる） */
  const touch = (path: string, text: string): void => {
    disk.set(path, enc(text));
    stamps.set(path, ++clock);
  };
  /** 外のアプリが消した */
  const remove = (path: string): void => {
    disk.delete(path);
    stamps.delete(path);
  };
  const ctl = {
    reload: false,
    savePath: null as string | null,
    stampError: null as Error | null,
    readError: null as Error | null,
  };
  const stampGates: Gate[] = [];
  const readGates: Gate[] = [];

  const files = {
    pickOpenPath: vi.fn(async (): Promise<string | null> => null),
    pickSavePath: vi.fn(async (_suggestedName: string): Promise<string | null> => ctl.savePath),
    read: vi.fn(async (path: string): Promise<Uint8Array> => {
      if (opts.gateReads) await new Promise<void>((r) => readGates.push({ path, release: r }));
      if (ctl.readError) throw ctl.readError;
      const b = disk.get(path);
      if (b === undefined) throw new Error('ファイルが見つかりません');
      return b;
    }),
    write: vi.fn(async (path: string, bytes: Uint8Array): Promise<void> => {
      disk.set(path, bytes);
      stamps.set(path, ++clock);
    }),
  } satisfies FileAccess;

  const prompts = {
    confirmUnsaved: vi.fn(async (_fileName: string | null): Promise<'save' | 'discard' | 'cancel'> => 'discard'),
    notify: vi.fn(async (_message: string): Promise<void> => {}),
  } satisfies Prompts;

  const external = {
    stamp: vi.fn(async (path: string): Promise<string | null> => {
      if (opts.gateStamps) await new Promise<void>((r) => stampGates.push({ path, release: r }));
      if (ctl.stampError) throw ctl.stampError;
      const s = stamps.get(path);
      return s === undefined ? null : `t${s}`;
    }),
    confirmReload: vi.fn(async (_fileName: string): Promise<boolean> => ctl.reload),
  } satisfies ExternalChanges;

  const onChange = vi.fn((_s: DocumentState): void => {});
  // 変数にしてから渡す（T05 の偽物と同じ作り方。external は任意の項目）
  const deps = opts.external === false ? { files, prompts, onChange } : { files, prompts, onChange, external };
  const session = createSession(deps);
  const lastChange = (): DocumentState | undefined => onChange.mock.calls.at(-1)?.[0];

  /** path のものが待っていれば、それを 1 つ進める。待っていなければ何もしない（false） */
  const releaseFor = async (gates: Gate[], path: string): Promise<boolean> => {
    for (let i = 0; i < 30 && !gates.some((g) => g.path === path); i++) await tick();
    const i = gates.findIndex((g) => g.path === path);
    if (i < 0) return false;
    const [g] = gates.splice(i, 1);
    g?.release();
    await ticks();
    return true;
  };
  /** 待たせているものを、無くなるまですべて進める（後から来たものも） */
  const releaseAll = async (gates: Gate[]): Promise<void> => {
    for (let i = 0; i < 30; i++) {
      await ticks(3);
      const g = gates.shift();
      if (g === undefined) continue;
      g.release();
    }
    await ticks();
  };

  return { disk, touch, remove, ctl, files, prompts, external, onChange, session, lastChange, stampGates, readGates, releaseFor, releaseAll };
}

describe('閲覧中に外で変わる（§5.4・§6 T06 うまくいく場合）', () => {
  it('閲覧モードで未保存の変更が無ければ、確かめずに新しい内容になる', async () => {
    const s = setup({ '/docs/a.md': '古い' });
    await s.session.openPath('/docs/a.md');
    s.touch('/docs/a.md', '新しい');
    await s.session.checkExternalChange();
    expect(s.session.state()).toMatchObject({ path: '/docs/a.md', text: '新しい', mode: 'view' });
    expect(isDirty(s.session.state())).toBe(false);
    expect(s.external.confirmReload).not.toHaveBeenCalled();
    expect(s.prompts.confirmUnsaved).not.toHaveBeenCalled();
    // 画面が新しい内容に差し替えられるように、onChange に届く
    expect(s.lastChange()).toEqual(s.session.state());
  });

  it('変わっていなければ、読み直さない（何度呼んでも）', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.files.read.mockClear();
    await s.session.checkExternalChange();
    await s.session.checkExternalChange();
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.external.confirmReload).not.toHaveBeenCalled();
    expect(s.session.state().text).toBe('A');
  });

  it('続けて 2 回変わっても、そのたびに新しい内容になる', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.touch('/docs/a.md', 'B');
    await s.session.checkExternalChange();
    s.touch('/docs/a.md', 'C');
    await s.session.checkExternalChange();
    expect(s.session.state().text).toBe('C');
    expect(s.external.confirmReload).not.toHaveBeenCalled();
  });

  it('読み直しでも、改行コードと BOM は新しいファイルのものになる（保存すると元の形のまま）', async () => {
    const s = setup({ '/docs/a.md': 'a\nb\n' });
    await s.session.openPath('/docs/a.md');
    s.touch('/docs/a.md', '\uFEFFx\r\ny\r\n');
    await s.session.checkExternalChange();
    expect(s.session.state().text).toBe('x\ny\n');
    s.session.edit('x\ny\nz\n');
    expect(await s.session.save()).toBe(true);
    expect(dec(s.disk.get('/docs/a.md'))).toBe('\uFEFFx\r\ny\r\nz\r\n');
  });

  it('別のファイルを開いた後は、前のファイルの変更を見ない。今のファイルの変更を見る', async () => {
    const s = setup({ '/docs/a.md': 'A', '/docs/b.md': 'B' });
    await s.session.openPath('/docs/a.md');
    await s.session.openPath('/docs/b.md');
    s.touch('/docs/a.md', 'A2');
    s.files.read.mockClear();
    await s.session.checkExternalChange();
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.session.state()).toMatchObject({ path: '/docs/b.md', text: 'B' });
    s.touch('/docs/b.md', 'B2');
    await s.session.checkExternalChange();
    expect(s.session.state()).toMatchObject({ path: '/docs/b.md', text: 'B2' });
  });

  it('新規の文書（まだ保存していない）では、何もしない', async () => {
    const s = setup({});
    await expect(s.session.checkExternalChange()).resolves.toBeUndefined();
    expect(s.external.stamp).not.toHaveBeenCalled();
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.session.state().path).toBeNull();
  });

  it('新規の文書を保存した後は、そのファイルの外での変更を見る（保存の直後は聞かない）', async () => {
    const s = setup({});
    s.ctl.savePath = '/docs/new.md';
    s.session.edit('mine');
    expect(await s.session.save()).toBe(true);
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).not.toHaveBeenCalled();
    expect(s.session.state().text).toBe('mine');
    s.touch('/docs/new.md', 'theirs');
    await s.session.checkExternalChange();
    expect(s.session.state().text).toBe('theirs');
  });
});

describe('編集中・未保存のときは確かめる（§5.4・§6 T06 うまくいかない場合）', () => {
  it('編集モードなら confirmReload にファイル名を渡して聞く。断れば内容が残り、同じ変更ではもう聞かない', async () => {
    const s = setup({ '/docs/sub/a.md': 'A' });
    await s.session.openPath('/docs/sub/a.md');
    s.session.toggleMode();
    s.session.edit('mine');
    s.touch('/docs/sub/a.md', 'B');
    await s.session.checkExternalChange();
    expect(s.external.confirmReload.mock.calls).toEqual([['a.md']]);
    expect(s.session.state()).toMatchObject({ text: 'mine', mode: 'edit' });
    expect(isDirty(s.session.state())).toBe(true);
    await s.session.checkExternalChange();
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    expect(s.session.state().text).toBe('mine');
  });

  it('断った後に、もう一度外で変わったら、また聞く。読み直すと答えれば新しい内容になり、編集モードのまま', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.session.edit('mine');
    s.touch('/docs/a.md', 'B');
    await s.session.checkExternalChange();
    s.touch('/docs/a.md', 'C');
    s.ctl.reload = true;
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).toHaveBeenCalledTimes(2);
    expect(s.session.state()).toMatchObject({ text: 'C', mode: 'edit' });
    expect(isDirty(s.session.state())).toBe(false);
    expect(s.lastChange()).toEqual(s.session.state());
  });

  it('編集モードなら、まだ直していなくても聞く', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.touch('/docs/a.md', 'B');
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    expect(s.session.state().text).toBe('A');
  });

  it('閲覧モードでも、未保存の変更があれば聞く', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('mine');
    s.touch('/docs/a.md', 'B');
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    expect(s.session.state().text).toBe('mine');
  });

  it('Windows のパスでも、confirmReload に渡すのはファイル名だけ', async () => {
    const s = setup({ 'C:\\docs\\メモ.md': 'A' });
    await s.session.openPath('C:\\docs\\メモ.md');
    s.session.toggleMode();
    s.touch('C:\\docs\\メモ.md', 'B');
    await s.session.checkExternalChange();
    expect(s.external.confirmReload.mock.calls).toEqual([['メモ.md']]);
  });

  it('確かめている間に重ねて呼ばれても、二重に聞かない', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.session.edit('mine');
    s.touch('/docs/a.md', 'B');
    let answer = (_v: boolean): void => {};
    s.external.confirmReload.mockImplementation(() => new Promise<boolean>((r) => (answer = r)));
    const first = s.session.checkExternalChange();
    await ticks();
    const second = s.session.checkExternalChange();
    const third = s.session.checkExternalChange();
    await ticks();
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    answer(false);
    await Promise.all([first, second, third]);
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    expect(s.session.state().text).toBe('mine');
  });
});

describe('自分の保存（§5.4・§6 T06 うまくいかない場合）', () => {
  it('自分で保存した直後には聞かない・読み直さない', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.session.edit('A2');
    expect(await s.session.save()).toBe(true);
    s.files.read.mockClear();
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).not.toHaveBeenCalled();
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.session.state().text).toBe('A2');
    // 2 回続けて保存しても同じ
    s.session.edit('A3');
    expect(await s.session.save()).toBe(true);
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).not.toHaveBeenCalled();
  });

  it('自分の保存の後に外で変わったら、それは聞く', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.session.edit('A2');
    await s.session.save();
    s.touch('/docs/a.md', 'B');
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
  });
});

describe('保存の前の確かめ（§5.4「save の前にも同じ確かめ」）', () => {
  it('外で変わっていて、読み直すと答えたら、読み直して保存しない（false）', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.session.edit('mine');
    s.touch('/docs/a.md', 'theirs');
    s.ctl.reload = true;
    expect(await s.session.save()).toBe(false);
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    expect(dec(s.disk.get('/docs/a.md'))).toBe('theirs');
    expect(s.files.write).not.toHaveBeenCalled();
    expect(s.session.state().text).toBe('theirs');
    expect(isDirty(s.session.state())).toBe(false);
  });

  it('断ったら、そのまま上書きする（true）。その後の確かめでは聞かない', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.session.edit('mine');
    s.touch('/docs/a.md', 'theirs');
    expect(await s.session.save()).toBe(true);
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    expect(dec(s.disk.get('/docs/a.md'))).toBe('mine');
    expect(isDirty(s.session.state())).toBe(false);
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
  });

  it('checkExternalChange で断った変更は、保存のときにもう聞かずに上書きする', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.session.edit('mine');
    s.touch('/docs/a.md', 'theirs');
    await s.session.checkExternalChange();
    expect(await s.session.save()).toBe(true);
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    expect(dec(s.disk.get('/docs/a.md'))).toBe('mine');
  });

  it('外で変わっていなければ、聞かずに保存する', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('mine');
    expect(await s.session.save()).toBe(true);
    expect(s.external.confirmReload).not.toHaveBeenCalled();
    expect(dec(s.disk.get('/docs/a.md'))).toBe('mine');
  });

  it('ファイルが無くなっていれば、聞かずに保存して作り直す', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('mine');
    s.remove('/docs/a.md');
    expect(await s.session.save()).toBe(true);
    expect(s.external.confirmReload).not.toHaveBeenCalled();
    expect(dec(s.disk.get('/docs/a.md'))).toBe('mine');
  });

  // テストレビューの指摘 1: 「読み直す」と答えたのに読めなかったとき、黙って上書きすると外の変更が消える。
  // 読み直しを試みて失敗したら保存しない（false）。外の内容も自分の内容も残す。
  it.each([
    ['読めない', 'read'],
    ['UTF-8 でない', 'utf8'],
  ] as const)('読み直すと答えて%sときは、上書きせずに false。知らせて、自分の内容が残る', async (_name, kind) => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.session.edit('mine');
    s.touch('/docs/a.md', 'theirs');
    if (kind === 'read') s.ctl.readError = new Error('読めません');
    else s.disk.set('/docs/a.md', new Uint8Array([0x82, 0xa0, 0x82, 0xa2])); // Shift_JIS の「あい」
    const before = s.disk.get('/docs/a.md');
    s.ctl.reload = true;
    expect(await s.session.save()).toBe(false);
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    expect(s.files.write).not.toHaveBeenCalled();
    expect(s.disk.get('/docs/a.md')).toBe(before);
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(s.session.state()).toMatchObject({ path: '/docs/a.md', text: 'mine', mode: 'edit' });
    expect(isDirty(s.session.state())).toBe(true);
  });

  it('読み直しに失敗した後にもう一度保存すると、黙って上書きせずにまた聞く。断れば上書きする', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.toggleMode();
    s.session.edit('mine');
    s.touch('/docs/a.md', 'theirs');
    s.ctl.readError = new Error('読めません');
    s.ctl.reload = true;
    expect(await s.session.save()).toBe(false);
    expect(s.files.write).not.toHaveBeenCalled();
    s.ctl.readError = null;
    s.ctl.reload = false;
    expect(await s.session.save()).toBe(true);
    expect(s.external.confirmReload).toHaveBeenCalledTimes(2);
    expect(dec(s.disk.get('/docs/a.md'))).toBe('mine');
  });

  it('checkExternalChange で読み直しに失敗した変更でも、保存のときは黙って上書きせずに聞く', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.touch('/docs/a.md', 'theirs');
    s.ctl.readError = new Error('読めません');
    await s.session.checkExternalChange(); // 閲覧モードなので黙って読み直そうとして、失敗する
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    s.ctl.readError = null;
    s.session.edit('mine');
    expect(await s.session.save()).toBe(true); // 断る（ctl.reload は false）
    expect(s.external.confirmReload).toHaveBeenCalledTimes(1);
    expect(dec(s.disk.get('/docs/a.md'))).toBe('mine');
  });
});

describe('ファイルが無くなったとき（§5.4）', () => {
  it('印が null なら何もしない。内容と未保存の印が残り、知らせない', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.session.edit('mine');
    s.remove('/docs/a.md');
    await s.session.checkExternalChange();
    expect(s.external.confirmReload).not.toHaveBeenCalled();
    expect(s.prompts.notify).not.toHaveBeenCalled();
    expect(s.session.state()).toMatchObject({ path: '/docs/a.md', text: 'mine' });
    expect(isDirty(s.session.state())).toBe(true);
  });

  it('閲覧モードで未保存の変更が無くても、内容は空にならない', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.remove('/docs/a.md');
    await s.session.checkExternalChange();
    expect(s.session.state()).toMatchObject({ path: '/docs/a.md', text: 'A' });
    expect(s.prompts.notify).not.toHaveBeenCalled();
  });
});

describe('失敗しても内容を失わない（AGENTS.md「失敗したら利用者に知らせ、今の内容を残す」）', () => {
  it('印を取れない（stamp が失敗）ときは、checkExternalChange が失敗せず、内容が残る', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.ctl.stampError = new Error('stat できません');
    await expect(s.session.checkExternalChange()).resolves.toBeUndefined();
    expect(s.session.state().text).toBe('A');
    expect(s.external.confirmReload).not.toHaveBeenCalled();
  });

  it('印を取れなくても、開く・保存はできる（T05 と同じ）', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    s.ctl.stampError = new Error('stat できません');
    await s.session.openPath('/docs/a.md');
    expect(s.session.state()).toMatchObject({ path: '/docs/a.md', text: 'A' });
    s.session.edit('mine');
    expect(await s.session.save()).toBe(true);
    expect(dec(s.disk.get('/docs/a.md'))).toBe('mine');
  });

  it('読み直しで読めなければ、知らせて今の内容を残す。同じ変更では何度も知らせない', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.touch('/docs/a.md', 'B');
    s.ctl.readError = new Error('読めません');
    await expect(s.session.checkExternalChange()).resolves.toBeUndefined();
    expect(s.session.state()).toMatchObject({ path: '/docs/a.md', text: 'A' });
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    await s.session.checkExternalChange();
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
  });

  it('読み直したものが UTF-8 でなければ、知らせて今の内容を残す', async () => {
    const s = setup({ '/docs/a.md': 'A' });
    await s.session.openPath('/docs/a.md');
    s.touch('/docs/a.md', 'x');
    s.disk.set('/docs/a.md', new Uint8Array([0x82, 0xa0, 0x82, 0xa2])); // Shift_JIS の「あい」
    await s.session.checkExternalChange();
    expect(s.session.state().text).toBe('A');
    expect(s.prompts.notify).toHaveBeenCalledTimes(1);
    expect(s.prompts.notify.mock.calls[0]?.[0]).toContain('UTF-8');
  });
});

describe('external が無ければ T05 と同じ（§6 T06 注意）', () => {
  it('checkExternalChange は何もせずに終わり、開く・保存は今までどおり', async () => {
    const s = setup({ '/docs/a.md': 'A' }, { external: false });
    await s.session.openPath('/docs/a.md');
    s.touch('/docs/a.md', 'B');
    s.files.read.mockClear();
    await expect(s.session.checkExternalChange()).resolves.toBeUndefined();
    expect(s.files.read).not.toHaveBeenCalled();
    expect(s.session.state().text).toBe('A');
    s.session.edit('mine');
    expect(await s.session.save()).toBe(true);
    expect(dec(s.disk.get('/docs/a.md'))).toBe('mine');
    expect(s.external.stamp).not.toHaveBeenCalled();
  });
});

describe('終わる順番（AGENTS.md「古い結果が新しい結果を上書きしない」）', () => {
  it.each([
    ['確かめが先に終わる', true],
    ['開くのが先に進む', false],
  ])('確かめの途中で別のファイルを開いても、最後は開いたファイルになる（%s）', async (_name, stampFirst) => {
    const s = setup({ '/docs/a.md': 'A', '/docs/b.md': 'B' }, { gateStamps: true });
    const opening = s.session.openPath('/docs/a.md');
    await s.releaseAll(s.stampGates);
    await opening;
    s.touch('/docs/a.md', 'A2');
    const checking = s.session.checkExternalChange();
    await ticks();
    const openingB = s.session.openPath('/docs/b.md');
    if (stampFirst) {
      // 確かめの印（a.md）を先に返す
      expect(await s.releaseFor(s.stampGates, '/docs/a.md')).toBe(true);
    } else {
      // 開く方の印（b.md）が待っていれば先に返す（1 つずつ順に行う実装では、まだ待っていない）
      await s.releaseFor(s.stampGates, '/docs/b.md');
    }
    await s.releaseAll(s.stampGates);
    await Promise.all([checking, openingB]);
    expect(s.session.state()).toMatchObject({ path: '/docs/b.md', text: 'B' });
    expect(isDirty(s.session.state())).toBe(false);
  });

  it('印を調べている間に編集が始まったら、黙って読み直さない（聞いて、断れば内容が残る）', async () => {
    const s = setup({ '/docs/a.md': 'A' }, { gateStamps: true });
    const opening = s.session.openPath('/docs/a.md');
    await s.releaseAll(s.stampGates);
    await opening;
    s.touch('/docs/a.md', 'B');
    const checking = s.session.checkExternalChange();
    await ticks();
    s.session.edit('mine');
    await s.releaseAll(s.stampGates);
    await checking;
    expect(s.session.state().text).toBe('mine');
    expect(isDirty(s.session.state())).toBe(true);
  });

  it('読み直しの読み込みの間に編集が始まったら、黙って上書きしない（聞いて、断れば内容が残る）', async () => {
    const s = setup({ '/docs/a.md': 'A' }, { gateReads: true });
    const opening = s.session.openPath('/docs/a.md');
    await s.releaseAll(s.readGates);
    await opening;
    s.touch('/docs/a.md', 'B');
    const checking = s.session.checkExternalChange();
    for (let i = 0; i < 30 && s.readGates.length === 0; i++) await tick();
    expect(s.readGates).toHaveLength(1);
    s.session.toggleMode();
    s.session.edit('mine');
    await s.releaseAll(s.readGates);
    await checking;
    expect(s.session.state()).toMatchObject({ text: 'mine', mode: 'edit' });
    expect(isDirty(s.session.state())).toBe(true);
  });

  it('読み直しの読み込みの間に編集が始まり、読み直すと答えたら、新しい内容になる', async () => {
    const s = setup({ '/docs/a.md': 'A' }, { gateReads: true });
    const opening = s.session.openPath('/docs/a.md');
    await s.releaseAll(s.readGates);
    await opening;
    s.ctl.reload = true;
    s.touch('/docs/a.md', 'B');
    const checking = s.session.checkExternalChange();
    for (let i = 0; i < 30 && s.readGates.length === 0; i++) await tick();
    s.session.toggleMode();
    s.session.edit('mine');
    await s.releaseAll(s.readGates);
    await checking;
    // 聞かれずに 'B' になるのは不可（内容を黙って失う）。聞かれて「読み直す」なら 'B'
    if (s.external.confirmReload.mock.calls.length === 0) {
      expect(s.session.state().text).toBe('mine');
    } else {
      expect(s.session.state().text).toBe('B');
    }
  });
});
