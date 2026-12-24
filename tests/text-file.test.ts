// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodeTextFile, encodeTextFile } from '../src/core/text-file';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('decodeTextFile / encodeTextFile', () => {
  it.each([
    ['LF', 'あ\nい\n'],
    ['CRLF', 'あ\r\nい\r\n'],
    ['BOM と LF', '\uFEFFあ\nい'],
    ['BOM と CRLF', '\uFEFFあ\r\nい'],
    ['改行なし', 'あ'],
    ['空', ''],
  ])('%s のファイルは、開いて保存しても同じバイト列になる', (_name, content) => {
    const opened = decodeTextFile(bytes(content));
    if (!opened.ok) throw new Error('読めなかった');
    expect(opened.text).not.toMatch(/\r|\uFEFF/);
    expect(opened.format.mixedEol).toBe(false);
    expect(encodeTextFile(opened.text, opened.format)).toEqual(bytes(content));
  });

  it('改行が混ざっていれば知らせ、多い方にそろえる', () => {
    const opened = decodeTextFile(bytes('a\r\nb\r\nc\n'));
    if (!opened.ok) throw new Error('読めなかった');
    expect(opened.format).toEqual({ eol: 'crlf', bom: false, mixedEol: true });
    expect(encodeTextFile(opened.text, opened.format)).toEqual(bytes('a\r\nb\r\nc\r\n'));
  });

  it('UTF-8 でないファイル（Shift_JIS の「あ」）は開かない', () => {
    expect(decodeTextFile(new Uint8Array([0x82, 0xa0]))).toEqual({ ok: false, reason: 'not-utf8' });
  });
});
