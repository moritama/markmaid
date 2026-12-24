import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPreview, type MermaidApi } from '../src/ui/preview';

// 指示書 §3.3（createPreview）と §6 T03 の受け入れ条件を、偽の mermaid で確かめる。
// 偽物は、描いた図ごとに <svg data-text="図の文字"> をその要素に入れる。
// 文字に「BAD」を含む図は、§7.1 の本物と同じく、要素に自分の絵（svg.mermaid-error）を入れてから例外を投げる。

const block = (code: string): string => `\`\`\`mermaid\n${code}\n\`\`\`\n`;
/** 待っている Promise の続きを、すべて進める（時間の長さには頼らない） */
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

type Gate = (text: string) => Promise<void>;
const fakeMermaid = (gate: Gate = async () => {}, failure: (text: string) => unknown = (t) => new Error(`図の誤り: ${t}`)) => {
  const seen: string[] = [];
  const api = {
    seen,
    initialize: vi.fn((_config: Record<string, unknown>) => {}),
    run: vi.fn(async ({ nodes }: { nodes: HTMLElement[] }) => {
      for (const node of nodes) {
        const text = (node.textContent ?? '').trim();
        seen.push(text);
        await gate(text);
        if (text.includes('BAD')) {
          node.innerHTML = '<svg class="mermaid-error"><text>Syntax error</text></svg>';
          throw failure(text);
        }
        node.innerHTML = '<svg></svg>';
        node.firstElementChild!.setAttribute('data-text', text);
      }
    }),
  };
  return api satisfies MermaidApi;
};

/** 画面にある、描けた図の文字（順番どおり） */
const drawn = (root: HTMLElement): (string | null)[] => [...root.querySelectorAll('svg:not(.mermaid-error)')].map((s) => s.getAttribute('data-text'));
const alerts = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.mermaid-error[role="alert"]')];

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement('main');
  document.body.replaceChildren(root);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('図の無い文書', () => {
  it.each([
    ['見出しと本文', '# 見出し\n\n本文です。'],
    ['ts と mermaidx のコード', '```ts\nlet a = 1;\n```\n\n```mermaidx\ngraph TD\nA-->B\n```\n'],
    ['空', ''],
  ])('loadMermaid を呼ばずに本文を出す（%s）', async (_name, source) => {
    const loadMermaid = vi.fn(async () => fakeMermaid());
    const p = createPreview(root, { loadMermaid });
    await expect(p.update(source)).resolves.toBeUndefined();
    await p.update(source);
    expect(loadMermaid).not.toHaveBeenCalled();
  });

  it('本文を root に入れる', async () => {
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid() });
    await p.update('# 見出し\n\n**太字**');
    expect(root.querySelector('h1')?.textContent).toBe('見出し');
    expect(root.querySelector('strong')?.textContent).toBe('太字');
    await p.update('別の文書');
    expect(root.querySelector('h1')).toBeNull();
    expect(root.textContent).toContain('別の文書');
  });

  it('本文は無害化してから入れる', async () => {
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid() });
    await p.update('<img src=x onerror="alert(1)"><script>alert(1)</script>本文');
    expect(root.querySelector('script, [onerror]')).toBeNull();
    expect(root.textContent).toContain('本文');
  });
});

describe('図のある文書', () => {
  it('図が 1 つなら、読み込んで描く。初期化の設定は §3.3 のとおり', async () => {
    const api = fakeMermaid();
    const loadMermaid = vi.fn(async () => api);
    const p = createPreview(root, { loadMermaid });
    await p.update(`前\n\n${block('graph TD\nA-->B')}\n後`);
    expect(loadMermaid).toHaveBeenCalledTimes(1);
    expect(api.initialize).toHaveBeenCalledTimes(1);
    const config = api.initialize.mock.calls[0]![0];
    expect(config).toMatchObject({ startOnLoad: false, securityLevel: 'strict' });
    // 文書側から変えられない項目の一覧（secure）を書き換えるなら、securityLevel を外さない
    const secure = config['secure'];
    if (secure !== undefined) expect(secure).toContain('securityLevel');
    expect(drawn(root)).toEqual(['graph TD\nA-->B']);
    expect(alerts(root)).toHaveLength(0);
    expect(root.textContent).toContain('前');
    expect(root.textContent).toContain('後');
  });

  it('mermaid に渡す要素の文字は、図の中身そのまま（-->・<br>・タグ）', async () => {
    const api = fakeMermaid();
    const p = createPreview(root, { loadMermaid: async () => api });
    const code = 'graph TD\nA["<b>x</b> & <br> \'q\'"]-->B';
    await p.update(block(code));
    expect(api.seen).toEqual([code]);
  });

  it('図が 2 つある文書で、両方を文書の順に描く', async () => {
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid() });
    await p.update(`${block('graph TD\none')}\n本文\n\n${block('graph TD\ntwo')}`);
    expect(drawn(root)).toEqual(['graph TD\none', 'graph TD\ntwo']);
    expect(root.textContent).toContain('本文');
  });

  it('図が 3 つでも、すべて描く', async () => {
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid() });
    await p.update([1, 2, 3].map((n) => block(`graph TD\nn${n}`)).join('\n'));
    expect(drawn(root)).toEqual(['graph TD\nn1', 'graph TD\nn2', 'graph TD\nn3']);
  });

  it('図のある文書を何度出しても、loadMermaid と initialize は 1 回', async () => {
    const api = fakeMermaid();
    const loadMermaid = vi.fn(async () => api);
    const p = createPreview(root, { loadMermaid });
    await p.update('# 図なし');
    expect(loadMermaid).not.toHaveBeenCalled();
    await p.update(block('graph TD\nfirst'));
    await p.update('# 図なし');
    await p.update(`${block('graph TD\nsecond')}\n${block('graph TD\nthird')}`);
    await p.update(block('graph TD\nfourth'));
    expect(loadMermaid).toHaveBeenCalledTimes(1);
    expect(api.initialize).toHaveBeenCalledTimes(1);
    expect(drawn(root)).toEqual(['graph TD\nfourth']);
  });

  it('読み込みの途中で次の update が来ても、loadMermaid は 1 回', async () => {
    const api = fakeMermaid();
    const loading = deferred<MermaidApi>();
    const loadMermaid = vi.fn(() => loading.promise);
    const p = createPreview(root, { loadMermaid });
    const first = p.update(block('graph TD\nfirst'));
    await flush();
    const second = p.update(block('graph TD\nsecond'));
    await flush();
    loading.resolve(api);
    await Promise.all([first, second]);
    expect(loadMermaid).toHaveBeenCalledTimes(1);
    expect(api.initialize).toHaveBeenCalledTimes(1);
    expect(drawn(root)).toEqual(['graph TD\nsecond']);
  });

  it('図を描き終わる前に、本文はもう画面にある（renderMarkdown の結果を入れてから描く）', async () => {
    const loading = deferred<MermaidApi>();
    const p = createPreview(root, { loadMermaid: () => loading.promise });
    const done = p.update(`本文です\n\n${block('graph TD\nA-->B')}`);
    await flush();
    expect(root.textContent).toContain('本文です');
    loading.resolve(fakeMermaid());
    await done;
    expect(drawn(root)).toEqual(['graph TD\nA-->B']);
  });
});

describe('テーマ（OS の暗い画面）', () => {
  /** prefers-color-scheme の問い合わせにだけ答える matchMedia */
  const stubScheme = (dark: boolean): void => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: /prefers-color-scheme:\s*dark/.test(query) ? dark : /prefers-color-scheme:\s*light/.test(query) ? !dark : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
  };
  const themeOf = async (): Promise<unknown> => {
    const api = fakeMermaid();
    const p = createPreview(root, { loadMermaid: async () => api });
    await p.update(block('graph TD\nA-->B'));
    expect(api.initialize).toHaveBeenCalledTimes(1);
    return api.initialize.mock.calls[0]![0]['theme'];
  };

  it('OS が暗い画面なら dark', async () => {
    stubScheme(true);
    expect(await themeOf()).toBe('dark');
  });

  it('OS が明るい画面なら default', async () => {
    stubScheme(false);
    expect(await themeOf()).toBe('default');
  });

  it('matchMedia が無い環境でも失敗せず default', async () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(await themeOf()).toBe('default');
  });
});

describe('描けなかった図', () => {
  it('構文エラーの図だけがエラーの表示になり、ほかの図と本文は残る', async () => {
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid() });
    await expect(p.update(`前\n\n${block('graph TD\none')}\n中\n\n${block('BAD')}\n${block('graph TD\nthree')}\n後`)).resolves.toBeUndefined();
    expect(drawn(root)).toEqual(['graph TD\none', 'graph TD\nthree']);
    const errors = alerts(root);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.textContent).toContain('図の誤り: BAD');
    // mermaid が入れた自分の絵は残さず、場所ごと置き換える
    expect(root.querySelector('svg.mermaid-error')).toBeNull();
    expect(errors[0]!.querySelector('svg')).toBeNull();
    for (const word of ['前', '中', '後']) expect(root.textContent).toContain(word);
  });

  it('エラーの表示は、図のあった場所に出る', async () => {
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid() });
    await p.update(`<p>前</p>\n\n${block('BAD')}\n<p>後</p>`);
    const error = alerts(root)[0]!;
    // エラーの表示の中の書き方は問わない（中の <p> などは数えない）
    const all = [...root.querySelectorAll('p, .mermaid-error[role="alert"]')].filter((e) => e === error || !error.contains(e));
    expect(all.map((e) => (e === error ? 'error' : e.textContent))).toEqual(['前', 'error', '後']);
  });

  it('先頭の図が誤りでも、後の図は描く', async () => {
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid() });
    await p.update(`${block('BAD one')}\n${block('graph TD\ntwo')}`);
    expect(alerts(root)).toHaveLength(1);
    expect(drawn(root)).toEqual(['graph TD\ntwo']);
  });

  it('図がすべて誤りなら、図の数だけエラーの表示になり、本文は残る', async () => {
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid() });
    await expect(p.update(`本文\n\n${block('BAD 1')}\n${block('BAD 2')}`)).resolves.toBeUndefined();
    expect(alerts(root)).toHaveLength(2);
    expect(drawn(root)).toEqual([]);
    expect(root.textContent).toContain('本文');
  });

  it('エラーの文に <img …> が入っても要素にならず、文字として出る', async () => {
    const message = '行 2 <img src=x class="evil" onerror="alert(1)"> が誤り';
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid(undefined, () => new Error(message)) });
    await p.update(block('BAD'));
    expect(root.querySelector('img, .evil, [onerror]')).toBeNull();
    expect(alerts(root)[0]!.textContent).toContain('<img src=x class="evil" onerror="alert(1)">');
  });

  it('Error でない値が投げられても、update は失敗せずにエラーの表示を出す', async () => {
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid(undefined, () => ({ code: 42 })) });
    await expect(p.update(`本文\n\n${block('BAD')}`)).resolves.toBeUndefined();
    expect(alerts(root)).toHaveLength(1);
    expect(root.textContent).toContain('本文');
  });

  it('次の update で直った図は、エラーの表示が消えて描かれる', async () => {
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid() });
    await p.update(block('BAD'));
    expect(alerts(root)).toHaveLength(1);
    await p.update(block('graph TD\nfixed'));
    expect(alerts(root)).toHaveLength(0);
    expect(drawn(root)).toEqual(['graph TD\nfixed']);
  });
});

describe('mermaid の読み込みに失敗したとき', () => {
  it('図の場所にエラーを出し、本文は残る。update は失敗しない', async () => {
    const loadMermaid = vi.fn<() => Promise<MermaidApi>>().mockRejectedValue(new Error('読み込めません'));
    const p = createPreview(root, { loadMermaid });
    await expect(p.update(`本文\n\n${block('graph TD\none')}\n${block('graph TD\ntwo')}`)).resolves.toBeUndefined();
    expect(alerts(root)).toHaveLength(2);
    expect(drawn(root)).toEqual([]);
    expect(root.textContent).toContain('本文');
  });

  it('次の update で試し直し、読めたら描く。initialize は読めたときの 1 回だけ', async () => {
    const api = fakeMermaid();
    const loadMermaid = vi
      .fn<() => Promise<MermaidApi>>()
      .mockRejectedValueOnce(new Error('1 回目'))
      .mockRejectedValueOnce(new Error('2 回目'))
      .mockResolvedValue(api);
    const p = createPreview(root, { loadMermaid });
    await p.update(block('graph TD\nA'));
    expect(alerts(root)).toHaveLength(1);
    await p.update(block('graph TD\nA'));
    expect(alerts(root)).toHaveLength(1);
    expect(loadMermaid).toHaveBeenCalledTimes(2);
    await p.update(block('graph TD\nA'));
    expect(loadMermaid).toHaveBeenCalledTimes(3);
    expect(alerts(root)).toHaveLength(0);
    expect(drawn(root)).toEqual(['graph TD\nA']);
    await p.update(block('graph TD\nB'));
    expect(loadMermaid).toHaveBeenCalledTimes(3);
    expect(api.initialize).toHaveBeenCalledTimes(1);
  });

  it('失敗の後に図の無い文書を出しても、loadMermaid を呼ばない', async () => {
    const loadMermaid = vi.fn<() => Promise<MermaidApi>>().mockRejectedValueOnce(new Error('x')).mockResolvedValue(fakeMermaid());
    const p = createPreview(root, { loadMermaid });
    await p.update(block('graph TD\nA'));
    await p.update('# 図なし');
    expect(loadMermaid).toHaveBeenCalledTimes(1);
  });
});

describe('古い描画が後から終わっても、新しい内容のまま', () => {
  it.each([
    // order は解決する順番。先頭から解決する
    ['古い方が後に終わる', ['new', 'old'] as const],
    ['新しい方が後に終わる', ['old', 'new'] as const],
  ])('図の描画が待たされる（%s）', async (_name, order) => {
    const gates = { old: deferred<void>(), new: deferred<void>() };
    const gate: Gate = (t) => (t.includes('old') ? gates.old.promise : gates.new.promise);
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid(gate) });
    const first = p.update(`古い本文\n\n${block('graph TD\nold')}`);
    await flush();
    const second = p.update(`新しい本文\n\n${block('graph TD\nnew')}`);
    await flush();
    for (const which of order) {
      gates[which].resolve();
      await flush();
    }
    await Promise.all([first, second]);
    await flush();
    expect(root.textContent).toContain('新しい本文');
    expect(root.textContent).not.toContain('古い本文');
    expect(drawn(root)).toEqual(['graph TD\nnew']);
    expect(alerts(root)).toHaveLength(0);
  });

  it('古い図のエラーが後から来ても、新しい画面にエラーを出さない', async () => {
    const held = deferred<void>();
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid((t) => (t.includes('BAD') ? held.promise : Promise.resolve())) });
    const first = p.update(`古い本文\n\n${block('BAD old')}`);
    await flush();
    const second = p.update(`新しい本文\n\n${block('graph TD\nnew')}`);
    await second;
    held.resolve();
    await first;
    await flush();
    expect(alerts(root)).toHaveLength(0);
    expect(drawn(root)).toEqual(['graph TD\nnew']);
    expect(root.textContent).toContain('新しい本文');
  });

  it('読み込みの途中で図の無い文書に変わったら、読み込みの後も図の無い文書のまま', async () => {
    const loading = deferred<MermaidApi>();
    const p = createPreview(root, { loadMermaid: () => loading.promise });
    const first = p.update(`古い本文\n\n${block('graph TD\nold')}`);
    await flush();
    const second = p.update('新しい本文');
    await second;
    loading.resolve(fakeMermaid());
    await first;
    await flush();
    expect(root.textContent).toContain('新しい本文');
    expect(root.textContent).not.toContain('古い本文');
    expect(root.querySelector('svg')).toBeNull();
    expect(alerts(root)).toHaveLength(0);
  });

  it('古い読み込みの失敗が後から来ても、新しい画面にエラーを出さず、次の図で試し直す', async () => {
    const loading = deferred<MermaidApi>();
    const api = fakeMermaid();
    const loadMermaid = vi.fn<() => Promise<MermaidApi>>().mockReturnValueOnce(loading.promise).mockResolvedValue(api);
    const p = createPreview(root, { loadMermaid });
    const first = p.update(`古い本文\n\n${block('graph TD\nold')}`);
    await flush();
    const second = p.update('新しい本文');
    await second;
    loading.reject(new Error('読み込めません'));
    await first;
    await flush();
    expect(root.textContent).toContain('新しい本文');
    expect(alerts(root)).toHaveLength(0);
    await p.update(block('graph TD\nretry'));
    expect(loadMermaid).toHaveBeenCalledTimes(2);
    expect(drawn(root)).toEqual(['graph TD\nretry']);
  });

  it('3 回続けて update しても、最後の内容だけが残る', async () => {
    const gates = [deferred<void>(), deferred<void>(), deferred<void>()];
    const gate: Gate = (t) => gates[Number(t.slice(-1))]!.promise;
    const p = createPreview(root, { loadMermaid: async () => fakeMermaid(gate) });
    const runs: Promise<void>[] = [];
    for (const n of [0, 1, 2]) {
      runs.push(p.update(`本文${n}\n\n${block(`graph TD\nn${n}`)}`));
      await flush();
    }
    for (const n of [2, 0, 1]) {
      gates[n]!.resolve();
      await flush();
    }
    await Promise.all(runs);
    expect(root.textContent).toContain('本文2');
    expect(root.textContent).not.toMatch(/本文[01]/);
    expect(drawn(root)).toEqual(['graph TD\nn2']);
  });
});
