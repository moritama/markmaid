import { EditorView } from 'codemirror';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditor } from '../src/ui/editor';
import { createWorkspace, type EditorHandle } from '../src/ui/workspace';

// 指示書 §5（EditorHandle.sync・Workspace.syncText）と §6 T05 の注意
// 「エディタを一度開いた後に閲覧モードで付け外ししても、エディタの中身と食い違わないこと」を、
// 本物の CodeMirror（jsdom）で確かめる。取り消しは、tests/editor.test.ts と同じく Mod+Z のキーで送る
// （jsdom の navigator.platform は空なので Ctrl）。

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
  vi.useRealTimers();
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
const pressUndo = (parent: HTMLElement): void => {
  viewIn(parent).contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ...MOD, bubbles: true, cancelable: true }));
};

describe('EditorHandle.sync（src/ui/editor.ts）', () => {
  it('中身をそろえ、onChange（編集）を呼ばない', () => {
    const parent = mount();
    const onChange = vi.fn();
    const ed = createEditor(parent, '- [ ] a\n- [ ] b\n', onChange);
    ed.sync!('- [ ] a\n- [x] b\n');
    expect(docOf(parent)).toBe('- [ ] a\n- [x] b\n');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('履歴を捨てない: そろえた後の Mod+Z で、そろえる前に戻る（そのときは編集として onChange を呼ぶ）', () => {
    const parent = mount();
    const onChange = vi.fn();
    const ed = createEditor(parent, '- [ ] a\n', onChange);
    ed.sync!('- [x] a\n');
    pressUndo(parent);
    expect(docOf(parent)).toBe('- [ ] a\n');
    expect(onChange.mock.calls).toEqual([['- [ ] a\n']]);
  });

  it('違うところだけを変える: 変えていない場所のカーソルは、そのまま', () => {
    const parent = mount();
    const ed = createEditor(parent, 'はじめの行\n- [ ] a\nおわりの行\n', () => {});
    const view = viewIn(parent);
    view.dispatch({ selection: { anchor: 3 } });
    ed.sync!('はじめの行\n- [x] a\nおわりの行\n');
    expect(view.state.selection.main.head).toBe(3);
    const end = view.state.doc.length - 2;
    view.dispatch({ selection: { anchor: end } });
    ed.sync!('はじめの行\n- [ ] a\nおわりの行\n');
    expect(view.state.selection.main.head).toBe(end);
  });

  it('同じ中身なら何もしない（onChange を呼ばず、中身も変わらない）', () => {
    const parent = mount();
    const onChange = vi.fn();
    const ed = createEditor(parent, '- [ ] a\n', onChange);
    ed.sync!('- [ ] a\n');
    expect(docOf(parent)).toBe('- [ ] a\n');
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Workspace.syncText（src/ui/workspace.ts）', () => {
  it('エディタを読み込む前にそろえると、後で編集モードにしたとき、そろえた中身が出る', async () => {
    const pane = mount();
    const update = vi.fn(async (_s: string) => {});
    const onEdit = vi.fn();
    const ws = createWorkspace(pane, { preview: { update }, loadEditor: async () => createEditor, onEdit });
    await ws.showTab(1, '- [ ] a\n', 'view');
    update.mockClear();
    ws.syncText('- [x] a\n');
    expect(update).not.toHaveBeenCalled();
    await ws.setMode('edit');
    expect(docOf(pane)).toBe('- [x] a\n');
    expect(onEdit).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('エディタを一度開いた後に閲覧モードでそろえても、エディタの中身と食い違わない。再描画も onEdit もしない', async () => {
    const pane = mount();
    const update = vi.fn(async (_s: string) => {});
    const onEdit = vi.fn();
    const ws = createWorkspace(pane, { preview: { update }, loadEditor: async () => createEditor, onEdit });
    await ws.showTab(1, '- [ ] a\n- [ ] b\n', 'view');
    await ws.setMode('edit');
    await ws.setMode('view');
    update.mockClear();

    ws.syncText('- [ ] a\n- [x] b\n');
    expect(docOf(pane)).toBe('- [ ] a\n- [x] b\n');
    ws.syncText('- [x] a\n- [x] b\n');
    expect(docOf(pane)).toBe('- [x] a\n- [x] b\n');
    await new Promise((r) => setTimeout(r, 0));
    expect(update).not.toHaveBeenCalled();
    expect(onEdit).not.toHaveBeenCalled();

    // 編集モードにした後の Mod+Z で、最後の付け外しを戻せる（戻したのは編集として onEdit に届く）
    await ws.setMode('edit');
    expect(docOf(pane)).toBe('- [x] a\n- [x] b\n');
    pressUndo(pane);
    expect(docOf(pane)).toBe('- [ ] a\n- [x] b\n');
    expect(onEdit).toHaveBeenLastCalledWith('- [ ] a\n- [x] b\n');
  });

  it('そろえた後に別のタブへ移って戻っても、取り消しの履歴が続く（§3.4 のタブごとの履歴と食い違わない）', async () => {
    const pane = mount();
    const update = vi.fn(async (_s: string) => {});
    const ws = createWorkspace(pane, { preview: { update }, loadEditor: async () => createEditor, onEdit: () => {} });
    await ws.showTab(1, '- [ ] a\n', 'view');
    await ws.setMode('edit');
    await ws.setMode('view');
    ws.syncText('- [x] a\n');
    await ws.showTab(2, 'べつ\n', 'view');
    await ws.showTab(1, '- [x] a\n', 'view');
    await ws.setMode('edit');
    expect(docOf(pane)).toBe('- [x] a\n');
    pressUndo(pane);
    expect(docOf(pane)).toBe('- [ ] a\n');
  });

  it('読み込んだエディタの sync でそろえ、setText（履歴を捨てる）は使わない。時間がたっても再描画しない', async () => {
    vi.useFakeTimers();
    const pane = mount();
    const update = vi.fn(async (_s: string) => {});
    const handle = { setText: vi.fn(), focus: vi.fn(), sync: vi.fn() } satisfies EditorHandle;
    const ws = createWorkspace(pane, { preview: { update }, loadEditor: async () => () => handle, onEdit: () => {} });
    await ws.setText('- [ ] a\n');
    await ws.setMode('edit');
    await ws.setMode('view');
    update.mockClear();
    handle.setText.mockClear();

    ws.syncText('- [x] a\n');
    expect(handle.sync.mock.calls).toEqual([['- [x] a\n']]);
    expect(handle.setText).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(update).not.toHaveBeenCalled();
  });
});
