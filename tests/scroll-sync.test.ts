import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScrollSync, type SideName, type SyncSide } from '../src/ui/scroll-sync';

// 指示書 §4.3（src/ui/scroll-sync.ts）と §6 T03 の受け入れ条件を、大きさを持つ偽のスクロールする要素で確かめる。
// jsdom には大きさが無いので、scrollTop・scrollHeight・clientHeight を自分で持つ要素を作る（§6 T03 の「注意」）。
// 時間は createScrollSync に渡す now で決める。続くフレーム（requestAnimationFrame）は偽のタイマーで進める。
// 期待値の計算は、設計メモ docs/dev/v0.4.0/design/T03.md の「テスト一覧」の下の式のとおり。

/** 編集画面: 1 行 20 px、300 行（6000 px）、見える高さ 400 px。max = 5600、最後の 1 画面は 5200〜5600 */
const E = { px: 20, lines: 300, view: 400 };
/** 表示画面: 1 行 30 px、300 行（9000 px）、見える高さ 600 px。max = 8400、最後の 1 画面は 7800〜8400 */
const P = { px: 30, lines: 300, view: 600 };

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

/** 1 行が px(): number の高さで、行と位置がまっすぐ対応する画面 */
function side(lines: number, px: () => number, view: number): SyncSide {
  return { scroller: box(() => lines * px(), view), lineAt: (t) => t / px(), topOf: (l) => l * px() };
}

/** 利用者がスクロールした（ブラウザが scrollTop を変えて scroll を送る） */
const scroll = (el: HTMLElement, top: number): void => {
  el.scrollTop = top;
  el.dispatchEvent(new Event('scroll'));
};
/** ブラウザが、今の位置のまま scroll を送る（合わせて動かした側から遅れて届く知らせ） */
const echo = (el: HTMLElement): void => {
  el.dispatchEvent(new Event('scroll'));
};

function setup(opts: { eLines?: number; pLines?: number; ePx?: () => number } = {}) {
  let t = 1000;
  const sides: Record<SideName, SyncSide> = {
    editor: side(opts.eLines ?? E.lines, opts.ePx ?? (() => E.px), E.view),
    preview: side(opts.pLines ?? P.lines, () => P.px, P.view),
  };
  const sync = createScrollSync(sides, () => t);
  return {
    sync,
    e: sides.editor.scroller,
    p: sides.preview.scroller,
    /** now() を ms だけ進める */
    pass: (ms: number): void => {
      t += ms;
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

describe('どちらの画面を動かしても、もう一方が同じ行のあたりを見せる（§4.3、T03 うまくいく場合）', () => {
  it('編集画面を動かすと、表示画面が同じ行に来る（1 回・続けて 2 回）', () => {
    const s = setup();
    s.sync.setEnabled(true);
    scroll(s.e, 2000); // 100 行目
    expect(s.p.scrollTop).toBeCloseTo(3000, 3);
    scroll(s.e, 3000); // 150 行目
    expect(s.p.scrollTop).toBeCloseTo(4500, 3);
  });

  it('表示画面を動かすと、編集画面が同じ行に来る', () => {
    const s = setup();
    s.sync.setEnabled(true);
    scroll(s.p, 4500); // 150 行目
    expect(s.e.scrollTop).toBeCloseTo(3000, 3);
  });

  it('最後の 1 画面の間は、合わせる位置が少しずつ下端へ移る（referenceTop と scrollTopFor の式）', () => {
    const s = setup();
    s.sync.setEnabled(true);
    // 編集画面 5400: referenceTop = 5400 + (5400 − 5200) ÷ 400 × 400 = 5600 → 280 行目 → 表示画面の y = 8400
    // 表示画面: y = 8400 > 7800 なので scrollTop = (8400 + 7800 × 1) ÷ 2 = 8100
    scroll(s.e, 5400);
    expect(s.p.scrollTop).toBeCloseTo(8100, 3);
  });

  it('先頭に戻すと、もう一方も先頭', () => {
    const s = setup();
    s.sync.setEnabled(true);
    s.p.scrollTop = 3000; // 知らせずに離しておく
    scroll(s.e, 0);
    expect(s.p.scrollTop).toBe(0);
  });

  it.each([
    ['編集画面', 'e', 'p'],
    ['表示画面', 'p', 'e'],
  ] as const)('%sを末尾まで動かすと、もう一方も末尾（max）', (_name, from, to) => {
    const s = setup();
    s.sync.setEnabled(true);
    scroll(s[from], 99_999);
    expect(s[to].scrollTop).toBe(s[to].scrollHeight - s[to].clientHeight);
  });

  it('末尾まで残り 1 px 以内なら、もう一方は末尾（式どおりなら 8398.5 になる所）', () => {
    const s = setup();
    s.sync.setEnabled(true);
    // 式だけなら: referenceTop(5599) = 5599 + 399 = 5998 → 299.9 行目 → y = 8997 → (8997 + 7800) ÷ 2 = 8398.5
    scroll(s.e, 5599);
    expect(s.p.scrollTop).toBe(8400);
  });

  it('末尾まで 2 px 以上あれば、末尾にはしない（式どおり）', () => {
    const s = setup();
    s.sync.setEnabled(true);
    // referenceTop(5590) = 5590 + 390 = 5980 → 299 行目 → y = 8970 → (8970 + 7800) ÷ 2 = 8385
    scroll(s.e, 5590);
    expect(s.p.scrollTop).toBeCloseTo(8385, 3);
  });
});

describe('lineOf・moveTo・align（§4.3）', () => {
  it('lineOf は、その画面の合わせる位置の行', () => {
    const s = setup();
    s.e.scrollTop = 2000;
    s.p.scrollTop = 4500;
    expect(s.sync.lineOf('editor')).toBeCloseTo(100, 6);
    expect(s.sync.lineOf('preview')).toBeCloseTo(150, 6);
    s.e.scrollTop = 5600; // 末尾では referenceTop = scrollHeight = 6000 → 300 行目
    expect(s.sync.lineOf('editor')).toBeCloseTo(300, 6);
  });

  it('moveTo は、その行が合わせる位置に来るように動かす。範囲の外は 0 と max に収める', () => {
    const s = setup();
    s.sync.moveTo('preview', 100);
    expect(s.p.scrollTop).toBeCloseTo(3000, 3);
    s.sync.moveTo('editor', 150);
    expect(s.e.scrollTop).toBeCloseTo(3000, 3);
    // 290 行目: y = 5800 > 5200 → (5800 + 5200) ÷ 2 = 5500。referenceTop(5500) = 5800 に戻る
    s.sync.moveTo('editor', 290);
    expect(s.e.scrollTop).toBeCloseTo(5500, 3);
    expect(s.sync.lineOf('editor')).toBeCloseTo(290, 6);
    s.sync.moveTo('editor', 10_000);
    expect(s.e.scrollTop).toBe(5600);
    s.sync.moveTo('editor', -5);
    expect(s.e.scrollTop).toBe(0);
  });

  it('moveTo は、切っている間（初めの状態）でも動かす。もう一方は動かさない', () => {
    const s = setup();
    s.sync.moveTo('preview', 100);
    expect(s.p.scrollTop).toBeCloseTo(3000, 3);
    expect(s.e.scrollTop).toBe(0);
  });

  it('align(from) は、from の今の位置に、もう一方を合わせる', () => {
    const s = setup();
    s.sync.setEnabled(true);
    s.e.scrollTop = 1000; // 50 行目（知らせない）
    s.sync.align('editor');
    expect(s.p.scrollTop).toBeCloseTo(1500, 3);
    s.p.scrollTop = 6000; // 200 行目
    s.sync.align('preview');
    expect(s.e.scrollTop).toBeCloseTo(4000, 3);
  });
});

describe('動かさない場合（§4.3、T03 うまくいかない場合）', () => {
  it('初めは切れていて、scroll を受けても、もう一方を動かさない', () => {
    const s = setup();
    scroll(s.e, 2000);
    scroll(s.p, 1000);
    expect([s.e.scrollTop, s.p.scrollTop]).toEqual([2000, 1000]);
  });

  it('setEnabled(false) にすると動かさなくなり、true に戻すとまた動かす', () => {
    const s = setup();
    s.sync.setEnabled(true);
    scroll(s.e, 2000);
    expect(s.p.scrollTop).toBeCloseTo(3000, 3);
    s.sync.setEnabled(false);
    s.pass(1000);
    scroll(s.e, 1000);
    scroll(s.p, 6000);
    expect([s.e.scrollTop, s.p.scrollTop]).toEqual([1000, 6000]);
    s.sync.setEnabled(true);
    s.pass(1000);
    scroll(s.e, 3000);
    expect(s.p.scrollTop).toBeCloseTo(4500, 3);
  });

  it('編集画面がスクロールしない長さ（10 行 = 200 px < 400 px）なら、表示画面を動かさない', () => {
    const s = setup({ eLines: 10 });
    s.sync.setEnabled(true);
    s.p.scrollTop = 3000;
    echo(s.e);
    s.sync.align('editor');
    expect(s.p.scrollTop).toBe(3000);
    s.pass(1000);
    scroll(s.p, 4500);
    expect([s.e.scrollTop, s.p.scrollTop]).toEqual([0, 4500]);
  });

  it('表示画面がスクロールしない長さ（10 行 = 300 px < 600 px）なら、編集画面を動かさない', () => {
    const s = setup({ pLines: 10 });
    s.sync.setEnabled(true);
    s.e.scrollTop = 2000;
    echo(s.p);
    s.sync.align('preview');
    expect(s.e.scrollTop).toBe(2000);
    s.pass(1000);
    scroll(s.e, 3000);
    expect([s.e.scrollTop, s.p.scrollTop]).toEqual([3000, 0]);
  });
});

describe('跳ね返りを止める（§4.3、T03 うまくいかない場合）', () => {
  it('合わせて動かした側から同じ位置の scroll が届いても、元の画面を動かさない。何度届いても動き続けない', () => {
    const s = setup();
    s.sync.setEnabled(true);
    scroll(s.e, 2013);
    const at = s.p.scrollTop;
    for (let i = 0; i < 5; i++) {
      echo(s.p);
      echo(s.e);
      s.pass(16);
      vi.advanceTimersByTime(16);
    }
    expect([s.e.scrollTop, s.p.scrollTop]).toEqual([2013, at]);
  });

  it('動かしてから 150 ms の間は、値が違う scroll も無視する（140 ms）。過ぎたら利用者の操作とみなす（160 ms）', () => {
    const s = setup();
    s.sync.setEnabled(true);
    scroll(s.e, 2000);
    const at = s.p.scrollTop;
    s.pass(140);
    scroll(s.p, at + 60);
    expect(s.e.scrollTop).toBe(2000);
    s.pass(20); // 動かしてから 160 ms（無視した scroll からは 20 ms）
    scroll(s.p, 4500);
    expect(s.e.scrollTop).toBeCloseTo(3000, 3);
  });

  it('150 ms を過ぎても、動かした後の次の scroll が、読み戻した値から 1 px 以内なら無視する', () => {
    const s = setup();
    s.sync.setEnabled(true);
    scroll(s.e, 2000);
    const at = s.p.scrollTop;
    s.pass(1000);
    scroll(s.p, at + 1);
    expect(s.e.scrollTop).toBe(2000);
  });

  it('150 ms を過ぎて、次の scroll が 2 px 違えば、利用者の操作とみなす', () => {
    const s = setup();
    s.sync.setEnabled(true);
    scroll(s.e, 2000);
    const at = s.p.scrollTop; // 3000
    s.pass(1000);
    scroll(s.p, at + 2); // 3002 → 100.0667 行目 → 編集画面 2001.33
    expect(s.e.scrollTop).toBeCloseTo(2001 + 1 / 3, 3);
  });

  it.each(['wheel', 'pointerdown', 'touchmove', 'keydown'])(
    '合わせて動かした画面を利用者が触ったら（%s）、150 ms を待たずに、その画面を先にする',
    (type) => {
      const s = setup();
      s.sync.setEnabled(true);
      scroll(s.e, 2000);
      s.pass(10);
      s.p.dispatchEvent(new Event(type));
      scroll(s.p, 4500);
      expect(s.e.scrollTop).toBeCloseTo(3000, 3);
    },
  );
});

describe('align("preview") の後、続くフレームで編集画面を合わせ直す（§4.3）', () => {
  /** 編集画面の 1 行の高さを、途中で変えられる（CodeMirror が見えた行を測り直すまね） */
  function measured() {
    let px = E.px;
    const s = setup({ ePx: () => px });
    return { ...s, setPx: (v: number): void => void (px = v) };
  }

  it('高さが測り直されて変わっても、続くフレームで同じ行に合わせ直す。その後は動かさない', () => {
    const s = measured();
    s.sync.setEnabled(true);
    scroll(s.p, 4500); // 150 行目 → 編集画面 3000
    expect(s.e.scrollTop).toBeCloseTo(3000, 3);
    s.setPx(22); // 150 行目は 3300 に
    vi.advanceTimersByTime(100);
    expect(s.e.scrollTop).toBeCloseTo(3300, 3);
    vi.advanceTimersByTime(400);
    s.setPx(24); // フレームが終わった後の変化には、ついていかない（動き続けない）
    vi.advanceTimersByTime(1000);
    expect(s.e.scrollTop).toBeCloseTo(3300, 3);
  });

  it.each([
    ['編集画面', 'e', 'wheel'],
    ['編集画面', 'e', 'keydown'],
    ['表示画面', 'p', 'pointerdown'],
    ['表示画面', 'p', 'touchmove'],
  ] as const)('その間に利用者が%sを触ったら（%s）、やめる', (_name, target, type) => {
    const s = measured();
    s.sync.setEnabled(true);
    scroll(s.p, 4500);
    s[target].dispatchEvent(new Event(type));
    s.setPx(22);
    vi.advanceTimersByTime(100);
    expect(s.e.scrollTop).toBeCloseTo(3000, 3);
  });

  it('その間に別の align が呼ばれたら、前の合わせ直しをやめる', () => {
    const s = measured();
    s.sync.setEnabled(true);
    scroll(s.p, 4500);
    s.e.scrollTop = 1000; // 50 行目（知らせない）
    s.sync.align('editor'); // 表示画面を 50 行目へ
    expect(s.p.scrollTop).toBeCloseTo(1500, 3);
    s.setPx(22);
    vi.advanceTimersByTime(100);
    expect(s.e.scrollTop).toBe(1000); // 150 行目（3300）へ戻さない
  });

  it.each([false, true])('その間に setEnabled(%s) が呼ばれたら、やめる', (value) => {
    const s = measured();
    s.sync.setEnabled(true);
    scroll(s.p, 4500);
    s.sync.setEnabled(value);
    s.setPx(22);
    vi.advanceTimersByTime(100);
    expect(s.e.scrollTop).toBeCloseTo(3000, 3);
  });

  it('末尾に合わせたときは、高さが変わっても続くフレームで末尾に合わせ直す', () => {
    const s = measured();
    s.sync.setEnabled(true);
    scroll(s.p, 99_999);
    expect(s.e.scrollTop).toBe(5600);
    s.setPx(22); // 中身が 6600 px になり、max は 6200
    vi.advanceTimersByTime(100);
    expect(s.e.scrollTop).toBe(6200);
  });
});
