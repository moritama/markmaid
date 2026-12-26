import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPreview, type MermaidApi, type Preview, type PreviewDeps } from '../src/ui/preview';

// 指示書 §5（createPreview の onToggleTask・setTasksEnabled、taskToken）と §6 T05 の受け入れ条件を、
// 偽の mermaid で確かめる。jsdom の click() は、押せるチェックボックスの checked を変えてから
// input・change を送る（押せない＝disabled なら何もしない）。Space で変えたときは、change だけを送って確かめる。

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
};

type Deferred = { promise: Promise<void>; resolve: () => void };
const deferred = (): Deferred => {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const fakeMermaid = (gate: () => Promise<void> = async () => {}) => {
  const api = {
    initialize: vi.fn((_config: Record<string, unknown>) => {}),
    run: vi.fn(async ({ nodes }: { nodes: HTMLElement[] }) => {
      await gate();
      for (const node of nodes) node.innerHTML = '<svg data-drawn="1"></svg>';
    }),
  };
  return api satisfies MermaidApi;
};

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement('main');
  document.body.replaceChildren(root);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Toggle = (index: number, checked: boolean) => boolean;
const make = (onToggleTask?: Toggle, mermaid: MermaidApi = fakeMermaid()): Preview => {
  const deps: PreviewDeps = { loadMermaid: async () => mermaid, ...(onToggleTask ? { onToggleTask } : {}) };
  return createPreview(root, deps);
};
const inputs = (): HTMLInputElement[] => [...root.querySelectorAll<HTMLInputElement>('input')];
const disabled = (): boolean[] => inputs().map((i) => i.disabled);
const checked = (): boolean[] => inputs().map((i) => i.checked);
/** Space で切り替えたときと同じく、checked を変えて change だけを送る */
const pressSpace = (input: HTMLInputElement): void => {
  input.checked = !input.checked;
  input.dispatchEvent(new Event('change', { bubbles: true }));
};

const NESTED = '- [ ] a\n  - [x] b\n    1. [ ] c\n- [ ] d\n';

describe('押せるとき・押せないとき（§5）', () => {
  it('初めは押せない（setTasksEnabled を呼ぶまで）', async () => {
    const on = vi.fn<Toggle>(() => true);
    const p = make(on);
    await p.update(NESTED);
    expect(inputs()).toHaveLength(4);
    expect(disabled()).toEqual([true, true, true, true]);
  });

  it('setTasksEnabled(true) で押せる。描く前に呼んでも、描いた後に呼んでも同じ', async () => {
    const p1 = make(vi.fn<Toggle>(() => true));
    await p1.update(NESTED);
    p1.setTasksEnabled!(true);
    expect(disabled()).toEqual([false, false, false, false]);

    root.replaceChildren();
    const p2 = make(vi.fn<Toggle>(() => true));
    p2.setTasksEnabled!(true);
    await p2.update(NESTED);
    expect(disabled()).toEqual([false, false, false, false]);
  });

  it('描き直した後も、その状態を保つ（押せる → 押せる、押せない → 押せない）', async () => {
    const p = make(vi.fn<Toggle>(() => true));
    p.setTasksEnabled!(true);
    await p.update('- [ ] a\n');
    await p.update('- [ ] a\n- [x] b\n');
    expect(disabled()).toEqual([false, false]);
    p.setTasksEnabled!(false);
    expect(disabled()).toEqual([true, true]);
    await p.update('- [ ] c\n');
    expect(disabled()).toEqual([true]);
  });

  it('setTasksEnabled(false)（編集モード）では押せず、change が来ても onToggleTask を呼ばない', async () => {
    const on = vi.fn<Toggle>(() => true);
    const p = make(on);
    await p.update('- [ ] a\n');
    p.setTasksEnabled!(true);
    p.setTasksEnabled!(false);
    const box = inputs()[0]!;
    expect(box.disabled).toBe(true);
    box.click();
    expect(box.checked).toBe(false);
    pressSpace(box);
    expect(on).not.toHaveBeenCalled();
  });

  it('onToggleTask が無ければ、setTasksEnabled(true) でも押せない', async () => {
    const p = make();
    p.setTasksEnabled?.(true);
    await p.update('- [ ] a\n');
    p.setTasksEnabled?.(true);
    expect(disabled()).toEqual([true]);
  });

  it('チェックボックスが 0 個でも、押せる状態にして描ける', async () => {
    const p = make(vi.fn<Toggle>(() => true));
    p.setTasksEnabled!(true);
    await p.update('# 見出し\n\n- a\n');
    expect(inputs()).toEqual([]);
    expect(root.querySelector('h1')?.textContent).toBe('見出し');
  });
});

describe('押したとき（§5）', () => {
  it('押すと onToggleTask(番号, checked) を 1 回呼ぶ。番号は文書に出る順（入れ子・番号付きも数える）', async () => {
    const on = vi.fn<Toggle>(() => true);
    const p = make(on);
    p.setTasksEnabled!(true);
    await p.update(NESTED);
    inputs()[2]!.click();
    expect(on.mock.calls).toEqual([[2, true]]);
    inputs()[1]!.click();
    expect(on.mock.calls).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(checked()).toEqual([false, false, true, false]);
  });

  it('true なら描き直さない（同じ要素のまま、プレビューの中が入れ替わらない）', async () => {
    const mermaid = fakeMermaid();
    const on = vi.fn<Toggle>(() => true);
    const p = make(on, mermaid);
    p.setTasksEnabled!(true);
    await p.update('```mermaid\ngraph TD; A-->B\n```\n\n- [ ] a\n- [ ] b\n');
    await flush();
    expect(mermaid.run).toHaveBeenCalledTimes(1);
    const before = [...root.querySelectorAll('*')];
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => changes.push(...records));
    observer.observe(root, { childList: true, subtree: true });

    const box = inputs()[1]!;
    box.click();
    await flush();
    changes.push(...observer.takeRecords());
    observer.disconnect();

    expect(on.mock.calls).toEqual([[1, true]]);
    expect(changes.filter((r) => r.type === 'childList')).toEqual([]);
    expect([...root.querySelectorAll('*')]).toEqual(before);
    expect(inputs()[1]).toBe(box);
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(false);
    expect(mermaid.run).toHaveBeenCalledTimes(1);
  });

  it('false が返ったら、見た目を元に戻す。その後も押せる', async () => {
    const on = vi.fn<Toggle>(() => false);
    const p = make(on);
    p.setTasksEnabled!(true);
    await p.update('- [ ] a\n- [x] b\n');
    inputs()[0]!.click();
    inputs()[1]!.click();
    expect(on.mock.calls).toEqual([
      [0, true],
      [1, false],
    ]);
    expect(checked()).toEqual([false, true]);
    expect(disabled()).toEqual([false, false]);

    on.mockReturnValue(true);
    inputs()[0]!.click();
    expect(on).toHaveBeenLastCalledWith(0, true);
    expect(checked()).toEqual([true, true]);
  });

  it('Tab で移って Space で変えたとき（change だけが来る）も、同じように受ける', async () => {
    const on = vi.fn<Toggle>(() => true);
    const p = make(on);
    p.setTasksEnabled!(true);
    await p.update('- [ ] a\n- [x] b\n');
    pressSpace(inputs()[1]!);
    expect(on.mock.calls).toEqual([[1, false]]);
    expect(checked()).toEqual([false, false]);

    on.mockReturnValueOnce(false);
    pressSpace(inputs()[0]!);
    expect(on).toHaveBeenLastCalledWith(0, true);
    expect(checked()).toEqual([false, false]);
  });

  it('図を描き終える前に押しても受け、描き終わっても、押したチェックボックスは作り直されない', async () => {
    const gate = deferred();
    const mermaid = fakeMermaid(() => gate.promise);
    const on = vi.fn<Toggle>(() => true);
    const p = make(on, mermaid);
    p.setTasksEnabled!(true);
    const drawing = p.update('- [ ] a\n\n```mermaid\ngraph TD; A-->B\n```\n');
    await flush();
    const box = inputs()[0]!;
    expect(box.disabled).toBe(false);
    box.click();
    expect(on.mock.calls).toEqual([[0, true]]);

    gate.resolve();
    await drawing;
    expect(root.querySelector('svg[data-drawn]')).not.toBeNull();
    expect(inputs()[0]).toBe(box);
    expect(box.checked).toBe(true);
  });

  it('描き直した後は、新しい文書の番号で呼ぶ', async () => {
    const on = vi.fn<Toggle>(() => true);
    const p = make(on);
    p.setTasksEnabled!(true);
    await p.update('- [ ] a\n');
    await p.update('- [x] z\n- [ ] a\n');
    inputs()[1]!.click();
    expect(on.mock.calls).toEqual([[1, true]]);
  });
});

describe('文書に書かれた <input>（§5・§6 T05「押せない」）', () => {
  it('文書に書かれた <input> は、押せる状態でも押せず、change が来ても onToggleTask を呼ばない', async () => {
    const on = vi.fn<Toggle>(() => true);
    const p = make(on);
    p.setTasksEnabled!(true);
    await p.update('<input type="checkbox">\n\n<input type="checkbox" checked>\n\n- [ ] a\n');
    const [doc1, doc2, real] = inputs();
    expect(doc1!.disabled).toBe(true);
    expect(doc2!.disabled).toBe(true);
    expect(real!.disabled).toBe(false);
    doc1!.click();
    pressSpace(doc1!);
    pressSpace(doc2!);
    expect(on).not.toHaveBeenCalled();

    real!.click();
    expect(on.mock.calls).toEqual([[0, true]]);
  });

  it('文書が data-task をまねても対象にしない（前に描いたときの値を写しても、推測した値でも）', async () => {
    const on = vi.fn<Toggle>(() => true);
    const p = make(on);
    p.setTasksEnabled!(true);
    await p.update('- [ ] a\n- [ ] b\n');
    // 前に描いたときの印（画面に残していれば、その値）と、推測しやすい値
    const seen = inputs()
      .map((i) => i.getAttribute('data-task'))
      .filter((v): v is string => v !== null);
    const guesses = [...seen, '0', '1', ':0', 'undefined:0', 'null:0', 'k:0', 'task:0', 'x:0'];
    const fakes = guesses.map((v) => `<input type="checkbox" data-task="${v}">`).join('\n\n');
    await p.update(`${fakes}\n\n- [ ] a\n- [ ] b\n`);

    const all = inputs();
    const doc = all.slice(0, guesses.length);
    const real = all.slice(guesses.length);
    expect(real).toHaveLength(2);
    expect(doc.every((i) => i.disabled)).toBe(true);
    expect(real.every((i) => !i.disabled)).toBe(true);
    for (const i of doc) pressSpace(i);
    expect(on).not.toHaveBeenCalled();
    real[1]!.click();
    expect(on.mock.calls).toEqual([[1, true]]);
  });

  it('crypto.randomUUID が使えない（安全なページでない）ときも、押せる', async () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) });
    const on = vi.fn<Toggle>(() => true);
    const p = make(on);
    p.setTasksEnabled!(true);
    await p.update('- [ ] a\n');
    expect(disabled()).toEqual([false]);
    inputs()[0]!.click();
    expect(on.mock.calls).toEqual([[0, true]]);
  });
});
