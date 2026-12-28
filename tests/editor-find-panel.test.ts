import { EditorView } from 'codemirror';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditor } from '../src/ui/editor';
import { createWorkspace, type CreateEditor, type EditorHandle } from '../src/ui/workspace';

// T05（指示書 §4.4 の EditorHandle.openFind と Workspace.openFind、§5.2「検索」）を確かめる。
// エディタは本物の CodeMirror（jsdom）。ワークスペースは偽のエディタと偽のプレビューで確かめる。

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

let mounted: HTMLElement[] = [];
afterEach(() => {
  for (const p of mounted) p.remove();
  mounted = [];
});
const mount = (): HTMLElement => {
  const el = document.createElement('div');
  document.body.append(el);
  mounted.push(el);
  return el;
};
const viewIn = (parent: HTMLElement): EditorView => {
  const dom = parent.querySelector<HTMLElement>('.cm-editor');
  if (dom === null) throw new Error('.cm-editor が無い');
  const view = EditorView.findFromDOM(dom);
  if (view === null) throw new Error('EditorView が無い');
  return view;
};
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
};

describe('createEditor の openFind（§4.4、§5.2「編集モードでは CodeMirror の検索欄を開く」）', () => {
  it('openFind がある', () => {
    const handle = createEditor(mount(), '# a', () => {});
    expect(typeof handle.openFind).toBe('function');
  });

  it('呼ぶと、エディタの中に CodeMirror の検索欄（.cm-search）が出る。文字は変えず、onChange も呼ばない', async () => {
    const parent = mount();
    const onChange = vi.fn();
    const handle = createEditor(parent, '# 見出し\n本文', onChange);
    expect(parent.querySelector('.cm-search')).toBeNull();
    handle.openFind?.();
    await flush();
    expect(parent.querySelector('.cm-search')).not.toBeNull();
    expect(viewIn(parent).state.doc.toString()).toBe('# 見出し\n本文');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('2 回呼んでも、検索欄は 1 つだけ', async () => {
    const parent = mount();
    const handle = createEditor(parent, 'abc', () => {});
    handle.openFind?.();
    handle.openFind?.();
    await flush();
    expect(parent.querySelectorAll('.cm-search')).toHaveLength(1);
  });

  it('setText で中身を入れ替えた後でも開ける', async () => {
    const parent = mount();
    const handle = createEditor(parent, 'a', () => {});
    handle.setText('b');
    handle.openFind?.();
    await flush();
    expect(parent.querySelector('.cm-search')).not.toBeNull();
    expect(viewIn(parent).state.doc.toString()).toBe('b');
  });
});

describe('Workspace.openFind（§4.4、§5.2）', () => {
  /** openFind を数える偽のエディタ。withFind が false なら、前の版の偽物と同じく openFind を持たない */
  const setup = (withFind = true) => {
    const pane = document.createElement('section');
    document.body.append(pane);
    mounted.push(pane);
    const finds: number[] = [];
    let made = 0;
    const create: CreateEditor = (): EditorHandle => {
      made += 1;
      const handle: EditorHandle = { setText: () => {}, focus: () => {} };
      if (withFind) handle.openFind = () => finds.push(made);
      return handle;
    };
    const loadEditor = vi.fn(async (): Promise<CreateEditor> => create);
    const ws = createWorkspace(pane, { preview: { update: async () => {} }, loadEditor, onEdit: () => {} });
    return { pane, finds, loadEditor, ws };
  };

  it('編集モードでエディタが出ていれば、エディタの openFind を 1 回呼ぶ', async () => {
    const { ws, finds } = setup();
    await ws.setMode('edit');
    ws.openFind();
    expect(finds).toEqual([1]);
  });

  it('閲覧モードで、まだエディタを読み込んでいなければ、何もしない（エディタを読み込まない。H12）', async () => {
    const { ws, finds, loadEditor } = setup();
    expect(() => ws.openFind()).not.toThrow();
    await flush();
    expect(loadEditor).not.toHaveBeenCalled();
    expect(finds).toEqual([]);
  });

  it('編集から閲覧に戻した後は、隠れたエディタの検索欄を開かない', async () => {
    const { ws, finds } = setup();
    await ws.setMode('edit');
    await ws.setMode('view');
    ws.openFind();
    expect(finds).toEqual([]);
  });

  it('openFind を持たないエディタ（前の版の偽物）でも、落ちない', async () => {
    const { ws } = setup(false);
    await ws.setMode('edit');
    expect(() => ws.openFind()).not.toThrow();
  });

  it('本物のエディタで、編集モードのときに検索欄が出る', async () => {
    const pane = mount();
    const ws = createWorkspace(pane, {
      preview: { update: async () => {} },
      loadEditor: async () => createEditor,
      onEdit: () => {},
    });
    await ws.showTab(1, '# あ', 'edit');
    expect(pane.querySelector('.cm-search')).toBeNull();
    ws.openFind();
    await flush();
    expect(pane.querySelector('.cm-search')).not.toBeNull();
  });
});
