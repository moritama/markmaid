import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifyLink } from '../src/core/links';
import { renderMarkdown } from '../src/core/markdown';
import type { LinkOpener } from '../src/ports/link-opener';
import { attachLinkHandler } from '../src/ui/links';

// T01（指示書 §3.2・§6 T01）: リンクの分類と、押したときの扱い

describe('classifyLink', () => {
  it.each([
    ['https://example.com/a', 'https://example.com/a'],
    ['HTTPS://EXAMPLE.COM', 'https://example.com/'],
    ['http://example.com/x?y=1#z', 'http://example.com/x?y=1#z'],
    ['mailto:a@example.com', 'mailto:a@example.com'],
    ['MAILTO:a@example.com', 'mailto:a@example.com'],
  ])('%s は external（url は new URL(href).href）', (href, url) => {
    expect(classifyLink(href)).toEqual({ kind: 'external', url });
  });

  it('url は new URL(href).href の値そのもの（国際化ドメインとパスの文字も）', () => {
    const href = 'http://例え.jp/パス';
    expect(classifyLink(href)).toEqual({ kind: 'external', url: new URL(href).href });
  });

  it.each([
    ['javascript:', 'javascript:alert(1)'],
    ['javascript:（大文字）', 'JavaScript:alert(1)'],
    ['javascript:（空白と改行を挟む）', ' java\nscript:alert(1)'],
    ['vbscript:', 'vbscript:x'],
    ['file:', 'file:///etc/passwd'],
    ['file:（大文字・Windows）', 'FILE:///C:/a.md'],
    ['data:', 'data:text/html,<p>x</p>'],
    ['tel:', 'tel:0120000000'],
    ['blob:', 'blob:https://example.com/x'],
    ['about:', 'about:blank'],
    ['ftp:', 'ftp://example.com/'],
    ['#…', '#x'],
    ['相対パス', 'a.md'],
    ['相対パス（./）', './a.md'],
    ['相対パス（../）', '../a.md'],
    ['/ で始まる', '/a.md'],
    ['// で始まる', '//example.com/a'],
    ['空', ''],
    ['空白だけ', '   '],
    ['URL として読めない（https: だけ）', 'https://'],
    ['URL として読めない（http: だけ）', 'http://'],
  ])('%s は blocked', (_name, href) => {
    expect(classifyLink(href)).toEqual({ kind: 'blocked' });
  });
});

describe('attachLinkHandler', () => {
  let root: HTMLElement;
  let outside: HTMLElement;

  beforeEach(() => {
    root = document.createElement('div');
    outside = document.createElement('div');
    document.body.append(root, outside);
  });

  afterEach(() => {
    root.remove();
    outside.remove();
  });

  /** 呼ばれた URL を順に記録する偽物 */
  const fakeOpener = (open: (url: string) => Promise<void> = async () => {}): { opener: LinkOpener; calls: string[] } => {
    const calls: string[] = [];
    return {
      calls,
      opener: {
        open: (url: string) => {
          calls.push(url);
          return open(url);
        },
      },
    };
  };

  /** イベントを送り、既定の動作が止められなかったら true（dispatchEvent の戻り値） */
  const fire = (target: Element, type: string, init: MouseEventInit = {}): boolean =>
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init }));

  const $ = (selector: string): Element => {
    const el = root.querySelector(selector) ?? outside.querySelector(selector);
    if (!el) throw new Error(`見つからない: ${selector}`);
    return el;
  };

  /** 未処理の例外・拒否を集める（漏れたらテストを落とす） */
  const collectLeaks = (): { leaks: unknown[]; stop: () => void } => {
    const leaks: unknown[] = [];
    const onRejection = (reason: unknown): void => {
      leaks.push(reason);
    };
    const onError = (event: ErrorEvent): void => {
      leaks.push(event.error ?? event.message);
    };
    process.on('unhandledRejection', onRejection);
    window.addEventListener('error', onError);
    return {
      leaks,
      stop: () => {
        process.off('unhandledRejection', onRejection);
        window.removeEventListener('error', onError);
      },
    };
  };

  const settle = async (): Promise<void> => {
    // 時間の長さは測らない。Promise の後始末（未処理の拒否の知らせ）が済むまで回すだけ
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  it('external のリンクを押すと、画面を切り替えず、opener.open を 1 回呼ぶ', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    root.innerHTML = '<a href="https://example.com/a">a</a>';
    expect(fire($('a'), 'click')).toBe(false);
    expect(calls).toEqual(['https://example.com/a']);
  });

  it('opener に渡す URL は classifyLink の url（大文字の https も開く）', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    root.innerHTML = '<a href="HTTPS://EXAMPLE.COM">a</a>';
    expect(fire($('a'), 'click')).toBe(false);
    expect(calls).toEqual(['https://example.com/']);
  });

  it('リンクの中の太字（入れ子の子要素）を押しても、1 回だけ開く', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    root.innerHTML = '<a href="https://example.com/a"><b>太字</b></a><a href="https://example.com/b"><strong><em>深い</em></strong></a>';
    expect(fire($('b'), 'click')).toBe(false);
    expect(calls).toEqual(['https://example.com/a']);
    expect(fire($('em'), 'click')).toBe(false);
    expect(calls).toEqual(['https://example.com/a', 'https://example.com/b']);
  });

  it('renderMarkdown の結果の、太字を含むリンクでも 1 回だけ開く', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    root.innerHTML = renderMarkdown('[**太字**のリンク](https://example.com/a)');
    expect(fire($('strong'), 'click')).toBe(false);
    expect(calls).toEqual(['https://example.com/a']);
  });

  it('押した回数だけ開く（0 回・1 回・2 回）。別のリンクは押した順に、それぞれの URL で開く', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    root.innerHTML = '<a id="a" href="https://example.com/a">a</a><a id="b" href="mailto:b@example.com">b</a>';
    expect(calls).toEqual([]);
    fire($('#b'), 'click');
    expect(calls).toEqual(['mailto:b@example.com']);
    fire($('#a'), 'click');
    fire($('#a'), 'click');
    expect(calls).toEqual(['mailto:b@example.com', 'https://example.com/a', 'https://example.com/a']);
  });

  it('修飾キー（Cmd・Ctrl・Shift・Alt）を押しながらでも、画面を切り替えず 1 回だけ開く', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    root.innerHTML = '<a href="https://example.com/">a</a>';
    for (const key of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey'] as const) {
      expect(fire($('a'), 'click', { [key]: true }), key).toBe(false);
    }
    expect(calls).toHaveLength(4);
  });

  it('中ボタンのクリック（auxclick, button 1）でも、画面を切り替えず 1 回だけ開く', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    root.innerHTML = '<a href="https://example.com/"><b>x</b></a>';
    expect(fire($('b'), 'auxclick', { button: 1 })).toBe(false);
    expect(calls).toEqual(['https://example.com/']);
  });

  it('右クリック（auxclick の button 2、contextmenu）では開かない', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    root.innerHTML = '<a href="https://example.com/">a</a>';
    fire($('a'), 'auxclick', { button: 2 });
    fire($('a'), 'contextmenu', { button: 2 });
    expect(calls).toEqual([]);
  });

  it('area のリンクも扱う', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    root.innerHTML =
      '<map name="m"><area id="ok" shape="rect" coords="0,0,1,1" href="https://example.com/"><area id="ng" shape="rect" coords="1,1,2,2" href="file:///a"></map>';
    expect(fire($('#ok'), 'click')).toBe(false);
    expect(fire($('#ng'), 'click')).toBe(false);
    expect(calls).toEqual(['https://example.com/']);
  });

  it.each([
    ['javascript:', 'javascript:alert(1)'],
    ['file:', 'file:///etc/passwd'],
    ['data:', 'data:text/html,x'],
    ['#x', '#x'],
    // jsdom の文書の場所は http://localhost:3000/。a.href（解決済み）ではなく、書かれた href で判定すること
    ['a.md', 'a.md'],
    ['/a.md', '/a.md'],
    ['空', ''],
  ])('%s のリンクは、opener を呼ばず、画面も切り替えない（クリックと中ボタン）', (_name, href) => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    const a = document.createElement('a');
    a.setAttribute('href', href);
    a.append(document.createElement('b'));
    root.append(a);
    expect(fire(a, 'click')).toBe(false);
    expect(fire(a.firstElementChild!, 'click')).toBe(false);
    expect(fire(a, 'auxclick', { button: 1 })).toBe(false);
    expect(calls).toEqual([]);
  });

  it('href の無い a を押しても、opener を呼ばず、画面も切り替えない', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    root.innerHTML = '<a name="x">a</a>';
    expect(fire($('a'), 'click')).toBe(false);
    expect(calls).toEqual([]);
  });

  it('リンクでない所のクリックは止めず、開かない', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    root.innerHTML = '<p>文 <b>太字</b></p>';
    expect(fire($('p'), 'click')).toBe(true);
    expect(fire($('b'), 'click')).toBe(true);
    expect(calls).toEqual([]);
  });

  it('root の外のリンクには関わらない', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    outside.innerHTML = '<a id="out" href="https://example.com/">a</a>';
    expect(fire($('#out'), 'click')).toBe(true);
    expect(calls).toEqual([]);
  });

  it('attach の後で中身を入れ替えても（再描画）、新しいリンクを 1 回だけ開く', () => {
    const { opener, calls } = fakeOpener();
    attachLinkHandler(root, opener);
    root.innerHTML = renderMarkdown('[a](https://example.com/a)');
    root.innerHTML = renderMarkdown('[b](https://example.com/b)');
    expect(fire($('a'), 'click')).toBe(false);
    expect(calls).toEqual(['https://example.com/b']);
  });

  it('opener.open が拒否されても、処理されない例外を出さず、次のクリックでもまた開く', async () => {
    const { leaks, stop } = collectLeaks();
    try {
      const { opener, calls } = fakeOpener(async () => {
        throw new Error('開けない');
      });
      attachLinkHandler(root, opener);
      root.innerHTML = '<a href="https://example.com/"><b>x</b></a>';
      expect(fire($('b'), 'click')).toBe(false);
      await settle();
      expect(fire($('a'), 'auxclick', { button: 1 })).toBe(false);
      await settle();
      expect(calls).toEqual(['https://example.com/', 'https://example.com/']);
      expect(leaks).toEqual([]);
    } finally {
      stop();
    }
  });

  it('opener.open がその場で例外を投げても、漏らさず、次のクリックでもまた開く', async () => {
    const { leaks, stop } = collectLeaks();
    try {
      const calls: string[] = [];
      const opener: LinkOpener = {
        open: (url: string) => {
          calls.push(url);
          throw new Error('開けない');
        },
      };
      attachLinkHandler(root, opener);
      root.innerHTML = '<a href="https://example.com/">x</a>';
      expect(() => fire($('a'), 'click')).not.toThrow();
      expect(fire($('a'), 'click')).toBe(false);
      await settle();
      expect(calls).toEqual(['https://example.com/', 'https://example.com/']);
      expect(leaks).toEqual([]);
    } finally {
      stop();
    }
  });
});
