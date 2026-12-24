// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  NEW_FILE_FORMAT,
  decodeTextFile,
  encodeTextFile,
  mixedEolNotice,
  openFailureMessage,
  type Eol,
  type TextFormat,
} from '../src/core/text-file';

// 指示書 §5.1・§6 T02 の受け入れテスト。既存の tests/text-file.test.ts は変えない。

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const show = (s: string): string => JSON.stringify(s);

const open = (s: string) => {
  const r = decodeTextFile(enc(s));
  if (!r.ok) throw new Error(`開けなかった: ${show(s)}`);
  return r;
};

const NOT_UTF8 = { ok: false, reason: 'not-utf8' };

describe('今までどおり: CRLF・LF・BOM の有無は、開いて保存しても同じバイト列', () => {
  it.each([
    ['LF', 'a\nb\n'],
    ['CRLF', 'a\r\nb\r\n'],
    ['CRLF（最後に改行なし）', 'a\r\nb'],
    ['BOM と LF', '\uFEFFa\nb\n'],
    ['BOM と CRLF', '\uFEFFa\r\nb'],
    ['BOM だけ', '\uFEFF'],
    ['改行なし', 'あ'],
    ['空', ''],
  ])('%s', (_name, content) => {
    const r = open(content);
    expect(r.text).not.toMatch(/[\r\uFEFF]/);
    expect(r.format.mixedEol).toBe(false);
    expect(encodeTextFile(r.text, r.format)).toEqual(enc(content));
    expect(mixedEolNotice(r.format)).toBeNull();
  });
});

describe('CR だけの改行も改行として読み、多い方にそろえる（CR は数えない）', () => {
  // [名前, ファイルの中身, text, eol, bom, 保存したときの中身]
  // eol は「CRLF の数 > LF の数 なら crlf、そうでなければ lf」。CR だけの改行は数えない（設計メモの式）
  const cases: [string, string, string, Eol, boolean, string][] = [
    ['CR だけ 1 つ（CRLF 0・LF 0）', 'a\rb', 'a\nb', 'lf', false, 'a\nb'],
    ['CR だけ 3 つ（CRLF 0・LF 0）', 'a\rb\rc\r', 'a\nb\nc\n', 'lf', false, 'a\nb\nc\n'],
    ['CRLF 2・CR 1 → crlf', 'a\r\nb\r\nc\rd', 'a\nb\nc\nd', 'crlf', false, 'a\r\nb\r\nc\r\nd'],
    ['CRLF 1・LF 0・CR 2 → crlf（CR を LF に数えると lf になる）', 'a\r\nb\rc\rd', 'a\nb\nc\nd', 'crlf', false, 'a\r\nb\r\nc\r\nd'],
    ['CRLF 1・LF 1・CR 1 → 同数なので lf（CR を CRLF に数えると crlf になる）', 'a\r\nb\nc\rd', 'a\nb\nc\nd', 'lf', false, 'a\nb\nc\nd'],
    ['LF の直後の CR（CRLF 0・LF 1・CR 1）', 'a\n\rb', 'a\n\nb', 'lf', false, 'a\n\nb'],
    ['CRLF の直前の CR（CRLF 1・LF 0・CR 1）', 'a\r\r\nb', 'a\n\nb', 'crlf', false, 'a\r\n\r\nb'],
    ['最後が CR', 'a\r', 'a\n', 'lf', false, 'a\n'],
    ['最初が CR', '\ra', '\na', 'lf', false, '\na'],
    ['BOM と CR', '\uFEFFa\rb', 'a\nb', 'lf', true, '\uFEFFa\nb'],
  ];

  it.each(cases)('%s', (_name, content, text, eol, bom, saved) => {
    const r = open(content);
    expect(r.text).toBe(text);
    expect(r.format).toEqual({ eol, bom, mixedEol: true });
    expect(encodeTextFile(r.text, r.format)).toEqual(enc(saved));
  });

  it('CRLF と LF が同数で CR が無いときも、混ざっていれば lf にそろえて知らせる', () => {
    const r = open('a\r\nb\nc');
    expect(r.format).toEqual({ eol: 'lf', bom: false, mixedEol: true });
    expect(encodeTextFile(r.text, r.format)).toEqual(enc('a\nb\nc'));
  });

  it('CR だけの改行が 0 個なら混ざっていない（CRLF だけ・LF だけ）', () => {
    expect(open('a\r\nb\r\nc').format).toEqual({ eol: 'crlf', bom: false, mixedEol: false });
    expect(open('a\nb\nc').format).toEqual({ eol: 'lf', bom: false, mixedEol: false });
  });
});

describe('開かないもの', () => {
  const utf16le = (s: string): Uint8Array => Uint8Array.from([...s].flatMap((c) => [c.charCodeAt(0), 0]));
  const utf16be = (s: string): Uint8Array => Uint8Array.from([...s].flatMap((c) => [0, c.charCodeAt(0)]));

  it.each([
    ['a\\0b', enc('a\0b')],
    ['NUL だけ', enc('\0')],
    ['最後が NUL', enc('a\n\0')],
    ['BOM の直後の NUL', enc('\uFEFF\0a')],
    ['CRLF の文書の途中の NUL', enc('a\r\nb\0c\r\n')],
    ['BOM の無い UTF-16LE の英文', utf16le('Hello, world.\r\n')],
    ['BOM の無い UTF-16BE の英文', utf16be('Hello, world.\n')],
    ['BOM の無い UTF-16LE の 1 文字', utf16le('a')],
    ['BOM 付きの UTF-16LE', Uint8Array.of(0xff, 0xfe, 0x61, 0x00)],
    ['Shift_JIS の「あ」', Uint8Array.of(0x82, 0xa0)],
    ['Shift_JIS の「日本語」', Uint8Array.of(0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea)],
  ])('%s は { ok: false, reason: "not-utf8" }', (_name, bytes) => {
    expect(decodeTextFile(bytes)).toEqual(NOT_UTF8);
  });

  it('NUL に見えるだけの文字（「\\0」の 2 文字、「␀」）は開く', () => {
    expect(open('a\\0b').text).toBe('a\\0b');
    expect(open('a\u2400b').text).toBe('a\u2400b');
  });

  it('開けなかったときの文に「UTF-8」の語が入る', () => {
    const message = openFailureMessage('not-utf8');
    expect(typeof message).toBe('string');
    expect(message).toContain('UTF-8');
  });
});

describe('mixedEolNotice', () => {
  const standaloneLf = /(^|[^R])LF/;

  it.each([
    { eol: 'lf', bom: false, mixedEol: false },
    { eol: 'lf', bom: true, mixedEol: false },
    { eol: 'crlf', bom: false, mixedEol: false },
    { eol: 'crlf', bom: true, mixedEol: false },
  ] satisfies TextFormat[])('混ざっていなければ null（%o）', (format) => {
    expect(mixedEolNotice(format)).toBeNull();
  });

  it('新規の文書の形式は null', () => {
    expect(mixedEolNotice(NEW_FILE_FORMAT)).toBeNull();
  });

  it.each([false, true])('crlf にそろえるときは「CRLF」が入る（bom: %s）', (bom) => {
    expect(mixedEolNotice({ eol: 'crlf', bom, mixedEol: true })).toContain('CRLF');
  });

  it.each([false, true])('lf にそろえるときは「LF」が入る（bom: %s）', (bom) => {
    expect(mixedEolNotice({ eol: 'lf', bom, mixedEol: true })).toMatch(standaloneLf);
  });

  it('そろえる先が違えば、文も違う', () => {
    const crlf = mixedEolNotice({ eol: 'crlf', bom: false, mixedEol: true });
    const lf = mixedEolNotice({ eol: 'lf', bom: false, mixedEol: true });
    expect(crlf).not.toBeNull();
    expect(lf).not.toBeNull();
    expect(crlf).not.toBe(lf);
  });

  it('開いたファイルの形式をそのまま渡せる', () => {
    expect(mixedEolNotice(open('a\r\nb\r\nc\rd').format)).toContain('CRLF');
    expect(mixedEolNotice(open('a\rb').format)).toMatch(standaloneLf);
    expect(mixedEolNotice(open('a\r\nb\r\n').format)).toBeNull();
  });
});
