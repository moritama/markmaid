import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mode } from '../src/core/state';
import { createWorkspace, type CreateEditor, type EditorHandle } from '../src/ui/workspace';

// 指示書 §3.4 の showTab・forgetTab と、§6 T02 の受け入れ条件（切り替えると内容・モード・スクロールの位置が
// そのタブのものになる／切り替えの直後に、前のタブの再描画が後から出ない／エディタを読み込めなければ…）を、
// 偽のエディタと偽のプレビューで確かめる。時間は偽のタイマーで進める。
// 本物の CodeMirror での取り消しの履歴は tests/editor-tabs.test.ts。

const RENDER_DELAY_MS = 400; // §3.4「前のタブの、待っている再描画（400 ms）」

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
const deferred = <T>(): Deferred<T> => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

/** 偽のエディタ。text は今エディタに出ている文字。type() は利用者の入力（エディタが onChange を呼ぶ） */
interface FakeEditor {
  text: string;
  shows: [number, string][];
  forgets: number[];
  focusCount: number;
  type(text: string): void;
}

interface Options {
  /** false なら、show・forget の無い v0.2.0 の形のエディタ */
  tabAware?: boolean;
  /** 呼ばれるたびに、エディタの作り方を返す（失敗させる・待たせる） */
  loadEditor?: (create: CreateEditor) => Promise<CreateEditor>;
  scroller?: boolean;
}

let panes: HTMLElement[] = [];

const setup = (opts: Options = {}) => {
  const pane = document.createElement('section');
  document.body.append(pane);
  panes.push(pane);
  const editors: FakeEditor[] = [];
  const create: CreateEditor = (_parent, text, onChange): EditorHandle => {
    const e: FakeEditor = {
      text,
      shows: [],
      forgets: [],
      focusCount: 0,
      type: (t) => {
        e.text = t;
        onChange(t);
      },
    };
    editors.push(e);
    const handle: EditorHandle = {
      setText: (t) => {
        e.text = t;
      },
      focus: () => {
        e.focusCount += 1;
      },
    };
    if (opts.tabAware !== false) {
      // 切り替えでは onChange を呼ばない（§3.4）
      handle.show = (id: number, t: string): void => {
        e.text = t;
        e.shows.push([id, t]);
      };
      handle.forget = (id: number): void => {
        e.forgets.push(id);
      };
    }
    return handle;
  };
  const loadEditor = vi.fn(async (): Promise<CreateEditor> => (opts.loadEditor ? opts.loadEditor(create) : create));
  const update = vi.fn(async (_source: string): Promise<void> => {});
  const onEdit = vi.fn((_text: string): void => {});
  const scroller = opts.scroller ? document.createElement('div') : undefined;
  const ws = createWorkspace(pane, scroller ? { preview: { update }, loadEditor, onEdit, scroller } : { preview: { update }, loadEditor, onEdit });
  const only = (): FakeEditor => {
    expect(editors).toHaveLength(1);
    return editors[0]!;
  };
  return { pane, editors, only, loadEditor, update, onEdit, ws, scroller: scroller ?? document.createElement('div') };
};

/**
 * エディタの読み込み（loadEditor）が呼ばれるまで、待っている処理を流す。
 * 編集モードの showTab は、プレビューを描いた後か前にエディタの読み込みを始める。始まらなければ失敗にする
 */
const loadStarted = async (loadEditor: { mock: { calls: unknown[] } }): Promise<void> => {
  for (let i = 0; i < 50 && loadEditor.mock.calls.length === 0; i += 1) await Promise.resolve();
  expect(loadEditor.mock.calls.length).toBeGreaterThan(0);
};

/** 描いた内容（呼ばれた順） */
const renders = (update: { mock: { calls: [string][] } }): string[] => update.mock.calls.map((c) => c[0]);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  for (const p of panes) p.remove();
  panes = [];
});

describe('showTab: 内容とモード（§3.4「別のタブの内容とモードを画面に出す」）', () => {
  it('閲覧モードのタブは、プレビューにその内容を描き、エディタを読み込まない', async () => {
    const { ws, update, loadEditor, pane } = setup();
    await ws.showTab(1, '# a', 'view');
    await ws.showTab(2, '# b', 'view');
    expect(renders(update)).toEqual(['# a', '# b']);
    expect(loadEditor).not.toHaveBeenCalled();
    expect(pane.hidden).toBe(true);
  });

  it('編集モードのタブはエディタを出し、閲覧モードのタブに移るとエディタを隠す。エディタは 1 回だけ読み込む', async () => {
    const { ws, update, loadEditor, pane, only } = setup();
    await ws.showTab(1, 'a', 'edit');
    expect(pane.hidden).toBe(false);
    expect(only().text).toBe('a');
    await ws.showTab(2, 'b', 'view');
    expect(pane.hidden).toBe(true);
    await ws.showTab(1, 'a', 'edit');
    expect(pane.hidden).toBe(false);
    expect(only().text).toBe('a');
    expect(loadEditor).toHaveBeenCalledTimes(1);
    expect(renders(update)).toEqual(['a', 'b', 'a']);
  });

  it('読み込んだエディタには、show(id, text) で、どのタブの何を出すかを渡す', async () => {
    const { ws, only } = setup();
    await ws.showTab(1, 'a', 'edit');
    await ws.showTab(2, 'b', 'view');
    await ws.showTab(3, 'c', 'edit');
    const e = only();
    expect(e.text).toBe('c');
    // 閲覧モードのタブに移ったときも、隠れたエディタの中身はそのタブのものにそろえてよい。最後は 3 の c
    expect(e.shows.at(-1)).toEqual([3, 'c']);
    expect(e.shows).toContainEqual([3, 'c']);
  });

  it('show の無いエディタ（v0.2.0 の形）でも、切り替えると中身がそのタブの文字になる', async () => {
    const { ws, only } = setup({ tabAware: false });
    await ws.showTab(1, 'a', 'edit');
    await ws.showTab(2, 'b', 'edit');
    expect(only().text).toBe('b');
    await ws.showTab(1, 'a!', 'edit');
    expect(only().text).toBe('a!');
  });

  it('切り替えでは onEdit を呼ばない（利用者の編集だけを伝える）', async () => {
    const { ws, onEdit, only } = setup();
    await ws.showTab(1, 'a', 'edit');
    only().type('a!');
    await ws.showTab(2, 'b', 'edit');
    await ws.showTab(1, 'a!', 'edit');
    await ws.showTab(2, 'b', 'view');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(onEdit.mock.calls).toEqual([['a!']]);
  });

  it('切り替えた後の編集は、新しいタブの内容として 400 ms 後に描く', async () => {
    const { ws, update, onEdit, only } = setup();
    await ws.showTab(1, 'a', 'edit');
    await ws.showTab(2, 'b', 'edit');
    only().type('b!');
    expect(onEdit.mock.calls).toEqual([['b!']]);
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS - 1);
    expect(renders(update)).toEqual(['a', 'b']);
    await vi.advanceTimersByTimeAsync(1);
    expect(renders(update)).toEqual(['a', 'b', 'b!']);
  });

  it('切り替えた後に setMode で閲覧モードにしても、出ているのは新しいタブの内容', async () => {
    const { ws, update, only, pane } = setup();
    await ws.showTab(1, 'a', 'edit');
    only().type('a!');
    await ws.showTab(2, 'b', 'edit');
    await ws.setMode('view');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 2);
    expect(pane.hidden).toBe(true);
    expect(renders(update).at(-1)).toBe('b');
    expect(renders(update)).not.toContain('a!');
  });
});

describe('前のタブの再描画が後から出ない（§3.4「前のタブの、待っている再描画（400 ms）は取り消す」）', () => {
  it('編集の直後（400 ms より前）に切り替えると、前のタブの内容は描かれない', async () => {
    const { ws, update, only } = setup();
    await ws.showTab(1, 'a', 'edit');
    only().type('a!');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS - 1);
    await ws.showTab(2, 'b', 'view');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(renders(update)).toEqual(['a', 'b']);
  });

  it('閲覧モードのタブへ移っても、編集モードのタブへ移っても同じ', async () => {
    const { ws, update, only } = setup();
    await ws.showTab(1, 'a', 'edit');
    only().type('a!');
    await ws.showTab(2, 'b', 'edit');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(renders(update)).toEqual(['a', 'b']);
  });

  it('順番が逆（400 ms が過ぎて描いてから切り替え）なら、前のタブの内容を描いた後に新しいタブを描く', async () => {
    const { ws, update, only } = setup();
    await ws.showTab(1, 'a', 'edit');
    only().type('a!');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    await ws.showTab(2, 'b', 'view');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(renders(update)).toEqual(['a', 'a!', 'b']);
  });
});

describe('スクロールの位置（§3.4「scroller があれば、スクロールの位置をタブごとに覚え、戻ったときに戻す。初めて見るタブは先頭」）', () => {
  it('タブごとに覚えて戻す。初めて見るタブは 0', async () => {
    const { ws, scroller } = setup({ scroller: true });
    await ws.showTab(1, 'a', 'view');
    expect(scroller.scrollTop).toBe(0);
    scroller.scrollTop = 120;
    await ws.showTab(2, 'b', 'view');
    expect(scroller.scrollTop).toBe(0);
    scroller.scrollTop = 30;
    await ws.showTab(3, 'c', 'edit');
    expect(scroller.scrollTop).toBe(0);
    await ws.showTab(1, 'a', 'view');
    expect(scroller.scrollTop).toBe(120);
    await ws.showTab(2, 'b', 'view');
    expect(scroller.scrollTop).toBe(30);
    // 戻った後に動かした位置も、次に戻ったときに使う
    scroller.scrollTop = 45;
    await ws.showTab(1, 'a', 'view');
    await ws.showTab(2, 'b', 'view');
    expect(scroller.scrollTop).toBe(45);
  });

  it('描き終わる順番が入れ替わっても、最後に見せたタブの位置になる', async () => {
    const { ws, scroller, update } = setup({ scroller: true });
    await ws.showTab(1, 'a', 'view');
    scroller.scrollTop = 120;
    await ws.showTab(2, 'b', 'view');
    scroller.scrollTop = 30;
    // タブ 1 の描画が終わらないうちに、タブ 2 へ戻る
    const slow = deferred<void>();
    update.mockImplementationOnce(() => slow.promise);
    const first = ws.showTab(1, 'a', 'view');
    const second = ws.showTab(2, 'b', 'view');
    await second;
    expect(scroller.scrollTop).toBe(30);
    slow.resolve();
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(scroller.scrollTop).toBe(30);
    // 描き終わる前に離れたタブ 1 の位置は、覚えていたもの（120）のまま。タブ 2 の位置で上書きしない
    await ws.showTab(1, 'a', 'view');
    expect(scroller.scrollTop).toBe(120);
    await ws.showTab(2, 'b', 'view');
    expect(scroller.scrollTop).toBe(30);
  });

  it('scroller が無ければ、スクロールの位置に触れずに切り替える', async () => {
    const { ws, update } = setup();
    await ws.showTab(1, 'a', 'view');
    await ws.showTab(2, 'b', 'view');
    expect(renders(update)).toEqual(['a', 'b']);
  });
});

describe('forgetTab（§3.4「閉じたタブの履歴とスクロールの位置を捨てる」）', () => {
  it('エディタを読み込んでいれば forget(id) を呼ぶ。覚えていたスクロールの位置も捨てる', async () => {
    const { ws, only, scroller } = setup({ scroller: true });
    await ws.showTab(1, 'a', 'edit');
    scroller.scrollTop = 80;
    await ws.showTab(2, 'b', 'edit');
    ws.forgetTab(1);
    expect(only().forgets).toEqual([1]);
    await ws.showTab(1, 'a', 'view');
    expect(scroller.scrollTop).toBe(0);
  });

  it('エディタを読み込む前でも呼べて、エディタを読み込まない。forget の無いエディタでも呼べる', async () => {
    const a = setup();
    await a.ws.showTab(1, 'a', 'view');
    await a.ws.showTab(2, 'b', 'view');
    expect(() => a.ws.forgetTab(1)).not.toThrow();
    expect(a.loadEditor).not.toHaveBeenCalled();

    const b = setup({ tabAware: false });
    await b.ws.showTab(1, 'a', 'edit');
    await b.ws.showTab(2, 'b', 'edit');
    expect(() => b.ws.forgetTab(1)).not.toThrow();
  });
});

describe('エディタの読み込みを待つ間の切り替え（終わる順番）', () => {
  it('編集モードのタブでエディタを待つ間に閲覧モードのタブへ移ると、読み込み後もエディタを出さず、中身は新しいタブのもの', async () => {
    const gate = deferred<void>();
    const { ws, pane, editors, loadEditor } = setup({
      loadEditor: async (create) => {
        await gate.promise;
        return create;
      },
    });
    const first = ws.showTab(1, 'a', 'edit');
    // エディタの読み込みが始まってから（待っている間に）移る
    await loadStarted(loadEditor);
    await ws.showTab(2, 'b', 'view');
    gate.resolve();
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(pane.hidden).toBe(true);
    // 読み込まなくてもよい（H12）。読み込んだなら、見ているタブ 2 の文字で、フォーカスしない
    expect(editors.length).toBeLessThanOrEqual(1);
    for (const e of editors) {
      expect(e.text).toBe('b');
      expect(e.focusCount).toBe(0);
    }
    // 後でタブ 2 を編集モードにすると、タブ 2 の文字が出る
    await ws.showTab(2, 'b', 'edit');
    expect(pane.hidden).toBe(false);
    expect(editors).toHaveLength(1);
    expect(editors[0]!.text).toBe('b');
  });

  it('待つ間に、別の編集モードのタブへ移ると、そのタブの中身でエディタを出す', async () => {
    const gate = deferred<void>();
    const { ws, pane, editors, loadEditor } = setup({
      loadEditor: async (create) => {
        await gate.promise;
        return create;
      },
    });
    const first = ws.showTab(1, 'a', 'edit');
    // エディタの読み込みが始まってから（待っている間に）移る
    await loadStarted(loadEditor);
    const second = ws.showTab(2, 'b', 'edit');
    gate.resolve();
    await Promise.all([first, second]);
    expect(pane.hidden).toBe(false);
    expect(editors).toHaveLength(1);
    expect(editors[0]!.text).toBe('b');
    // エディタに最後に知らせたタブは 2（show があれば）
    if (editors[0]!.shows.length > 0) expect(editors[0]!.shows.at(-1)).toEqual([2, 'b']);
    expect(loadEditor).toHaveBeenCalledTimes(1);
  });

  it('閲覧モードのタブで setMode("edit") を待つ間に、閲覧モードの別のタブへ移ると、エディタを出さない', async () => {
    const gate = deferred<void>();
    const { ws, pane, editors } = setup({
      loadEditor: async (create) => {
        await gate.promise;
        return create;
      },
    });
    await ws.showTab(1, 'a', 'view');
    const toggling = ws.setMode('edit');
    await ws.showTab(2, 'b', 'view');
    gate.resolve();
    await toggling;
    expect(pane.hidden).toBe(true);
    for (const e of editors) expect(e.text).toBe('b');
    await ws.setMode('edit');
    expect(pane.hidden).toBe(false);
    expect(editors).toHaveLength(1);
    expect(editors[0]!.text).toBe('b');
  });
});

describe('エディタを読み込めないとき（§3.6「今までどおり閲覧モードに戻して知らせる」の、画面側の分）', () => {
  it('編集モードのタブを出すときに読み込めなければ、showTab は失敗し、エディタを出さない。プレビューはそのタブの内容', async () => {
    let fail = true;
    const { ws, pane, update, loadEditor } = setup({
      loadEditor: async (create) => {
        if (fail) throw new Error('読み込めない');
        return create;
      },
    });
    await ws.showTab(1, 'a', 'view');
    await expect(ws.showTab(2, 'b', 'edit')).rejects.toThrow();
    expect(pane.hidden).toBe(true);
    expect(renders(update)).toEqual(['a', 'b']);
    // 次に試せば、もう一度読み込む
    fail = false;
    await ws.showTab(2, 'b', 'edit');
    expect(pane.hidden).toBe(false);
    expect(loadEditor).toHaveBeenCalledTimes(2);
  });

  it('setMode("edit") で読み込めなくても、その後の切り替えは使える', async () => {
    const { ws, pane, update } = setup({
      loadEditor: async () => {
        throw new Error('読み込めない');
      },
    });
    await ws.showTab(1, 'a', 'view');
    await expect(ws.setMode('edit')).rejects.toThrow();
    await ws.setMode('view');
    await ws.showTab(2, 'b', 'view');
    expect(pane.hidden).toBe(true);
    expect(renders(update)).toEqual(['a', 'b']);
  });
});

describe('件数（0・1・2 以上）', () => {
  it('タブを 1 つだけ出し直しても、内容とモードはそのタブのもの', async () => {
    const { ws, update, pane } = setup();
    const modes: Mode[] = ['view', 'edit', 'view'];
    for (const m of modes) await ws.showTab(1, 'a', m);
    expect(pane.hidden).toBe(true);
    expect(renders(update).every((s) => s === 'a')).toBe(true);
  });
});
