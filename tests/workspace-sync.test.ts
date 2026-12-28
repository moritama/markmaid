import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Preview } from '../src/ui/preview';
import { createWorkspace, type CreateEditor, type EditorHandle } from '../src/ui/workspace';

// 指示書 §4.4（src/ui/workspace.ts のつなぎ）と §6 T03 の受け入れ条件を、偽のエディタと偽のプレビューで確かめる。
// jsdom には大きさが無いので、scrollTop・scrollHeight・clientHeight・getBoundingClientRect を持つ偽の要素で書く。
// 時間は偽のタイマーで進める（requestAnimationFrame と performance.now も偽のタイマーが進める）。
// setMode・showTab の Promise が、続くフレームの合わせ直しを待つかどうかは決めない。だから、先に時間を進めてから待つ（done）。
// 期待値の計算は、T03 の設計メモの「テスト一覧」の下の式のとおり。

const TOTAL = 200; // 元の文書の行数
/** 編集モードに切り替えた・タブを出した後、数フレームの合わせ直しが終わるまで待つ時間（設計メモ「仕様の解釈」） */
const SETTLE_MS = 500;
/** 動かしてから、利用者の操作とみなされるまでの時間（§4.3 の 150 ms より長く） */
const QUIET_MS = 300;
/** 編集してから描き直すまで（§4.4） */
const RENDER_DELAY_MS = 400;

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
const deferred = <T>(): Deferred<T> => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

/** 中身の高さ（関数）と見える高さを持つ、スクロールする要素。scrollTop はブラウザと同じく 0〜max に切り詰める */
function box(height: () => number, view: number): HTMLElement {
  const el = document.createElement('div');
  let top = 0;
  const max = (): number => Math.max(0, height() - view);
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => view });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => Math.max(height(), view) });
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => Math.min(top, max()),
    set: (v: number) => {
      top = Math.min(Math.max(0, v), max());
    },
  });
  document.body.append(el);
  return el;
}

const scroll = (el: HTMLElement, top: number): void => {
  el.scrollTop = top;
  el.dispatchEvent(new Event('scroll'));
};
const wait = (ms: number): Promise<void> => vi.advanceTimersByTimeAsync(ms).then(() => undefined);
/** 時間を SETTLE_MS 進めてから、p の終わりを待つ */
const done = async (p: Promise<void>): Promise<void> => {
  await wait(SETTLE_MS);
  await p;
};

interface Options {
  /** 連動に要る項目の無いエディタ（scroller・lineAt・topOf・revealCursor が無い） */
  plainEditor?: boolean;
  /** lines の無いプレビュー */
  plainPreview?: boolean;
  /** deps.scroller を渡さない */
  noScroller?: boolean;
  /** エディタの読み込みを待たせる */
  load?: () => Promise<void>;
  /** プレビューの update の終わりを、テストが決める */
  update?: (text: string) => Promise<void>;
}

/**
 * 偽のエディタとプレビュー。
 * - 表示画面: 見える高さ 500 px、画面の上端はページの 60 px の所。10 行ごとのまとまりが 20 個（0, 10, …, 190 行目）。
 *   1 行の高さは、編集画面が隠れている（広い）とき layout.wide px、出ている（狭い）とき layout.narrow px。
 *   中身の高さは 200 行 × 1 行の高さ。
 * - 編集画面: 1 行 20 px、200 行で 4000 px、見える高さ 500 px（max 3500、最後の 1 画面は 3000〜3500）
 */
function setup(opts: Options = {}) {
  const pane = document.createElement('section');
  document.body.append(pane);
  const layout = { wide: 30, narrow: 40 };
  const px = (): number => (pane.hidden ? layout.wide : layout.narrow);

  const v = box(() => TOTAL * px(), 500);
  v.getBoundingClientRect = () => new DOMRect(0, 60, 300, 500);
  const content = document.createElement('main');
  v.append(content);
  const blocks = Array.from({ length: 20 }, (_, i) => {
    const element = document.createElement('p');
    element.getBoundingClientRect = () => new DOMRect(0, 60 + i * 10 * px() - v.scrollTop, 300, 10);
    content.append(element);
    return { line: i * 10, element: element as Element };
  });

  const e = box(() => TOTAL * 20, 500);
  /** revealCursor が呼ばれたときの、編集画面の scrollTop */
  const revealedAt: number[] = [];
  /** revealCursor が呼ばれたときの、表示画面の scrollTop */
  const revealedView: number[] = [];
  const handle = {
    setText: (_t: string): void => {},
    focus: (): void => {},
    show: (_id: number, _t: string): void => {},
    ...(opts.plainEditor
      ? {}
      : {
          scroller: e,
          lineAt: (t: number): number => t / 20,
          topOf: (l: number): number => l * 20,
          revealCursor: (): void => {
            revealedAt.push(e.scrollTop);
            revealedView.push(v.scrollTop);
          },
        }),
  };
  let typed: ((t: string) => void) | null = null;
  const create: CreateEditor = (_parent, _text, onChange) => {
    typed = onChange;
    return handle as EditorHandle;
  };

  const update = vi.fn(opts.update ?? (async (_t: string): Promise<void> => {}));
  const preview: Preview = opts.plainPreview ? { update } : { update, lines: () => ({ total: TOTAL, blocks }) };

  const ws = createWorkspace(pane, {
    preview,
    loadEditor: async () => {
      await opts.load?.();
      return create;
    },
    onEdit: () => {},
    ...(opts.noScroller ? {} : { scroller: v }),
  });
  return {
    ws,
    v,
    e,
    pane,
    layout,
    revealedAt,
    revealedView,
    update,
    /** 利用者がエディタに打った */
    type: (t: string): void => {
      if (typed === null) throw new Error('エディタがまだ無い');
      typed(t);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('閲覧と編集の切り替え（§4.4、H8、T03 うまくいく場合）', () => {
  it('閲覧で読んでいた行から編集が始まる。行は、編集画面を出す前の表示画面で求め、出した後の幅で両方を合わせる', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'view'));
    scroll(s.v, 2250); // 広い表示で 75 行目
    await done(s.ws.setMode('edit'));
    expect(s.pane.hidden).toBe(false);
    expect(s.e.scrollTop).toBeCloseTo(1500, 3); // 75 × 20
    expect(s.v.scrollTop).toBeCloseTo(3000, 3); // 75 × 40（狭い表示）
  });

  it('合わせた後に revealCursor を呼ぶ', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'view'));
    scroll(s.v, 2250);
    await done(s.ws.setMode('edit'));
    expect(s.revealedAt.length).toBeGreaterThan(0);
    for (const at of s.revealedAt) expect(at).toBeCloseTo(1500, 3);
  });

  it('編集画面を出した後のフレームで表示画面の高さが変わっても、続くフレームで合わせ直し、その後に revealCursor を呼ぶ', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'view'));
    scroll(s.v, 2250); // 広い表示で 75 行目
    const switching = s.ws.setMode('edit');
    await wait(0); // エディタの読み込みが終わり、編集画面が出て、最初に合わせる
    vi.advanceTimersToNextFrame(); // 1 フレーム目
    await wait(0);
    // 1 フレーム目の後に、表示画面の 1 行の高さが変わった（図が新しい幅で描き直された）
    s.layout.narrow = 50;
    await done(switching);
    expect(s.v.scrollTop).toBeCloseTo(3750, 3); // 75 × 50
    expect(s.e.scrollTop).toBeCloseTo(1500, 3);
    expect(s.revealedAt.length).toBeGreaterThan(0);
    // revealCursor は、合わせ直しが終わった後に呼ぶ
    expect(s.revealedView.at(-1)).toBeCloseTo(3750, 3);
    expect(s.revealedAt.at(-1)).toBeCloseTo(1500, 3);
  });

  it('編集モードでは両方向に連動する', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'view'));
    await done(s.ws.setMode('edit'));
    scroll(s.e, 2000); // 100 行目
    expect(s.v.scrollTop).toBeCloseTo(4000, 3);
    await wait(QUIET_MS);
    scroll(s.v, 1000); // 25 行目
    expect(s.e.scrollTop).toBeCloseTo(500, 3);
  });

  it('閲覧に戻すと、表示画面の行を、編集画面を隠した後の幅で合わせ直す', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'view'));
    await done(s.ws.setMode('edit'));
    scroll(s.v, 1000); // 狭い表示で 25 行目
    await done(s.ws.setMode('view'));
    expect(s.pane.hidden).toBe(true);
    expect(s.v.scrollTop).toBeCloseTo(750, 3); // 25 × 30（広い表示）
  });

  it('閲覧 → 編集 → 閲覧 で、同じ所に戻る', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'view'));
    scroll(s.v, 3000); // 100 行目
    await done(s.ws.setMode('edit'));
    expect(s.v.scrollTop).toBeCloseTo(4000, 3);
    await done(s.ws.setMode('view'));
    expect(s.v.scrollTop).toBeCloseTo(3000, 3);
  });

  it('閲覧に戻した後は連動しない（表示画面を動かしても、編集画面は動かない。逆も）', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'view'));
    await done(s.ws.setMode('edit'));
    scroll(s.e, 500);
    await wait(QUIET_MS);
    await done(s.ws.setMode('view'));
    scroll(s.v, 3000);
    await wait(QUIET_MS);
    expect(s.e.scrollTop).toBeCloseTo(500, 3);
    scroll(s.e, 2500);
    await wait(QUIET_MS);
    expect(s.v.scrollTop).toBe(3000);
  });
});

describe('エディタの読み込みを待つ間（§4.4、T03 うまくいかない場合）', () => {
  it('待つ間に表示画面を動かしたら、動かした後の所から始まる', async () => {
    const ready = deferred<void>();
    const s = setup({ load: () => ready.promise });
    await done(s.ws.showTab(1, 'a', 'view'));
    scroll(s.v, 1500); // 50 行目
    const switching = s.ws.setMode('edit');
    await wait(50);
    scroll(s.v, 2400); // 80 行目
    ready.resolve();
    await done(switching);
    expect(s.e.scrollTop).toBeCloseTo(1600, 3); // 80 × 20
    expect(s.v.scrollTop).toBeCloseTo(3200, 3); // 80 × 40
  });

  it('待つ間に閲覧へ戻したら、合わせない（編集画面は先頭、表示画面はそのまま、revealCursor も呼ばない）', async () => {
    const ready = deferred<void>();
    const s = setup({ load: () => ready.promise });
    await done(s.ws.showTab(1, 'a', 'view'));
    scroll(s.v, 1500);
    const switching = s.ws.setMode('edit');
    await wait(50);
    await done(s.ws.setMode('view'));
    ready.resolve();
    await done(switching);
    expect([s.pane.hidden, s.e.scrollTop, s.v.scrollTop, s.revealedAt.length]).toEqual([true, 0, 1500, 0]);
    // その後も連動しない
    scroll(s.v, 3000);
    await wait(QUIET_MS);
    expect(s.e.scrollTop).toBe(0);
  });

  it('待つ間に閲覧モードの別のタブへ移ったら、合わせない', async () => {
    const ready = deferred<void>();
    const s = setup({ load: () => ready.promise });
    await done(s.ws.showTab(1, 'a', 'view'));
    scroll(s.v, 1500);
    const switching = s.ws.setMode('edit');
    await wait(50);
    await done(s.ws.showTab(2, 'b', 'view'));
    ready.resolve();
    await done(switching);
    expect([s.pane.hidden, s.e.scrollTop, s.v.scrollTop, s.revealedAt.length]).toEqual([true, 0, 0, 0]);
  });

  it('待つ間に編集モードの別のタブへ移ったら、前のタブの行で合わせず、移った先のタブの位置になる。revealCursor も呼ばない', async () => {
    const ready = deferred<void>();
    const s = setup({ load: () => ready.promise });
    await done(s.ws.showTab(2, 'b', 'view'));
    scroll(s.v, 900); // タブ 2 は、広い表示で 30 行目
    await done(s.ws.showTab(1, 'a', 'view'));
    scroll(s.v, 1500); // タブ 1 は 50 行目
    const switching = s.ws.setMode('edit');
    await wait(50);
    const moving = s.ws.showTab(2, 'b', 'edit');
    await wait(50);
    ready.resolve();
    await done(switching);
    await done(moving);
    expect(s.pane.hidden).toBe(false);
    // タブ 2 の 30 行目（タブ 1 の 50 行目なら、編集 1000・表示 2000）
    expect(s.e.scrollTop).toBeCloseTo(600, 3); // 30 × 20
    expect(s.v.scrollTop).toBeCloseTo(1200, 3); // 30 × 40（狭い表示）
    // revealCursor は閲覧 → 編集の切り替えでだけ呼ぶ。取り消された切り替えでも、タブの切り替えでも呼ばない
    expect(s.revealedAt.length).toBe(0);
  });
});

describe('タブの切り替え（§4.4、T03 うまくいく場合）', () => {
  it('初めて見る編集モードのタブは、両方とも先頭', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'edit'));
    scroll(s.e, 1600);
    await wait(QUIET_MS);
    await done(s.ws.showTab(2, 'b', 'edit'));
    expect([s.e.scrollTop, s.v.scrollTop]).toEqual([0, 0]);
  });

  it('編集モードで離れたタブは、行で覚え、戻ったら両方をその行に合わせる（2 つのタブを行き来する）', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'edit'));
    scroll(s.e, 1600); // タブ 1 は 80 行目
    expect(s.v.scrollTop).toBeCloseTo(3200, 3);
    await wait(QUIET_MS);
    await done(s.ws.showTab(2, 'b', 'edit'));
    scroll(s.e, 600); // タブ 2 は 30 行目
    await wait(QUIET_MS);
    // 離れている間に、表示画面の 1 行の高さが変わった（画像が読み込まれた・幅が変わった）
    s.layout.narrow = 50;
    await done(s.ws.showTab(1, 'a', 'edit'));
    expect(s.e.scrollTop).toBeCloseTo(1600, 3);
    expect(s.v.scrollTop).toBeCloseTo(4000, 3); // 80 × 50（px で覚えていれば 3200 のまま）
    await wait(QUIET_MS);
    await done(s.ws.showTab(2, 'b', 'edit'));
    expect(s.e.scrollTop).toBeCloseTo(600, 3);
    expect(s.v.scrollTop).toBeCloseTo(1500, 3); // 30 × 50
  });

  it('forgetTab(id) は、編集モードで覚えた行も捨てる（同じ id を編集モードで開き直すと、両方とも先頭）', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'edit'));
    scroll(s.e, 1600); // タブ 1 は 80 行目
    await wait(QUIET_MS);
    await done(s.ws.showTab(2, 'b', 'edit'));
    scroll(s.e, 600);
    await wait(QUIET_MS);
    s.ws.forgetTab(1);
    await done(s.ws.showTab(1, 'a', 'edit'));
    expect([s.e.scrollTop, s.v.scrollTop]).toEqual([0, 0]);
  });

  it('戻った後も連動する', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'edit'));
    await done(s.ws.showTab(2, 'b', 'edit'));
    await done(s.ws.showTab(1, 'a', 'edit'));
    scroll(s.e, 1000);
    expect(s.v.scrollTop).toBeCloseTo(2000, 3);
  });

  it('閲覧モードのタブは、今までどおり px で覚える（1 行の高さが変わっても、同じ px）。閲覧モードのタブでは連動しない', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'view'));
    scroll(s.v, 1234);
    await done(s.ws.showTab(2, 'b', 'edit'));
    scroll(s.e, 1000);
    await wait(QUIET_MS);
    s.layout.wide = 35;
    await done(s.ws.showTab(1, 'a', 'view'));
    expect(s.pane.hidden).toBe(true);
    expect(s.v.scrollTop).toBe(1234);
    const e0 = s.e.scrollTop;
    scroll(s.v, 3000);
    await wait(QUIET_MS);
    expect(s.e.scrollTop).toBe(e0);
  });

  it('編集モードのタブから閲覧モードのタブへ移ったら、連動しない', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'edit'));
    scroll(s.e, 1000);
    await wait(QUIET_MS);
    await done(s.ws.showTab(2, 'b', 'view'));
    scroll(s.v, 2000);
    await wait(QUIET_MS);
    expect(s.e.scrollTop).toBe(1000);
  });
});

describe('表示画面の高さが変わったとき（§4.4）', () => {
  it('編集して描き直した後（400 ms の後、update が終わった後）に、編集画面の位置に合わせ直す', async () => {
    let drawn: Deferred<void> | null = null;
    const s = setup({ update: () => (drawn === null ? Promise.resolve() : drawn.promise) });
    await done(s.ws.showTab(1, 'a', 'edit'));
    scroll(s.e, 1000); // 50 行目
    expect(s.v.scrollTop).toBeCloseTo(2000, 3);
    await wait(QUIET_MS);
    const draw = deferred<void>();
    drawn = draw;
    s.type('ab');
    await wait(RENDER_DELAY_MS + 10);
    expect(s.update).toHaveBeenLastCalledWith('ab');
    // 描き終わって、表示画面の 1 行の高さが変わった（図が描けた）
    s.layout.narrow = 50;
    draw.resolve();
    await wait(100);
    expect(s.v.scrollTop).toBeCloseTo(2500, 3); // 50 × 50
    expect(s.e.scrollTop).toBeCloseTo(1000, 3);
  });

  it('編集モードのタブへ戻り、図を描き終えて高さが変わったら、編集画面の位置に合わせ直す（描き終わりが合わせの後）', async () => {
    let drawn: Deferred<void> | null = null;
    const s = setup({ update: () => (drawn === null ? Promise.resolve() : drawn.promise) });
    await done(s.ws.showTab(1, 'a', 'edit'));
    scroll(s.e, 1600); // 80 行目
    await wait(QUIET_MS);
    await done(s.ws.showTab(2, 'b', 'edit'));
    const draw = deferred<void>();
    drawn = draw;
    const back = s.ws.showTab(1, 'a', 'edit');
    await wait(SETTLE_MS);
    expect(s.v.scrollTop).toBeCloseTo(3200, 3);
    s.layout.narrow = 50;
    draw.resolve();
    await done(back);
    expect(s.v.scrollTop).toBeCloseTo(4000, 3);
    expect(s.e.scrollTop).toBeCloseTo(1600, 3);
  });

  it('描き終わりが合わせより先（すぐ描き終わる）でも、編集画面の位置に合う', async () => {
    const s = setup();
    await done(s.ws.showTab(1, 'a', 'edit'));
    scroll(s.e, 1600);
    await wait(QUIET_MS);
    await done(s.ws.showTab(2, 'b', 'edit'));
    await done(s.ws.showTab(1, 'a', 'edit'));
    expect(s.e.scrollTop).toBeCloseTo(1600, 3);
    expect(s.v.scrollTop).toBeCloseTo(3200, 3);
  });

  describe('ResizeObserver があれば使う', () => {
    /** 偽の ResizeObserver。知らせは fire() で送る */
    function stubResizeObserver() {
      const observers: { cb: ResizeObserverCallback; self: ResizeObserver; targets: Element[] }[] = [];
      class FakeResizeObserver {
        private readonly entry: { cb: ResizeObserverCallback; self: ResizeObserver; targets: Element[] };
        constructor(cb: ResizeObserverCallback) {
          this.entry = { cb, self: this as unknown as ResizeObserver, targets: [] };
          observers.push(this.entry);
        }
        observe(target: Element): void {
          this.entry.targets.push(target);
        }
        unobserve(target: Element): void {
          this.entry.targets = this.entry.targets.filter((t) => t !== target);
        }
        disconnect(): void {
          this.entry.targets = [];
        }
      }
      vi.stubGlobal('ResizeObserver', FakeResizeObserver);
      return {
        observed: (): Element[] => observers.flatMap((o) => o.targets),
        fire: (): void => {
          for (const o of observers) {
            if (o.targets.length === 0) continue;
            const entries = o.targets.map(
              (target) => ({ target, contentRect: target.getBoundingClientRect() }) as unknown as ResizeObserverEntry,
            );
            o.cb(entries, o.self);
          }
        },
      };
    }

    it('編集モードで表示画面の高さが変わったら、編集画面の位置に合わせ直す', async () => {
      const ro = stubResizeObserver();
      const s = setup();
      await done(s.ws.showTab(1, 'a', 'edit'));
      scroll(s.e, 1000); // 50 行目
      await wait(QUIET_MS);
      expect(ro.observed().length).toBeGreaterThan(0);
      s.layout.narrow = 50;
      ro.fire();
      await wait(100);
      expect(s.v.scrollTop).toBeCloseTo(2500, 3);
      expect(s.e.scrollTop).toBeCloseTo(1000, 3);
    });

    it('閲覧モードでは、高さが変わっても、どちらも動かさない', async () => {
      const ro = stubResizeObserver();
      const s = setup();
      await done(s.ws.showTab(1, 'a', 'edit'));
      scroll(s.e, 1000);
      await wait(QUIET_MS);
      await done(s.ws.setMode('view'));
      scroll(s.v, 1234);
      await wait(QUIET_MS);
      s.layout.wide = 35;
      ro.fire();
      await wait(100);
      expect(s.v.scrollTop).toBe(1234);
      expect(s.e.scrollTop).toBeCloseTo(1000, 3);
    });
  });
});

describe('連動に要るものが無いとき、今までどおり動く（§4.4、T03 うまくいかない場合）', () => {
  it.each([
    ['エディタに scroller・lineAt・topOf が無い', { plainEditor: true }],
    ['プレビューに lines が無い', { plainPreview: true }],
    ['deps に scroller が無い', { noScroller: true }],
  ] as const)('%s: 切り替えても位置を変えず、連動しない', async (_name, opts) => {
    const s = setup(opts);
    await done(s.ws.showTab(1, 'a', 'view'));
    s.v.scrollTop = 900;
    await done(s.ws.setMode('edit'));
    expect([s.pane.hidden, s.v.scrollTop, s.e.scrollTop]).toEqual([false, 900, 0]);
    scroll(s.e, 1000);
    await wait(QUIET_MS);
    expect(s.v.scrollTop).toBe(900);
    scroll(s.v, 1500);
    await wait(QUIET_MS);
    expect(s.e.scrollTop).toBe(1000);
    await done(s.ws.setMode('view'));
    expect([s.pane.hidden, s.v.scrollTop]).toEqual([true, 1500]);
  });

  it.each([
    ['エディタに scroller・lineAt・topOf が無い', { plainEditor: true }],
    ['プレビューに lines が無い', { plainPreview: true }],
  ] as const)('%s: 編集モードのタブも、今までどおり px で覚える', async (_name, opts) => {
    const s = setup(opts);
    await done(s.ws.showTab(1, 'a', 'edit'));
    s.v.scrollTop = 700;
    await done(s.ws.showTab(2, 'b', 'edit'));
    expect(s.v.scrollTop).toBe(0);
    await done(s.ws.showTab(1, 'a', 'edit'));
    expect(s.v.scrollTop).toBe(700);
  });
});
