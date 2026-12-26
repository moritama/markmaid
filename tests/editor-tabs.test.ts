import { EditorView } from 'codemirror';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditor } from '../src/ui/editor';
import { createWorkspace, type EditorHandle } from '../src/ui/workspace';

// 指示書 §3.4「取り消し（Cmd+Z）の履歴はタブごと」と §6 T02「Cmd+Z は、そのタブの編集だけを取り消す」を、
// 本物の CodeMirror（jsdom）で確かめる。取り消しは、利用者と同じく Mod+Z のキーで行う
// （CodeMirror の keymap は navigator.platform に Mac を含めば Cmd、そうでなければ Ctrl。tests/editor.test.ts と同じ）。

const MOD: KeyboardEventInit = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };

// jsdom の Range には getClientRects・getBoundingClientRect が無い（tests/editor.test.ts と同じ補い。判定には使わない）
beforeAll(() => {
  const proto = Range.prototype as unknown as Record<string, unknown>;
  const empty = { x: 0, y: 0, left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
  if (typeof proto['getClientRects'] !== 'function') {
    Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  }
  if (typeof proto['getBoundingClientRect'] !== 'function') {
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => empty });
  }
});

let parents: HTMLElement[] = [];
afterEach(() => {
  for (const p of parents) p.remove();
  parents = [];
});

const mount = (): HTMLElement => {
  const parent = document.createElement('div');
  document.body.append(parent);
  parents.push(parent);
  return parent;
};

const viewIn = (parent: HTMLElement): EditorView => {
  const dom = parent.querySelector<HTMLElement>('.cm-editor');
  if (dom === null) throw new Error('.cm-editor が無い');
  const view = EditorView.findFromDOM(dom);
  if (view === null) throw new Error('EditorView が見つからない');
  return view;
};
const docOf = (parent: HTMLElement): string => viewIn(parent).state.doc.toString();

/** 利用者の入力と同じく、文書の末尾に文字を足す */
const typeAtEnd = (parent: HTMLElement, s: string): void => {
  const view = viewIn(parent);
  view.dispatch({ changes: { from: view.state.doc.length, insert: s }, userEvent: 'input.type' });
};

/** エディタの中で Mod+Z を押す */
const pressUndo = (parent: HTMLElement): void => {
  viewIn(parent).contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true, cancelable: true, ...MOD }));
};

/** show・forget は §3.4 で任意（?）の項目。本物のエディタには、どちらもある */
const tabAware = (ed: EditorHandle): Required<Pick<EditorHandle, 'show' | 'forget'>> => {
  expect(typeof ed.show).toBe('function');
  expect(typeof ed.forget).toBe('function');
  return { show: ed.show!.bind(ed), forget: ed.forget!.bind(ed) };
};

describe('createEditor の show・forget', () => {
  it('切り替えて戻っても、続きから取り消せる。ほかのタブの内容には戻らない', () => {
    const parent = mount();
    const onChange = vi.fn((_t: string): void => {});
    const ed = tabAware(createEditor(parent, 'one', onChange));
    ed.show(1, 'one');
    typeAtEnd(parent, '!');
    expect(onChange.mock.calls).toEqual([['one!']]);

    ed.show(2, 'two');
    expect(docOf(parent)).toBe('two');
    // タブ 2 には取り消すものが無い。タブ 1 の内容にも戻らない
    pressUndo(parent);
    expect(docOf(parent)).toBe('two');

    ed.show(1, 'one!');
    expect(docOf(parent)).toBe('one!');
    // 切り替えでは onChange を呼ばない
    expect(onChange).toHaveBeenCalledTimes(1);
    pressUndo(parent);
    expect(docOf(parent)).toBe('one');
    expect(onChange).toHaveBeenLastCalledWith('one');
    expect(parent.querySelectorAll('.cm-editor')).toHaveLength(1);
  });

  it('両方のタブを編集しても、それぞれ自分の編集だけを取り消す', () => {
    const parent = mount();
    const ed = tabAware(createEditor(parent, 'a', () => {}));
    ed.show(1, 'a');
    typeAtEnd(parent, '1');
    ed.show(2, 'b');
    typeAtEnd(parent, '2');
    ed.show(1, 'a1');
    pressUndo(parent);
    expect(docOf(parent)).toBe('a');
    ed.show(2, 'b2');
    expect(docOf(parent)).toBe('b2');
    pressUndo(parent);
    expect(docOf(parent)).toBe('b');
    pressUndo(parent);
    expect(docOf(parent)).toBe('b');
  });

  it('取っておいた内容と渡された text が違えば、古い履歴を捨てて text から始める', () => {
    const parent = mount();
    const onChange = vi.fn((_t: string): void => {});
    const ed = tabAware(createEditor(parent, 'one', onChange));
    ed.show(1, 'one');
    typeAtEnd(parent, '!');
    ed.show(2, 'two');
    // 見ていない間に外で変わって読み直した
    ed.show(1, '外で変わった');
    expect(docOf(parent)).toBe('外で変わった');
    pressUndo(parent);
    expect(docOf(parent)).toBe('外で変わった');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('forget したタブの履歴は戻らない（ほかのタブの履歴は残る）', () => {
    const parent = mount();
    const ed = tabAware(createEditor(parent, 'a', () => {}));
    ed.show(1, 'a');
    typeAtEnd(parent, '1');
    ed.show(2, 'b');
    typeAtEnd(parent, '2');
    ed.show(3, 'c');
    ed.forget(1);
    ed.show(1, 'a1');
    pressUndo(parent);
    expect(docOf(parent)).toBe('a1');
    ed.show(2, 'b2');
    pressUndo(parent);
    expect(docOf(parent)).toBe('b');
  });

  it('見ているタブを forget してから別のタブを show しても、閉じたタブの状態を取っておかない', () => {
    // main.ts で見ているタブを閉じると、forgetTab(閉じたタブ) → showTab(次のタブ) の順になる（レビューの指摘）
    const parent = mount();
    const ed = tabAware(createEditor(parent, 'a', () => {}));
    ed.show(1, 'a');
    typeAtEnd(parent, '1');
    ed.forget(1);
    ed.show(2, 'b');
    expect(docOf(parent)).toBe('b');
    pressUndo(parent);
    expect(docOf(parent)).toBe('b');
    // 同じ id・同じ中身で出し直しても、閉じる前の履歴は戻らない
    ed.show(1, 'a1');
    pressUndo(parent);
    expect(docOf(parent)).toBe('a1');
  });

  it('setText は今までどおり、履歴を残さずに中身を差し替える', () => {
    const parent = mount();
    const ed = createEditor(parent, 'a', () => {});
    typeAtEnd(parent, '1');
    ed.setText('別の文書');
    pressUndo(parent);
    expect(docOf(parent)).toBe('別の文書');
    expect(parent.querySelectorAll('.cm-editor')).toHaveLength(1);
  });
});

describe('ワークスペースと本物のエディタ（§3.4）', () => {
  const setup = () => {
    const pane = mount();
    const onEdit = vi.fn((_t: string): void => {});
    const loadEditor = vi.fn(async () => createEditor);
    const ws = createWorkspace(pane, { preview: { update: async () => {} }, loadEditor, onEdit });
    return { pane, onEdit, loadEditor, ws };
  };

  it('編集モードのタブを行き来しても、それぞれの続きから取り消せる。エディタの要素は 1 つ', async () => {
    const { pane, onEdit, ws } = setup();
    await ws.showTab(1, 'one', 'edit');
    typeAtEnd(pane, '!');
    expect(onEdit.mock.calls).toEqual([['one!']]);
    await ws.showTab(2, 'two', 'edit');
    expect(docOf(pane)).toBe('two');
    pressUndo(pane);
    expect(docOf(pane)).toBe('two');
    await ws.showTab(1, 'one!', 'edit');
    expect(docOf(pane)).toBe('one!');
    expect(onEdit).toHaveBeenCalledTimes(1);
    pressUndo(pane);
    expect(docOf(pane)).toBe('one');
    expect(onEdit).toHaveBeenLastCalledWith('one');
    expect(pane.querySelectorAll('.cm-editor')).toHaveLength(1);
  });

  it('閲覧モードのタブを挟んでも、履歴は残る。中身が変わっていれば、古い履歴に戻らない', async () => {
    const { pane, ws } = setup();
    await ws.showTab(1, 'one', 'edit');
    typeAtEnd(pane, '!');
    await ws.showTab(2, 'two', 'view');
    expect(pane.hidden).toBe(true);
    await ws.showTab(1, 'one!', 'edit');
    pressUndo(pane);
    expect(docOf(pane)).toBe('one');
    await ws.showTab(2, 'two', 'view');
    await ws.showTab(1, '外で変わった', 'edit');
    pressUndo(pane);
    expect(docOf(pane)).toBe('外で変わった');
  });

  it('閲覧モードで切り替えた後に初めて編集モードにしたとき、エディタはそのタブのものとして始まる', async () => {
    const { pane, ws, loadEditor } = setup();
    await ws.showTab(1, 'a', 'view');
    await ws.showTab(2, 'b', 'view');
    expect(loadEditor).not.toHaveBeenCalled();
    await ws.setMode('edit');
    expect(docOf(pane)).toBe('b');
    typeAtEnd(pane, 'c');
    await ws.showTab(1, 'a', 'edit');
    expect(docOf(pane)).toBe('a');
    pressUndo(pane);
    expect(docOf(pane)).toBe('a');
    await ws.showTab(2, 'bc', 'edit');
    pressUndo(pane);
    expect(docOf(pane)).toBe('b');
    expect(loadEditor).toHaveBeenCalledTimes(1);
  });

  it('forgetTab したタブの履歴は捨てる', async () => {
    const { pane, ws } = setup();
    await ws.showTab(1, 'a', 'edit');
    typeAtEnd(pane, '1');
    await ws.showTab(2, 'b', 'edit');
    ws.forgetTab(1);
    await ws.showTab(1, 'a1', 'edit');
    pressUndo(pane);
    expect(docOf(pane)).toBe('a1');
  });
});
