import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScrollSync, type SideName, type SyncSide } from '../src/ui/scroll-sync';

// 指示書 §5.3 の ScrollSync.jump(top, line)（T05）と、§6 T05「押した後に、跳ね返りで行き先がずれない」。
// - 表示画面の scrollTop を top に、編集画面は moveTo と同じ位置（scrollTopFor(topOf(line))）に line
// - 両方を「プログラムで動かした」ものとして記録し、跳ね返りの scroll で、もう一方を動かさない
// - align('preview') と同じく、続く 3 フレームで合わせ直す。途中で利用者が触ったら、やめる
// tests/scroll-sync.test.ts と同じく、時間は createScrollSync に渡す now で決め、フレームは偽のタイマーで進める。
// 期待値の計算は、設計メモ T05「テスト一覧」の下の式のとおり。

/** 編集画面: 1 行 20 px、300 行（6000 px）、見える高さ 400 px。max = 5600、最後の 1 画面は 5200〜5600 */
const E = { px: 20, lines: 300, view: 400 };
/** 表示画面: 1 行 30 px、300 行（9000 px）、見える高さ 600 px。max = 8400、最後の 1 画面は 7800〜8400 */
const P = { px: 30, lines: 300, view: 600 };

function box(height: () => number, view: number, step = 0): HTMLElement {
  const el = document.createElement('div');
  let top = 0;
  const max = (): number => Math.max(0, height() - view);
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => view });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => Math.max(height(), view) });
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => Math.min(top, max()),
    set: (v: number) => {
      const r = step > 0 ? Math.round(v / step) * step : v;
      top = Math.min(Math.max(0, r), max());
    },
  });
  document.body.append(el);
  return el;
}

function side(lines: number, px: () => number, view: number, step = 0): SyncSide {
  return { scroller: box(() => lines * px(), view, step), lineAt: (t) => t / px(), topOf: (l) => l * px() };
}

const scroll = (el: HTMLElement, top: number): void => {
  el.scrollTop = top;
  el.dispatchEvent(new Event('scroll'));
};
/** ブラウザが、今の位置のまま scroll を送る（プログラムで動かした画面から遅れて届く知らせ） */
const echo = (el: HTMLElement): void => {
  el.dispatchEvent(new Event('scroll'));
};

function setup(opts: { pStep?: number; eStep?: number } = {}) {
  let t = 1000;
  let ePx = E.px;
  const sides: Record<SideName, SyncSide> = {
    editor: side(E.lines, () => ePx, E.view, opts.eStep),
    preview: side(P.lines, () => P.px, P.view, opts.pStep),
  };
  const sync = createScrollSync(sides, () => t);
  return {
    sync,
    e: sides.editor.scroller,
    p: sides.preview.scroller,
    pass: (ms: number): void => {
      t += ms;
    },
    /** 編集画面の 1 行の高さを変える（CodeMirror が見えた行を測り直すまね） */
    setPx: (v: number): void => {
      ePx = v;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('jump は両方の画面を動かす（§5.3、§6 T05 うまくいく場合）', () => {
  it('中ほどの見出し: 表示画面は top、編集画面は line の行（moveTo と同じ位置）', () => {
    const s = setup();
    s.sync.setEnabled(true);
    s.sync.jump(4500, 150);
    expect(s.p.scrollTop).toBe(4500);
    expect(s.e.scrollTop).toBeCloseTo(3000, 3); // 150 × 20
  });

  it('編集画面の位置は、同じ行への moveTo("editor") と同じ（最後の 1 画面の式も）', () => {
    for (const line of [0, 10, 150, 265, 270, 290, 300]) {
      const a = setup();
      a.sync.setEnabled(true);
      a.sync.jump(line * P.px, line);
      const b = setup();
      b.sync.moveTo('editor', line);
      expect(a.e.scrollTop, `line ${line}`).toBeCloseTo(b.e.scrollTop, 3);
    }
  });

  it('遠くの見出し（最後の 1 画面の中）: 表示画面は top、編集画面は式のとおり', () => {
    const s = setup();
    s.sync.setEnabled(true);
    // 270 行目: 表示画面 top = 8100。編集画面 y = 5400 > 5200 なので (5400 + 5200) ÷ 2 = 5300
    s.sync.jump(8100, 270);
    expect(s.p.scrollTop).toBe(8100);
    expect(s.e.scrollTop).toBeCloseTo(5300, 3);
  });

  it('末尾に近く表示画面が top まで届かない見出しは、表示画面は動ける所まで。編集画面は式のとおり', () => {
    const s = setup();
    s.sync.setEnabled(true);
    // 290 行目: top = 8700 > max 8400 → 8400。編集画面 y = 5800 → (5800 + 5200) ÷ 2 = 5500
    s.sync.jump(8700, 290);
    expect(s.p.scrollTop).toBe(8400);
    expect(s.e.scrollTop).toBeCloseTo(5500, 3);
  });

  it('先頭の見出し（top 0、0 行目）は、両方とも 0', () => {
    const s = setup();
    s.sync.setEnabled(true);
    scroll(s.p, 3000);
    s.pass(1000);
    s.sync.jump(0, 0);
    expect([s.p.scrollTop, s.e.scrollTop]).toEqual([0, 0]);
  });

  it('続けて 2 回 jump すると、後のものの位置になる（後から前へ・前から後へ）', () => {
    const s = setup();
    s.sync.setEnabled(true);
    s.sync.jump(6000, 200);
    s.sync.jump(1500, 50);
    expect(s.p.scrollTop).toBe(1500);
    expect(s.e.scrollTop).toBeCloseTo(1000, 3);
    s.sync.jump(6000, 200);
    expect(s.p.scrollTop).toBe(6000);
    expect(s.e.scrollTop).toBeCloseTo(4000, 3);
    vi.advanceTimersByTime(200);
    expect(s.p.scrollTop).toBe(6000);
    expect(s.e.scrollTop).toBeCloseTo(4000, 3);
  });
});

describe('跳ね返りで行き先がずれない（§5.3、§6 T05 うまくいかない場合）', () => {
  // 跳ね返りを受けて合わせてしまうと、次のようにずれる（このテストが見張るもの）:
  // - 270 行目: 表示画面 8100 から合わせると referenceTop = 8100 + 300 ÷ 600 × 600 = 8400 → 280 行目 → 編集画面 5400
  // - 290 行目: 表示画面 8400（末尾）から合わせると、編集画面は末尾 5600
  //   編集画面 5500 から合わせると referenceTop = 5500 + 300 ÷ 400 × 400 = 5800 → 290 行目 → 表示画面 (8700 + 7800) ÷ 2 = 8250
  it.each([
    { line: 270, top: 8100, p: 8100, e: 5300 },
    { line: 290, top: 8700, p: 8400, e: 5500 },
    { line: 150, top: 4500, p: 4500, e: 3000 },
  ])('$line 行目: 両方の画面から scroll が届いても（どちらが先でも）、どちらも動かない', ({ line, top, p, e }) => {
    for (const order of [
      ['p', 'e'],
      ['e', 'p'],
    ] as const) {
      const s = setup();
      s.sync.setEnabled(true);
      s.sync.jump(top, line);
      s.pass(20);
      for (const which of order) echo(s[which]);
      expect(s.p.scrollTop, order.join()).toBe(p);
      expect(s.e.scrollTop, order.join()).toBeCloseTo(e, 3);
      // 続くフレームの間に届いても同じ
      for (let i = 0; i < 5; i += 1) {
        s.pass(16);
        vi.advanceTimersToNextFrame();
        for (const which of order) echo(s[which]);
      }
      expect(s.p.scrollTop, order.join()).toBe(p);
      expect(s.e.scrollTop, order.join()).toBeCloseTo(e, 3);
    }
  });

  it('ブラウザが scrollTop を丸めても（設定した値と読み戻した値が違う）、跳ね返りで動かない', () => {
    const s = setup({ pStep: 7, eStep: 3 });
    s.sync.setEnabled(true);
    s.sync.jump(8100, 270);
    const [p, e] = [s.p.scrollTop, s.e.scrollTop];
    expect(p).toBe(8099); // round(8100 ÷ 7) × 7
    expect(e).toBe(5301); // round(5300 ÷ 3) × 3
    s.pass(20);
    echo(s.p);
    echo(s.e);
    expect([s.p.scrollTop, s.e.scrollTop]).toEqual([p, e]);
  });

  it('跳ね返りが 150 ms より遅れて届いても、読み戻した値のままなら動かない', () => {
    const s = setup({ pStep: 7, eStep: 3 });
    s.sync.setEnabled(true);
    s.sync.jump(8100, 270);
    const [p, e] = [s.p.scrollTop, s.e.scrollTop];
    s.pass(1000);
    echo(s.e);
    echo(s.p);
    expect([s.p.scrollTop, s.e.scrollTop]).toEqual([p, e]);
  });

  it('跳ね返りの後でも、利用者が動かせば今までどおり連動する（jump で連動が止まらない）', () => {
    const s = setup();
    s.sync.setEnabled(true);
    s.sync.jump(8100, 270);
    s.pass(20);
    echo(s.p);
    echo(s.e);
    vi.advanceTimersByTime(200);
    s.pass(1000);
    scroll(s.p, 3000); // 100 行目
    expect(s.e.scrollTop).toBeCloseTo(2000, 3);
    s.pass(1000);
    scroll(s.e, 1000); // 50 行目
    expect(s.p.scrollTop).toBeCloseTo(1500, 3);
  });
});

describe('続くフレームの合わせ直し（§5.3「align("preview") と同じく 3 フレーム」）', () => {
  it('編集画面の高さが測り直されて変わっても、続く 3 フレームのそれぞれで同じ行に合わせ直し、4 フレーム目からは動かさない', () => {
    const s = setup();
    s.sync.setEnabled(true);
    s.sync.jump(4500, 150);
    expect(s.e.scrollTop).toBeCloseTo(3000, 3);
    const seen: number[] = [];
    for (const px of [22, 23, 24, 25, 26]) {
      s.setPx(px);
      vi.advanceTimersToNextFrame();
      seen.push(s.e.scrollTop);
    }
    const want = [3300, 3450, 3600, 3600, 3600];
    seen.forEach((v, i) => expect(v, `${i + 1} フレーム目`).toBeCloseTo(want[i]!, 3));
    // 表示画面は top のまま
    expect(s.p.scrollTop).toBe(4500);
  });

  it.each([
    ['編集画面', 'e', 'wheel'],
    ['編集画面', 'e', 'keydown'],
    ['編集画面', 'e', 'pointerdown'],
    ['表示画面', 'p', 'pointerdown'],
    ['表示画面', 'p', 'touchmove'],
    ['表示画面', 'p', 'wheel'],
  ] as const)('途中で利用者が%sを触ったら（%s）、やめる', (_name, target, type) => {
    const s = setup();
    s.sync.setEnabled(true);
    s.sync.jump(4500, 150);
    s[target].dispatchEvent(new Event(type));
    s.setPx(22);
    vi.advanceTimersByTime(100);
    expect(s.e.scrollTop).toBeCloseTo(3000, 3);
  });

  it('利用者が触って動かした位置を、続くフレームで戻さない', () => {
    const s = setup();
    s.sync.setEnabled(true);
    s.sync.jump(4500, 150);
    s.e.dispatchEvent(new Event('wheel'));
    s.e.scrollTop = 900;
    vi.advanceTimersByTime(100);
    expect(s.e.scrollTop).toBe(900);
  });

  it('途中で別の jump・moveTo・align が呼ばれたら、前の合わせ直しをやめる', () => {
    const a = setup();
    a.sync.setEnabled(true);
    a.sync.jump(4500, 150);
    a.sync.moveTo('editor', 50); // 1000
    a.setPx(22);
    vi.advanceTimersByTime(100);
    expect(a.e.scrollTop).toBeCloseTo(1000, 3); // 150 行目（3300）へ戻さない

    const b = setup();
    b.sync.setEnabled(true);
    b.sync.jump(4500, 150);
    b.e.scrollTop = 1000; // 50 行目（知らせない）
    b.sync.align('editor');
    b.setPx(22);
    vi.advanceTimersByTime(100);
    expect(b.e.scrollTop).toBe(1000);

    const c = setup();
    c.sync.setEnabled(true);
    c.sync.jump(4500, 150);
    c.sync.jump(1500, 50);
    c.setPx(22);
    vi.advanceTimersByTime(100);
    expect(c.e.scrollTop).toBeCloseTo(1100, 3); // 50 × 22（後の jump の行）
    expect(c.p.scrollTop).toBe(1500);
  });

  it.each([false, true])('途中で setEnabled(%s) が呼ばれたら、やめる', (value) => {
    const s = setup();
    s.sync.setEnabled(true);
    s.sync.jump(4500, 150);
    s.sync.setEnabled(value);
    s.setPx(22);
    vi.advanceTimersByTime(100);
    expect(s.e.scrollTop).toBeCloseTo(3000, 3);
  });
});
