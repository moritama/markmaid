import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/core/markdown';

// 指示書 §4.1（renderMarkdown の lineToken）と §6 T02 の受け入れ条件を確かめる。
// 目印は <i data-line="<lineToken>:<行>"></i>。行は、そのまとまりの最初の行（0 から）。

/** 行ごとに書いた文書。コメントの数字は行（0 から） */
const LINES = [
  '', // 0
  '', // 1
  '# 見出し', // 2  H1
  '', // 3
  '', // 4
  '', // 5
  '段落の 1 行目', // 6  P
  '段落の 2 行目', // 7
  '', // 8
  '- [ ] 一つ目', // 9  UL
  '  - [x] 入れ子', // 10
  '', // 11
  '- 三つ目', // 12
  '', // 13
  '| 列 | 列2 |', // 14 TABLE
  '| --- | --- |', // 15
  '| 1 | 2 |', // 16
  '', // 17
  '```ts', // 18 PRE
  'const a = 1;', // 19
  '', // 20
  'const b = 2;', // 21
  '```', // 22
  '', // 23
  '> 引用', // 24 BLOCKQUOTE
  '> 続き', // 25
  '', // 26
  '[参照][r] のリンク', // 27 P
  '', // 28
  '[r]: https://example.com/ref', // 29 参照の定義（目印なし）
  '', // 30
  '***', // 31 HR
  '', // 32
  '<div class="note">HTML</div>', // 33 DIV
  '', // 34
  '題', // 35 H1（下線の見出し）
  '===', // 36
  '', // 37
  '    インデントのコード', // 38 PRE
  '', // 39
  '終わり', // 40 P
];
const DOC = LINES.join('\n');
/** [行, まとまりの要素の名前] */
const EXPECT: [number, string][] = [
  [2, 'H1'],
  [6, 'P'],
  [9, 'UL'],
  [14, 'TABLE'],
  [18, 'PRE'],
  [24, 'BLOCKQUOTE'],
  [27, 'P'],
  [31, 'HR'],
  [33, 'DIV'],
  [35, 'H1'],
  [38, 'PRE'],
  [40, 'P'],
];

/**
 * lineToken を渡さないときの、v0.3.0 の renderMarkdown の出力そのもの（2026-12-28 に今のコードで記録）。
 * §4.1「渡さなければ、今までと 1 文字も違わない HTML」
 */
const BEFORE =
  '<h1>見出し</h1>\n<p>段落の 1 行目\n段落の 2 行目</p>\n<ul>\n<li><p><input disabled="" type="checkbox"> 一つ目</p>\n<ul>\n<li><input checked="" disabled="" type="checkbox"> 入れ子</li>\n</ul>\n</li>\n<li><p>三つ目</p>\n</li>\n</ul>\n<table>\n<thead>\n<tr>\n<th>列</th>\n<th>列2</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n<pre><code class="language-ts">const a = 1;\n\nconst b = 2;\n</code></pre>\n<blockquote>\n<p>引用\n続き</p>\n</blockquote>\n<p><a href="https://example.com/ref">参照</a> のリンク</p>\n<hr>\n<div class="note">HTML</div><h1>題</h1>\n<pre><code>インデントのコード\n</code></pre>\n<p>終わり</p>\n';

const TOKEN = 'k7f3';

const dom = (html: string): HTMLElement => {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
};

/** この token の目印（文書の順） */
const markers = (el: Element, token = TOKEN): HTMLElement[] =>
  [...el.querySelectorAll<HTMLElement>('i[data-line]')].filter((i) => (i.getAttribute('data-line') ?? '').startsWith(`${token}:`));
const lineOf = (i: Element, token = TOKEN): number => Number((i.getAttribute('data-line') ?? '').slice(token.length + 1));
/** 目印の行と、その直後の要素の名前 */
const pairs = (html: string, token = TOKEN): [number, string][] =>
  markers(dom(html), token).map((i) => [lineOf(i, token), i.nextElementSibling?.tagName ?? '(なし)']);

/** 目印を取り除いた HTML を、要素の間の空白だけをならして比べる */
const withoutMarkers = (html: string): string => {
  const el = dom(html);
  for (const i of markers(el)) i.remove();
  return el.innerHTML;
};
const squash = (s: string): string => s.replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();
/** DOM に通してから、要素の間の空白をならす（属性の書き方の違いを消す） */
const norm = (html: string): string => squash(dom(html).innerHTML);

describe('lineToken を渡さないとき（今までと同じ）', () => {
  it('今までと 1 文字も違わない HTML を返す', () => {
    expect(renderMarkdown(DOC)).toBe(BEFORE);
    expect(renderMarkdown(DOC, {})).toBe(BEFORE);
    expect(renderMarkdown(DOC, { lineToken: undefined })).toBe(BEFORE);
  });

  it('data-line を 1 つも付けない（taskToken だけを渡しても）', () => {
    expect(renderMarkdown(DOC)).not.toContain('data-line');
    expect(renderMarkdown(DOC, { taskToken: 't' })).not.toContain('data-line');
  });
});

describe('lineToken を渡したとき', () => {
  it('いちばん外側のまとまりの直前に、最初の行の目印を入れる（見出し・段落・一覧・表・コード・引用・水平線・HTML）', () => {
    expect(pairs(renderMarkdown(DOC, { lineToken: TOKEN }))).toEqual(EXPECT);
  });

  it('目印は空の <i> で、目印を除けば、渡さないときと同じ HTML になる', () => {
    const html = renderMarkdown(DOC, { lineToken: TOKEN });
    for (const i of markers(dom(html))) {
      expect(i.childNodes.length).toBe(0);
      expect(i.getAttribute('data-line')).toMatch(new RegExp(`^${TOKEN}:\\d+$`));
    }
    expect(squash(withoutMarkers(html))).toBe(norm(BEFORE));
  });

  it('CRLF の文書でも、同じ行に目印が付く', () => {
    expect(pairs(renderMarkdown(LINES.join('\r\n'), { lineToken: TOKEN }))).toEqual(EXPECT);
  });

  it('文書の先頭・間の空行がいくつあっても、ずれない（空白だけの行も空行）', () => {
    const md = ['', '', '', '', '', '# a', '', '', '', '', '', '', '', 'b', '   ', '\t', '', '- c'].join('\n');
    expect(pairs(renderMarkdown(md, { lineToken: TOKEN }))).toEqual([
      [5, 'H1'],
      [13, 'P'],
      [17, 'UL'],
    ]);
  });

  it('空行を挟まずに続くまとまりも、それぞれの行に付く', () => {
    expect(pairs(renderMarkdown('段落\n# 見出し\n- 一覧\n> 引用', { lineToken: TOKEN }))).toEqual([
      [0, 'P'],
      [1, 'H1'],
      [2, 'UL'],
      [3, 'BLOCKQUOTE'],
    ]);
  });

  it('空行を含む一覧・コード・インデントのコードは、1 つのまとまりとして最初の行に付く', () => {
    const md = ['- a', '', '', '- b', '', '```', 'x', '', '', 'y', '```', '', '    c1', '', '', '    c2', '', '終わり'].join('\n');
    expect(pairs(renderMarkdown(md, { lineToken: TOKEN }))).toEqual([
      [0, 'UL'],
      [5, 'PRE'],
      [12, 'PRE'],
      [17, 'P'],
    ]);
  });

  it('入れ子のまとまり（一覧の中の引用、引用の中の見出し）には付けない', () => {
    const md = ['- a', '', '  > 中の引用', '', '  ```', '  code', '  ```', '', '> # 中の見出し', '>', '> - 中の一覧'].join('\n');
    const el = dom(renderMarkdown(md, { lineToken: TOKEN }));
    expect(markers(el).map((i) => [lineOf(i), i.nextElementSibling?.tagName])).toEqual([
      [0, 'UL'],
      [8, 'BLOCKQUOTE'],
    ]);
    for (const i of markers(el)) expect(i.parentElement).toBe(el);
  });

  it('参照のリンクは今までどおりリンクになり、定義の行には目印を付けない（定義が前でも後でも）', () => {
    for (const md of ['[参照][r] です\n\n[r]: https://example.com/a', '[r]: https://example.com/a\n\n[参照][r] です', '[r]: https://example.com/a\n[参照][r] です']) {
      const html = renderMarkdown(md, { lineToken: TOKEN });
      expect(dom(html).querySelector('a')?.getAttribute('href')).toBe('https://example.com/a');
      expect(dom(html).querySelector('a')?.textContent).toBe('参照');
      expect(html).not.toContain('[r]');
      expect(squash(withoutMarkers(html))).toBe(norm(renderMarkdown(md)));
    }
    expect(pairs(renderMarkdown('[参照][r] です\n\n[r]: https://example.com/a', { lineToken: TOKEN }))).toEqual([[0, 'P']]);
    expect(pairs(renderMarkdown('[r]: https://example.com/a\n\n[参照][r] です', { lineToken: TOKEN }))).toEqual([[2, 'P']]);
  });

  it('taskToken の番号も今までどおり、文書の順に 0 から付く（まとまりをまたいでも）', () => {
    const md = ['- [ ] a', '- [x] b', '', '間の段落', '', '- [ ] c', '', '> 引用'].join('\n');
    const el = dom(renderMarkdown(md, { lineToken: TOKEN, taskToken: 't' }));
    expect([...el.querySelectorAll('input[data-task]')].map((i) => i.getAttribute('data-task'))).toEqual(['t:0', 't:1', 't:2']);
    expect(markers(el).map((i) => lineOf(i))).toEqual([0, 3, 5, 7]);
  });

  it('図のコード（mermaid）も、図の要素の直前に目印が付く', () => {
    const md = '# a\n\n```mermaid\ngraph TD\n  A-->B\n```\n\nb';
    const el = dom(renderMarkdown(md, { lineToken: TOKEN }));
    expect(markers(el).map((i) => [lineOf(i), i.nextElementSibling?.className ?? i.nextElementSibling?.tagName])).toEqual([
      [0, ''],
      [2, 'mermaid'],
      [7, ''],
    ]);
  });

  it('空の文書・空行だけの文書・定義だけの文書では、目印を 1 つも出さず、落ちない', () => {
    expect(renderMarkdown('', { lineToken: TOKEN })).toBe(renderMarkdown(''));
    expect(renderMarkdown('\n\n\n', { lineToken: TOKEN })).not.toContain('data-line');
    expect(renderMarkdown('\r\n\r\n', { lineToken: TOKEN })).not.toContain('data-line');
    expect(renderMarkdown('[r]: https://example.com/a\n', { lineToken: TOKEN })).not.toContain('data-line');
  });

  it('まとまりが 1 つだけの文書でも付く', () => {
    expect(pairs(renderMarkdown('ひとこと', { lineToken: TOKEN }))).toEqual([[0, 'P']]);
    expect(pairs(renderMarkdown('\n\n\nひとこと\n', { lineToken: TOKEN }))).toEqual([[3, 'P']]);
  });

  it('文書が目印をまねても、本物の目印の行と数は変わらず、まねた印はそのまま残る', () => {
    const md = ['# a', '', `<i data-line="${TOKEN}:99"></i>`, '', `b <i data-line="${TOKEN}:50"></i> c`, '', '<i data-line="x:7"></i>', '', 'd'].join('\n');
    const el = dom(renderMarkdown(md, { lineToken: TOKEN }));
    // 本物は、いちばん外側（el の子）にだけある。まねた印は段落の中に入る
    const real = markers(el).filter((i) => i.parentElement === el);
    expect(real.map((i) => lineOf(i))).toEqual([0, 2, 4, 6, 8]);
    const fake = [...el.querySelectorAll('i[data-line]')].filter((i) => i.parentElement !== el).map((i) => i.getAttribute('data-line'));
    expect(fake).toEqual([`${TOKEN}:99`, `${TOKEN}:50`, 'x:7']);
  });

  it('無害化で消える HTML（script・コメント）があっても、続くまとまりの行はずれない', () => {
    const md = ['<script>alert(1)</script>', '', '<!-- メモ -->', '', '# 見出し', '', '本文'].join('\n');
    const html = renderMarkdown(md, { lineToken: TOKEN });
    const el = dom(html);
    expect(el.querySelector('script')).toBeNull();
    const h1 = el.querySelector('h1');
    const p = el.querySelector('p');
    const lines = markers(el).map((i) => [lineOf(i), i.nextElementSibling] as const);
    expect(lines.find(([, next]) => next === h1)?.[0]).toBe(4);
    expect(lines.find(([, next]) => next === p)?.[0]).toBe(6);
  });

  it('lineToken を変えると、目印もその値になる（前の値は残らない）', () => {
    const a = renderMarkdown('# a\n\nb', { lineToken: 'aaa' });
    const b = renderMarkdown('# a\n\nb', { lineToken: 'bbb' });
    expect(pairs(a, 'aaa')).toEqual([
      [0, 'H1'],
      [2, 'P'],
    ]);
    expect(b).not.toContain('aaa');
    expect(renderMarkdown('# a\n\nb')).not.toContain('data-line');
  });
});
