import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/core/markdown';

// 指示書 §3.3 の 1 つ目: 言語の指定の最初の語が `mermaid` のコードブロックだけを
// `<div class="mermaid">…</div>` にし、中身は HTML としてエスケープする。

const dom = (md: string): HTMLElement => {
  const el = document.createElement('div');
  el.innerHTML = renderMarkdown(md);
  return el;
};
const fence = (info: string, code: string, mark = '```'): string => `${mark}${info}\n${code}\n${mark}\n`;
const diagrams = (el: HTMLElement): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('div.mermaid')];

describe('mermaid のコードブロック', () => {
  it('```mermaid は div.mermaid になり、pre・code の中には入らない', () => {
    const el = dom(fence('mermaid', 'graph TD\nA-->B'));
    const nodes = diagrams(el);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.closest('pre, code')).toBeNull();
    expect(nodes[0]!.querySelector('pre, code')).toBeNull();
    expect(el.querySelector('pre')).toBeNull();
  });

  it.each([
    ['矢印', 'graph TD\nA-->B'],
    ['<br> と記号', 'graph TD\nA["一行目<br>二行目 & \'q\' \\"x\\""]-->B'],
    ['HTML のタグ', 'graph TD\nA["<b>x</b>"]-->B["<img src=x onerror=alert(1)>"]'],
    ['閉じタグで抜け出そうとする', 'graph TD\nA-->B\n</div><img src=x onerror=alert(1)><script>alert(1)</script>'],
    ['実体参照の形の文字', 'graph TD\nA["&lt;b&gt; &amp; &#60;"]-->B'],
    ['字下げのある行', 'sequenceDiagram\n    A->>B: こんにちは\n    B-->>A: はい'],
  ])('中身の文字がそのまま textContent になる（%s）', (_name, code) => {
    const el = dom(fence('mermaid', code));
    const nodes = diagrams(el);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.textContent!.trim()).toBe(code);
    // エスケープされているので、中に要素ができない
    expect(nodes[0]!.children).toHaveLength(0);
    expect(el.querySelector('img, script, b')).toBeNull();
  });

  it('言語の指定の後ろに語が続いても、最初の語が mermaid なら図にする', () => {
    const el = dom(fence('mermaid 題名 {x}', 'graph TD\nA-->B'));
    expect(diagrams(el)).toHaveLength(1);
    expect(diagrams(el)[0]!.textContent!.trim()).toBe('graph TD\nA-->B');
  });

  it('~~~ で囲んだ mermaid も図にする', () => {
    const el = dom(fence('mermaid', 'graph TD\nA-->B', '~~~'));
    expect(diagrams(el)).toHaveLength(1);
  });

  it.each([
    ['mermaidx', fence('mermaidx', 'graph TD\nA-->B')],
    ['mermaid-x', fence('mermaid-x', 'graph TD\nA-->B')],
    ['ts', fence('ts', 'const a = 1 < 2;')],
    ['言語の指定なし', fence('', 'graph TD\nA-->B')],
    ['字下げのコードブロック', '    graph TD\n    A-->B\n'],
    ['文中のコード', '`mermaid` の図'],
  ])('%s は普通のコードのまま', (_name, md) => {
    const el = dom(md);
    expect(diagrams(el)).toHaveLength(0);
    expect(el.querySelector('code')).not.toBeNull();
  });

  it('図が 0・1・2 つの文書で、図の数と順番が文書のとおり', () => {
    expect(diagrams(dom('# 見出し\n\n本文'))).toHaveLength(0);
    expect(diagrams(dom(fence('mermaid', 'graph TD\nA-->B')))).toHaveLength(1);
    const two = dom(`前\n\n${fence('mermaid', 'graph TD\none-->x')}\n中\n\n${fence('ts', 'let a;')}\n${fence('mermaid', 'graph TD\ntwo-->y')}\n後`);
    expect(diagrams(two).map((n) => n.textContent!.trim())).toEqual(['graph TD\none-->x', 'graph TD\ntwo-->y']);
    expect(two.querySelectorAll('pre code')).toHaveLength(1);
    expect(two.textContent).toContain('前');
    expect(two.textContent).toContain('中');
    expect(two.textContent).toContain('後');
  });
});
