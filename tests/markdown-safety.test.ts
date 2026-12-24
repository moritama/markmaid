import { afterEach, describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/core/markdown';

// T01（指示書 §3.1・§6 T01）: 無害化の仕上げ。既存の tests/markdown.test.ts は変えない

const dom = (md: string): HTMLElement => {
  const el = document.createElement('div');
  el.innerHTML = renderMarkdown(md);
  return el;
};

/** アプリの画面の要素の id（index.html と、指示書 §4.4 で足すもの） */
const APP_IDS = ['preview', 'editor', 'toggle-mode', 'open'];

describe('style 属性', () => {
  it('文書の style 属性を取り除き、中の文字は残す', () => {
    const el = dom(
      '<p style="position:fixed;inset:0;z-index:9999">覆う</p>\n\n<div style="display:none">隠す</div>\n\n文中の <span style="color:red">赤</span> と <a href="https://example.com/" style="position:fixed">リンク</a>',
    );
    expect(el.querySelector('[style]')).toBeNull();
    expect(el.textContent).toContain('覆う');
    expect(el.textContent).toContain('隠す');
    expect(el.textContent).toContain('赤');
    expect(el.querySelector('a')?.getAttribute('href')).toBe('https://example.com/');
  });

  it('大文字の STYLE 属性も取り除く', () => {
    expect(dom('<p STYLE="position:fixed">a</p>').querySelector('[style]')).toBeNull();
  });
});

describe('残すもの', () => {
  it('表の寄せ（align）が、見出しと本文のセルに残る', () => {
    const el = dom('| a | b | c | d |\n| :-: | --: | :-- | --- |\n| 1 | 2 | 3 | 4 |');
    const align = (selector: string): (string | null)[] => [...el.querySelectorAll(selector)].map((c) => c.getAttribute('align'));
    expect(align('th')).toEqual(['center', 'right', 'left', null]);
    expect(align('td')).toEqual(['center', 'right', 'left', null]);
  });

  it('HTML で書いた表のセルも、style だけ消えて align は残る', () => {
    const td = dom('<table><tr><td align="right" style="color:red">x</td></tr></table>').querySelector('td');
    expect(td?.getAttribute('align')).toBe('right');
    expect(td?.hasAttribute('style')).toBe(false);
  });

  it('タスクリストのチェックボックスが残り、済みのものだけに印が付く', () => {
    const boxes = [...dom('- [x] 済み\n- [ ] まだ').querySelectorAll('li input[type="checkbox"]')] as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, false]);
  });

  it('取り消し線・コード・コードブロックが残る', () => {
    const el = dom('~~消す~~ と `a < b`\n\n```ts\nconst a = 1;\n```');
    expect(el.querySelector('del')?.textContent).toBe('消す');
    expect(el.querySelector('p code')?.textContent).toBe('a < b');
    expect(el.querySelector('pre code')?.textContent).toContain('const a = 1;');
  });
});

describe('id・name がアプリや document とぶつからない', () => {
  const app: HTMLElement[] = [];
  afterEach(() => {
    for (const el of app.splice(0)) el.remove();
  });

  /** 結果に残った id・name の値をすべて返す */
  const namedValues = (el: HTMLElement): string[] =>
    [...el.querySelectorAll('[id], [name]')].flatMap((n) => [n.getAttribute('id'), n.getAttribute('name')].filter((v): v is string => v !== null));

  it('<p id="preview"> を書いても、結果に id="preview" が無い（中の文字は残る）', () => {
    const el = dom('<p id="preview">本文</p>');
    expect(el.querySelector('#preview')).toBeNull();
    expect(el.querySelector('[id="preview"]')).toBeNull();
    expect(el.textContent).toContain('本文');
  });

  it.each(APP_IDS)('アプリの要素の id「%s」を、id にも name にも残さない', (id) => {
    const el = dom(`<p id="${id}">a</p>\n\n<a name="${id}" href="https://example.com/">b</a>\n\n<img name="${id}" alt="c">`);
    expect(namedValues(el)).not.toContain(id);
    // リンクそのものと文字は残る
    expect(el.querySelector('a')?.getAttribute('href')).toBe('https://example.com/');
    expect(el.textContent).toContain('a');
    expect(el.textContent).toContain('b');
  });

  it('document や form の項目の名前（body・cookie・querySelector・action）を、id にも name にも残さない', () => {
    const el = dom(
      '<a name="body" href="https://example.com/">a</a> <img name="querySelector" alt="b"> <p id="cookie">c</p> <img id="action" alt="d">',
    );
    for (const value of namedValues(el)) {
      expect(value in document, value).toBe(false);
      expect(value in document.createElement('form'), value).toBe(false);
    }
    expect(namedValues(el)).not.toContain('body');
    expect(namedValues(el)).not.toContain('querySelector');
  });

  it('画面に入れても、#preview はアプリの要素のまま', () => {
    const main = document.createElement('main');
    main.id = 'preview';
    const host = document.createElement('div');
    document.body.append(main, host);
    app.push(main, host);
    host.innerHTML = renderMarkdown('<p id="preview">偽物</p>\n\n<img id="editor" alt="x">');
    expect(document.querySelectorAll('#preview')).toHaveLength(1);
    expect(document.getElementById('preview')).toBe(main);
    expect(document.getElementById('editor')).toBeNull();
  });
});

describe('危ないものは今までどおり消える（style・id の変更と一緒に）', () => {
  it('script・イベント属性・form・javascript: のリンクが残らない', () => {
    const el = dom('<p id="preview" style="color:red">a</p><script>1</script><img src="x" onerror="1"><form><input></form>\n\n[j](javascript:alert(1))');
    expect(el.querySelector('script, form, [onerror], [style], a[href^="javascript"]')).toBeNull();
  });
});
