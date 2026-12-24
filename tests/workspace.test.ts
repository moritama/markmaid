import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorkspace, type CreateEditor, type EditorHandle, type Workspace } from '../src/ui/workspace';

// 指示書 §4.2（createWorkspace）と §6 T04 の受け入れ条件を、偽のエディタと偽のプレビューで確かめる。
// 時間は偽のタイマーで進める（実際の時間の長さには頼らない）。

const RENDER_DELAY_MS = 400; // §4.2「最後の入力から 400 ms 後」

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

/** 偽のエディタ。type() は利用者の入力（エディタが onChange を呼ぶ） */
interface FakeEditor {
  parent: HTMLElement;
  text: string;
  setTextCalls: string[];
  focusCount: number;
  type(text: string): void;
}

const setup = (opts: { loadEditor?: (create: CreateEditor) => Promise<CreateEditor> } = {}) => {
  const pane = document.createElement('section');
  pane.hidden = false; // 作る前の状態によらず、閲覧モードで始まることを確かめるため
  document.body.append(pane);
  const editors: FakeEditor[] = [];
  const create: CreateEditor = (parent, text, onChange): EditorHandle => {
    const e: FakeEditor = {
      parent,
      text,
      setTextCalls: [],
      focusCount: 0,
      type: (t) => {
        e.text = t;
        onChange(t);
      },
    };
    editors.push(e);
    return {
      setText: (t) => {
        e.text = t;
        e.setTextCalls.push(t);
      },
      focus: () => {
        e.focusCount += 1;
      },
    };
  };
  const loadEditor = vi.fn(async (): Promise<CreateEditor> => (opts.loadEditor ? opts.loadEditor(create) : create));
  const update = vi.fn(async (_source: string): Promise<void> => {});
  const onEdit = vi.fn((_text: string): void => {});
  const ws: Workspace = createWorkspace(pane, { preview: { update }, loadEditor, onEdit });
  const only = (): FakeEditor => {
    expect(editors).toHaveLength(1);
    return editors[0]!;
  };
  return { pane, editors, only, create, loadEditor, update, onEdit, ws };
};

/** gate が解決するまで待ってから、エディタの作り方を返す loadEditor */
const after = (gate: Deferred<void>) => async (create: CreateEditor): Promise<CreateEditor> => {
  await gate.promise;
  return create;
};

/** 描いた内容（呼ばれた順） */
const renders = (update: { mock: { calls: [string][] } }): string[] => update.mock.calls.map((c) => c[0]);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('最初の状態', () => {
  it('閲覧モードで始まり、editorPane.hidden は true。loadEditor を呼ばない', async () => {
    const s = setup();
    expect(s.pane.hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.loadEditor).not.toHaveBeenCalled();
  });

  it('setText はプレビューをすぐ（時間を進めずに）描き、loadEditor も onEdit も呼ばない', async () => {
    const s = setup();
    await s.ws.setText('# a');
    expect(renders(s.update).at(-1)).toBe('# a');
    await s.ws.setText('# b');
    expect(renders(s.update).at(-1)).toBe('# b');
    await vi.advanceTimersByTimeAsync(1000);
    expect(renders(s.update).at(-1)).toBe('# b');
    expect(s.loadEditor).not.toHaveBeenCalled();
    expect(s.onEdit).not.toHaveBeenCalled();
    expect(s.pane.hidden).toBe(true);
  });
});

describe('編集モードにする', () => {
  it('初めてのときに loadEditor を 1 回呼び、今の文書でエディタを作って、見せてフォーカスする', async () => {
    const s = setup();
    await s.ws.setText('本文');
    await s.ws.setMode('edit');
    expect(s.loadEditor).toHaveBeenCalledTimes(1);
    const e = s.only();
    expect(s.pane.contains(e.parent)).toBe(true);
    expect(e.text).toBe('本文');
    expect(s.pane.hidden).toBe(false);
    expect(e.focusCount).toBeGreaterThanOrEqual(1);
  });

  it('編集 → 閲覧 → 編集 で、loadEditor は 1 回だけ。書きかけの文は残り、もう一度フォーカスする', async () => {
    const s = setup();
    await s.ws.setText('a');
    await s.ws.setMode('edit');
    const e = s.only();
    e.type('ab');
    await s.ws.setMode('view');
    expect(s.pane.hidden).toBe(true);
    const focusBefore = e.focusCount;
    await s.ws.setMode('edit');
    expect(s.pane.hidden).toBe(false);
    expect(s.loadEditor).toHaveBeenCalledTimes(1);
    expect(s.only()).toBe(e);
    expect(e.text).toBe('ab');
    expect(e.setTextCalls).toEqual([]);
    expect(e.focusCount).toBeGreaterThan(focusBefore);
  });

  it('編集 → 閲覧 を 2 回くり返しても、エディタは 1 つ', async () => {
    const s = setup();
    await s.ws.setText('a');
    for (let i = 0; i < 2; i += 1) {
      await s.ws.setMode('edit');
      await s.ws.setMode('view');
    }
    await s.ws.setMode('edit');
    expect(s.loadEditor).toHaveBeenCalledTimes(1);
    expect(s.editors).toHaveLength(1);
  });

  it('読み込みの途中で、もう一度 setMode(edit) されても、loadEditor は 1 回でエディタは 1 つ', async () => {
    const gate = deferred<void>();
    const s = setup({ loadEditor: after(gate) });
    await s.ws.setText('a');
    const first = s.ws.setMode('edit');
    const second = s.ws.setMode('edit');
    gate.resolve();
    await Promise.all([first, second]);
    expect(s.loadEditor).toHaveBeenCalledTimes(1);
    expect(s.editors).toHaveLength(1);
    expect(s.pane.hidden).toBe(false);
  });

  it('読み込みの途中で setText されたら、エディタは新しい文書で出る', async () => {
    const gate = deferred<void>();
    const s = setup({ loadEditor: after(gate) });
    await s.ws.setText('old');
    const pending = s.ws.setMode('edit');
    await s.ws.setText('new');
    gate.resolve();
    await pending;
    expect(s.only().text).toBe('new');
    expect(s.onEdit).not.toHaveBeenCalled();
  });

  it('読み込みの途中で閲覧に戻されたら、読み込みが終わっても閲覧のまま。次の編集では読み込み直さない', async () => {
    const gate = deferred<void>();
    const s = setup({ loadEditor: after(gate) });
    await s.ws.setText('a');
    const pending = s.ws.setMode('edit');
    await s.ws.setMode('view');
    gate.resolve();
    await pending.catch(() => {});
    expect(s.pane.hidden).toBe(true);
    await s.ws.setMode('edit');
    expect(s.pane.hidden).toBe(false);
    expect(s.loadEditor).toHaveBeenCalledTimes(1);
    expect(s.editors).toHaveLength(1);
  });
});

describe('エディタの読み込みに失敗したとき', () => {
  it('setMode(edit) が失敗し、編集の場所は隠れたまま。次の setMode(edit) で読み込み直せる', async () => {
    let n = 0;
    const s = setup({
      loadEditor: async (create) => {
        n += 1;
        if (n === 1) throw new Error('読み込めない');
        return create;
      },
    });
    await s.ws.setText('a');
    await expect(s.ws.setMode('edit')).rejects.toThrow();
    expect(s.pane.hidden).toBe(true);
    expect(s.editors).toHaveLength(0);
    await s.ws.setMode('edit');
    expect(s.loadEditor).toHaveBeenCalledTimes(2);
    expect(s.only().text).toBe('a');
    expect(s.pane.hidden).toBe(false);
  });

  it('2 回続けて失敗しても、3 回目で読み込める', async () => {
    let n = 0;
    const s = setup({
      loadEditor: async (create) => {
        n += 1;
        if (n <= 2) throw new Error(`読み込めない ${n}`);
        return create;
      },
    });
    await s.ws.setText('a');
    await expect(s.ws.setMode('edit')).rejects.toThrow();
    await expect(s.ws.setMode('edit')).rejects.toThrow();
    await s.ws.setMode('edit');
    expect(s.loadEditor).toHaveBeenCalledTimes(3);
    expect(s.editors).toHaveLength(1);
    expect(s.pane.hidden).toBe(false);
  });

  it('失敗した後も、プレビューと setText は今までどおり動く', async () => {
    const s = setup({
      loadEditor: async () => {
        throw new Error('読み込めない');
      },
    });
    await s.ws.setText('a');
    await expect(s.ws.setMode('edit')).rejects.toThrow();
    await s.ws.setText('b');
    expect(renders(s.update).at(-1)).toBe('b');
  });
});

describe('入力とプレビュー', () => {
  const editing = async (initial = '') => {
    const s = setup();
    await s.ws.setText(initial);
    await s.ws.setMode('edit');
    s.update.mockClear();
    return s;
  };

  it('入力のたびに、時間を進めずに onEdit をその文字で呼ぶ', async () => {
    const s = await editing();
    const e = s.only();
    e.type('a');
    expect(s.onEdit.mock.calls).toEqual([['a']]);
    e.type('ab');
    expect(s.onEdit.mock.calls).toEqual([['a'], ['ab']]);
  });

  it('入力が無ければ、時間が経っても描かない（0 回）', async () => {
    const s = await editing('a');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(s.update).not.toHaveBeenCalled();
  });

  it('1 回の入力: 400 ms より前は描かず、400 ms でその文字を 1 回だけ描く', async () => {
    const s = await editing();
    s.only().type('a');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS - 1);
    expect(s.update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(renders(s.update)).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(renders(s.update)).toEqual(['a']);
  });

  it('続けて 2 回入力: 最後の入力から 400 ms 後に、最後の内容で 1 回だけ描く', async () => {
    const s = await editing();
    const e = s.only();
    e.type('a'); // t = 0
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS - 1);
    e.type('ab'); // t = 399。描くのは 399 + 400 = 799
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS - 1); // t = 798
    expect(s.update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1); // t = 799
    expect(renders(s.update)).toEqual(['ab']);
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(renders(s.update)).toEqual(['ab']);
  });

  it('続けて 3 回入力しても、最後の内容で 1 回だけ描く', async () => {
    const s = await editing();
    const e = s.only();
    for (const t of ['a', 'ab', 'abc']) {
      e.type(t);
      await vi.advanceTimersByTimeAsync(100);
    }
    // 最後の入力は t = 200。描くのは 200 + 400 = 600。今は t = 300
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS - 101); // t = 599
    expect(s.update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1); // t = 600
    expect(renders(s.update)).toEqual(['abc']);
    expect(s.onEdit.mock.calls).toEqual([['a'], ['ab'], ['abc']]);
  });

  it('400 ms 以上あけた 2 回の入力は、それぞれ 1 回ずつ、入力の順に描く', async () => {
    const s = await editing();
    const e = s.only();
    e.type('a');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    e.type('ab');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    expect(renders(s.update)).toEqual(['a', 'ab']);
  });
});

describe('閲覧へ戻す', () => {
  it('まだ描いていない編集があれば、時間を進めずに最新を描き、後から同じ再描画は出ない', async () => {
    const s = setup();
    await s.ws.setText('');
    await s.ws.setMode('edit');
    s.update.mockClear();
    const e = s.only();
    e.type('x');
    e.type('xy');
    await s.ws.setMode('view');
    expect(renders(s.update)).toEqual(['xy']);
    expect(s.pane.hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(renders(s.update)).toEqual(['xy']);
  });

  it('入力から少し経ってから戻しても、待たずに最新を描く', async () => {
    const s = setup();
    await s.ws.setText('');
    await s.ws.setMode('edit');
    s.update.mockClear();
    s.only().type('x');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS - 1);
    await s.ws.setMode('view');
    expect(renders(s.update)).toEqual(['x']);
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(renders(s.update)).toEqual(['x']);
  });

  it('描き終わった後に戻しても、プレビューは最新のまま', async () => {
    const s = setup();
    await s.ws.setText('');
    await s.ws.setMode('edit');
    s.only().type('x');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    await s.ws.setMode('view');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(renders(s.update).at(-1)).toBe('x');
  });
});

describe('setText（別の文書を出す）', () => {
  it('編集した直後に別の文書にしたら、古い再描画は後から出ない。エディタは差し替わり、onEdit は呼ばない', async () => {
    const s = setup();
    await s.ws.setText('old');
    await s.ws.setMode('edit');
    const e = s.only();
    e.type('old!');
    s.onEdit.mockClear();
    s.update.mockClear();
    await s.ws.setText('new');
    expect(renders(s.update)).toEqual(['new']); // 時間を進めずに描く
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(renders(s.update)).toEqual(['new']);
    expect(s.only()).toBe(e); // 作り直さず差し替える
    expect(e.text).toBe('new');
    expect(s.loadEditor).toHaveBeenCalledTimes(1);
    expect(s.onEdit).not.toHaveBeenCalled();
  });

  it('入力から 399 ms 後（描く直前）に別の文書にしても、古い再描画は出ない', async () => {
    const s = setup();
    await s.ws.setText('old');
    await s.ws.setMode('edit');
    s.only().type('old!');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS - 1);
    s.update.mockClear();
    await s.ws.setText('new');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(renders(s.update)).toEqual(['new']);
  });

  it('編集した直後に別の文書にして閲覧に戻しても、古い内容は描かない', async () => {
    const s = setup();
    await s.ws.setText('old');
    await s.ws.setMode('edit');
    s.only().type('old!');
    s.update.mockClear();
    await s.ws.setText('new');
    await s.ws.setMode('view');
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS * 3);
    expect(renders(s.update)).not.toContain('old!');
    expect(renders(s.update).at(-1)).toBe('new');
  });

  it('別の文書にした後の入力は、ふつうに 400 ms 後に描く', async () => {
    const s = setup();
    await s.ws.setText('old');
    await s.ws.setMode('edit');
    const e = s.only();
    e.type('old!');
    await s.ws.setText('new');
    s.update.mockClear();
    e.type('new!');
    expect(s.onEdit.mock.calls.at(-1)).toEqual(['new!']);
    await vi.advanceTimersByTimeAsync(RENDER_DELAY_MS - 1);
    expect(s.update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(renders(s.update)).toEqual(['new!']);
  });

  it('閲覧中に別の文書にしたら、次に編集にしたとき、作り直さずに新しい文書が出る', async () => {
    const s = setup();
    await s.ws.setText('old');
    await s.ws.setMode('edit');
    const e = s.only();
    e.type('old!');
    await s.ws.setMode('view');
    await s.ws.setText('new');
    await s.ws.setMode('edit');
    expect(s.only()).toBe(e);
    expect(e.text).toBe('new');
    expect(s.loadEditor).toHaveBeenCalledTimes(1);
  });

  it('エディタを作る前に別の文書にしたら、初めての編集で、その文書のエディタができる', async () => {
    const s = setup();
    await s.ws.setText('one');
    await s.ws.setText('two');
    await s.ws.setMode('edit');
    expect(s.only().text).toBe('two');
    expect(s.onEdit).not.toHaveBeenCalled();
  });
});
