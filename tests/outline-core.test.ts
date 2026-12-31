import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OUTLINE_WIDTH, outlineOverlays, parseOutlinePrefs } from '../src/core/outline';

// 指示書 §5.1（T04 の分: OUTLINE_WIDTH・parseOutlinePrefs・outlineOverlays）と H1・H13 を確かめる。
// currentHeading は T05 なので、ここでは確かめない。
// 境目の値の計算は、設計メモ T04「仕様の解釈」の式（windowWidth − sidebarWidth − 220 と 480・320 を比べる）。

describe('OUTLINE_WIDTH（§5.1、H13）', () => {
  it('目次の幅は 220', () => {
    expect(OUTLINE_WIDTH).toBe(220);
  });
});

describe('parseOutlinePrefs（§5.1）', () => {
  it('{"visible":true} なら出す、{"visible":false} なら隠す', () => {
    expect(parseOutlinePrefs('{"visible":true}')).toEqual({ visible: true });
    expect(parseOutlinePrefs('{"visible":false}')).toEqual({ visible: false });
  });

  it('ほかの項目が付いていても、visible だけを読む', () => {
    expect(parseOutlinePrefs('{"visible":true,"width":999}')).toEqual({ visible: true });
  });

  it.each([
    ['無い（null）', null],
    ['空の文字', ''],
    ['JSON として壊れている', '{'],
    ['途中で切れている', '{"visible":tru'],
    ['配列', '[]'],
    ['true だけの配列', '[true]'],
    ['null', 'null'],
    ['数', '1'],
    ['文字', '"visible"'],
    ['true だけ', 'true'],
    ['visible が無い', '{}'],
    ['visible が数', '{"visible":1}'],
    ['visible が文字', '{"visible":"true"}'],
    ['visible が null', '{"visible":null}'],
    ['visible が入れ物', '{"visible":{"visible":true}}'],
  ])('%s のときは隠す（{ visible: false }）', (_what, raw) => {
    expect(parseOutlinePrefs(raw)).toEqual({ visible: false });
  });
});

describe('outlineOverlays（§5.1、H13）', () => {
  // 閲覧モード: 残り = windowWidth − sidebarWidth − 220。残り < 320 なら重ねる
  it('閲覧モード・一覧なし: 540 − 0 − 220 = 320 は重ねない。539 は 319 なので重ねる', () => {
    expect(outlineOverlays(540, 0, false)).toBe(false);
    expect(outlineOverlays(539, 0, false)).toBe(true);
  });

  it('閲覧モード・一覧 240: 780 − 240 − 220 = 320 は重ねない。779 は重ねる', () => {
    expect(outlineOverlays(780, 240, false)).toBe(false);
    expect(outlineOverlays(779, 240, false)).toBe(true);
  });

  // 編集モード: 残り < 480 なら重ねる
  it('編集モード・一覧なし: 700 − 0 − 220 = 480 は重ねない。699 は 479 なので重ねる', () => {
    expect(outlineOverlays(700, 0, true)).toBe(false);
    expect(outlineOverlays(699, 0, true)).toBe(true);
  });

  it('編集モード・一覧 160: 860 − 160 − 220 = 480 は重ねない。859 は重ねる', () => {
    expect(outlineOverlays(860, 160, true)).toBe(false);
    expect(outlineOverlays(859, 160, true)).toBe(true);
  });

  it('同じ幅でも、閲覧では重ねず、編集では重ねる（600 − 0 − 220 = 380）', () => {
    expect(outlineOverlays(600, 0, false)).toBe(false);
    expect(outlineOverlays(600, 0, true)).toBe(true);
  });

  it('同じ幅でも、一覧を出すと重ねる（1000 − 0 − 220 = 780、1000 − 480 − 220 = 300）', () => {
    expect(outlineOverlays(1000, 0, false)).toBe(false);
    expect(outlineOverlays(1000, 480, false)).toBe(true);
  });

  it('広いウィンドウでは、どちらのモードでも重ねない', () => {
    expect(outlineOverlays(1920, 480, false)).toBe(false);
    expect(outlineOverlays(1920, 480, true)).toBe(false);
  });

  it('残りが 0 以下になる狭さでも重ねる（例外を出さない）', () => {
    expect(outlineOverlays(420, 0, false)).toBe(true);
    expect(outlineOverlays(200, 240, true)).toBe(true);
  });
});

describe('src/core/outline.ts は画面にも Tauri にも頼らない（H1）', () => {
  it('Tauri・src/ui・src/platform を import しない', () => {
    const src = readFileSync(path.resolve(process.cwd(), 'src/core/outline.ts'), 'utf8');
    expect(src).not.toMatch(/from\s+['"]@tauri-apps\//);
    expect(src).not.toMatch(/from\s+['"]\.\.\/(ui|platform)\//);
  });
});
