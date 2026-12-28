import { describe, expect, it } from 'vitest';
import { fileKeyFor, isFindKey, isSidebarKey, shortcutFor, tabKeyFor, type KeyInput } from '../src/core/shortcuts';

// 指示書 §5.1 の fileKeyFor（新規作成 Mod+N、名前を付けて保存 Mod+Shift+S）と、§6 T04 の「shortcutFor は変えない」。
// Mod は macOS では Cmd（metaKey）、Windows では Ctrl（ctrlKey）。

const key = (o: Partial<KeyInput>): KeyInput => ({
  key: 'n',
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  ...o,
});

const SIDES = [
  { name: 'macOS', isMac: true, mod: { metaKey: true }, other: { ctrlKey: true } },
  { name: 'Windows', isMac: false, mod: { ctrlKey: true }, other: { metaKey: true } },
] as const;

for (const side of SIDES) {
  describe(`${side.name} の fileKeyFor`, () => {
    it('Mod+N は new', () => {
      expect(fileKeyFor(key({ key: 'n', ...side.mod }), side.isMac)).toBe('new');
    });

    it('Mod+Shift+S は save-as。Shift で key が大文字の S になっても受ける', () => {
      expect(fileKeyFor(key({ key: 's', ...side.mod, shiftKey: true }), side.isMac)).toBe('save-as');
      expect(fileKeyFor(key({ key: 'S', ...side.mod, shiftKey: true }), side.isMac)).toBe('save-as');
    });

    it('Mod の無い N・Shift+S は null', () => {
      expect(fileKeyFor(key({ key: 'n' }), side.isMac)).toBeNull();
      expect(fileKeyFor(key({ key: 'S', shiftKey: true }), side.isMac)).toBeNull();
    });

    it(`${side.isMac ? 'macOS の Ctrl' : 'Windows の Meta'} では null。Cmd と Ctrl の両方を押したときも null`, () => {
      expect(fileKeyFor(key({ key: 'n', ...side.other }), side.isMac)).toBeNull();
      expect(fileKeyFor(key({ key: 'S', ...side.other, shiftKey: true }), side.isMac)).toBeNull();
      expect(fileKeyFor(key({ key: 'n', metaKey: true, ctrlKey: true }), side.isMac)).toBeNull();
      expect(fileKeyFor(key({ key: 'S', metaKey: true, ctrlKey: true, shiftKey: true }), side.isMac)).toBeNull();
    });

    it('Shift の無い Mod+S（いつもの保存）と、Shift を押した Mod+N は null', () => {
      expect(fileKeyFor(key({ key: 's', ...side.mod }), side.isMac)).toBeNull();
      expect(fileKeyFor(key({ key: 'n', ...side.mod, shiftKey: true }), side.isMac)).toBeNull();
      expect(fileKeyFor(key({ key: 'N', ...side.mod, shiftKey: true }), side.isMac)).toBeNull();
    });

    it('Alt（Option）を押しているとき・変換中は null', () => {
      expect(fileKeyFor(key({ key: 'n', ...side.mod, altKey: true }), side.isMac)).toBeNull();
      expect(fileKeyFor(key({ key: 'S', ...side.mod, shiftKey: true, altKey: true }), side.isMac)).toBeNull();
      expect(fileKeyFor(key({ key: 'n', ...side.mod, isComposing: true }), side.isMac)).toBeNull();
      expect(fileKeyFor(key({ key: 'S', ...side.mod, shiftKey: true, isComposing: true }), side.isMac)).toBeNull();
    });

    it('ほかのキーは、Mod や Mod+Shift と一緒でも null', () => {
      for (const k of ['o', 'e', 'f', 'b', 'w', 'z', 'Tab', 'm']) {
        expect(fileKeyFor(key({ key: k, ...side.mod }), side.isMac), k).toBeNull();
        expect(fileKeyFor(key({ key: k, ...side.mod, shiftKey: true }), side.isMac), `Shift+${k}`).toBeNull();
      }
    });
  });

  describe(`${side.name} の今までのキーは変わらない（§2「shortcutFor・isFindKey・tabKeyFor・isSidebarKey は変えない」）`, () => {
    it('Mod+Shift+S は shortcutFor では null（いつもの保存と 2 回動かない）', () => {
      expect(shortcutFor(key({ key: 'S', ...side.mod, shiftKey: true }), side.isMac)).toBeNull();
      expect(shortcutFor(key({ key: 's', ...side.mod, shiftKey: true }), side.isMac)).toBeNull();
    });

    it('Mod+N は shortcutFor・isFindKey・tabKeyFor・isSidebarKey のどれにも当たらない', () => {
      const n = key({ key: 'n', ...side.mod });
      expect(shortcutFor(n, side.isMac)).toBeNull();
      expect(isFindKey(n, side.isMac)).toBe(false);
      expect(tabKeyFor(n, side.isMac)).toBeNull();
      expect(isSidebarKey(n, side.isMac)).toBe(false);
    });

    it('Mod+S は今までどおり save', () => {
      expect(shortcutFor(key({ key: 's', ...side.mod }), side.isMac)).toBe('save');
    });
  });
}
