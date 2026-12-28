import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderMarkdown } from '../src/core/markdown';
import { createPreview, type MermaidApi, type Preview, type PreviewDeps } from '../src/ui/preview';

// 指示書 §4.1（createPreview の lineToken と lines()）と §6 T02 の受け入れ条件を確かめる。
// 図（mermaid）は偽物にする。描けた図は要素の中に <svg> を入れ、「BAD」を含む図は例外を投げる
// （preview.ts は、失敗した図の要素を、知らせの要素に置き換える）。

type Block = { line: number; element: Element };
type Lines = { total: number; blocks: Block[] };

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

type Deferred = { promise: Promise<void>; resolve: () => void };
const deferred = (): Deferred => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const fakeMermaid = (gate: (text: string) => Promise<void> = async () => {}): MermaidApi => ({
  initialize: () => {},
  run: async ({ nodes }) => {
    for (const node of nodes) {
      const text = (node.textContent ?? '').trim();
      await gate(text);
      if (text.includes('BAD')) throw new Error(`図の誤り: ${text}`);
      node.innerHTML = '<svg></svg>';
      node.firstElementChild!.setAttribute('data-text', text);
    }
  },
});

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement('main');
  document.body.replaceChildren(root);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const make = (deps: Partial<PreviewDeps> = {}): Preview =>
  createPreview(root, { loadMermaid: async () => fakeMermaid(), ...deps });

const linesOf = (p: Preview): Lines => {
  if (typeof p.lines !== 'function') throw new Error('Preview に lines() が無い');
  return p.lines();
};

/** まとまりの要素の名前。表などを包む要素があってもよいように、中に want があれば want とみなす */
const nameOf = (e: Element, want: string): string => (e.tagName === want || e.querySelector(want.toLowerCase()) !== null ? want : e.tagName);
const pairs = (p: Preview, expect: readonly (readonly [number, string])[]): [number, string][] =>
  linesOf(p).blocks.map((b, i) => [b.line, nameOf(b.element, expect[i]?.[1] ?? '?')]);

/** 行が減らず、要素が文書の順に並び、どれも画面（root）の中にあり、目印の要素ではない */
const expectOrdered = (p: Preview): void => {
  const { blocks } = linesOf(p);
  blocks.forEach((b, i) => {
    expect(root.contains(b.element), `要素 ${i}（行 ${b.line}）が画面の外`).toBe(true);
    expect(b.element.hasAttribute('data-line')).toBe(false);
    if (i === 0) return;
    const prev = blocks[i - 1]!;
    expect(b.line).toBeGreaterThanOrEqual(prev.line);
    if (prev.element !== b.element) {
      expect(prev.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING, `要素 ${i} が前の要素より上`).not.toBe(0);
    }
  });
};

/** 画面に、目印（本物）が残っていない */
const expectNoMarkers = (): void => {
  expect(root.querySelectorAll('[data-line]').length).toBe(0);
  expect(root.querySelectorAll('i').length).toBe(0);
};

const LINES = [
  '', // 0
  '', // 1
  '# 見出し', // 2
  '', // 3
  '', // 4
  '', // 5
  '段落の 1 行目', // 6
  '段落の 2 行目', // 7
  '', // 8
  '- [ ] 一つ目', // 9
  '  - [x] 入れ子', // 10
  '', // 11
  '- 三つ目', // 12
  '', // 13
  '| 列 | 列2 |', // 14
  '| --- | --- |', // 15
  '| 1 | 2 |', // 16
  '', // 17
  '```ts', // 18
  'const a = 1;', // 19
  '', // 20
  'const b = 2;', // 21
  '```', // 22
  '', // 23
  '> 引用', // 24
  '> 続き', // 25
  '', // 26
  '[参照][r] のリンク', // 27
  '', // 28
  '[r]: https://example.com/ref', // 29
  '', // 30
  '***', // 31
  '', // 32
  '<div class="note">HTML</div>', // 33
  '', // 34
  '題', // 35
  '===', // 36
  '', // 37
  '終わり', // 38
];
const DOC = LINES.join('\n');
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
  [38, 'P'],
];

describe('lines() の基本', () => {
  it('最初の描画の前は { total: 1, blocks: [] }', () => {
    expect(linesOf(make())).toEqual({ total: 1, blocks: [] });
  });

  it('まとまりごとに、元の文書の行と画面の要素を、上から順に返す。total は元の文書の行数', async () => {
    const p = make();
    await p.update(DOC);
    expect(pairs(p, EXPECT)).toEqual(EXPECT);
    expect(linesOf(p).total).toBe(LINES.length);
    expectOrdered(p);
    // 要素は、画面に出ている本物の要素
    expect(linesOf(p).blocks[0]!.element).toBe(root.querySelector('h1'));
    expect(linesOf(p).blocks[8]!.element).toBe(root.querySelector('div.note'));
  });

  it('CRLF の文書でも同じ行と対応し、total は LF で数えた行数', async () => {
    const p = make();
    const crlf = LINES.join('\r\n');
    await p.update(crlf);
    expect(pairs(p, EXPECT)).toEqual(EXPECT);
    expect(linesOf(p).total).toBe(crlf.split('\n').length);
    expect(linesOf(p).total).toBe(LINES.length);
  });

  it('末尾が改行の文書は、total に最後の空の行を含む（split の数）', async () => {
    const p = make();
    await p.update('# a\n\nb\n');
    expect(linesOf(p).total).toBe(4);
    expect(linesOf(p).blocks.map((b) => b.line)).toEqual([0, 2]);
  });

  it('画面の DOM に目印を残さない', async () => {
    const p = make();
    await p.update(DOC);
    expectNoMarkers();
    expect(root.innerHTML).not.toContain('data-line');
  });

  it('参照のリンクは、今までどおりリンクになる', async () => {
    const p = make();
    await p.update(DOC);
    const a = root.querySelector('a');
    expect(a?.getAttribute('href')).toBe('https://example.com/ref');
    expect(a?.textContent).toBe('参照');
  });

  it('描き直すと、新しい内容の行と要素に変わる（前の要素は返さない）', async () => {
    const p = make();
    await p.update(DOC);
    const old = linesOf(p).blocks.map((b) => b.element);
    await p.update('\n\n\n段落だけ');
    expect(linesOf(p)).toEqual({ total: 4, blocks: [{ line: 3, element: root.querySelector('p') }] });
    for (const e of old) expect(linesOf(p).blocks.some((b) => b.element === e)).toBe(false);
  });
});

describe('件数: まとまりが 0・1・2 以上', () => {
  it.each([
    ['空の文書', '', 1],
    ['改行だけ', '\n\n\n', 4],
    ['CRLF の改行だけ', '\r\n\r\n', 3],
    ['参照の定義だけ', '[r]: https://example.com/\n', 2],
  ])('%s: 落ちずに blocks は空、total は行数', async (_name, source, total) => {
    const p = make();
    await expect(p.update(source)).resolves.toBeUndefined();
    expect(linesOf(p)).toEqual({ total, blocks: [] });
    expectNoMarkers();
  });

  it('前に内容があっても、空の文書にすると blocks は空', async () => {
    const p = make();
    await p.update(DOC);
    await p.update('');
    expect(linesOf(p)).toEqual({ total: 1, blocks: [] });
  });

  it('1 つ', async () => {
    const p = make();
    await p.update('ひとこと');
    expect(linesOf(p)).toEqual({ total: 1, blocks: [{ line: 0, element: root.querySelector('p') }] });
  });

  it('2 つ（空行を挟まない）', async () => {
    const p = make();
    await p.update('段落\n# 見出し');
    expect(linesOf(p).blocks).toEqual([
      { line: 0, element: root.querySelector('p') },
      { line: 1, element: root.querySelector('h1') },
    ]);
  });
});

describe('文書が目印をまねたとき', () => {
  it('まねた印は読み取らず、そのまま画面に残る。対応は狂わない', async () => {
    const p = make();
    const md = ['# a', '', '<i data-line="0:9"></i>', '', 'b <i data-line="0:1"></i> c', '', 'd'].join('\n');
    await p.update(md);
    expect([...root.querySelectorAll('[data-line]')].map((e) => e.getAttribute('data-line'))).toEqual(['0:9', '0:1']);
    expect(linesOf(p).blocks.map((b) => b.line)).toEqual([0, 2, 4, 6]);
    expectOrdered(p);
    expect(linesOf(p).blocks[0]!.element).toBe(root.querySelector('h1'));
    expect(linesOf(p).blocks[3]!.element.textContent).toBe('d');
  });

  it('前の描画の目印の形（16 進の値と行）をまねても、読み取らない', async () => {
    const p = make();
    await p.update('# a\n\nb');
    // 実装が使う値は分からないので、それらしい形の値を並べる
    const guesses = ['0'.repeat(32), 'f'.repeat(32), '00112233445566778899aabbccddeeff'];
    const md = ['# a', '', ...guesses.flatMap((g) => [`<i data-line="${g}:0"></i><i data-line="${g}:50"></i>`, '']), '終わり'].join('\n');
    await p.update(md);
    const lines = linesOf(p).blocks.map((b) => b.line);
    expect(lines).toEqual([0, 2, 4, 6, 8]);
    expect(lines).not.toContain(50);
    expect(root.querySelectorAll('[data-line]').length).toBe(guesses.length * 2);
    expectOrdered(p);
  });
});

describe('画面の要素が置き換わったとき（図・画像・無害化）', () => {
  const MERMAID_DOC = ['# a', '', '```mermaid', 'graph TD', '  A-->B', '```', '', '中の段落', '', '```mermaid', 'BAD', '```', '', '終わり'].join('\n');

  it('描けた図は、図の要素（中に svg）がその行と対応する', async () => {
    const p = make();
    await p.update(MERMAID_DOC.replace('BAD', 'graph LR'));
    expect(linesOf(p).blocks.map((b) => b.line)).toEqual([0, 2, 7, 9, 13]);
    expectOrdered(p);
    expect(linesOf(p).blocks[1]!.element.querySelector('svg')).not.toBeNull();
    expectNoMarkers();
  });

  it('描けなかった図の要素が置き換わっても、画面の外の要素を返さず、行と要素の順番が乱れない', async () => {
    const p = make();
    await p.update(MERMAID_DOC);
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expectOrdered(p);
    const lines = linesOf(p).blocks.map((b) => b.line);
    // 置き換わった図（9 行）は、含めないか、置き換わった後の要素を返す
    expect(lines.filter((l) => l !== 9)).toEqual([0, 2, 7, 13]);
    expect(linesOf(p).blocks.find((b) => b.line === 13)?.element.textContent).toBe('終わり');
  });

  it('mermaid を読み込めず、図が全部置き換わっても、順番が乱れない', async () => {
    const p = make({ loadMermaid: async () => Promise.reject(new Error('読み込めない')) });
    await p.update(MERMAID_DOC);
    expectOrdered(p);
    expect(linesOf(p).blocks.map((b) => b.line).filter((l) => l !== 2 && l !== 9)).toEqual([0, 7, 13]);
  });

  it('図を描いている途中で lines() を呼んでも、画面の中の要素だけを返す', async () => {
    const gate = deferred();
    const p = make({ loadMermaid: async () => fakeMermaid(() => gate.promise) });
    const done = p.update(MERMAID_DOC);
    await flush();
    expectOrdered(p);
    expect(linesOf(p).blocks.map((b) => b.line)).toEqual([0, 2, 7, 9, 13]);
    gate.resolve();
    await done;
    expectOrdered(p);
  });

  type LoadImage = (relativePath: string) => Promise<string | null>;
  const noImage: LoadImage = async () => null;
  const failImage: LoadImage = async () => {
    throw new Error('失敗');
  };
  it.each<[string, LoadImage | undefined]>([
    ['読み込む関数が無い（すぐ置き換わる）', undefined],
    ['読み込めない（後で置き換わる）', noImage],
    ['読み込みが失敗する（後で置き換わる）', failImage],
  ])('HTML の画像のまとまりが置き換わっても、順番が乱れない: %s', async (_name, loadImage) => {
    const p = make(loadImage === undefined ? {} : { loadImage });
    await p.update(['<img src="a.png" alt="図">', '', '# 見出し', '', '本文'].join('\n'));
    expect(root.querySelector('.image-blocked')).not.toBeNull();
    expectOrdered(p);
    const lines = linesOf(p).blocks.map((b) => b.line);
    expect(lines.filter((l) => l !== 0)).toEqual([2, 4]);
    expect(linesOf(p).blocks.find((b) => b.line === 2)?.element).toBe(root.querySelector('h1'));
  });

  it('画像が読めたときは、画像の要素がその行と対応する', async () => {
    const p = make({ loadImage: async () => 'data:image/png;base64,AAAA' });
    await p.update(['<img src="a.png" alt="図">', '', '# 見出し'].join('\n'));
    expectOrdered(p);
    expect(linesOf(p).blocks.map((b) => b.line)).toEqual([0, 2]);
    expect(nameOf(linesOf(p).blocks[0]!.element, 'IMG')).toBe('IMG');
  });

  it('無害化で消える HTML（script・コメント）があっても、続くまとまりの行はずれない', async () => {
    const p = make();
    await p.update(['<script>alert(1)</script>', '', '<!-- メモ -->', '', '# 見出し', '', '本文'].join('\n'));
    expect(root.querySelector('script')).toBeNull();
    expectNoMarkers();
    expectOrdered(p);
    const { blocks } = linesOf(p);
    expect(blocks.some((b) => b.line === 4 && b.element === root.querySelector('h1'))).toBe(true);
    expect(blocks.some((b) => b.line === 6 && b.element === root.querySelector('p'))).toBe(true);
  });

  it('HTML の要素の中に入り込むまとまり（details）でも、目印を残さず、順番が乱れない', async () => {
    const p = make();
    await p.update(['<details>', '<summary>開く</summary>', '', '中の本文', '', '</details>', '', '# 終わり'].join('\n'));
    expectNoMarkers();
    expectOrdered(p);
    const { blocks } = linesOf(p);
    expect(blocks.some((b) => b.line === 0 && b.element === root.querySelector('details'))).toBe(true);
    expect(blocks.some((b) => b.line === 3 && b.element === root.querySelector('details p'))).toBe(true);
    expect(blocks.some((b) => b.line === 7 && b.element === root.querySelector('h1'))).toBe(true);
  });
});

describe('描き直しの順番', () => {
  const A = '# 古い\n\n```mermaid\ngraph TD\n```\n\n古い段落';
  const B = '\n\n# 新しい\n\n```mermaid\nBAD\n```\n\n新しい段落\n\n終わり';

  it.each([
    ['古い図が後に終わる', ['B', 'A'] as const],
    ['新しい図が後に終わる', ['A', 'B'] as const],
  ])('%s: lines() はいつも新しい内容', async (_name, order) => {
    const gates: Record<string, Deferred> = {};
    const gate = (text: string): Promise<void> => {
      const key = text.includes('BAD') ? 'B' : 'A';
      gates[key] ??= deferred();
      return gates[key].promise;
    };
    const p = make({ loadMermaid: async () => fakeMermaid(gate) });
    const first = p.update(A);
    await flush();
    const second = p.update(B);
    await flush();
    for (const key of order) {
      gates[key]?.resolve();
      await flush();
    }
    gates.A?.resolve();
    gates.B?.resolve();
    await Promise.all([first, second]);
    expectOrdered(p);
    expect(linesOf(p).total).toBe(B.split('\n').length);
    const lines = linesOf(p).blocks.map((b) => b.line);
    expect(lines.filter((l) => l !== 4)).toEqual([2, 8, 10]);
    expect(root.textContent).not.toContain('古い');
  });
});

describe('ほかの動きを変えない', () => {
  it('チェックボックスの番号と切り替えは今までどおり', async () => {
    const onToggleTask = vi.fn(() => true);
    const p = make({ onToggleTask });
    await p.update('- [ ] a\n- [x] b\n\n段落\n\n- [ ] c\n');
    p.setTasksEnabled?.(true);
    const inputs = [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(inputs).toHaveLength(3);
    expect(inputs.every((i) => !i.disabled)).toBe(true);
    inputs[2]!.click();
    expect(onToggleTask).toHaveBeenLastCalledWith(2, true);
    inputs[1]!.click();
    expect(onToggleTask).toHaveBeenLastCalledWith(1, false);
    expect(linesOf(p).blocks.map((b) => b.line)).toEqual([0, 3, 5]);
  });

  it('画面の文字（検索が見るもの）は、目印のぶん増えない', async () => {
    const p = make();
    await p.update(DOC);
    const shown = root.textContent ?? '';
    const plain = document.createElement('div');
    // lineToken を渡さない今までの描画と、文字が同じ（要素の間の空白の違いは問わない。設計メモ「曖昧な点と解釈」）
    plain.innerHTML = renderMarkdown(DOC);
    const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
    expect(squash(shown)).toBe(squash(plain.textContent ?? ''));
    // 空白以外の文字は 1 つも増えも減りもしない
    expect(shown.replace(/\s/g, '')).toBe((plain.textContent ?? '').replace(/\s/g, ''));
  });
});
