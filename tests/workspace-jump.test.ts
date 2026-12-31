import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Preview } from '../src/ui/preview';
import { createWorkspace, type CreateEditor, type EditorHandle } from '../src/ui/workspace';

// 指示書 §5.3「編集モード: scrollPreviewTo は、表示画面を top へ動かすのと一緒に、編集画面も同じ見出しの行へ動かす」と、
// §6 T05「編集モードで見出しを押すと、両方の画面が同じ見出しを見せる」「押した後に、跳ね返りで行き先がずれない」。
// 閲覧モードの scrollPreviewTo は T04 のまま（tests/outline-workspace.test.ts）。
// 偽のエディタとプレビューは tests/workspace-sync.test.ts と同じ形。時間は偽のタイマーで進める。
//
// - 表示画面: 見える高さ 500 px、画面の上端はページの 60 px の所。10 行ごとのまとまり（見出しとみなす）が 20 個（0, 10, …, 190 行目）。
//   編集モード（編集画面が出ている）では 1 行 40 px。中身は 200 行 × 40 = 8000 px、max = 7500、最後の 1 画面は 7000〜7500。
//   まとまり i（i × 10 行目）の上端は i × 400 px。
// - 編集画面: 1 行 20 px、200 行で 4000 px、見える高さ 500 px（max 3500、最後の 1 画面は 3000〜3500）
// 期待値の計算は、設計メモ T05「テスト一覧」の下の式のとおり。

const TOTAL = 200;
const SETTLE_MS = 500;
const QUIET_MS = 300;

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
const echo = (el: HTMLElement): void => {
  el.dispatchEvent(new Event('scroll'));
};
const wait = (ms: number): Promise<void> => vi.advanceTimersByTimeAsync(ms).then(() => undefined);
const done = async (p: Promise<void>): Promise<void> => {
  await wait(SETTLE_MS);
  await p;
};

function setup(opts: { plainEditor?: boolean } = {}) {
  const pane = document.createElement('section');
  document.body.append(pane);
  const px = (): number => (pane.hidden ? 30 : 40);

  const v = box(() => TOTAL * px(), 500);
  v.getBoundingClientRect = () => new DOMRect(0, 60, 300, 500);
  const content = document.createElement('main');
  v.append(content);
  const blocks = Array.from({ length: 20 }, (_, i) => {
    const element = document.createElement('h2');
    element.getBoundingClientRect = () => new DOMRect(0, 60 + i * 10 * px() - v.scrollTop, 300, 10);
    content.append(element);
    return { line: i * 10, element: element as Element };
  });

  const e = box(() => TOTAL * 20, 500);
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
          revealCursor: (): void => {},
        }),
  };
  const create: CreateEditor = () => handle as EditorHandle;
  const update = vi.fn(async (_t: string): Promise<void> => {});
  const preview: Preview = { update, lines: () => ({ total: TOTAL, blocks }) };
  const ws = createWorkspace(pane, { preview, loadEditor: async () => create, onEdit: () => {}, scroller: v });
  return { ws, v, e, pane };
}

/** 編集モードにして、合わせ直しが終わるまで待つ */
const editing = async (opts: { plainEditor?: boolean } = {}) => {
  const s = setup(opts);
  await done(s.ws.showTab(1, 'a', 'view'));
  await done(s.ws.setMode('edit'));
  expect(s.pane.hidden).toBe(false);
  return s;
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('編集モードの scrollPreviewTo は、両方の画面を同じ見出しへ動かす（§5.3、§6 T05 うまくいく場合）', () => {
  it('中ほどの見出し（50 行目、上端 2000）: 表示画面 2000、編集画面 50 × 20 = 1000', async () => {
    const s = await editing();
    s.ws.scrollPreviewTo(2000);
    expect(s.v.scrollTop).toBe(2000);
    expect(s.e.scrollTop).toBeCloseTo(1000, 3);
  });

  it('遠くの見出し（180 行目、上端 7200）: 表示画面 7200、編集画面は最後の 1 画面の式 (3600 + 3000) ÷ 2 = 3300', async () => {
    const s = await editing();
    s.ws.scrollPreviewTo(7200);
    expect(s.v.scrollTop).toBe(7200);
    expect(s.e.scrollTop).toBeCloseTo(3300, 3);
  });

  it('末尾の見出し（190 行目、上端 7600）: 表示画面は動ける所まで（7500）、編集画面は (3800 + 3000) ÷ 2 = 3400', async () => {
    const s = await editing();
    s.ws.scrollPreviewTo(7600);
    expect(s.v.scrollTop).toBe(7500);
    expect(s.e.scrollTop).toBeCloseTo(3400, 3);
  });

  it('後ろから前へ、前から後ろへ、続けて押しても、そのたびに押した見出し', async () => {
    const s = await editing();
    s.ws.scrollPreviewTo(7200);
    await wait(QUIET_MS);
    s.ws.scrollPreviewTo(400); // 10 行目
    expect(s.v.scrollTop).toBe(400);
    expect(s.e.scrollTop).toBeCloseTo(200, 3);
    await wait(QUIET_MS);
    s.ws.scrollPreviewTo(6000); // 150 行目
    expect(s.v.scrollTop).toBe(6000);
    expect(s.e.scrollTop).toBeCloseTo(3000, 3);
  });
});

describe('跳ね返りで行き先がずれない（§5.3、§6 T05 うまくいかない場合）', () => {
  // 表示画面だけを動かして跳ね返りで合わせると、次のようにずれる（このテストが見張るもの）:
  // - 上端 7200: referenceTop = 7200 + (7200 − 7000) ÷ 500 × 500 = 7400 → 185 行目 → 編集画面 (3700 + 3000) ÷ 2 = 3350
  // - 上端 7600: 表示画面は末尾（7500）なので、編集画面は末尾 3500
  // 跳ね返りは、1 つの画面から「動かした直後」と「続くフレームの間（150 ms より前）」に届く形と、
  // 150 ms より遅れて 1 回だけ届く形で見る。続くフレームで表示画面に top をもう一度入れるかどうかは、
  // 設計メモで任意なので、どちらの作りでも通る形にしてある（テストレビューへの対応）。
  const cases = [
    { top: 7200, v: 7200, e: 3300 },
    { top: 7600, v: 7500, e: 3400 },
    { top: 2000, v: 2000, e: 1000 },
  ];
  it.each(cases)('上端 $top: 両方の画面から scroll が届き、フレームが進んでも、どちらも動かない', async ({ top, v, e }) => {
    const s = await editing();
    s.ws.scrollPreviewTo(top);
    echo(s.v);
    echo(s.e);
    expect(s.v.scrollTop).toBe(v);
    expect(s.e.scrollTop).toBeCloseTo(e, 3);
    // 続くフレームの間（150 ms より前）にも届く
    for (let i = 0; i < 4; i += 1) {
      await wait(16);
      echo(s.e);
      echo(s.v);
    }
    await wait(SETTLE_MS);
    expect(s.v.scrollTop).toBe(v);
    expect(s.e.scrollTop).toBeCloseTo(e, 3);
  });

  it.each(cases)('上端 $top: 跳ね返りが 150 ms より遅れて届いても、どちらも動かない', async ({ top, v, e }) => {
    const s = await editing();
    s.ws.scrollPreviewTo(top);
    await wait(SETTLE_MS);
    echo(s.e);
    echo(s.v);
    await wait(SETTLE_MS);
    expect(s.v.scrollTop).toBe(v);
    expect(s.e.scrollTop).toBeCloseTo(e, 3);
  });

  it('跳ね返りの後でも、利用者が動かせば今までどおり連動する', async () => {
    const s = await editing();
    s.ws.scrollPreviewTo(7200);
    echo(s.v);
    echo(s.e);
    await wait(SETTLE_MS);
    scroll(s.v, 1000); // 25 行目
    expect(s.e.scrollTop).toBeCloseTo(500, 3);
    await wait(QUIET_MS);
    scroll(s.e, 2000); // 100 行目
    expect(s.v.scrollTop).toBeCloseTo(4000, 3);
  });
});

describe('連動できないときは、表示画面だけを動かす（今までどおり）', () => {
  it('連動に要る項目の無いエディタの編集モードでも、表示画面を top へ動かし、例外を出さない', async () => {
    const s = await editing({ plainEditor: true });
    expect(() => s.ws.scrollPreviewTo(2000)).not.toThrow();
    expect(s.v.scrollTop).toBe(2000);
    expect(s.e.scrollTop).toBe(0);
  });

  it('編集モードから閲覧モードに戻した後は、編集画面を動かさない', async () => {
    const s = await editing();
    await done(s.ws.setMode('view'));
    const before = s.e.scrollTop;
    s.ws.scrollPreviewTo(1500);
    expect(s.v.scrollTop).toBe(1500);
    await wait(SETTLE_MS);
    expect(s.v.scrollTop).toBe(1500);
    expect(s.e.scrollTop).toBe(before);
  });
});
