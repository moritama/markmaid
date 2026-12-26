import { describe, expect, it } from 'vitest';
import { isFindKey, shortcutFor, tabKeyFor, type KeyInput } from '../src/core/shortcuts';

// 指示書 §3.5 の tabKeyFor（表と、その下の箇条書き）。shortcutFor・isFindKey は変えない。

const key = (o: Partial<KeyInput>): KeyInput => ({
  key: 'Tab',
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  ...o,
});

describe('右・左のタブへ（Ctrl+Tab・Ctrl+Shift+Tab。macOS も Windows も同じ）', () => {
  for (const isMac of [true, false]) {
    describe(isMac ? 'macOS' : 'Windows', () => {
      it('Ctrl+Tab は next-tab、Ctrl+Shift+Tab は previous-tab', () => {
        expect(tabKeyFor(key({ ctrlKey: true }), isMac)).toBe('next-tab');
        expect(tabKeyFor(key({ ctrlKey: true, shiftKey: true }), isMac)).toBe('previous-tab');
      });

      it('Ctrl が無い Tab・Shift+Tab は null（フォーカスの移動を邪魔しない）', () => {
        expect(tabKeyFor(key({}), isMac)).toBeNull();
        expect(tabKeyFor(key({ shiftKey: true }), isMac)).toBeNull();
      });

      it('Alt（Option）を押しているとき・変換中は null', () => {
        expect(tabKeyFor(key({ ctrlKey: true, altKey: true }), isMac)).toBeNull();
        expect(tabKeyFor(key({ ctrlKey: true, shiftKey: true, altKey: true }), isMac)).toBeNull();
        expect(tabKeyFor(key({ ctrlKey: true, isComposing: true }), isMac)).toBeNull();
        expect(tabKeyFor(key({ ctrlKey: true, shiftKey: true, isComposing: true }), isMac)).toBeNull();
      });

      it('Ctrl と一緒でも、Tab と W 以外のキーは null', () => {
        for (const k of ['s', 'o', 'e', 'f', 'b', 'z', 'ArrowRight', 'PageDown']) {
          expect(tabKeyFor(key({ key: k, ctrlKey: true }), isMac), k).toBeNull();
        }
      });
    });
  }

  it('macOS の Cmd+Tab は null（OS のアプリの切り替え）', () => {
    expect(tabKeyFor(key({ metaKey: true }), true)).toBeNull();
    expect(tabKeyFor(key({ metaKey: true, shiftKey: true }), true)).toBeNull();
  });
});

describe('タブを閉じる', () => {
  it('Windows: Ctrl+W（小文字・大文字）は close-tab', () => {
    expect(tabKeyFor(key({ key: 'w', ctrlKey: true }), false)).toBe('close-tab');
    expect(tabKeyFor(key({ key: 'W', ctrlKey: true }), false)).toBe('close-tab');
  });

  it('Windows: Ctrl+Shift+W・Ctrl+Alt+W・変換中・Ctrl の無い W は null', () => {
    expect(tabKeyFor(key({ key: 'w', ctrlKey: true, shiftKey: true }), false)).toBeNull();
    expect(tabKeyFor(key({ key: 'W', ctrlKey: true, shiftKey: true }), false)).toBeNull();
    expect(tabKeyFor(key({ key: 'w', ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(tabKeyFor(key({ key: 'w', ctrlKey: true, isComposing: true }), false)).toBeNull();
    expect(tabKeyFor(key({ key: 'w' }), false)).toBeNull();
    // Windows の Win キー（metaKey）は Mod ではない
    expect(tabKeyFor(key({ key: 'w', metaKey: true }), false)).toBeNull();
  });

  it('macOS: Cmd+W はメニューが受けるので null。Ctrl+W（エディタの操作）も null', () => {
    expect(tabKeyFor(key({ key: 'w', metaKey: true }), true)).toBeNull();
    expect(tabKeyFor(key({ key: 'W', metaKey: true }), true)).toBeNull();
    expect(tabKeyFor(key({ key: 'w', ctrlKey: true }), true)).toBeNull();
    expect(tabKeyFor(key({ key: 'w', metaKey: true, shiftKey: true }), true)).toBeNull();
  });
});

describe('今あるキーの判定は変えない（§3.5「shortcutFor・isFindKey は変えない」）', () => {
  it('shortcutFor は W・Tab に反応しない。保存・開く・切り替えは今までどおり', () => {
    for (const isMac of [true, false]) {
      const mod = isMac ? { metaKey: true } : { ctrlKey: true };
      expect(shortcutFor(key({ key: 'w', ...mod }), isMac)).toBeNull();
      expect(shortcutFor(key({ key: 'Tab', ctrlKey: true }), isMac)).toBeNull();
      expect(shortcutFor(key({ key: 's', ...mod }), isMac)).toBe('save');
      expect(shortcutFor(key({ key: 'o', ...mod }), isMac)).toBe('open');
      expect(shortcutFor(key({ key: 'e', ...mod }), isMac)).toBe('toggle-mode');
    }
  });

  it('isFindKey は Ctrl+Tab・Mod+W で false。Mod+F は今までどおり true', () => {
    for (const isMac of [true, false]) {
      const mod = isMac ? { metaKey: true } : { ctrlKey: true };
      expect(isFindKey(key({ ctrlKey: true }), isMac)).toBe(false);
      expect(isFindKey(key({ key: 'w', ...mod }), isMac)).toBe(false);
      expect(isFindKey(key({ key: 'f', ...mod }), isMac)).toBe(true);
    }
  });

  it('tabKeyFor が拾うキーは、shortcutFor・isFindKey と重ならない', () => {
    const inputs = [
      key({ ctrlKey: true }),
      key({ ctrlKey: true, shiftKey: true }),
      key({ key: 'w', ctrlKey: true }),
      key({ key: 'W', ctrlKey: true }),
    ];
    for (const isMac of [true, false]) {
      for (const input of inputs) {
        if (tabKeyFor(input, isMac) === null) continue;
        expect(shortcutFor(input, isMac)).toBeNull();
        expect(isFindKey(input, isMac)).toBe(false);
      }
    }
  });
});
