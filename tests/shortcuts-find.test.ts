import { describe, expect, it } from 'vitest';
import { isFindKey, shortcutFor, type KeyInput } from '../src/core/shortcuts';

// T08（指示書 §4.5 の isFindKey、§6 T08 の注意「Shortcut 型と shortcutFor は変えない」）

const key = (o: Partial<KeyInput>): KeyInput => ({
  key: 'f',
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  ...o,
});

const MAC = true;
const OTHER = false;

describe('Mod+F は true', () => {
  it('macOS は Cmd+F', () => {
    expect(isFindKey(key({ metaKey: true }), MAC)).toBe(true);
  });

  it('Windows など は Ctrl+F', () => {
    expect(isFindKey(key({ ctrlKey: true }), OTHER)).toBe(true);
  });

  it('CapsLock で key が大文字（F）になっても効く', () => {
    expect(isFindKey(key({ key: 'F', metaKey: true }), MAC)).toBe(true);
    expect(isFindKey(key({ key: 'F', ctrlKey: true }), OTHER)).toBe(true);
  });
});

describe('Mod+F でなければ false', () => {
  it.each([
    ['macOS の Ctrl+F（1 文字進む）', key({ ctrlKey: true }), MAC],
    ['macOS でない OS の Meta+F', key({ metaKey: true }), OTHER],
    ['修飾キーなしの f（macOS）', key({}), MAC],
    ['修飾キーなしの f（ほか）', key({}), OTHER],
    ['Cmd+Shift+F', key({ metaKey: true, shiftKey: true }), MAC],
    ['Ctrl+Shift+F', key({ ctrlKey: true, shiftKey: true }), OTHER],
    ['Cmd+Alt+F', key({ metaKey: true, altKey: true }), MAC],
    ['Ctrl+Alt+F', key({ ctrlKey: true, altKey: true }), OTHER],
    ['変換中の Cmd+F', key({ metaKey: true, isComposing: true }), MAC],
    ['変換中の Ctrl+F', key({ ctrlKey: true, isComposing: true }), OTHER],
    ['Cmd+G', key({ key: 'g', metaKey: true }), MAC],
    ['Ctrl+E', key({ key: 'e', ctrlKey: true }), OTHER],
    ['Cmd+S', key({ key: 's', metaKey: true }), MAC],
  ] as const)('%s', (_name, input, mac) => {
    expect(isFindKey(input, mac)).toBe(false);
  });
});

describe('既存のショートカットは変わらない', () => {
  it('Mod+F は shortcutFor では null のまま', () => {
    expect(shortcutFor(key({ metaKey: true }), MAC)).toBeNull();
    expect(shortcutFor(key({ ctrlKey: true }), OTHER)).toBeNull();
  });

  it('Mod+S・Mod+O・Mod+E は isFindKey では false で、shortcutFor は今までどおり', () => {
    for (const [k, s] of [['s', 'save'], ['o', 'open'], ['e', 'toggle-mode']] as const) {
      expect(isFindKey(key({ key: k, metaKey: true }), MAC)).toBe(false);
      expect(shortcutFor(key({ key: k, metaKey: true }), MAC)).toBe(s);
    }
  });
});
