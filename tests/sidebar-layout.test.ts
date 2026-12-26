import { describe, expect, it } from 'vitest';
import { isFindKey, isSidebarKey, shortcutFor, tabKeyFor, type KeyInput } from '../src/core/shortcuts';
import { clampSidebarWidth, parseSidebarPrefs, type SidebarPrefs } from '../src/core/sidebar-layout';

// 指示書 §4.5 の clampSidebarWidth・parseSidebarPrefs と、§3.5 の isSidebarKey。
// 境目の値の計算は、設計メモ T04「仕様の解釈」の「幅の境目」。

const DEFAULTS: SidebarPrefs = { visible: true, width: 240 };

describe('幅の範囲（§4.5「最小 160、最大は 480 と ウィンドウの幅 − 260 の小さい方（160 より小さくしない）、既定 240」）', () => {
  it('広いウィンドウ（1200）: 最大は 480。範囲の中はそのまま', () => {
    expect(clampSidebarWidth(240, 1200)).toBe(240);
    expect(clampSidebarWidth(300, 1200)).toBe(300);
    expect(clampSidebarWidth(160, 1200)).toBe(160);
    expect(clampSidebarWidth(480, 1200)).toBe(480);
  });

  it('最小の 160 より小さければ 160、480 より大きければ 480', () => {
    expect(clampSidebarWidth(159, 1200)).toBe(160);
    expect(clampSidebarWidth(0, 1200)).toBe(160);
    expect(clampSidebarWidth(-50, 1200)).toBe(160);
    expect(clampSidebarWidth(481, 1200)).toBe(480);
    expect(clampSidebarWidth(9999, 1200)).toBe(480);
  });

  it('ウィンドウの幅 − 260 が 480 になる境目（740 と 739）', () => {
    expect(clampSidebarWidth(480, 740)).toBe(480);
    expect(clampSidebarWidth(480, 739)).toBe(479);
    expect(clampSidebarWidth(479, 739)).toBe(479);
  });

  it('狭いウィンドウ（600）では、最大が 600 − 260 = 340', () => {
    expect(clampSidebarWidth(480, 600)).toBe(340);
    expect(clampSidebarWidth(341, 600)).toBe(340);
    expect(clampSidebarWidth(340, 600)).toBe(340);
    expect(clampSidebarWidth(300, 600)).toBe(300);
  });

  it('いちばん小さいウィンドウ（420）では 420 − 260 = 160 で、どの幅も 160', () => {
    expect(clampSidebarWidth(480, 420)).toBe(160);
    expect(clampSidebarWidth(240, 420)).toBe(160);
    expect(clampSidebarWidth(100, 420)).toBe(160);
  });

  it('ウィンドウの幅 − 260 が 160 より小さくても、160 より小さくしない（419・100）', () => {
    expect(clampSidebarWidth(240, 419)).toBe(160);
    expect(clampSidebarWidth(480, 100)).toBe(160);
    expect(clampSidebarWidth(10, 100)).toBe(160);
  });

  it('数でない（NaN）ときは既定の 240', () => {
    expect(clampSidebarWidth(Number.NaN, 1200)).toBe(240);
    expect(clampSidebarWidth(Number('x'), 600)).toBe(240);
  });
});

describe('覚えた値の読み取り（§4.5「読めない・形が違う項目は既定の値（visible: true、width: 240）」）', () => {
  it('正しい形なら、その値', () => {
    expect(parseSidebarPrefs('{"visible":false,"width":300}')).toEqual({ visible: false, width: 300 });
    expect(parseSidebarPrefs('{"visible":true,"width":160}')).toEqual({ visible: true, width: 160 });
    expect(parseSidebarPrefs(JSON.stringify({ visible: false, width: 480 }))).toEqual({ visible: false, width: 480 });
  });

  it('ほかの項目があっても、visible と width だけを返す', () => {
    expect(parseSidebarPrefs('{"visible":false,"width":300,"other":1}')).toEqual({ visible: false, width: 300 });
  });

  it('まだ覚えていない（null）・空・JSON でない・オブジェクトでないときは、既定の値', () => {
    for (const raw of [null, '', '{', 'not json', 'null', '[]', '[false,300]', '0', '"x"', 'true']) {
      expect(parseSidebarPrefs(raw), String(raw)).toEqual(DEFAULTS);
    }
  });

  it('項目ごとに、形が違うものだけを既定の値にする', () => {
    expect(parseSidebarPrefs('{"visible":false}')).toEqual({ visible: false, width: 240 });
    expect(parseSidebarPrefs('{"width":320}')).toEqual({ visible: true, width: 320 });
    expect(parseSidebarPrefs('{"visible":"false","width":320}')).toEqual({ visible: true, width: 320 });
    expect(parseSidebarPrefs('{"visible":0,"width":320}')).toEqual({ visible: true, width: 320 });
    expect(parseSidebarPrefs('{"visible":false,"width":"300"}')).toEqual({ visible: false, width: 240 });
    expect(parseSidebarPrefs('{"visible":false,"width":null}')).toEqual({ visible: false, width: 240 });
    expect(parseSidebarPrefs('{"visible":"no","width":"x"}')).toEqual(DEFAULTS);
    expect(parseSidebarPrefs('{}')).toEqual(DEFAULTS);
  });
});

const key = (o: Partial<KeyInput>): KeyInput => ({
  key: 'b',
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  ...o,
});

describe('一覧を出す・隠すキー（§3.5「macOS は Cmd+B、Windows は Ctrl+B」、§4.5「Shift・Alt・変換中は false」）', () => {
  it('macOS は Cmd+B。Ctrl+B と Cmd+Ctrl+B は false', () => {
    expect(isSidebarKey(key({ metaKey: true }), true)).toBe(true);
    expect(isSidebarKey(key({ metaKey: true, key: 'B' }), true)).toBe(true);
    expect(isSidebarKey(key({ ctrlKey: true }), true)).toBe(false);
    expect(isSidebarKey(key({ metaKey: true, ctrlKey: true }), true)).toBe(false);
  });

  it('Windows は Ctrl+B（大文字の B でも）。Win キー（meta）+B と Ctrl+Win+B は false', () => {
    expect(isSidebarKey(key({ ctrlKey: true }), false)).toBe(true);
    expect(isSidebarKey(key({ ctrlKey: true, key: 'B' }), false)).toBe(true);
    expect(isSidebarKey(key({ metaKey: true }), false)).toBe(false);
    expect(isSidebarKey(key({ metaKey: true, ctrlKey: true }), false)).toBe(false);
  });

  for (const isMac of [true, false]) {
    const mod = isMac ? { metaKey: true } : { ctrlKey: true };
    it(`${isMac ? 'macOS' : 'Windows'}: Shift・Alt・変換中は false。修飾キーが無い B、ほかの文字も false`, () => {
      expect(isSidebarKey(key({ ...mod, shiftKey: true }), isMac)).toBe(false);
      expect(isSidebarKey(key({ ...mod, shiftKey: true, key: 'B' }), isMac)).toBe(false);
      expect(isSidebarKey(key({ ...mod, altKey: true }), isMac)).toBe(false);
      expect(isSidebarKey(key({ ...mod, isComposing: true }), isMac)).toBe(false);
      expect(isSidebarKey(key({}), isMac)).toBe(false);
      for (const k of ['v', 'n', 'Tab', 'Enter']) expect(isSidebarKey(key({ ...mod, key: k }), isMac), k).toBe(false);
    });

    it(`${isMac ? 'macOS' : 'Windows'}: Mod+B は、ほかのショートカット（保存・開く・モード・検索・タブ）に当たらない`, () => {
      const input = key(mod);
      expect(shortcutFor(input, isMac)).toBeNull();
      expect(isFindKey(input, isMac)).toBe(false);
      expect(tabKeyFor(input, isMac)).toBeNull();
    });
  }
});
