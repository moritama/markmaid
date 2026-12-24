import { describe, expect, it } from 'vitest';
import { shortcutFor, type KeyInput, type Shortcut } from '../src/core/shortcuts';

// 指示書 §4.1（shortcutFor）と §6 T04 の「変換中のキーと macOS の Ctrl+E では切り替わらない」を確かめる。

const key = (o: Partial<KeyInput>): KeyInput => ({
  key: 'e',
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  ...o,
});

const MAC = true;
const OTHER = false;

describe('Mod とキーの組み合わせ（macOS は Cmd、ほかは Ctrl）', () => {
  const cases: [string, string, Shortcut][] = [
    ['s', 'save', 'save'],
    ['o', 'open', 'open'],
    ['e', 'toggle-mode', 'toggle-mode'],
  ];

  it.each(cases)('macOS: Cmd+%s → %s', (k, _name, expected) => {
    expect(shortcutFor(key({ key: k, metaKey: true }), MAC)).toBe(expected);
  });

  it.each(cases)('Windows など: Ctrl+%s → %s', (k, _name, expected) => {
    expect(shortcutFor(key({ key: k, ctrlKey: true }), OTHER)).toBe(expected);
  });

  it.each(cases)('CapsLock で key が大文字（%s）になっても効く', (k, _name, expected) => {
    const upper = k.toUpperCase();
    expect(shortcutFor(key({ key: upper, metaKey: true }), MAC)).toBe(expected);
    expect(shortcutFor(key({ key: upper, ctrlKey: true }), OTHER)).toBe(expected);
  });
});

describe('切り替わらない・保存しない場合（null）', () => {
  it.each(['e', 's', 'o'])('macOS の Ctrl+%s（行末へ など）は null', (k) => {
    expect(shortcutFor(key({ key: k, ctrlKey: true }), MAC)).toBeNull();
  });

  it.each(['e', 's', 'o'])('macOS でない OS の Meta（Windows キー）+%s は null', (k) => {
    expect(shortcutFor(key({ key: k, metaKey: true }), OTHER)).toBeNull();
  });

  it.each([
    ['日本語の変換中（isComposing）', { isComposing: true }],
    ['Shift を一緒に押した', { shiftKey: true }],
    ['Alt を一緒に押した', { altKey: true }],
  ] as const)('%s ときは null', (_name, extra) => {
    for (const k of ['e', 's', 'o', 'E']) {
      expect(shortcutFor(key({ key: k, metaKey: true, ...extra }), MAC)).toBeNull();
      expect(shortcutFor(key({ key: k, ctrlKey: true, ...extra }), OTHER)).toBeNull();
    }
  });

  it('Shift を押して key が大文字になった Cmd+Shift+E も null', () => {
    expect(shortcutFor(key({ key: 'E', metaKey: true, shiftKey: true }), MAC)).toBeNull();
    expect(shortcutFor(key({ key: 'S', ctrlKey: true, shiftKey: true }), OTHER)).toBeNull();
  });

  it('修飾キーなしの e・s・o は null（ふつうの文字の入力）', () => {
    for (const k of ['e', 's', 'o', 'E']) {
      expect(shortcutFor(key({ key: k }), MAC)).toBeNull();
      expect(shortcutFor(key({ key: k }), OTHER)).toBeNull();
    }
  });

  it('ほかのキー（取り消し・検索・コピーなど）は null（エディタと OS に任せる）', () => {
    for (const k of ['z', 'f', 'c', 'v', 'k', 'Enter', 'Process', 'Meta', 'Control']) {
      expect(shortcutFor(key({ key: k, metaKey: true }), MAC)).toBeNull();
      expect(shortcutFor(key({ key: k, ctrlKey: true }), OTHER)).toBeNull();
    }
  });
});
