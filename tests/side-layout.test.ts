import { describe, expect, it } from 'vitest';
import { SECTION_MIN_HEIGHT, clampSplit, parseSidePrefs, type SidePrefs } from '../src/core/side-layout';

// 指示書 §5.6「判断だけの部分（src/core/side-layout.ts）」と §6 T08 の「markmaid.side が壊れていても始まる」
// 「境目を上や下の端まで引いても、どちらの段も消えない」。
// 境目の値の計算は、設計メモ T08「仕様の解釈」の「高さの割合の式」:
//   height > 2 × 80 のとき  clampSplit(s, height) = min(1 − 80 / height, max(80 / height, s))
//   height ≤ 160（0・負・NaN も）のとき 0.5

const DEFAULTS: SidePrefs = { folderOpen: true, split: 0.5 };

describe('SECTION_MIN_HEIGHT（§5.6）', () => {
  it('段の最小の高さは 80 px', () => {
    expect(SECTION_MIN_HEIGHT).toBe(80);
  });
});

describe('parseSidePrefs: 読めるとき（§5.6「localStorage の markmaid.side」）', () => {
  it('{"folderOpen":true,"split":0.5} と、ほかの値の組をそのまま読む', () => {
    expect(parseSidePrefs('{"folderOpen":true,"split":0.5}')).toEqual({ folderOpen: true, split: 0.5 });
    expect(parseSidePrefs('{"folderOpen":false,"split":0.3}')).toEqual({ folderOpen: false, split: 0.3 });
    expect(parseSidePrefs('{"split":0.7,"folderOpen":false}')).toEqual({ folderOpen: false, split: 0.7 });
  });

  it('split は 0 より大きく 1 より小さければ、端に近くても読む（収めるのは clampSplit の役目）', () => {
    expect(parseSidePrefs('{"folderOpen":true,"split":0.0001}').split).toBe(0.0001);
    expect(parseSidePrefs('{"folderOpen":true,"split":0.9999}').split).toBe(0.9999);
  });

  it('知らない項目があっても、folderOpen と split だけを返す', () => {
    expect(parseSidePrefs('{"folderOpen":false,"split":0.4,"extra":1,"visible":false}')).toEqual({ folderOpen: false, split: 0.4 });
  });
});

describe('parseSidePrefs: 壊れているとき（§5.6「項目ごとに読み、…その項目だけ既定」、§6 T08 うまくいかない場合）', () => {
  it.each([[null], [''], ['{'], ['not json'], ['null'], ['3'], ['"x"'], ['true'], ['[]'], ['[true,0.3]'], ['{}']])(
    '%s なら、既定（folderOpen: true、split: 0.5）',
    (raw) => {
      expect(parseSidePrefs(raw)).toEqual(DEFAULTS);
    },
  );

  it('folderOpen だけが壊れていれば、folderOpen だけ既定にし、split は読む', () => {
    expect(parseSidePrefs('{"folderOpen":"false","split":0.25}')).toEqual({ folderOpen: true, split: 0.25 });
    expect(parseSidePrefs('{"folderOpen":0,"split":0.25}')).toEqual({ folderOpen: true, split: 0.25 });
    expect(parseSidePrefs('{"folderOpen":null,"split":0.25}')).toEqual({ folderOpen: true, split: 0.25 });
    expect(parseSidePrefs('{"split":0.25}')).toEqual({ folderOpen: true, split: 0.25 });
  });

  it('split だけが壊れていれば、split だけ既定にし、folderOpen は読む', () => {
    expect(parseSidePrefs('{"folderOpen":false,"split":"0.3"}')).toEqual({ folderOpen: false, split: 0.5 });
    expect(parseSidePrefs('{"folderOpen":false,"split":null}')).toEqual({ folderOpen: false, split: 0.5 });
    expect(parseSidePrefs('{"folderOpen":false,"split":[0.3]}')).toEqual({ folderOpen: false, split: 0.5 });
    expect(parseSidePrefs('{"folderOpen":false}')).toEqual({ folderOpen: false, split: 0.5 });
  });

  it('split が 0 より大きく 1 より小さくなければ既定（0・1・負・1 より大きい・無限大）', () => {
    for (const s of ['0', '1', '-0.1', '-1', '1.5', '9', '1e400', '-1e400']) {
      expect(parseSidePrefs(`{"folderOpen":false,"split":${s}}`), s).toEqual({ folderOpen: false, split: 0.5 });
    }
  });
});

describe('clampSplit: どちらの段も SECTION_MIN_HEIGHT 以上にする（§5.6）', () => {
  it('高さ 1000: 0.08〜0.92 の中はそのまま', () => {
    expect(clampSplit(0.5, 1000)).toBe(0.5);
    expect(clampSplit(0.3, 1000)).toBe(0.3);
    expect(clampSplit(0.08, 1000)).toBeCloseTo(0.08, 10);
    expect(clampSplit(0.92, 1000)).toBeCloseTo(0.92, 10);
  });

  it('高さ 1000: 上の端より上（0.08 未満・負）は 80 / 1000 = 0.08、下の端より下（0.92 より大）は 1 − 0.08 = 0.92', () => {
    expect(clampSplit(0.0799, 1000)).toBeCloseTo(0.08, 10);
    expect(clampSplit(0, 1000)).toBeCloseTo(0.08, 10);
    expect(clampSplit(-1, 1000)).toBeCloseTo(0.08, 10);
    expect(clampSplit(0.9201, 1000)).toBeCloseTo(0.92, 10);
    expect(clampSplit(1, 1000)).toBeCloseTo(0.92, 10);
    expect(clampSplit(2, 1000)).toBeCloseTo(0.92, 10);
  });

  it('高さ 400: 範囲は 80 / 400 = 0.2 〜 0.8', () => {
    expect(clampSplit(0.5, 400)).toBe(0.5);
    expect(clampSplit(0.1, 400)).toBeCloseTo(0.2, 10);
    expect(clampSplit(0.95, 400)).toBeCloseTo(0.8, 10);
  });

  it('高さ 161（最小の 2 倍をわずかに超える）: 範囲は 80 / 161 〜 1 − 80 / 161', () => {
    expect(clampSplit(0.9, 161)).toBeCloseTo(1 - 80 / 161, 10);
    expect(clampSplit(0.1, 161)).toBeCloseTo(80 / 161, 10);
    expect(clampSplit(0.5, 161)).toBe(0.5);
  });

  it.each([[160], [100], [80], [1], [0], [-1], [Number.NaN]])('高さ %s（最小の 2 倍の 160 以下・NaN）なら、割合に関係なく 0.5', (height) => {
    for (const s of [0, 0.1, 0.5, 0.9, 1, -1, 2]) {
      expect(clampSplit(s, height), `split ${s}`).toBe(0.5);
    }
  });

  it('収めた後は、どちらの段も 80 px 以上（高さ 161〜2000、割合 −1〜2 の組）', () => {
    for (const height of [161, 200, 333, 1000, 2000]) {
      for (const s of [-1, 0, 0.01, 0.3, 0.5, 0.77, 0.99, 1, 2]) {
        const got = clampSplit(s, height);
        expect(got * height, `上の段 ${height}・${s}`).toBeGreaterThanOrEqual(80 - 1e-9);
        expect((1 - got) * height, `下の段 ${height}・${s}`).toBeGreaterThanOrEqual(80 - 1e-9);
      }
    }
  });
});
