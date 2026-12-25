import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPreview, type MermaidApi } from '../src/ui/preview';

// 指示書 §5.5（画像）と §6 T06 の受け入れ条件のうち、プレビューの部分を確かめる。
// loadImage は偽物（data: の URL を返す）。jsdom は画像を読み込まないので、
// 「読み込みが始まる src を画面に入れたか」は MutationObserver の記録で確かめる（下の watchImages）。

const PNG = (name: string): string => `data:image/png;base64,${btoa(name)}`;
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
const deferred = <T>(): Deferred<T> => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

/**
 * 待っている読み込みを、prefer の順に 1 つずつ終わらせる（data: の URL は `PNG(名前)`）。
 * まだ頼まれていないものは、頼まれるまで待つ（1 つずつ読む実装でも止まらない）。
 * 古い文書の分が頼まれない実装もあるので、頼まれなかったものは飛ばす。
 */
const resolveInOrder = async (waits: Map<string, Deferred<string | null>>, prefer: string[]): Promise<void> => {
  const resolved = new Set<string>();
  for (let round = 0; round < 50 && resolved.size < prefer.length; round++) {
    await flush();
    const next = prefer.find((n) => waits.has(n) && !resolved.has(n));
    if (next === undefined) continue;
    resolved.add(next);
    waits.get(next)!.resolve(PNG(next));
  }
  await flush();
};

const noMermaid =(): Promise<MermaidApi> => Promise.reject(new Error('図は使わない'));

/** 文書のフォルダにあるつもりの画像。ここに無いものは null を返す */
const fakeLoader = (files: Record<string, string>) =>
  vi.fn(async (relativePath: string): Promise<string | null> => files[relativePath] ?? null);

/** 読み込みが始まる値（空・data:image/ のほかのもの） */
const loadable = (v: string | null): boolean => v !== null && v !== '' && !/^data:image\//i.test(v);

/**
 * root の中に、読み込みが始まる src・srcset を持つ img が入ったことがあれば、その値を返す。
 * - 入った（または出た）img に、今も読み込みが始まる src・srcset が付いている
 * - 画面の中の img の src・srcset が、読み込みが始まる値から変えられた（入った後で外した）
 */
const watchImages = (root: HTMLElement) => {
  const records: MutationRecord[] = [];
  const observer = new MutationObserver((rs) => records.push(...rs));
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['src', 'srcset'] });
  return (): string[] => {
    records.push(...observer.takeRecords());
    observer.disconnect();
    const bad: string[] = [];
    const imgsOf = (n: Node): HTMLImageElement[] =>
      n instanceof HTMLImageElement ? [n] : n instanceof Element ? [...n.querySelectorAll('img')] : [];
    for (const r of records) {
      if (r.type === 'attributes' && r.target instanceof HTMLImageElement && loadable(r.oldValue)) {
        bad.push(`${r.attributeName}=${r.oldValue}`);
      }
      if (r.type === 'childList') {
        for (const img of [...r.addedNodes, ...r.removedNodes].flatMap(imgsOf)) {
          for (const a of ['src', 'srcset']) {
            const v = img.getAttribute(a);
            if (loadable(v)) bad.push(`${a}=${v}`);
          }
        }
      }
    }
    return bad;
  };
};

const blocked = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.image-blocked')];
const srcs = (root: HTMLElement): (string | null)[] => [...root.querySelectorAll('img')].map((i) => i.getAttribute('src'));

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement('main');
  document.body.replaceChildren(root);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('同じフォルダの画像が出る（§6 T06 うまくいく場合）', () => {
  it('img/a.png は loadImage("img/a.png") の data: の URL で出る', async () => {
    const loadImage = fakeLoader({ 'img/a.png': PNG('a') });
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    await p.update('前\n\n![図 A](img/a.png)\n\n後');
    expect(loadImage.mock.calls).toEqual([['img/a.png']]);
    expect(srcs(root)).toEqual([PNG('a')]);
    expect(root.querySelector('img')?.getAttribute('alt')).toBe('図 A');
    expect(blocked(root)).toHaveLength(0);
    expect(root.textContent).toContain('前');
    expect(root.textContent).toContain('後');
  });

  it('./a%20b.png は loadImage("a b.png") で出る', async () => {
    const loadImage = fakeLoader({ 'a b.png': PNG('ab') });
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    await p.update('![空白](./a%20b.png)');
    expect(loadImage.mock.calls).toEqual([['a b.png']]);
    expect(srcs(root)).toEqual([PNG('ab')]);
  });

  it('日本語の名前の画像も出る', async () => {
    const loadImage = fakeLoader({ '画像.png': PNG('jp') });
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    await p.update('![絵](画像.png)');
    expect(loadImage.mock.calls).toEqual([['画像.png']]);
    expect(srcs(root)).toEqual([PNG('jp')]);
  });

  it('文書に直接書かれた data:image/ は、loadImage を呼ばずにそのまま出る', async () => {
    const loadImage = fakeLoader({});
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    await p.update('![直](data:image/png;base64,QkJCQg==)');
    expect(loadImage).not.toHaveBeenCalled();
    expect(srcs(root)).toEqual(['data:image/png;base64,QkJCQg==']);
    expect(blocked(root)).toHaveLength(0);
  });

  it('HTML で書いた <img src="img/a.png"> も同じに出る', async () => {
    const loadImage = fakeLoader({ 'img/a.png': PNG('a') });
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    await p.update('<img src="img/a.png" alt="html">');
    expect(loadImage.mock.calls).toEqual([['img/a.png']]);
    expect(srcs(root)).toEqual([PNG('a')]);
  });
});

describe('読み込みに行かず、代わりの文字になる（§6 T06 うまくいかない場合）', () => {
  it.each([
    ['../a.png'],
    ['%2e%2e/a.png'],
    ['https://example.com/a.png'],
    ['/etc/a.png'],
    ['C:\\a.png'],
    ['//example.com/a.png'],
    ['file:///a.png'],
    ['a.html'],
  ])('<img src="%s"> は loadImage を呼ばず、alt を文字で出す', async (src) => {
    const loadImage = fakeLoader({ 'a.png': PNG('a'), 'etc/a.png': PNG('etc') });
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    const check = watchImages(root);
    const el = document.createElement('img');
    el.setAttribute('src', src);
    el.setAttribute('alt', '代わりの文字');
    await p.update(`前\n\n${el.outerHTML}\n\n後`);
    expect(check()).toEqual([]);
    expect(loadImage).not.toHaveBeenCalled();
    expect(root.querySelector('img')).toBeNull();
    expect(blocked(root)).toHaveLength(1);
    expect(blocked(root)[0]!.textContent).toContain('代わりの文字');
    expect(root.textContent).toContain('前');
    expect(root.textContent).toContain('後');
  });

  it('Markdown で書いた Web の画像も、代わりの文字になる', async () => {
    const loadImage = fakeLoader({});
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    const check = watchImages(root);
    await p.update('![ウェブの絵](https://example.com/a.png)');
    expect(check()).toEqual([]);
    expect(loadImage).not.toHaveBeenCalled();
    expect(root.querySelector('img')).toBeNull();
    expect(blocked(root)[0]?.textContent).toContain('ウェブの絵');
  });

  it('srcset で Web の画像を指すものも、読み込まずに代わりの文字になる', async () => {
    const loadImage = fakeLoader({ 'img/a.png': PNG('a') });
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    const check = watchImages(root);
    await p.update('<img srcset="https://example.com/s.png 2x" alt="集">\n\n<img src="img/a.png" srcset="https://example.com/t.png 2x" alt="両方">');
    expect(check()).toEqual([]);
    expect(root.querySelector('img[srcset]')).toBeNull();
    expect(root.innerHTML).not.toContain('https://example.com/');
    expect(blocked(root).some((b) => b.textContent?.includes('集'))).toBe(true);
  });

  it.each([
    ['null を返す', async () => null],
    ['失敗する', async () => Promise.reject(new Error('読めない'))],
    ['Web の URL を返す', async () => 'https://example.com/z.png'],
    ['data:image/ でない data: を返す', async () => 'data:text/html,<b>x</b>'],
    ['javascript: を返す', async () => 'javascript:alert(1)'],
  ])('loadImage が %s ときは、代わりの文字になり、update は失敗しない', async (_name, impl) => {
    const loadImage = vi.fn(async (_p: string): Promise<string | null> => impl());
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    const check = watchImages(root);
    await expect(p.update('![無い絵](none.png)\n\n本文')).resolves.toBeUndefined();
    expect(check()).toEqual([]);
    expect(loadImage.mock.calls).toEqual([['none.png']]);
    expect(root.querySelector('img')).toBeNull();
    expect(blocked(root)).toHaveLength(1);
    expect(blocked(root)[0]!.textContent).toContain('無い絵');
    expect(root.textContent).toContain('本文');
  });

  it('alt に HTML のような文字があっても、要素にならず文字として出る', async () => {
    const loadImage = fakeLoader({});
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    const el = document.createElement('img');
    el.setAttribute('src', 'https://example.com/w.png');
    el.setAttribute('alt', '<b class="evil">太字</b><img src=x onerror=alert(1)>');
    await p.update(el.outerHTML);
    expect(root.querySelector('.evil, b, img, [onerror]')).toBeNull();
    expect(blocked(root)[0]?.textContent).toContain('<b class="evil">太字</b>');
  });

  it('loadImage が無いとき（前のタスクの形）は、Web の画像も同じフォルダの画像も読み込まず、文書の data:image/ だけ出る', async () => {
    const p = createPreview(root, { loadMermaid: noMermaid });
    const check = watchImages(root);
    await expect(
      p.update('![同じ](img/a.png) ![ウェブ](https://example.com/a.png) ![直](data:image/png;base64,QkJCQg==)'),
    ).resolves.toBeUndefined();
    expect(check()).toEqual([]);
    expect(srcs(root)).toEqual(['data:image/png;base64,QkJCQg==']);
    expect(blocked(root)).toHaveLength(2);
  });
});

describe('件数（0・1・2 以上）と、混ざった文書', () => {
  it('画像の無い文書では loadImage を呼ばない', async () => {
    const loadImage = fakeLoader({});
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    await p.update('# 見出し\n\n本文');
    expect(loadImage).not.toHaveBeenCalled();
    expect(blocked(root)).toHaveLength(0);
  });

  it('同じフォルダの画像・Web・範囲の外・無い画像・文書の data: が混ざっても、それぞれ正しく出る', async () => {
    const loadImage = fakeLoader({ 'img/ok.png': PNG('ok'), 'b.png': PNG('b') });
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    const check = watchImages(root);
    await p.update(
      '![ok](img/ok.png) ![web](https://example.com/w.png) ![外](../a.png) ![無い](none.png) ![b](./b.png)\n\n![直](data:image/png;base64,QkJCQg==)',
    );
    expect(check()).toEqual([]);
    expect(loadImage.mock.calls.flat().sort()).toEqual(['b.png', 'img/ok.png', 'none.png']);
    expect([...srcs(root)].sort()).toEqual([PNG('b'), PNG('ok'), 'data:image/png;base64,QkJCQg=='].sort());
    expect(blocked(root)).toHaveLength(3);
    for (const alt of ['web', '外', '無い']) {
      expect(blocked(root).some((b) => b.textContent?.includes(alt)), alt).toBe(true);
    }
  });

  it.each([
    ['書いた順に終わる', [0, 1, 2]],
    ['逆の順に終わる', [2, 1, 0]],
    ['真ん中から終わる', [1, 2, 0]],
  ])('画像が 3 つのとき、読み込みが終わる順に関わらず、それぞれの場所に正しい画像が出る（%s）', async (_name, order) => {
    const waits = new Map<string, Deferred<string | null>>();
    const loadImage = vi.fn((p: string): Promise<string | null> => {
      const d = deferred<string | null>();
      waits.set(p, d);
      return d.promise;
    });
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    const names = ['a.png', 'b.png', 'c.png'];
    const done = p.update(names.map((n) => `![${n}](${n})`).join('\n\n'));
    await resolveInOrder(waits, order.map((i) => names[i]!));
    await done;
    const imgs = [...root.querySelectorAll('img')];
    expect(imgs.map((i) => [i.getAttribute('alt'), i.getAttribute('src')])).toEqual(names.map((n) => [n, PNG(n)]));
  });
});

describe('終わる順番（§3.3「次の update が来たら、古い方の結果は画面に出さない」）', () => {
  it.each([
    ['古い方の画像が後から終わる', true],
    ['古い方の画像が先に終わる', false],
  ])('前の文書の画像の読み込みが、次の文書の画面に出ない（%s）', async (_name, oldLast) => {
    const waits = new Map<string, Deferred<string | null>>();
    const loadImage = vi.fn((p: string): Promise<string | null> => {
      const d = deferred<string | null>();
      waits.set(p, d);
      return d.promise;
    });
    const deps = { loadMermaid: noMermaid, loadImage };
    const p = createPreview(root, deps);
    const first = p.update('古い文書\n\n![古](old.png)');
    for (let i = 0; i < 10 && !waits.has('old.png'); i++) await flush();
    const second = p.update('新しい文書\n\n![新](new.png)');
    await resolveInOrder(waits, oldLast ? ['new.png', 'old.png'] : ['old.png', 'new.png']);
    await Promise.all([first, second]);
    await flush();
    expect(root.textContent).toContain('新しい文書');
    expect(root.textContent).not.toContain('古い文書');
    expect(srcs(root)).toEqual([PNG('new.png')]);
    expect(root.innerHTML).not.toContain(PNG('old.png'));
  });
});
