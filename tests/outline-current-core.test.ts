// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { currentHeading } from '../src/core/outline';

// 指示書 §5.1 の currentHeading（T05）。
// tops は見出しの上端（中身の上端からの px、上から順）。null は見えない見出し（閉じた <details> の中など）。
// 「y 以下の最後の見出しの番号。まだどれも y に届いていなければ、見える最初の見出し。見える見出しが無ければ −1」。
// 境界: top <= y なら「届いた」。top = y + 1 は届いていない（設計メモ T05「仕様の解釈」）。

describe('currentHeading（§5.1）', () => {
  it('見出しが 0 件なら −1', () => {
    expect(currentHeading([], 0)).toBe(-1);
    expect(currentHeading([], 1000)).toBe(-1);
  });

  it('見える見出しが無い（すべて null）なら −1', () => {
    expect(currentHeading([null], 0)).toBe(-1);
    expect(currentHeading([null, null, null], 500)).toBe(-1);
  });

  it('見出しが 1 件: 届いていても、届いていなくても、その見出し', () => {
    expect(currentHeading([100], 0)).toBe(0);
    expect(currentHeading([100], 100)).toBe(0);
    expect(currentHeading([100], 5000)).toBe(0);
  });

  it('2 件以上: y 以下の最後の見出し', () => {
    const tops = [0, 300, 950, 970];
    expect(currentHeading(tops, 8)).toBe(0);
    expect(currentHeading(tops, 328)).toBe(1);
    expect(currentHeading(tops, 960)).toBe(2);
    expect(currentHeading(tops, 1008)).toBe(3);
  });

  it('境界: 上端がちょうど y なら届いている。y より 1 大きければ届いていない', () => {
    expect(currentHeading([0, 308], 308)).toBe(1);
    expect(currentHeading([0, 309], 308)).toBe(0);
  });

  it('まだどれも y に届いていなければ、見える最初の見出し（null を飛ばす）', () => {
    expect(currentHeading([50, 90], 0)).toBe(0);
    expect(currentHeading([null, 50, 90], 0)).toBe(1);
    expect(currentHeading([null, null, 50], 10)).toBe(2);
    expect(currentHeading([200, 300], -100)).toBe(0);
  });

  it('null の見出しは、y を過ぎた位置にあっても選ばない（その前の見える見出し）', () => {
    expect(currentHeading([0, 50, null, 90], 89)).toBe(1);
    expect(currentHeading([0, 50, null, 90], 90)).toBe(3);
    expect(currentHeading([0, null], 999)).toBe(0);
    expect(currentHeading([0, 40, null, null], 999)).toBe(1);
  });

  it('いちばん下を過ぎても、最後の見える見出し', () => {
    expect(currentHeading([0, 50, 90], 999)).toBe(2);
  });

  it('同じ上端の見出しが並ぶときは、y 以下の最後のもの', () => {
    expect(currentHeading([0, 100, 100, 200], 150)).toBe(2);
    expect(currentHeading([100, 100], 50)).toBe(0);
  });

  it('渡した配列を変えない', () => {
    const tops = [0, null, 90];
    currentHeading(tops, 50);
    expect(tops).toEqual([0, null, 90]);
  });
});
