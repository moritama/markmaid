import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/core/markdown';
import { createFinder, type Finder } from '../src/ui/find';

// T08（指示書 §4.5「色付け」と §6 T08）: createFinder は root の中の文字に <mark class="find-hit"> を付ける

let root: HTMLElement;

beforeEach(() => {
  root = document.createElement('main');
  document.body.replaceChildren(root);
});

afterEach(() => {
  delete (Element.prototype as Partial<Element>).scrollIntoView;
  document.body.replaceChildren();
});

/** 自分（Finder）が付けた印: 文書に初めから書かれた mark を除くため、data-doc の付いたものは数えない */
const hitMarks = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('mark.find-hit:not([data-doc])')];
/** 今の 1 件の mark の文字をつないだもの */
const currentText = (): string =>
  [...root.querySelectorAll('.find-current')].map((m) => m.textContent ?? '').join('');

/** 子ノードの種類と区切りまで含めた形（文字のかたまりが分かれたままなら、違う形になる） */
const shape = (node: Node): string => {
  if (node.nodeType === Node.TEXT_NODE) return JSON.stringify(node.nodeValue);
  if (node instanceof Element) {
    const attrs = [...node.attributes].map((a) => `${a.name}=${JSON.stringify(a.value)}`).join(' ');
    return `<${node.tagName.toLowerCase()} ${attrs}>[${[...node.childNodes].map(shape).join(',')}]`;
  }
  return `#${node.nodeType}`;
};

/** scrollIntoView を補い、呼ばれた要素と引数を記録する（jsdom には無い） */
const stubScroll = (): { el: Element; arg: unknown }[] => {
  const calls: { el: Element; arg: unknown }[] = [];
  Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) {
    calls.push({ el: this, arg });
  };
  return calls;
};

const make = (html: string): Finder => {
  root.innerHTML = html;
  return createFinder(root);
};

describe('search', () => {
  it('件数: 0 件は { total: 0, current: 0 }、1 件・2 件以上は current が 1', () => {
    const f = make('<p>Find FIND find</p><p>other</p>');
    expect(f.search('none')).toEqual({ total: 0, current: 0 });
    expect(hitMarks()).toHaveLength(0);
    expect(f.search('other')).toEqual({ total: 1, current: 1 });
    expect(hitMarks().map((m) => m.textContent)).toEqual(['other']);
    expect(f.search('find')).toEqual({ total: 3, current: 1 });
    expect(hitMarks().map((m) => m.textContent)).toEqual(['Find', 'FIND', 'find']);
  });

  it('当たった文字を <mark class="find-hit"> で囲み、今の 1 件（1 件目）には find-current も付く', () => {
    const f = make('<p>a1 a2</p><p>a3</p>');
    f.search('a');
    const marks = hitMarks();
    expect(marks.map((m) => m.tagName)).toEqual(['MARK', 'MARK', 'MARK']);
    expect(marks.map((m) => m.classList.contains('find-current'))).toEqual([true, false, false]);
    expect(root.textContent).toBe('a1 a2a3');
  });

  it('a.c で abc は見つからない。( だけの語でも失敗しない', () => {
    const f = make('<p>abc (x)</p>');
    expect(f.search('a.c')).toEqual({ total: 0, current: 0 });
    expect(() => f.search('(')).not.toThrow();
    expect(f.search('(')).toEqual({ total: 1, current: 1 });
  });

  it('空・空白だけの語は 0 件で、前の色は外れる', () => {
    const f = make('<p>abc</p>');
    const before = root.innerHTML;
    const s = shape(root);
    f.search('b');
    expect(hitMarks()).toHaveLength(1);
    expect(f.search('')).toEqual({ total: 0, current: 0 });
    expect(root.innerHTML).toBe(before);
    expect(shape(root)).toBe(s);
    f.search('b');
    expect(f.search('  ')).toEqual({ total: 0, current: 0 });
    expect(root.innerHTML).toBe(before);
    expect(shape(root)).toBe(s);
  });

  it('当たった後に、0 件の語や別の所の語で search すると、前の所は付ける前と同じ HTML・同じ文字のかたまりに戻る（clear を呼ばなくても）', () => {
    const f = make('<p>abc <strong>de</strong>f</p><p>xyz</p>');
    const html = root.innerHTML;
    const s = shape(root);
    const first = root.children[0]!;
    const firstHtml = first.innerHTML;
    const firstShape = shape(first);
    // 要素をまたぐ語（ef）で、1 つ目の段落に色を付ける
    f.search('ef');
    expect(hitMarks().length).toBeGreaterThan(0);
    // 別の所（2 つ目の段落）だけに当たる語: 1 つ目の段落は元どおり
    expect(f.search('y')).toEqual({ total: 1, current: 1 });
    expect(first.innerHTML).toBe(firstHtml);
    expect(shape(first)).toBe(firstShape);
    f.search('b');
    expect(hitMarks()).toHaveLength(1);
    // 0 件の語: 全体が元どおり
    expect(f.search('none')).toEqual({ total: 0, current: 0 });
    expect(root.innerHTML).toBe(html);
    expect(shape(root)).toBe(s);
  });

  it('次の search は前の色を外してから付ける（mark の中に mark を作らない）', () => {
    const f = make('<p>abcabc <strong>ab</strong>c</p>');
    f.search('b');
    expect(f.search('bc')).toEqual({ total: 3, current: 1 });
    expect(root.querySelector('mark mark')).toBeNull();
    expect(hitMarks().map((m) => m.textContent).join('|')).toBe('bc|bc|b|c');
  });

  it('語の中の空白は、要素の中の改行や続く空白とも一致する', () => {
    const f = make('<p>foo\n  bar と <em>foo</em> bar</p>');
    expect(f.search('foo bar')).toEqual({ total: 2, current: 1 });
  });
});

describe('要素をまたぐ語', () => {
  it('**太字**の文字 でも「太字の文字」は 1 件（mark は 2 つ以上）', () => {
    const f = make(renderMarkdown('**太字**の文字'));
    expect(f.search('太字の文字')).toEqual({ total: 1, current: 1 });
    expect(hitMarks().length).toBeGreaterThanOrEqual(2);
    expect(hitMarks().map((m) => m.textContent).join('')).toBe('太字の文字');
    expect(currentText()).toBe('太字の文字');
  });

  it('リンク・強調・コードの中と外にまたがる語も 1 件。今の 1 件の mark はすべて find-current', () => {
    const f = make('<p>前<a href="https://example.com/">リン</a>ク <em>強</em><code>調</code>後</p><p>前リンク</p>');
    expect(f.search('前リンク')).toEqual({ total: 2, current: 1 });
    expect(currentText()).toBe('前リンク');
    expect(f.search('強調後')).toEqual({ total: 1, current: 1 });
    expect(currentText()).toBe('強調後');
  });

  it('2 件目に動くと、find-current は 2 件目の mark だけに移る', () => {
    const f = make('<p><strong>太字</strong>の文字</p><p>太字の<em>文字</em></p>');
    f.search('太字の文字');
    expect(f.next()).toEqual({ total: 2, current: 2 });
    expect(currentText()).toBe('太字の文字');
    expect(root.querySelector('p:first-child .find-current')).toBeNull();
    expect(root.querySelector('p:last-child .find-current')).not.toBeNull();
  });

  it.each([
    ['段落と段落', '<p>前半</p><p>後半</p>', '前半後半'],
    ['見出しと段落', '<h1>見出し</h1><p>本文</p>', '見出し本文'],
    ['表のセルとセル', '<table><tbody><tr><td>左</td><td>右</td></tr></tbody></table>', '左右'],
    ['表の行と行', '<table><tbody><tr><td>上</td></tr><tr><td>下</td></tr></tbody></table>', '上下'],
    ['リストの項目と項目', '<ul><li>一</li><li>二</li></ul>', '一二'],
    ['リストの項目と、中のリスト', '<ul><li>項目<ul><li>子</li></ul></li></ul>', '項目子'],
    ['<br> の前後', '<p>上<br>下</p>', '上下'],
    ['引用と段落', '<blockquote><p>引用</p></blockquote><p>本文</p>', '引用本文'],
  ])('%s はまたがない', (_name, html, query) => {
    const f = make(html);
    expect(f.search(query)).toEqual({ total: 0, current: 0 });
    expect(hitMarks()).toHaveLength(0);
  });

  it('区切りの片側だけなら見つかる', () => {
    const f = make('<p>上<br>下</p><ul><li>項目<ul><li>子</li></ul></li></ul>');
    expect(f.search('上').total).toBe(1);
    expect(f.search('項目').total).toBe(1);
    expect(f.search('子').total).toBe(1);
  });
});

describe('next・previous', () => {
  it('2 件以上: next は 1 → 2 → 3 → 1、previous は 1 → 3 → 2 と端で回る', () => {
    const f = make('<p>a1 a2</p><p>a3</p>');
    expect(f.search('a')).toEqual({ total: 3, current: 1 });
    expect(f.next()).toEqual({ total: 3, current: 2 });
    expect(f.next()).toEqual({ total: 3, current: 3 });
    expect(root.querySelectorAll('.find-current')).toHaveLength(1);
    expect(root.querySelector('p:last-child .find-current')?.textContent).toBe('a');
    expect(f.next()).toEqual({ total: 3, current: 1 });
    expect(f.previous()).toEqual({ total: 3, current: 3 });
    expect(f.previous()).toEqual({ total: 3, current: 2 });
    expect(root.querySelectorAll('.find-current')).toHaveLength(1);
  });

  it('1 件: next も previous も 1 のまま', () => {
    const f = make('<p>only</p>');
    f.search('only');
    expect(f.next()).toEqual({ total: 1, current: 1 });
    expect(f.previous()).toEqual({ total: 1, current: 1 });
    expect(root.querySelectorAll('.find-current')).toHaveLength(1);
  });

  it('0 件・まだ探していない: next・previous・refresh は { total: 0, current: 0 } で失敗しない', () => {
    const f = make('<p>abc</p>');
    expect([f.next(), f.previous(), f.refresh()]).toEqual(Array(3).fill({ total: 0, current: 0 }));
    f.search('無い語');
    expect([f.next(), f.previous(), f.refresh()]).toEqual(Array(3).fill({ total: 0, current: 0 }));
    f.search('');
    expect([f.next(), f.previous(), f.refresh()]).toEqual(Array(3).fill({ total: 0, current: 0 }));
  });
});

describe('見える所へ動かす（scrollIntoView）', () => {
  it('jsdom のように scrollIntoView が無くても、search・next・previous は失敗しない', () => {
    expect('scrollIntoView' in Element.prototype).toBe(false);
    const f = make('<p>a a</p>');
    expect(() => {
      f.search('a');
      f.next();
      f.previous();
      f.refresh();
    }).not.toThrow();
  });

  it('search・next・previous のたびに、今の 1 件の mark で { block: "center" } を付けて 1 回ずつ呼ぶ', () => {
    const calls = stubScroll();
    const f = make('<p>a1 a2</p><p>a3</p>');
    f.search('a');
    f.next();
    f.previous();
    f.previous();
    expect(calls).toHaveLength(4);
    for (const c of calls) expect(c.arg).toEqual({ block: 'center' });
    // 最後の呼び出しは、今の 1 件（3 件目）の mark
    const last = calls[calls.length - 1]!.el;
    expect(last.classList.contains('find-current')).toBe(true);
    expect(root.querySelector('p:last-child')!.contains(last)).toBe(true);
  });

  it('0 件の search と、refresh では動かさない', () => {
    const calls = stubScroll();
    const f = make('<p>a a</p>');
    f.search('無い');
    expect(calls).toHaveLength(0);
    f.search('a');
    calls.length = 0;
    f.refresh();
    expect(calls).toHaveLength(0);
  });
});

describe('Mermaid の図', () => {
  it('.mermaid と svg の中は探さず、触らない', () => {
    const f = make(
      '<p>node</p><div class="mermaid">graph TD\nnode--&gt;B</div><div class="mermaid"><svg><g><text>node</text></g></svg></div><p><svg><text>node</text></svg></p>',
    );
    const diagrams = [...root.querySelectorAll('.mermaid'), root.querySelector('p > svg')!];
    const before = diagrams.map((d) => [d, d.firstChild, shape(d)] as const);
    expect(f.search('node')).toEqual({ total: 1, current: 1 });
    expect(root.querySelector('.mermaid mark, svg mark')).toBeNull();
    for (const [d, first, s] of before) {
      expect(d.isConnected).toBe(true);
      expect(d.firstChild).toBe(first);
      expect(shape(d)).toBe(s);
    }
    f.clear();
    for (const [d, , s] of before) expect(shape(d)).toBe(s);
  });

  it('図の文字だけに当たる語は 0 件', () => {
    const f = make('<div class="mermaid">graph TD\nA--&gt;B</div>');
    expect(f.search('graph')).toEqual({ total: 0, current: 0 });
  });
});

describe('1,000 件まで', () => {
  it('当たりが 1,200 件あっても、色を付けるのは 1,000 件で、total も 1,000', () => {
    const f = make(`<p>${'x '.repeat(700)}</p><p>${'x '.repeat(500)}</p>`);
    expect(f.search('x')).toEqual({ total: 1000, current: 1 });
    expect(hitMarks()).toHaveLength(1000);
    expect(f.previous()).toEqual({ total: 1000, current: 1000 });
  });

  it('999 件はそのまま 999 件', () => {
    const f = make(`<p>${'x '.repeat(999)}</p>`);
    expect(f.search('x').total).toBe(999);
    expect(hitMarks()).toHaveLength(999);
  });
});

describe('clear と、元の HTML', () => {
  it('clear で、付ける前と同じ HTML・同じ文字のかたまりに戻る（要素をまたいだ語も）', () => {
    const f = make(
      renderMarkdown('**太字**の文字と [リンク](https://example.com/) の `code`\n\n- 項目 a\n- b *a*\n\n| a | b |\n| - | - |\n| a | ab |'),
    );
    const html = root.innerHTML;
    const s = shape(root);
    f.search('a');
    f.next();
    f.search('太字の文字');
    expect(hitMarks().length).toBeGreaterThan(0);
    f.clear();
    expect(root.innerHTML).toBe(html);
    expect(shape(root)).toBe(s);
  });

  it('clear を 2 回続けても、探す前に clear しても失敗しない', () => {
    const f = make('<p>abc</p>');
    const html = root.innerHTML;
    f.clear();
    f.search('b');
    f.clear();
    f.clear();
    expect(root.innerHTML).toBe(html);
  });

  it('文書に初めから書かれた <mark class="find-hit"> と <mark> は、clear と次の search の後も残る', () => {
    const f = make('<p>abcabc <mark class="find-hit" data-doc="">b</mark> <mark data-doc="">ab</mark>c</p>');
    const html = root.innerHTML;
    const s = shape(root);
    const own = [...root.querySelectorAll('mark')];
    f.search('b');
    f.search('bc');
    f.search('ab');
    f.clear();
    expect(root.innerHTML).toBe(html);
    expect(shape(root)).toBe(s);
    const after = [...root.querySelectorAll('mark')];
    expect(after).toHaveLength(own.length);
    own.forEach((m, i) => expect(after[i]).toBe(m));
  });

  it('文書の mark の中の文字も探せて、件数には文書の mark そのものは入らない', () => {
    const f = make('<p>猫 <mark class="find-hit" data-doc="">猫</mark> 犬</p>');
    expect(f.search('猫')).toEqual({ total: 2, current: 1 });
    expect(f.next()).toEqual({ total: 2, current: 2 });
    expect(f.next()).toEqual({ total: 2, current: 1 });
    expect(f.search('犬')).toEqual({ total: 1, current: 1 });
    expect(f.search('無い')).toEqual({ total: 0, current: 0 });
    expect(root.querySelectorAll('mark.find-hit[data-doc]')).toHaveLength(1);
  });

  it('文書の mark と文字にまたがる語も 1 件で、clear で元に戻る', () => {
    const f = make('<p>a<mark class="find-hit" data-doc="">b</mark>c</p>');
    const html = root.innerHTML;
    expect(f.search('abc')).toEqual({ total: 1, current: 1 });
    f.clear();
    expect(root.innerHTML).toBe(html);
  });
});

describe('描き直された後（refresh）', () => {
  it('画面が描き直されて mark が無くなっていても、next・previous・clear・search は失敗しない', () => {
    const f = make('<p>a a</p>');
    f.search('a');
    root.innerHTML = '<p>b a</p>';
    const html = root.innerHTML;
    expect(() => {
      f.next();
      f.previous();
      f.clear();
    }).not.toThrow();
    expect(root.innerHTML).toBe(html);
    expect(f.search('a')).toEqual({ total: 1, current: 1 });
  });

  it('refresh は、同じ語で新しい内容に色を付け直し、今の番号を保つ', () => {
    const f = make('<p>猫 猫 猫</p>');
    f.search('猫');
    f.next();
    root.innerHTML = '<p>犬</p><p>猫 猫 猫 猫</p>';
    expect(f.refresh()).toEqual({ total: 4, current: 2 });
    expect(hitMarks()).toHaveLength(4);
    expect(hitMarks()[1]!.classList.contains('find-current')).toBe(true);
    expect(root.querySelectorAll('.find-current')).toHaveLength(1);
  });

  it('件数が減って今の番号が無くなったら、最後の件', () => {
    const f = make('<p>猫 猫 猫</p>');
    f.search('猫');
    f.next();
    f.next();
    root.innerHTML = '<p>猫 猫</p>';
    expect(f.refresh()).toEqual({ total: 2, current: 2 });
    root.innerHTML = '<p>猫</p>';
    expect(f.refresh()).toEqual({ total: 1, current: 1 });
    root.innerHTML = '<p>犬</p>';
    expect(f.refresh()).toEqual({ total: 0, current: 0 });
    expect(hitMarks()).toHaveLength(0);
    root.innerHTML = '<p>猫 猫 猫</p>';
    // 0 件を挟んだ後は 1 件目（0 件の前の番号も 1）
    expect(f.refresh()).toEqual({ total: 3, current: 1 });
  });

  it('内容が変わっていなくても、refresh で mark が二重にならず、番号も変わらない', () => {
    const f = make('<p>a a a</p>');
    const html = root.innerHTML;
    f.search('a');
    f.next();
    expect(f.refresh()).toEqual({ total: 3, current: 2 });
    expect(f.refresh()).toEqual({ total: 3, current: 2 });
    expect(hitMarks()).toHaveLength(3);
    expect(root.querySelector('mark mark')).toBeNull();
    f.clear();
    expect(root.innerHTML).toBe(html);
  });

  it('refresh の後の next は、新しい内容の中で回る', () => {
    const f = make('<p>x x x</p>');
    f.search('x');
    f.next();
    f.next();
    root.innerHTML = '<p>x x</p>';
    f.refresh();
    expect(f.next()).toEqual({ total: 2, current: 1 });
    expect(hitMarks()[0]!.classList.contains('find-current')).toBe(true);
  });
});
