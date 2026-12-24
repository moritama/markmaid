import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/core/markdown';

const dom = (md: string): HTMLElement => {
  const el = document.createElement('div');
  el.innerHTML = renderMarkdown(md);
  return el;
};

describe('renderMarkdown', () => {
  it('見出し・表・コードを HTML にする', () => {
    const el = dom('# 見出し\n\n| a |\n| --- |\n| 1 |\n\n```ts\nconst a = 1 < 2;\n```');
    expect(el.querySelector('h1')?.textContent).toBe('見出し');
    expect(el.querySelector('td')?.textContent).toBe('1');
    expect(el.querySelector('pre code')?.textContent).toContain('1 < 2');
  });

  it('普通のリンクは残す', () => {
    expect(dom('[a](https://example.com/)').querySelector('a')?.getAttribute('href')).toBe('https://example.com/');
  });

  it.each([
    ['script', '<script>alert(1)</script>'],
    ['イベント属性', '<img src="x" onerror="alert(1)">'],
    ['javascript: のリンク', '[a](javascript:alert(1))'],
    ['javascript: のリンク（HTML）', '<a href="java&#x0A;script:alert(1)">a</a>'],
    ['iframe', '<iframe src="https://example.com/"></iframe>'],
    ['style', '<style>body{display:none}</style>'],
  ])('%s を取り除く', (_name, md) => {
    const el = dom(md);
    expect(el.querySelector('script, iframe, style')).toBeNull();
    for (const node of el.querySelectorAll('*')) {
      for (const attr of node.attributes) {
        expect(attr.name).not.toMatch(/^on/i);
        expect(attr.value.replace(/\s/g, '')).not.toMatch(/^javascript:/i);
      }
    }
  });
});
