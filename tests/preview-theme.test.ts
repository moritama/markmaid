import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPreview, type MermaidApi, type PreviewDeps } from '../src/ui/preview';
import { stubAppearance } from './helpers/appearance';

// 指示書 §6 T07 の受け入れ条件のうち、表示画面（src/ui/preview.ts）の部分を、偽の mermaid で確かめる。
// 偽の mermaid は、本物の mermaid 13 と同じく（設計メモ T07「外部の事実」）:
// - 最後に initialize で渡された theme で描く。描いた svg に「テーマ|図の文字」を残す
// - data-processed の付いた要素は描かずに飛ばす。描く要素には data-processed を付ける
// - 文字に「BAD」を含む図、または fails(文字, テーマ) が真の図は、要素に自分の絵（svg.mermaid-error）を入れてから例外を投げる
// 時間の長さには頼らない。待たせたい描画は、hold(文字, テーマ) が真のものを、release() まで止める。

const block = (code: string): string => `\`\`\`mermaid\n${code}\n\`\`\`\n\n`;
/** 待っている Promise の続きを、すべて進める（時間の長さには頼らない） */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};
const PNG = 'data:image/png;base64,AAAA';

interface RunRecord {
  text: string;
  theme: string;
  connected: boolean;
  hidden: boolean;
  skipped: boolean;
}

/** 要素か、その祖先が display: none か */
const displayNone = (el: Element): boolean => {
  for (let e: Element | null = el; e !== null; e = e.parentElement) {
    if (getComputedStyle(e).display === 'none') return true;
  }
  return false;
};

interface FakeOptions {
  hold?: (text: string, theme: string) => boolean;
  fails?: (text: string, theme: string) => boolean;
}

const fakeMermaid = (opts: FakeOptions = {}) => {
  let theme = '(未設定)';
  const runs: RunRecord[] = [];
  let waiting: (() => void)[] = [];
  const api = {
    runs,
    /** 止めている描画を、すべて進める */
    release(): void {
      const w = waiting;
      waiting = [];
      for (const f of w) f();
    },
    held: (): number => waiting.length,
    initialize: vi.fn((config: Record<string, unknown>) => {
      theme = String(config['theme']);
    }),
    run: vi.fn(async ({ nodes }: { nodes: HTMLElement[] }) => {
      for (const node of nodes) {
        const text = (node.textContent ?? '').trim();
        const used = theme;
        const skipped = node.getAttribute('data-processed') !== null;
        runs.push({ text, theme: used, connected: node.isConnected, hidden: node.isConnected && displayNone(node), skipped });
        if (skipped) continue;
        node.setAttribute('data-processed', 'true');
        if (opts.hold?.(text, used)) await new Promise<void>((r) => waiting.push(r));
        await Promise.resolve();
        if (text.includes('BAD') || opts.fails?.(text, used)) {
          node.innerHTML = '<svg class="mermaid-error"><text>Syntax error</text></svg>';
          throw new Error(`図の誤り: ${text}`);
        }
        node.innerHTML = '<svg></svg>';
        node.firstElementChild!.setAttribute('data-look', `${used}|${text}`);
      }
    }),
  };
  return api satisfies MermaidApi;
};

/** 画面にある、描けた図（順番どおり）。「テーマ|図の文字」 */
const looks = (el: ParentNode): (string | null)[] =>
  [...el.querySelectorAll('svg:not(.mermaid-error)')].map((s) => s.getAttribute('data-look'));
const alerts = (el: ParentNode): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('.mermaid-error[role="alert"]')];
/** 2 つの並びが、同じ要素（作り直したものではない）を同じ順に持つか。toEqual は DOM を構造で比べるので使わない */
const expectSameElements = (actual: readonly unknown[], expected: readonly unknown[]): void => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((a, i) => expect(a).toBe(expected[i]));
};
const lastTheme = (api: ReturnType<typeof fakeMermaid>): unknown => api.initialize.mock.calls.at(-1)?.[0]['theme'];

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement('main');
  document.body.replaceChildren(root);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const setup = (opts: FakeOptions = {}, extra: Partial<PreviewDeps> = {}) => {
  const api = fakeMermaid(opts);
  const loadMermaid = vi.fn(async (): Promise<MermaidApi> => api);
  const p = createPreview(root, { loadMermaid, ...extra });
  return { api, loadMermaid, p };
};

describe('外観が変わったら、今出ている図を新しいテーマで描き直す', () => {
  it.each([
    ['明るい → 暗い', false, 'default', 'dark'],
    ['暗い → 明るい', true, 'dark', 'default'],
  ] as const)('%s: 図だけが変わり、本文・チェックボックス・画像・図を包む要素は同じものが残る', async (_name, first, before, after) => {
    const look = stubAppearance(first);
    const loadImage = vi.fn(async () => PNG);
    const { api, loadMermaid, p } = setup({}, { loadImage, onToggleTask: () => true });
    await p.update(`# 題\n\n${block('graph TD\nA')}- [ ] 項目\n\n![絵](a.png)\n\n${block('graph TD\nB')}本文の終わり`);
    await settle();
    expect(looks(root)).toEqual([`${before}|graph TD\nA`, `${before}|graph TD\nB`]);

    const all = [...root.querySelectorAll('*')].filter((e) => e.closest('svg') === null);
    const wrappers = [...root.querySelectorAll('div.mermaid')];
    expect(wrappers).toHaveLength(2);
    const box = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.checked = true;
    const img = root.querySelector('img')!;
    const linesBefore = p.lines!();

    look.set(!first);
    await settle();

    expect(looks(root)).toEqual([`${after}|graph TD\nA`, `${after}|graph TD\nB`]);
    // 図の中（svg）より外の要素は、どれも同じもの（作り直していない）
    expectSameElements([...root.querySelectorAll('*')].filter((e) => e.closest('svg') === null), all);
    expectSameElements([...root.querySelectorAll('div.mermaid')], wrappers);
    expect(root.querySelector('input[type="checkbox"]')).toBe(box);
    expect(box.checked).toBe(true);
    expect(root.querySelector('img')).toBe(img);
    expect(img.getAttribute('src')).toBe(PNG);
    expect(loadImage).toHaveBeenCalledTimes(1);
    // lines() の対応も同じ
    const linesAfter = p.lines!();
    expect(linesAfter.total).toBe(linesBefore.total);
    expect(linesAfter.blocks.map((b) => b.line)).toEqual(linesBefore.blocks.map((b) => b.line));
    expectSameElements(
      linesAfter.blocks.map((b) => b.element),
      linesBefore.blocks.map((b) => b.element),
    );
    // mermaid は読み込み直さず、initialize を新しいテーマで呼び直す（安全の設定は毎回渡す）
    expect(loadMermaid).toHaveBeenCalledTimes(1);
    expect(lastTheme(api)).toBe(after);
    for (const [config] of api.initialize.mock.calls) {
      expect(config).toMatchObject({ startOnLoad: false, securityLevel: 'strict' });
    }
    expect(alerts(root)).toHaveLength(0);
    // 画面の外で描いた要素は残らない
    expect([...document.body.children]).toEqual([root]);
  });

  it('図が 1 つでも描き直す。もう一度戻すと、元のテーマに戻る', async () => {
    const look = stubAppearance(false);
    const { api, p } = setup();
    await p.update(block('graph TD\nOne'));
    look.set(true);
    await settle();
    expect(looks(root)).toEqual(['dark|graph TD\nOne']);
    look.set(false);
    await settle();
    expect(looks(root)).toEqual(['default|graph TD\nOne']);
    expect(api.initialize).toHaveBeenCalledTimes(3);
  });

  it('図が無い文書なら、外観が変わっても mermaid を読み込まず、何も描かない', async () => {
    const look = stubAppearance(false);
    const { api, loadMermaid, p } = setup();
    await p.update('# 図なし\n\n本文');
    const heading = root.querySelector('h1');
    look.set(true);
    await settle();
    expect(loadMermaid).not.toHaveBeenCalled();
    expect(api.run).not.toHaveBeenCalled();
    expect(root.querySelector('h1')).toBe(heading);
    // その後に開いた図は、新しいテーマで描く
    await p.update(block('graph TD\nLater'));
    expect(looks(root)).toEqual(['dark|graph TD\nLater']);
    expect(api.initialize).toHaveBeenCalledTimes(1);
  });

  it('mermaid を読み込んだ後、図が無い文書を出している間に変わっても、次に開いた図は新しいテーマで描く', async () => {
    const look = stubAppearance(false);
    const { api, loadMermaid, p } = setup();
    await p.update(block('graph TD\nFirst'));
    expect(looks(root)).toEqual(['default|graph TD\nFirst']);
    await p.update('# 図なし\n\n本文');
    look.set(true);
    await settle();
    expect(api.runs.filter((r) => !r.skipped)).toHaveLength(1);
    await p.update(block('graph TD\nLater'));
    await settle();
    expect(looks(root)).toEqual(['dark|graph TD\nLater']);
    expect(lastTheme(api)).toBe('dark');
    expect(loadMermaid).toHaveBeenCalledTimes(1);
    for (const [config] of api.initialize.mock.calls) {
      expect(config).toMatchObject({ startOnLoad: false, securityLevel: 'strict' });
    }
  });

  it('描き直すとき mermaid に渡す文字は、最初に描いたときと同じ（文書が指定したテーマ・タグ・記号もそのまま）', async () => {
    const look = stubAppearance(false);
    const { api, p } = setup();
    const code = '%%{init: {"theme": "forest"}}%%\ngraph TD\nA["<b>x</b> & <br> \'q\'"]-->B\nstyle A fill:#f9f';
    await p.update(block(code));
    look.set(true);
    await settle();
    const drawn = api.runs.filter((r) => !r.skipped);
    expect(drawn.map((r) => [r.text, r.theme])).toEqual([
      [code, 'default'],
      [code, 'dark'],
    ]);
    expect(looks(root)).toEqual([`dark|${code}`]);
  });

  it('描き直す要素は document の中にあり、display: none の中ではない。終わったら取り除く', async () => {
    const look = stubAppearance(false);
    const { api, p } = setup();
    await p.update(block('graph TD\nA') + block('graph TD\nB'));
    look.set(true);
    await settle();
    const redraws = api.runs.filter((r) => r.theme === 'dark' && !r.skipped);
    expect(redraws.map((r) => r.text)).toEqual(['graph TD\nA', 'graph TD\nB']);
    for (const r of redraws) {
      expect(r.connected).toBe(true);
      expect(r.hidden).toBe(false);
    }
    expect([...document.body.children]).toEqual([root]);
  });
});

describe('外観が変わらなければ、描き直さない', () => {
  it('図のある文書を 2 つ出しても、initialize は 1 回、描くのは図の数だけ', async () => {
    stubAppearance(false);
    const { api, p } = setup();
    await p.update(block('graph TD\nA'));
    await p.update(block('graph TD\nB') + block('graph TD\nC'));
    await settle();
    expect(api.initialize).toHaveBeenCalledTimes(1);
    expect(api.runs.filter((r) => !r.skipped)).toHaveLength(3);
    expect(looks(root)).toEqual(['default|graph TD\nB', 'default|graph TD\nC']);
  });

  it('同じ外観のまま change が届いても、initialize も描き直しもしない', async () => {
    const look = stubAppearance(true);
    const { api, p } = setup();
    await p.update(block('graph TD\nA'));
    const svg = root.querySelector('svg');
    look.set(true);
    await settle();
    expect(api.initialize).toHaveBeenCalledTimes(1);
    expect(api.runs.filter((r) => !r.skipped)).toHaveLength(1);
    expect(root.querySelector('svg')).toBe(svg);
  });
});

describe('描いている途中や、続けて何度も変わっても、最後の外観でそろう', () => {
  it.each([
    ['1 つ目を描いている途中', 'graph TD\nA'],
    ['2 つ目を描いている途中', 'graph TD\nB'],
  ] as const)('最初の描画の%sで暗くなる', async (_name, during) => {
    const look = stubAppearance(false);
    const { api, p } = setup({ hold: (t, th) => t === during && th === 'default' });
    const drawing = p.update(block('graph TD\nA') + block('graph TD\nB'));
    await settle();
    expect(api.held()).toBe(1);
    look.set(true);
    await settle();
    api.release();
    await drawing;
    await settle();
    expect(looks(root)).toEqual(['dark|graph TD\nA', 'dark|graph TD\nB']);
    expect(lastTheme(api)).toBe('dark');
  });

  it('mermaid を読み込んでいる間に暗くなったら、暗いテーマで描く', async () => {
    const look = stubAppearance(false);
    const api = fakeMermaid();
    let finish!: (a: MermaidApi) => void;
    const loadMermaid = vi.fn(() => new Promise<MermaidApi>((r) => (finish = r)));
    const p = createPreview(root, { loadMermaid });
    const drawing = p.update(block('graph TD\nA'));
    await settle();
    look.set(true);
    finish(api);
    await drawing;
    await settle();
    expect(looks(root)).toEqual(['dark|graph TD\nA']);
    expect(loadMermaid).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['暗い・明るい・暗い', [true, false, true], 'dark'],
    ['暗い・明るい', [true, false], 'default'],
  ] as const)('続けて変わる（%s）と、最後の外観で描かれる', async (_name, seq, expected) => {
    const look = stubAppearance(false);
    const { p } = setup();
    await p.update(block('graph TD\nA') + block('graph TD\nB'));
    for (const d of seq) look.set(d);
    await settle();
    expect(looks(root)).toEqual([`${expected}|graph TD\nA`, `${expected}|graph TD\nB`]);
  });

  it.each([
    ['明るいに戻る', [false], 'default'],
    ['明るい・暗い', [false, true], 'dark'],
    ['明るい・暗い・明るい', [false, true, false], 'default'],
  ] as const)('描き直しの途中で、さらに変わる（%s）と、最後の外観でそろう', async (_name, seq, expected) => {
    const look = stubAppearance(false);
    let holding = true;
    const { api, p } = setup({ hold: (_t, th) => holding && th === 'dark' });
    await p.update(block('graph TD\nA') + block('graph TD\nB'));
    look.set(true);
    await settle();
    expect(api.held()).toBeGreaterThan(0);
    for (const d of seq) look.set(d);
    await settle();
    holding = false;
    api.release();
    await settle();
    expect(looks(root)).toEqual([`${expected}|graph TD\nA`, `${expected}|graph TD\nB`]);
    expect([...document.body.children]).toEqual([root]);
  });
});

describe('描き直している間と、うまくいかない場合', () => {
  it('描けるまで前の図を出しておく。図の場所が空にならない', async () => {
    const look = stubAppearance(false);
    const { api, p } = setup({ hold: (_t, th) => th === 'dark' });
    await p.update(`前\n\n${block('graph TD\nA')}後`);
    const wrapper = root.querySelector('div.mermaid')!;
    let least = Infinity;
    const seen = new MutationObserver(() => {
      least = Math.min(least, wrapper.querySelectorAll('svg').length);
    });
    seen.observe(root, { childList: true, subtree: true });
    look.set(true);
    await settle();
    expect(api.held()).toBe(1);
    expect(looks(root)).toEqual(['default|graph TD\nA']);
    api.release();
    await settle();
    seen.disconnect();
    expect(looks(root)).toEqual(['dark|graph TD\nA']);
    expect(least).toBeGreaterThanOrEqual(1);
    expect(root.querySelector('div.mermaid')).toBe(wrapper);
  });

  it.each([
    ['描き直しが、新しい文書の描画より先に終わる', 'old-first'],
    ['描き直しが、新しい文書の描画より後に終わる', 'new-first'],
  ] as const)('描き直しの途中で別の文書に移ったら、前の図を出さない（%s）', async (_name, order) => {
    const look = stubAppearance(false);
    const gates = new Map<string, () => void>();
    const api = fakeMermaid();
    // 文字ごとに止める偽物（暗いテーマの描画だけ）
    const run = api.run.getMockImplementation()!;
    api.run.mockImplementation(async (o) => {
      const node = o.nodes[0]!;
      const text = (node.textContent ?? '').trim();
      if (lastTheme(api) === 'dark' && node.getAttribute('data-processed') === null) {
        await new Promise<void>((r) => gates.set(text, r));
      }
      return run(o);
    });
    const p = createPreview(root, { loadMermaid: async () => api });
    await p.update(`古い本文\n\n${block('graph TD\nOld')}`);
    look.set(true);
    await settle();
    expect(gates.has('graph TD\nOld')).toBe(true);
    const next = p.update(`新しい本文\n\n${block('graph TD\nNew')}`);
    await settle();
    expect(gates.has('graph TD\nNew')).toBe(true);
    const sequence = order === 'old-first' ? ['graph TD\nOld', 'graph TD\nNew'] : ['graph TD\nNew', 'graph TD\nOld'];
    for (const t of sequence) {
      gates.get(t)!();
      await settle();
    }
    await next;
    await settle();
    expect(looks(root)).toEqual(['dark|graph TD\nNew']);
    expect(root.textContent).toContain('新しい本文');
    expect(document.body.textContent).not.toContain('Old');
    expect(document.body.textContent).not.toContain('古い本文');
    expect([...document.body.children]).toEqual([root]);
  });

  it('描けない図の知らせは、そのまま残る。ほかの図は描き直す', async () => {
    const look = stubAppearance(false);
    const { p } = setup();
    await p.update(block('BAD 1') + block('graph TD\nA'));
    const notice = alerts(root);
    expect(notice).toHaveLength(1);
    const message = notice[0]!.textContent;
    look.set(true);
    await settle();
    expectSameElements(alerts(root), notice);
    expect(notice[0]!.textContent).toBe(message);
    expect(looks(root)).toEqual(['dark|graph TD\nA']);
    expect(root.querySelector('svg.mermaid-error')).toBeNull();
  });

  it('描き直しに失敗したら、前の図を残す。知らせも、mermaid の誤りの絵も出さない', async () => {
    const look = stubAppearance(false);
    const { p } = setup({ fails: (t, th) => t.includes('Fragile') && th === 'dark' });
    await p.update(block('graph TD\nFragile') + block('graph TD\nB'));
    expect(looks(root)).toEqual(['default|graph TD\nFragile', 'default|graph TD\nB']);
    look.set(true);
    await settle();
    expect(looks(root)).toEqual(['default|graph TD\nFragile', 'dark|graph TD\nB']);
    expect(alerts(root)).toHaveLength(0);
    expect(document.querySelector('svg.mermaid-error')).toBeNull();
    expect([...document.body.children]).toEqual([root]);
  });

  it('mermaid の読み込みに失敗した後に外観が変わっても、失敗せず、知らせはそのまま', async () => {
    const look = stubAppearance(false);
    const loadMermaid = vi.fn<() => Promise<MermaidApi>>().mockRejectedValue(new Error('読み込めません'));
    const p = createPreview(root, { loadMermaid });
    await p.update(`本文\n\n${block('graph TD\nA')}`);
    const notice = alerts(root);
    expect(notice).toHaveLength(1);
    look.set(true);
    await settle();
    expectSameElements(alerts(root), notice);
    expect(root.textContent).toContain('本文');
  });
});

describe('外観の変化を知れない環境', () => {
  it('matchMedia が無くても、図を描く（明るいテーマ）', async () => {
    vi.stubGlobal('matchMedia', undefined);
    const { api, p } = setup();
    await p.update(block('graph TD\nA'));
    expect(looks(root)).toEqual(['default|graph TD\nA']);
    expect(lastTheme(api)).toBe('default');
  });

  it('matchMedia の結果に addEventListener が無くても、今の外観で描く', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { p } = setup();
    await p.update(block('graph TD\nA'));
    expect(looks(root)).toEqual(['dark|graph TD\nA']);
  });

  it('matchMedia が例外を投げても、図を描く（明るいテーマ）', async () => {
    vi.stubGlobal('matchMedia', () => {
      throw new Error('使えません');
    });
    const { p } = setup();
    await p.update(block('graph TD\nA'));
    expect(looks(root)).toEqual(['default|graph TD\nA']);
  });
});
