import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as outlineCore from '../src/core/outline';
import { parseOutlinePrefs } from '../src/core/outline';

// 指示書 §5.1 の parseOutlinePrefs と H1 を確かめる。currentHeading は T05 なので、ここでは確かめない。
// T04 で作った OUTLINE_WIDTH と outlineOverlays（右端に重ねる判定）は、T07 で目次を左側へ移したので消す（§5.1、§5.5）。
// それらを確かめていたケースは消し、「残っていない」ことを確かめるケースに替えた（設計メモ T07「期待値を変えた既存テスト」）。

describe('T04 の右端の作りは残っていない（§5.1「T07 で消す」、§5.5）', () => {
  it('OUTLINE_WIDTH と outlineOverlays を export しない。parseOutlinePrefs は残る', () => {
    const names = Object.keys(outlineCore);
    expect(names).not.toContain('OUTLINE_WIDTH');
    expect(names).not.toContain('outlineOverlays');
    expect(names).toContain('parseOutlinePrefs');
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

describe('src/core/outline.ts は画面にも Tauri にも頼らない（H1）', () => {
  it('Tauri・src/ui・src/platform を import しない', () => {
    const src = readFileSync(path.resolve(process.cwd(), 'src/core/outline.ts'), 'utf8');
    expect(src).not.toMatch(/from\s+['"]\.\.\/(ui|platform)\//);
    expect(src).not.toMatch(/from\s+['"]@tauri-apps\//);
  });
});
