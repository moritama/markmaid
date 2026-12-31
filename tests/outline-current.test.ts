import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOutline, type Outline } from '../src/ui/outline';

// 指示書 §5.3（今いる所の印）と §6 T05 の受け入れ条件のうち、目次の部品（createOutline）だけで確かめられるもの。
// - 今いる見出しの行に aria-current="true" を付け、ほかからは外す
// - 場所は referenceTop(scroller) + 8 px。末尾に近づくと見る所が下へ移るので、短い最後の節にも印が付く
// - 付け直すとき: scroll（requestAnimationFrame で 1 回にまとめる）、refresh、ResizeObserver（あるときだけ）
// - 押した直後は押した見出しに印を付け、表示画面の scrollTop がそこから 1 px より大きく動くまで保つ。refresh でも終わる
// - 印の行が目次の見える範囲の外にあれば、目次の中だけをスクロールする（scrollIntoView は使わない）
//
// jsdom には大きさが無いので、getBoundingClientRect と scrollTop を偽物にする（tests/outline.test.ts と同じ考え方）。
// - 表示画面（scroller）の上端はウィンドウの上から SC_TOP px。data-y="N" の見出しは、中身の上端から N px（class="after" は + shift px）
// - 閉じた <details> の中（summary の外）の要素は、大きさ 0（0, 0, 0, 0）
// - 目次（root）の上端は ROOT_TOP、見える高さ ROOT_VIEW。行 i は、目次の中身の上端から i × ROW px（root.scrollTop だけ上へずれる）
// - scrollTop は、ブラウザと同じく 0〜(scrollHeight − clientHeight) に収まる
// 期待値の計算（referenceTop の式）は、設計メモ T05「テスト一覧」の下の表のとおり。
// フレーム（requestAnimationFrame）は偽のタイマーで進める。

const SC_TOP = 50;
const ROOT_TOP = 0;
const ROOT_VIEW = 100;
const ROW = 20;

interface Stage {
  root: HTMLElement;
  scroller: HTMLElement;
  preview: HTMLElement;
  rows(): HTMLButtonElement[];
  /** aria-current="true" の行の文字 */
  current(): string[];
  /** aria-current を持つ行の数（"true" 以外の値も数える） */
  marked(): number;
  /** 見出しを測った回数 */
  measured(): number;
  /** class="after" の見出しを下へずらす（図や画像の描き終わりのまね） */
  setShift(px: number): void;
}

const stage = (html: string, height = 1000, view = 100): Stage => {
  document.body.replaceChildren();
  const root = document.createElement('nav');
  root.hidden = true;
  const scroller = document.createElement('div');
  const preview = document.createElement('main');
  scroller.append(preview);
  document.body.append(scroller, root);
  preview.innerHTML = html;

  let top = 0;
  Object.defineProperties(scroller, {
    scrollTop: {
      configurable: true,
      get: (): number => top,
      set: (v: number): void => {
        top = Math.max(0, Math.min(v, height - view));
      },
    },
    scrollHeight: { configurable: true, get: (): number => height },
    clientHeight: { configurable: true, get: (): number => view },
  });

  const rows = (): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>('button.outline-row')];
  let rootTop = 0;
  const rootMax = (): number => Math.max(0, rows().length * ROW - ROOT_VIEW);
  Object.defineProperties(root, {
    scrollTop: {
      configurable: true,
      get: (): number => Math.min(rootTop, rootMax()),
      set: (v: number): void => {
        rootTop = Math.max(0, Math.min(v, rootMax()));
      },
    },
    scrollHeight: { configurable: true, get: (): number => Math.max(rows().length * ROW, ROOT_VIEW) },
    clientHeight: { configurable: true, get: (): number => ROOT_VIEW },
  });

  let shift = 0;
  let measured = 0;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element): DOMRect {
    if (this === scroller) return new DOMRect(0, SC_TOP, 600, view);
    if (this === root) return new DOMRect(0, ROOT_TOP, 200, ROOT_VIEW);
    if (this instanceof HTMLButtonElement && this.classList.contains('outline-row')) {
      const i = rows().indexOf(this);
      if (i >= 0) return new DOMRect(0, ROOT_TOP + i * ROW - root.scrollTop, 200, ROW);
    }
    if (/^H[1-6]$/.test(this.tagName) && preview.contains(this)) measured += 1;
    const y = this.getAttribute('data-y');
    if (y === null) return new DOMRect(0, 0, 0, 0);
    for (let d = this.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) {
      const summary = d.querySelector(':scope > summary');
      if (!d.open && !(summary !== null && summary.contains(this))) return new DOMRect(0, 0, 0, 0);
    }
    const offset = this.classList.contains('after') ? shift : 0;
    return new DOMRect(0, SC_TOP + Number(y) + offset - top, 400, 24);
  });

  return {
    root,
    scroller,
    preview,
    rows,
    current: () => rows().filter((r) => r.getAttribute('aria-current') === 'true').map((r) => r.textContent ?? ''),
    marked: () => rows().filter((r) => r.hasAttribute('aria-current')).length,
    measured: () => measured,
    setShift: (px) => {
      shift = px;
    },
  };
};

const make = (s: Stage, onJump: (top: number) => void = (y) => void (s.scroller.scrollTop = y)): Outline =>
  createOutline(s.root, { preview: s.preview, scroller: s.scroller, onJump });

/** 利用者がスクロールし、次のフレームまで進める */
const scrollTo = (s: Stage, y: number): void => {
  s.scroller.scrollTop = y;
  s.scroller.dispatchEvent(new Event('scroll'));
  vi.advanceTimersToNextFrame();
};
/** ブラウザが、今の位置のまま scroll を送る */
const echo = (s: Stage): void => {
  s.scroller.dispatchEvent(new Event('scroll'));
  vi.advanceTimersToNextFrame();
};
const rowNamed = (s: Stage, name: string): HTMLButtonElement => {
  const r = s.rows().find((x) => x.textContent === name);
  if (r === undefined) throw new Error(`行が無い: ${name}`);
  return r;
};

/** 偽の ResizeObserver。fire() で、観察しているものすべての知らせを送る */
class FakeResizeObserver {
  static all: FakeResizeObserver[] = [];
  targets: Element[] = [];
  disconnected = false;
  constructor(private readonly callback: (entries: unknown[], observer: unknown) => void) {
    FakeResizeObserver.all.push(this);
  }
  observe(target: Element): void {
    this.targets.push(target);
  }
  unobserve(target: Element): void {
    this.targets = this.targets.filter((t) => t !== target);
  }
  disconnect(): void {
    this.disconnected = true;
    this.targets = [];
  }
  static fire(): number {
    let n = 0;
    for (const o of FakeResizeObserver.all) {
      if (o.disconnected || o.targets.length === 0) continue;
      o.callback([], o);
      n += 1;
    }
    return n;
  }
}

const FOUR = '<h1 data-y="0">あ</h1><h2 data-y="300">い</h2><h2 data-y="950">う</h2><h2 data-y="970">え</h2>';

let scrollIntoView: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  scrollIntoView = vi.fn();
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView });
  FakeResizeObserver.all = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (Element.prototype as unknown as Record<string, unknown>)['scrollIntoView'];
  document.body.replaceChildren();
});

// ================================================================ 印の付け方
describe('今いる見出しの行に aria-current="true"（§5.3、§6 T05 うまくいく場合）', () => {
  it('出した直後: 先頭なら最初の見出しに印。ほかの行には aria-current が無い', () => {
    const s = stage(FOUR);
    make(s).setVisible(true);
    expect(s.current()).toEqual(['あ']);
    expect(s.marked()).toBe(1);
  });

  it('スクロールに合わせて印が動く（下へ・上へ）。印はいつも 1 行だけ', () => {
    const s = stage(FOUR);
    make(s).setVisible(true);
    // 1000 px・見える 100 px: max 900、最後の 1 画面は 800〜900。320 では referenceTop = 320、見る所 328
    scrollTo(s, 320);
    expect(s.current()).toEqual(['い']);
    expect(s.marked()).toBe(1);
    scrollTo(s, 0);
    expect(s.current()).toEqual(['あ']);
    expect(s.marked()).toBe(1);
    scrollTo(s, 500);
    expect(s.current()).toEqual(['い']);
    expect(s.marked()).toBe(1);
  });

  it('境界: 見る所は referenceTop + 8 px。上端がちょうどそこなら印、1 px 下なら前の見出し', () => {
    // scrollTop 300（最後の 1 画面より前なので referenceTop = 300）、見る所 = 308
    const a = stage('<h1 data-y="0">あ</h1><h2 data-y="308">い</h2>', 2000);
    make(a).setVisible(true);
    scrollTo(a, 300);
    expect(a.current()).toEqual(['い']);

    const b = stage('<h1 data-y="0">あ</h1><h2 data-y="309">い</h2>', 2000);
    make(b).setVisible(true);
    scrollTo(b, 300);
    expect(b.current()).toEqual(['あ']);
  });

  it('いちばん下までスクロールすると、上端まで来ない短い最後の節の見出しにも印が付く', () => {
    const s = stage(FOUR);
    make(s).setVisible(true);
    // 900（末尾）: referenceTop = 900 + (900 − 800) ÷ 100 × 100 = 1000、見る所 1008 → え（970）
    scrollTo(s, 900);
    expect(s.current()).toEqual(['え']);
    // 890: referenceTop = 890 + 90 = 980、見る所 988 → え
    scrollTo(s, 890);
    expect(s.current()).toEqual(['え']);
    // 850: referenceTop = 850 + 50 = 900、見る所 908 → い
    scrollTo(s, 850);
    expect(s.current()).toEqual(['い']);
  });

  it('まだどの見出しにも届いていなければ、見える最初の見出し', () => {
    const s = stage('<p>前書き</p><h1 data-y="500">あ</h1><h2 data-y="800">い</h2>', 2000);
    make(s).setVisible(true);
    expect(s.current()).toEqual(['あ']);
  });

  it('閉じた <details> の中の見出しには印を付けない（過ぎても、前の見える見出しのまま。最初でも飛ばす）', () => {
    const s = stage(
      '<details><summary>s</summary><h2 data-y="0">隠れ0</h2></details>' +
        '<h1 data-y="100">あ</h1>' +
        '<details><summary>s</summary><h2 data-y="300">隠れ</h2></details>' +
        '<h2 data-y="600">う</h2>',
      2000,
    );
    make(s).setVisible(true);
    expect(s.current()).toEqual(['あ']);
    scrollTo(s, 400);
    expect(s.current()).toEqual(['あ']);
    scrollTo(s, 600);
    expect(s.current()).toEqual(['う']);
  });

  it('見出しが無い・見える見出しが無いときは、どの行にも印を付けず、例外も出さない', () => {
    const none = stage('<p>本文だけ</p>');
    make(none).setVisible(true);
    expect(none.marked()).toBe(0);
    expect(() => scrollTo(none, 300)).not.toThrow();
    expect(none.root.querySelectorAll('[aria-current]').length).toBe(0);

    const hidden = stage('<details><summary>s</summary><h2 data-y="0">隠れ</h2><h2 data-y="50">隠れ2</h2></details>');
    make(hidden).setVisible(true);
    scrollTo(hidden, 100);
    expect(hidden.marked()).toBe(0);
  });

  it('同じ文字の見出しが 2 つあっても、今いる方の行に印', () => {
    const s = stage('<h2 data-y="0">同じ</h2><h2 data-y="500">同じ</h2>', 2000);
    make(s).setVisible(true);
    scrollTo(s, 600);
    const rows = s.rows();
    expect(rows[0]!.getAttribute('aria-current')).toBeNull();
    expect(rows[1]!.getAttribute('aria-current')).toBe('true');
  });

  it('1 つのフレームの中の何回もの scroll は、1 回にまとめて測る', () => {
    const one = stage(FOUR);
    make(one).setVisible(true);
    const before1 = one.measured();
    scrollTo(one, 320);
    const once = one.measured() - before1;
    expect(once).toBeGreaterThan(0);

    const many = stage(FOUR);
    make(many).setVisible(true);
    const before2 = many.measured();
    for (const y of [100, 200, 320]) {
      many.scroller.scrollTop = y;
      many.scroller.dispatchEvent(new Event('scroll'));
    }
    vi.advanceTimersToNextFrame();
    expect(many.measured() - before2).toBe(once);
    expect(many.current()).toEqual(['い']);
  });
});

describe('refresh と高さの変化で付け直す（§5.3「印を付け直すとき」）', () => {
  it('refresh で本文が替わると、新しい本文の今いる見出しに印（その場で）', () => {
    const s = stage(FOUR, 2000);
    const o = make(s);
    o.setVisible(true);
    scrollTo(s, 320);
    expect(s.current()).toEqual(['い']);
    s.preview.innerHTML = '<h1 data-y="0">か</h1><h2 data-y="100">き</h2><h2 data-y="1000">く</h2>';
    o.refresh();
    expect(s.current()).toEqual(['き']);
    expect(s.marked()).toBe(1);
  });

  it('refresh で見出しが無くなれば、印も無くなる。また増えれば付く', () => {
    const s = stage(FOUR);
    const o = make(s);
    o.setVisible(true);
    s.preview.innerHTML = '<p>なし</p>';
    o.refresh();
    expect(s.marked()).toBe(0);
    s.preview.innerHTML = '<h1 data-y="0">戻った</h1>';
    o.refresh();
    expect(s.current()).toEqual(['戻った']);
  });

  it('ResizeObserver があれば、表示画面の高さが変わった（図や画像を描き終えた）ときに付け直す', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const s = stage('<h1 data-y="0">あ</h1><h2 class="after" data-y="300">い</h2><h2 class="after" data-y="600">う</h2>', 2000);
    make(s).setVisible(true);
    scrollTo(s, 350); // 見る所 358 → い
    expect(s.current()).toEqual(['い']);
    s.setShift(100); // あ の下の画像が描けて、い・う が 100 px 下がった（い は 400）
    expect(FakeResizeObserver.fire()).toBeGreaterThan(0);
    vi.advanceTimersToNextFrame();
    expect(s.current()).toEqual(['あ']);
  });

  it('ResizeObserver が無くても、作る・出す・スクロールで例外を出さない', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const s = stage(FOUR);
    expect(() => make(s).setVisible(true)).not.toThrow();
    expect(() => scrollTo(s, 320)).not.toThrow();
    expect(s.current()).toEqual(['い']);
  });
});

// ================================================================ 隠している間
describe('隠している間は、スクロールでも高さの変化でも見出しを測らない（§5.2、§5.3）', () => {
  it('一度も出していないとき、scroll と高さの変化の後にフレームが進んでも、見出しを測らず、印も無い', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const s = stage(FOUR);
    make(s);
    scrollTo(s, 320);
    FakeResizeObserver.fire();
    vi.advanceTimersByTime(100);
    expect(s.measured()).toBe(0);
    expect(s.marked()).toBe(0);
  });

  it('出してから隠すと、その後は測らない。もう一度出すと、その時の位置で印を付ける', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const s = stage(FOUR);
    const o = make(s);
    o.setVisible(true);
    o.setVisible(false);
    const before = s.measured();
    scrollTo(s, 320);
    FakeResizeObserver.fire();
    vi.advanceTimersByTime(100);
    expect(s.measured()).toBe(before);
    o.setVisible(true);
    expect(s.current()).toEqual(['い']);
  });

  it('隠す直前の scroll のフレームが、隠した後に来ても測らない', () => {
    const s = stage(FOUR);
    const o = make(s);
    o.setVisible(true);
    s.scroller.scrollTop = 320;
    s.scroller.dispatchEvent(new Event('scroll'));
    o.setVisible(false);
    const before = s.measured();
    vi.advanceTimersByTime(100);
    expect(s.measured()).toBe(before);
  });
});

// ================================================================ 押した印
describe('押した直後は押した見出しに印を付け、利用者が動かすまで保つ（§5.3、§6 T05 うまくいかない場合）', () => {
  it('末尾の短い節の見出しを押すと、計算では別の見出しになる位置でも、押した見出しに印。跳ね返りの scroll でも保つ', () => {
    const s = stage(FOUR);
    make(s).setVisible(true);
    // う（950）を押す: 表示画面は動ける所（900）まで。900 の見る所は 1008 なので、計算では え
    rowNamed(s, 'う').click();
    expect(s.scroller.scrollTop).toBe(900);
    expect(s.current()).toEqual(['う']);
    echo(s);
    expect(s.current()).toEqual(['う']);
    vi.advanceTimersByTime(500);
    echo(s);
    expect(s.current()).toEqual(['う']);
    expect(s.marked()).toBe(1);
  });

  it('いちばん下の見出しを押すと、その見出しに印', () => {
    const s = stage(FOUR);
    make(s).setVisible(true);
    rowNamed(s, 'え').click();
    echo(s);
    expect(s.current()).toEqual(['え']);
  });

  it('下にいる時に最初の見出しを押すと、最初の見出しに印', () => {
    const s = stage(FOUR);
    make(s).setVisible(true);
    scrollTo(s, 900);
    rowNamed(s, 'あ').click();
    echo(s);
    expect(s.current()).toEqual(['あ']);
  });

  it('境界: 押した後の位置から 1 px だけ動いても保ち、2 px 動けば（1 px より大きく）今いる見出しに戻る', () => {
    const s = stage(FOUR);
    make(s).setVisible(true);
    rowNamed(s, 'う').click(); // 900
    scrollTo(s, 899);
    expect(s.current()).toEqual(['う']);
    // 898: referenceTop = 898 + 98 = 996、見る所 1004 → え
    scrollTo(s, 898);
    expect(s.current()).toEqual(['え']);
    // 一度終わったら、元の位置に戻っても押した印には戻らない
    scrollTo(s, 900);
    expect(s.current()).toEqual(['え']);
  });

  it('下へ動いた場合も同じ（表示画面が動かなかった押し方で、+1 px は保ち、+2 px で終わる）', () => {
    const s = stage(FOUR);
    make(s, () => {}).setVisible(true); // 動かさない onJump
    rowNamed(s, 'え').click();
    expect(s.current()).toEqual(['え']);
    scrollTo(s, 1);
    expect(s.current()).toEqual(['え']);
    scrollTo(s, 2);
    expect(s.current()).toEqual(['あ']);
  });

  it('押した後に高さが変わっても（ResizeObserver）、利用者が動かすまで押した印を保つ', () => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const s = stage(FOUR);
    make(s).setVisible(true);
    rowNamed(s, 'う').click();
    FakeResizeObserver.fire();
    vi.advanceTimersToNextFrame();
    expect(s.current()).toEqual(['う']);
  });

  it('refresh でも、押した印は終わる', () => {
    const s = stage(FOUR);
    const o = make(s);
    o.setVisible(true);
    rowNamed(s, 'う').click();
    expect(s.current()).toEqual(['う']);
    o.refresh();
    expect(s.current()).toEqual(['え']);
  });

  it('続けて別の見出しを押すと、後に押した見出しに印（前の印は消える）', () => {
    const s = stage(FOUR);
    make(s).setVisible(true);
    rowNamed(s, 'う').click();
    rowNamed(s, 'い').click();
    echo(s);
    expect(s.current()).toEqual(['い']);
    expect(s.marked()).toBe(1);
    rowNamed(s, 'う').click();
    echo(s);
    expect(s.current()).toEqual(['う']);
    expect(s.marked()).toBe(1);
  });
});

// ================================================================ 目次の中だけのスクロール
describe('印の行が見えなければ、目次の中だけをスクロールする（§5.3、§6 T05 うまくいかない場合）', () => {
  /** 見出し 20 個（100 px ごと）。中身 2100 px・見える 100 px（max 2000、最後の 1 画面は 1900〜2000）。目次の行は 20 × 20 = 400 px */
  const many = (): Stage =>
    stage(Array.from({ length: 20 }, (_, i) => `<h2 data-y="${i * 100}">見出し${i}</h2>`).join(''), 2100);
  /** 行が目次の見える範囲に収まっている */
  const visibleInRoot = (s: Stage, name: string): boolean => {
    const r = rowNamed(s, name).getBoundingClientRect();
    return r.top >= ROOT_TOP && r.bottom <= ROOT_TOP + ROOT_VIEW;
  };

  it('下の方の見出しに印が移ると、目次の中がスクロールして印の行が見える。表示画面・窓は動かない', () => {
    const s = many();
    make(s).setVisible(true);
    const scrollTo0 = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const scrollBy0 = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const active = document.activeElement;
    scrollTo(s, 1500); // 見る所 1508 → 見出し15（目次の行の上端 300 px）
    expect(s.current()).toEqual(['見出し15']);
    expect(s.root.scrollTop).toBeGreaterThan(0);
    expect(visibleInRoot(s, '見出し15')).toBe(true);
    expect(s.scroller.scrollTop).toBe(1500);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scrollTo0).not.toHaveBeenCalled();
    expect(scrollBy0).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(active);
  });

  it('上へ戻ると、目次の中も戻って印の行が見える', () => {
    const s = many();
    make(s).setVisible(true);
    scrollTo(s, 1500);
    scrollTo(s, 100); // 見出し1
    expect(s.current()).toEqual(['見出し1']);
    expect(visibleInRoot(s, '見出し1')).toBe(true);
    scrollTo(s, 0);
    expect(visibleInRoot(s, '見出し0')).toBe(true);
    expect(s.root.scrollTop).toBe(0);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('印の行がすでに見えていれば、目次をスクロールしない', () => {
    const s = many();
    make(s).setVisible(true);
    scrollTo(s, 200); // 見出し2（行 40〜60 px。見える範囲 0〜100 の中）
    expect(s.current()).toEqual(['見出し2']);
    expect(s.root.scrollTop).toBe(0);
    scrollTo(s, 1500);
    const at = s.root.scrollTop;
    // 同じ見出しの中で動いても（印の行は見えたまま）、目次は動かない
    scrollTo(s, 1550);
    expect(s.current()).toEqual(['見出し15']);
    expect(s.root.scrollTop).toBe(at);
  });

  it('refresh で付け直した印も、目次の中だけをスクロールして見せる', () => {
    const s = many();
    const o = make(s);
    o.setVisible(true);
    s.scroller.scrollTop = 1800; // 知らせない
    o.refresh();
    expect(s.current()).toEqual(['見出し18']);
    expect(visibleInRoot(s, '見出し18')).toBe(true);
    expect(s.scroller.scrollTop).toBe(1800);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('目次を押しても、scrollIntoView・窓のスクロールは使わない', () => {
    const s = many();
    make(s).setVisible(true);
    const scrollTo0 = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    rowNamed(s, '見出し3').click();
    echo(s);
    expect(s.current()).toEqual(['見出し3']);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scrollTo0).not.toHaveBeenCalled();
  });
});
