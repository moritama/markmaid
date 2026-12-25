import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkOpener } from '../src/ports/link-opener';
import { createFindBar, createFinder } from '../src/ui/find';
import { attachLinkHandler } from '../src/ui/links';
import { createPreview, type MermaidApi } from '../src/ui/preview';

// T08（指示書 §4.5「つなぎ」の onRender と §6 T08）: 描き直しと検索の色、図、リンク

const block = (code: string): string => `\`\`\`mermaid\n${code}\n\`\`\`\n`;
/** 待っている Promise の続きを、すべて進める（時間の長さには頼らない） */
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
const deferred = <T>(): Deferred<T> => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

/** 偽の mermaid。描くときに、要素の中に mark があったかを記録し、<svg> を入れる */
const fakeMermaid = () => {
  const seen: { text: string; hadMark: boolean }[] = [];
  const run = vi.fn(async ({ nodes }: { nodes: HTMLElement[] }) => {
    for (const node of nodes) {
      seen.push({ text: node.textContent ?? '', hadMark: node.querySelector('mark') !== null });
      node.innerHTML = '<svg><text>描いた図 猫</text></svg>';
    }
  });
  const api: MermaidApi = { initialize: () => {}, run };
  return { api, run, seen };
};

let root: HTMLElement;

beforeEach(() => {
  root = document.createElement('main');
  document.body.replaceChildren(root);
});

afterEach(() => {
  document.body.replaceChildren();
});

describe('PreviewDeps の onRender', () => {
  it('onRender が無くても（前のタスクの形）、今までどおり描ける', async () => {
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid().api });
    await p.update('# 見出し');
    expect(root.querySelector('h1')?.textContent).toBe('見出し');
  });

  it('update のたびに 1 回、新しい内容を画面に入れた直後に呼ぶ（図の無い文書・空の文書も）', async () => {
    const seen: string[] = [];
    const p = createPreview(root, {
      loadMermaid: async () => fakeMermaid().api,
      onRender: () => seen.push((root.textContent ?? '').trim()),
    });
    await p.update('一');
    expect(seen).toEqual(['一']);
    await p.update('二');
    await p.update('');
    expect(seen).toEqual(['一', '二', '']);
  });

  it('図を描く前に呼ぶ（その時点で図はまだ描かれておらず、mermaid の run も呼ばれていない）', async () => {
    const m = fakeMermaid();
    const load = deferred<MermaidApi>();
    const atRender: { runs: number; svg: boolean; diagram: boolean }[] = [];
    const p = createPreview(root, {
      loadMermaid: () => load.promise,
      onRender: () =>
        atRender.push({
          runs: m.run.mock.calls.length,
          svg: root.querySelector('svg') !== null,
          diagram: root.querySelector('div.mermaid') !== null,
        }),
    });
    const done = p.update(`本文\n\n${block('graph TD\nA-->B')}`);
    await flush();
    expect(atRender).toEqual([{ runs: 0, svg: false, diagram: true }]);
    load.resolve(m.api);
    await done;
    expect(m.run).toHaveBeenCalledTimes(1);
    expect(atRender).toHaveLength(1);
  });

  it('2 回の update が続いたら、それぞれの内容で 1 回ずつ、頼んだ順に呼ぶ', async () => {
    const m = fakeMermaid();
    const load = deferred<MermaidApi>();
    const seen: string[] = [];
    const p = createPreview(root, {
      loadMermaid: () => load.promise,
      onRender: () => seen.push(root.querySelector('p')?.textContent ?? ''),
    });
    const a = p.update(`前の文書\n\n${block('graph TD\nA-->B')}`);
    const b = p.update('次の文書');
    load.resolve(m.api);
    await Promise.all([a, b]);
    expect(seen).toEqual(['前の文書', '次の文書']);
  });
});

describe('描き直しと検索の色', () => {
  it('**太字**の文字 と書かれた文書でも「太字の文字」は 1 件', async () => {
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid().api });
    await p.update('**太字**の文字\n\n太字 の文字');
    expect(createFinder(root).search('太字の文字')).toEqual({ total: 1, current: 1 });
  });

  it('欄を開いたまま描き直されても、新しい内容に色が付き、番号を保つ', async () => {
    const el = document.createElement('div');
    document.body.append(el);
    const finder = createFinder(root);
    const bar = createFindBar(el, finder);
    const p = createPreview(root, {
      loadMermaid: async () => fakeMermaid().api,
      onRender: () => bar.refresh(),
    });
    await p.update('猫 猫 猫');
    bar.open();
    const input = el.querySelector('input')!;
    input.value = '猫';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const count = (): string => (el.querySelector('.find-count')?.textContent ?? '').replace(/\s/g, '');
    expect(count()).toBe('2/3');
    await p.update('犬\n\n猫 猫 猫 猫');
    expect(root.querySelectorAll('mark.find-hit')).toHaveLength(4);
    expect(count()).toBe('2/4');
    await p.update('猫');
    expect(count()).toBe('1/1');
    bar.close();
    const html = root.innerHTML;
    await p.update('猫 猫');
    expect(root.querySelectorAll('mark.find-hit')).toHaveLength(0);
    expect(root.innerHTML).not.toBe(html);
  });

  it('図のある文書: 図の中の文字は数えず、mermaid に渡す要素に mark が入らず、描いた図も残る', async () => {
    const m = fakeMermaid();
    const finder = createFinder(root);
    let searching = false;
    const p = createPreview(root, {
      loadMermaid: async () => m.api,
      onRender: () => {
        if (searching) finder.refresh();
      },
    });
    const source = `猫の話\n\n${block('graph TD\n猫-->B')}`;
    await p.update(source);
    searching = true;
    expect(finder.search('猫')).toEqual({ total: 1, current: 1 });
    await p.update(`${source}\n猫`);
    expect(m.seen.map((s) => s.hadMark)).toEqual([false, false]);
    expect(m.seen.every((s) => s.text.includes('猫-->B'))).toBe(true);
    expect(root.querySelectorAll('.mermaid svg')).toHaveLength(1);
    expect(root.querySelector('.mermaid mark, svg mark')).toBeNull();
    expect(finder.refresh()).toEqual({ total: 2, current: 1 });
  });

  it('前の文書の図が後から描き終わっても、次の文書の色は消えない', async () => {
    const m = fakeMermaid();
    const load = deferred<MermaidApi>();
    const finder = createFinder(root);
    const p = createPreview(root, { loadMermaid: () => load.promise, onRender: () => finder.refresh() });
    finder.search('猫');
    const a = p.update(`猫\n\n${block('graph TD\nA-->B')}`);
    const b = p.update('猫 猫');
    load.resolve(m.api);
    await Promise.all([a, b]);
    expect(root.querySelectorAll('mark.find-hit')).toHaveLength(2);
    expect(finder.refresh()).toEqual({ total: 2, current: 1 });
  });
});

describe('リンクの中の mark', () => {
  it('色が付いたリンクの文字を押しても、リンクは今までどおり 1 回開く', async () => {
    const opened: string[] = [];
    const opener: LinkOpener = {
      open: async (url) => {
        opened.push(url);
      },
    };
    attachLinkHandler(root, opener);
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid().api });
    await p.update('[例のリンク](https://example.com/)');
    createFinder(root).search('リンク');
    const mark = root.querySelector('a mark.find-hit');
    expect(mark).not.toBeNull();
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
    mark!.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(opened).toEqual(['https://example.com/']);
  });
});
