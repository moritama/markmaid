// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fileKeyFor, isOutlineKey, shortcutFor, type KeyInput } from '../src/core/shortcuts';

// 指示書 §5.4 の isOutlineKey（T05）。
// Cmd+Shift+O（Windows は Ctrl+Shift+O）。変換中と Alt では false。大文字の O でも小文字でも受ける。
// macOS の Ctrl、Windows の Meta では false。

const key = (o: Partial<KeyInput>): KeyInput => ({
  key: 'o',
  metaKey: false,
  ctrlKey: false,
  shiftKey: true,
  altKey: false,
  isComposing: false,
  ...o,
});

describe('isOutlineKey（§5.4）', () => {
  it('macOS: Cmd+Shift+O（小文字・大文字）で true', () => {
    expect(isOutlineKey(key({ metaKey: true, key: 'o' }), true)).toBe(true);
    expect(isOutlineKey(key({ metaKey: true, key: 'O' }), true)).toBe(true);
  });

  it('Windows: Ctrl+Shift+O（小文字・大文字）で true', () => {
    expect(isOutlineKey(key({ ctrlKey: true, key: 'o' }), false)).toBe(true);
    expect(isOutlineKey(key({ ctrlKey: true, key: 'O' }), false)).toBe(true);
  });

  it('Shift が無ければ false（それは「開く」のキー）', () => {
    expect(isOutlineKey(key({ metaKey: true, shiftKey: false }), true)).toBe(false);
    expect(isOutlineKey(key({ ctrlKey: true, shiftKey: false }), false)).toBe(false);
  });

  it('Alt を一緒に押していれば false', () => {
    expect(isOutlineKey(key({ metaKey: true, altKey: true }), true)).toBe(false);
    expect(isOutlineKey(key({ ctrlKey: true, altKey: true }), false)).toBe(false);
  });

  it('変換中は false', () => {
    expect(isOutlineKey(key({ metaKey: true, isComposing: true }), true)).toBe(false);
    expect(isOutlineKey(key({ ctrlKey: true, isComposing: true }), false)).toBe(false);
  });

  it('macOS の Ctrl では false（Cmd と一緒でも）', () => {
    expect(isOutlineKey(key({ ctrlKey: true }), true)).toBe(false);
    expect(isOutlineKey(key({ ctrlKey: true, metaKey: true }), true)).toBe(false);
  });

  it('Windows の Meta では false（Ctrl と一緒でも）', () => {
    expect(isOutlineKey(key({ metaKey: true }), false)).toBe(false);
    expect(isOutlineKey(key({ metaKey: true, ctrlKey: true }), false)).toBe(false);
  });

  it('修飾キーが Shift だけ、または何も無ければ false', () => {
    expect(isOutlineKey(key({}), true)).toBe(false);
    expect(isOutlineKey(key({}), false)).toBe(false);
    expect(isOutlineKey(key({ shiftKey: false }), true)).toBe(false);
  });

  it('O 以外のキーでは false', () => {
    for (const k of ['s', 'S', 'b', 'e', 'p', '0', 'Tab', 'Enter', 'Shift', '']) {
      expect(isOutlineKey(key({ metaKey: true, key: k }), true), k).toBe(false);
      expect(isOutlineKey(key({ ctrlKey: true, key: k }), false), k).toBe(false);
    }
  });
});

describe('ほかのキーの判定と重ならない（§2「shortcutFor・fileKeyFor は変えない」、§6 T05「1 回のキー操作で 2 回動かない」）', () => {
  it('Cmd+Shift+O / Ctrl+Shift+O は、shortcutFor（開く）にも fileKeyFor にもならない', () => {
    expect(shortcutFor(key({ metaKey: true, key: 'O' }), true)).toBeNull();
    expect(shortcutFor(key({ ctrlKey: true, key: 'O' }), false)).toBeNull();
    expect(fileKeyFor(key({ metaKey: true, key: 'O' }), true)).toBeNull();
    expect(fileKeyFor(key({ ctrlKey: true, key: 'o' }), false)).toBeNull();
  });
});
