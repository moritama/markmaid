import { describe, expect, it } from 'vitest';
import { findMatches } from '../src/core/find';

// T08（指示書 §4.5「語の一致」と §6 T08）: findMatches は、元の text での位置を返す

/** 当たった所の文字を、元の text から切り出して返す */
const hits = (text: string, query: string, limit?: number): string[] =>
  findMatches(text, query, limit).map((m) => text.slice(m.start, m.end));

describe('当たる場合', () => {
  it('大文字と小文字を区別しない（find で Find と FIND も）', () => {
    expect(hits('Find FIND find fInD', 'find')).toEqual(['Find', 'FIND', 'find', 'fInD']);
    expect(hits('find', 'FIND')).toEqual(['find']);
  });

  it('件数: 0 件・1 件・2 件以上', () => {
    expect(findMatches('abc', 'x')).toEqual([]);
    expect(findMatches('xabc', 'abc')).toEqual([{ start: 1, end: 4 }]);
    expect(findMatches('ab ab ab', 'ab')).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 5 },
      { start: 6, end: 8 },
    ]);
  });

  it('日本語の語も探せる', () => {
    expect(findMatches('日本語の検索と検索', '検索')).toEqual([
      { start: 4, end: 6 },
      { start: 7, end: 9 },
    ]);
  });

  it('語の中の空白は、1 つ以上の空白や改行と一致する', () => {
    expect(hits('foo bar', 'foo bar')).toEqual(['foo bar']);
    expect(hits('foo   bar', 'foo bar')).toEqual(['foo   bar']);
    expect(hits('foo\nbar', 'foo bar')).toEqual(['foo\nbar']);
    expect(hits('foo\n  bar', 'foo bar')).toEqual(['foo\n  bar']);
    expect(hits('foo\tbar', 'foo bar')).toEqual(['foo\tbar']);
  });

  it('重なりは数えない（aaaa で aa は 2 件、位置は 0 と 2）', () => {
    expect(findMatches('aaaa', 'aa')).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
    ]);
    expect(findMatches('aaa', 'aa')).toEqual([{ start: 0, end: 2 }]);
  });

  it('小文字にすると長さが変わる文字（İ）が前にあっても、位置がずれない', () => {
    // 'İ'.toLowerCase() は 2 文字（i と結合の点）になる
    expect('İ'.toLowerCase()).toHaveLength(2);
    expect(findMatches('İİ abc', 'ABC')).toEqual([{ start: 3, end: 6 }]);
    expect(findMatches('İ x İ x', 'x')).toEqual([
      { start: 2, end: 3 },
      { start: 6, end: 7 },
    ]);
  });

  it('サロゲートペアの文字（絵文字）が前にあっても、位置は元の text での位置', () => {
    const text = '😀a😀a';
    expect(findMatches(text, 'A')).toEqual([
      { start: 2, end: 3 },
      { start: 5, end: 6 },
    ]);
  });

  it('limit を渡せば、その件数で打ち切る（前から）', () => {
    expect(findMatches('aaaa', 'a', 2)).toEqual([
      { start: 0, end: 1 },
      { start: 1, end: 2 },
    ]);
    expect(findMatches('aaaa', 'a', 1)).toHaveLength(1);
    expect(findMatches('aaaa', 'a', 10)).toHaveLength(4);
    expect(findMatches('a'.repeat(1500), 'a', 1000)).toHaveLength(1000);
  });

  it('limit を渡さなければ、すべて返す', () => {
    expect(findMatches('a'.repeat(1500), 'a')).toHaveLength(1500);
  });
});

describe('当たらない場合・失敗しない場合', () => {
  it('a.c で abc は見つからない（. を正規表現にしない）', () => {
    expect(findMatches('abc', 'a.c')).toEqual([]);
    expect(hits('abc a.c', 'a.c')).toEqual(['a.c']);
  });

  it.each(['(', ')', '[', ']', '{', '}', '\\', '*', '+', '?', '.', '^', '$', '|', '/', '-'])(
    '記号 %s だけの語でも失敗せず、その文字そのものを探す',
    (q) => {
      expect(() => findMatches('abc', q)).not.toThrow();
      expect(findMatches('abc', q)).toEqual([]);
      expect(hits(`x${q}y${q}`, q)).toEqual([q, q]);
    },
  );

  it('正規表現として意味のある並び（a* や .+ や (a|b)）も、そのままの文字として探す', () => {
    expect(findMatches('aaa', 'a*')).toEqual([]);
    expect(hits('xa*y', 'a*')).toEqual(['a*']);
    expect(findMatches('abc', '.+')).toEqual([]);
    expect(findMatches('a b', '(a|b)')).toEqual([]);
    expect(hits('(a|b)', '(a|b)')).toEqual(['(a|b)']);
  });

  it.each([
    ['空', ''],
    ['空白 1 つ', ' '],
    ['空白いくつか', '   '],
    ['改行', '\n'],
    ['タブと改行', '\t\n '],
  ])('%s の語は 0 件', (_name, q) => {
    expect(findMatches('a b\nc', q)).toEqual([]);
    expect(findMatches('', q)).toEqual([]);
  });

  it('空白を含む語は、空白の無い所には当たらない（foo bar で foobar は 0 件）', () => {
    expect(findMatches('foobar', 'foo bar')).toEqual([]);
  });

  it('空の text は 0 件', () => {
    expect(findMatches('', 'a')).toEqual([]);
  });
});
