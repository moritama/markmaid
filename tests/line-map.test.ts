import { describe, expect, it } from 'vitest';
import { lineAtTop, referenceTop, scrollTopFor, topOfLine, type LineMap, type ScrollBox } from '../src/core/line-map';

// 指示書 §4.2（src/core/line-map.ts）と §6 T02 の受け入れ条件を確かめる。
// 期待値の計算は design/T02.md「境界の値の計算」に式で書いた。

type Point = readonly [line: number, top: number];

/** 点の一覧から LineMap を作る。line(i)・top(i) を呼んだ回数を数える */
const mapOf = (points: readonly Point[]): LineMap & { calls: () => number } => {
  let calls = 0;
  const at = (i: number): Point => {
    calls++;
    const p = points[i];
    if (p === undefined) throw new Error(`範囲の外の点 ${i} を読んだ`);
    return p;
  };
  return {
    count: points.length,
    line: (i: number) => at(i)[0],
    top: (i: number) => at(i)[1],
    calls: () => calls,
  };
};

const box = (scrollTop: number, scrollHeight: number, clientHeight: number): ScrollBox => ({ scrollTop, scrollHeight, clientHeight });

describe('topOfLine・lineAtTop（点の間を割合で決める）', () => {
  const pts: Point[] = [
    [0, 0],
    [4, 100],
    [10, 400],
    [20, 500],
  ];

  it('点の上はその値、点の間は割合で決める（行は小数でよい）', () => {
    const m = mapOf(pts);
    expect(topOfLine(m, 0)).toBeCloseTo(0);
    expect(topOfLine(m, 1.5)).toBeCloseTo(37.5);
    expect(topOfLine(m, 2)).toBeCloseTo(50);
    expect(topOfLine(m, 4)).toBeCloseTo(100);
    expect(topOfLine(m, 7)).toBeCloseTo(250);
    expect(topOfLine(m, 10)).toBeCloseTo(400);
    expect(topOfLine(m, 15)).toBeCloseTo(450);
    expect(topOfLine(m, 20)).toBeCloseTo(500);

    expect(lineAtTop(m, 0)).toBeCloseTo(0);
    expect(lineAtTop(m, 50)).toBeCloseTo(2);
    expect(lineAtTop(m, 175)).toBeCloseTo(5.5);
    expect(lineAtTop(m, 250)).toBeCloseTo(7);
    expect(lineAtTop(m, 450)).toBeCloseTo(15);
    expect(lineAtTop(m, 500)).toBeCloseTo(20);
  });

  it('範囲の外は端の値', () => {
    const m = mapOf(pts);
    expect(topOfLine(m, -3)).toBeCloseTo(0);
    expect(topOfLine(m, 25)).toBeCloseTo(500);
    expect(lineAtTop(m, -10)).toBeCloseTo(0);
    expect(lineAtTop(m, 900)).toBeCloseTo(20);

    // 先頭の点が 0 でない場合も、手前は先頭の点の値
    const shifted = mapOf([
      [3, 40],
      [9, 100],
    ]);
    expect(topOfLine(shifted, 0)).toBeCloseTo(40);
    expect(lineAtTop(shifted, 0)).toBeCloseTo(3);
    expect(topOfLine(shifted, 50)).toBeCloseTo(100);
    expect(lineAtTop(shifted, 5000)).toBeCloseTo(9);
  });

  it('点が 0 個なら 0 を返し、点を読まない', () => {
    const m = mapOf([]);
    for (const v of [-1, 0, 3, 1e6]) {
      expect(topOfLine(m, v)).toBe(0);
      expect(lineAtTop(m, v)).toBe(0);
    }
    expect(m.calls()).toBe(0);
  });

  it('点が 1 個なら、どこでもその点の値（範囲の外は端の値）', () => {
    const m = mapOf([[5, 40]]);
    for (const v of [-1, 0, 5, 40, 99]) {
      expect(topOfLine(m, v)).toBeCloseTo(40);
      expect(lineAtTop(m, v)).toBeCloseTo(5);
    }
  });

  it('点が 2 個でも割合で決める', () => {
    const m = mapOf([
      [0, 0],
      [10, 200],
    ]);
    expect(topOfLine(m, 2.5)).toBeCloseTo(50);
    expect(lineAtTop(m, 150)).toBeCloseTo(7.5);
  });

  it('同じ行・同じ位置の点が続いても、NaN や無限大を返さず、前後の点の間の値になる', () => {
    const dup: Point[] = [
      [0, 0],
      [3, 60],
      [3, 90],
      [6, 90],
      [6, 90],
      [12, 210],
    ];
    const m = mapOf(dup);
    for (let t = -10; t <= 230; t += 2.5) expect(Number.isFinite(lineAtTop(m, t))).toBe(true);
    for (let l = -1; l <= 13; l += 0.25) expect(Number.isFinite(topOfLine(m, l))).toBe(true);

    // 同じ行（3）に 2 つの位置があるとき、その行の位置は 60〜90 のどれか
    const at3 = topOfLine(m, 3);
    expect(at3).toBeGreaterThanOrEqual(60);
    expect(at3).toBeLessThanOrEqual(90);
    // 同じ位置（90）に 2 つの行があるとき、その位置の行は 3〜6 のどれか
    const at90 = lineAtTop(m, 90);
    expect(at90).toBeGreaterThanOrEqual(3);
    expect(at90).toBeLessThanOrEqual(6);
    // 重なりの無い区間は割合で決まる
    expect(lineAtTop(m, 75)).toBeCloseTo(3);
    expect(topOfLine(m, 4.5)).toBeCloseTo(90);
    expect(topOfLine(m, 9)).toBeCloseTo(150);
    expect(lineAtTop(m, 150)).toBeCloseTo(9);
    expect(lineAtTop(m, 30)).toBeCloseTo(1.5);

    // すべての点が同じ
    const same = mapOf([
      [2, 10],
      [2, 10],
      [2, 10],
    ]);
    expect(topOfLine(same, 2)).toBeCloseTo(10);
    expect(lineAtTop(same, 10)).toBeCloseTo(2);
    for (const v of [-5, 0, 2, 10, 50]) {
      expect(Number.isFinite(topOfLine(same, v))).toBe(true);
      expect(Number.isFinite(lineAtTop(same, v))).toBe(true);
    }
  });

  it('下へ行くほど値は減らない（上から順）。逆に直すと元に戻る', () => {
    const m = mapOf(pts);
    let prevTop = -Infinity;
    let prevLine = -Infinity;
    for (let v = -2; v <= 22; v += 0.5) {
      const t = topOfLine(m, v);
      expect(t).toBeGreaterThanOrEqual(prevTop);
      prevTop = t;
      if (v >= 0 && v <= 20) expect(lineAtTop(m, t)).toBeCloseTo(v, 6);
    }
    for (let t = -20; t <= 520; t += 10) {
      const l = lineAtTop(m, t);
      expect(l).toBeGreaterThanOrEqual(prevLine);
      prevLine = l;
    }
  });

  it('点が多くても、二分探索で一部だけを読む（top も line も全部は呼ばない）', () => {
    // 点 i は (3i 行, 7i px)。i = 0〜9999
    const count = 10_000;
    let lineCalls = 0;
    let topCalls = 0;
    const big: LineMap = {
      count,
      line: (i: number) => {
        lineCalls++;
        return 3 * i;
      },
      top: (i: number) => {
        topCalls++;
        return 7 * i;
      },
    };
    // 7 × 5000 + 3.5 px は、点 5000 と 5001 の真ん中 → 3 × 5000 + 1.5 行
    expect(lineAtTop(big, 35_003.5)).toBeCloseTo(15_001.5);
    // 9001.5 行は、点 3000 と 3001 の真ん中 → 7 × 3000 + 3.5 px
    expect(topOfLine(big, 9001.5)).toBeCloseTo(21_003.5);
    expect(lineCalls).toBeLessThan(100);
    expect(topCalls).toBeLessThan(100);
  });
});

describe('referenceTop（もう一方と合わせる位置）', () => {
  // 長い文書: scrollHeight 3000、clientHeight 600 → max = 2400、zone = min(600, 2400) = 600、下端へ移り始めるのは 2400 − 600 = 1800
  it('先頭からは見えている範囲の上端（scrollTop）', () => {
    for (const t of [0, 1, 500, 1000, 1800]) expect(referenceTop(box(t, 3000, 600))).toBeCloseTo(t);
  });

  it('スクロールできる最後の 1 画面分の間に、少しずつ下端へ移り、最大で scrollHeight', () => {
    // 2100 + max(0, 2100 − 1800) ÷ 600 × 600 = 2400
    expect(referenceTop(box(2100, 3000, 600))).toBeCloseTo(2400);
    // 2400 + 600 ÷ 600 × 600 = 3000
    expect(referenceTop(box(2400, 3000, 600))).toBeCloseTo(3000);
  });

  it('最後の 1 画面より短い文書でも、式どおり（zone は max まで）', () => {
    // scrollHeight 900、clientHeight 600 → max = 300、zone = 300、移り始めは 0
    // 150 + 150 ÷ 300 × 600 = 450、300 + 300 ÷ 300 × 600 = 900
    expect(referenceTop(box(0, 900, 600))).toBeCloseTo(0);
    expect(referenceTop(box(150, 900, 600))).toBeCloseTo(450);
    expect(referenceTop(box(300, 900, 600))).toBeCloseTo(900);
  });

  it('スクロールしない長さなら 0（NaN にならない）', () => {
    expect(referenceTop(box(0, 600, 600))).toBe(0);
    expect(referenceTop(box(0, 400, 600))).toBe(0);
    expect(referenceTop(box(0, 0, 0))).toBe(0);
  });
});

describe('scrollTopFor（referenceTop の逆）', () => {
  it('referenceTop が y になる scrollTop を返す', () => {
    // 3000 / 600: 1800 以下はそのまま。それより下は t = (y + 1800) ÷ 2
    expect(scrollTopFor(0, box(0, 3000, 600))).toBeCloseTo(0);
    expect(scrollTopFor(1000, box(0, 3000, 600))).toBeCloseTo(1000);
    expect(scrollTopFor(1800, box(0, 3000, 600))).toBeCloseTo(1800);
    expect(scrollTopFor(2400, box(0, 3000, 600))).toBeCloseTo(2100);
    expect(scrollTopFor(3000, box(0, 3000, 600))).toBeCloseTo(2400);
    // 900 / 600: t = y ÷ 3
    expect(scrollTopFor(450, box(0, 900, 600))).toBeCloseTo(150);
  });

  it('今の scrollTop には左右されない', () => {
    expect(scrollTopFor(2400, box(777, 3000, 600))).toBeCloseTo(2100);
    expect(scrollTopFor(1000, box(2400, 3000, 600))).toBeCloseTo(1000);
  });

  it('0 から max に収める', () => {
    expect(scrollTopFor(-50, box(0, 3000, 600))).toBe(0);
    expect(scrollTopFor(99_999, box(0, 3000, 600))).toBeCloseTo(2400);
    expect(scrollTopFor(3001, box(0, 3000, 600))).toBeCloseTo(2400);
  });

  it('スクロールしない長さなら 0', () => {
    expect(scrollTopFor(300, box(0, 400, 600))).toBe(0);
    expect(scrollTopFor(0, box(0, 600, 600))).toBe(0);
    expect(scrollTopFor(50, box(0, 0, 0))).toBe(0);
  });

  it.each([
    [3000, 600],
    [900, 600],
    [601, 600],
    [12_345, 789],
  ])('scrollHeight %i・clientHeight %i: referenceTop は増え続け、scrollTopFor で元の scrollTop に戻る', (h, c) => {
    const max = h - c;
    let last = -Infinity;
    for (let k = 0; k <= 20; k++) {
      const t = (max * k) / 20;
      const y = referenceTop(box(t, h, c));
      expect(Number.isFinite(y)).toBe(true);
      expect(y).toBeGreaterThan(last);
      last = y;
      expect(scrollTopFor(y, box(0, h, c))).toBeCloseTo(t, 3);
    }
    expect(last).toBeCloseTo(h);
  });
});
