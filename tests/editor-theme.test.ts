import { EditorView } from 'codemirror';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditor } from '../src/ui/editor';
import { stubAppearance } from './helpers/appearance';

// 指示書 §6 T07 の受け入れ条件のうち、編集画面（src/ui/editor.ts）の部分を、本物の CodeMirror（jsdom）で確かめる。
// 「暗い色の画面か」は、CodeMirror が自分の色を決めるのに使う EditorView.darkTheme の値で確かめる。
// 取り消しは、利用者と同じく Mod+Z のキーで行う（tests/editor-tabs.test.ts と同じ）。

const MOD: KeyboardEventInit = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };

// jsdom の Range には getClientRects・getBoundingClientRect が無い（tests/editor-tabs.test.ts と同じ補い。判定には使わない）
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

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const mount = (): HTMLElement => {
  const parent = document.createElement('div');
  document.body.append(parent);
  return parent;
};
const viewIn = (parent: HTMLElement): EditorView => {
  const dom = parent.querySelector<HTMLElement>('.cm-editor');
  if (dom === null) throw new Error('.cm-editor が無い');
  const view = EditorView.findFromDOM(dom);
  if (view === null) throw new Error('EditorView が見つからない');
  return view;
};
/** 今出ている編集画面が、暗い色で出ているか */
const isDark = (parent: HTMLElement): boolean => viewIn(parent).state.facet(EditorView.darkTheme);
const docOf = (parent: HTMLElement): string => viewIn(parent).state.doc.toString();
const typeAtEnd = (parent: HTMLElement, s: string): void => {
  const view = viewIn(parent);
  view.dispatch({ changes: { from: view.state.doc.length, insert: s }, userEvent: 'input.type' });
};
const pressUndo = (parent: HTMLElement): void => {
  viewIn(parent).contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true, cancelable: true, ...MOD }));
};

describe('外観が変わったら、編集画面の色も変わる', () => {
  it.each([
    ['明るい → 暗い', false],
    ['暗い → 明るい', true],
  ] as const)('%s: 文字は変わらず、onChange も呼ばない', (_name, first) => {
    const look = stubAppearance(first);
    const parent = mount();
    const onChange = vi.fn((_t: string): void => {});
    createEditor(parent, '本文', onChange);
    expect(isDark(parent)).toBe(first);
    look.set(!first);
    expect(isDark(parent)).toBe(!first);
    look.set(first);
    expect(isDark(parent)).toBe(first);
    expect(docOf(parent)).toBe('本文');
    expect(onChange).not.toHaveBeenCalled();
    expect(parent.querySelectorAll('.cm-editor')).toHaveLength(1);
  });

  it('外観が変わっても、取り消しの履歴は残る', () => {
    const look = stubAppearance(false);
    const parent = mount();
    const onChange = vi.fn((_t: string): void => {});
    const ed = createEditor(parent, 'one', onChange);
    ed.show!(1, 'one');
    typeAtEnd(parent, '!');
    expect(onChange.mock.calls).toEqual([['one!']]);
    look.set(true);
    expect(onChange).toHaveBeenCalledTimes(1);
    pressUndo(parent);
    expect(docOf(parent)).toBe('one');
    expect(onChange).toHaveBeenLastCalledWith('one');
  });

  it('同じ外観のまま change が届いても、何も変わらない', () => {
    const look = stubAppearance(true);
    const parent = mount();
    const onChange = vi.fn((_t: string): void => {});
    createEditor(parent, 'x', onChange);
    look.set(true);
    expect(isDark(parent)).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('タブごとに取っておいた編集画面も、出すときに今の外観に合う', () => {
  it('変わる前に取っておいたタブへ戻ると、今の外観の色で、履歴も残る', () => {
    const look = stubAppearance(false);
    const parent = mount();
    const onChange = vi.fn((_t: string): void => {});
    const ed = createEditor(parent, 'a', onChange);
    ed.show!(1, 'a');
    typeAtEnd(parent, '1');
    ed.show!(2, 'b');
    expect(isDark(parent)).toBe(false);

    look.set(true);
    expect(isDark(parent)).toBe(true);
    ed.show!(1, 'a1');
    expect(isDark(parent)).toBe(true);
    expect(docOf(parent)).toBe('a1');
    expect(onChange).toHaveBeenCalledTimes(1);
    pressUndo(parent);
    expect(docOf(parent)).toBe('a');

    look.set(false);
    ed.show!(2, 'b');
    expect(isDark(parent)).toBe(false);
  });

  it('変わった後に初めて出すタブ・setText で作り直した内容も、今の外観の色', () => {
    const look = stubAppearance(false);
    const parent = mount();
    const onChange = vi.fn((_t: string): void => {});
    const ed = createEditor(parent, 'a', onChange);
    ed.show!(1, 'a');
    look.set(true);
    ed.show!(2, '新しいタブ');
    expect(isDark(parent)).toBe(true);
    ed.setText('作り直し');
    expect(isDark(parent)).toBe(true);
    look.set(false);
    ed.show!(3, '三つ目');
    expect(isDark(parent)).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('何度も切り替わった後でも、最後の外観の色', () => {
    const look = stubAppearance(false);
    const parent = mount();
    const ed = createEditor(parent, 'a', () => {});
    ed.show!(1, 'a');
    ed.show!(2, 'b');
    for (const d of [true, false, true]) look.set(d);
    ed.show!(1, 'a');
    expect(isDark(parent)).toBe(true);
    ed.show!(2, 'b');
    expect(isDark(parent)).toBe(true);
  });
});

describe('外観の変化を知れない環境', () => {
  it('matchMedia が無くても作れて、明るい色', () => {
    vi.stubGlobal('matchMedia', undefined);
    const parent = mount();
    const ed = createEditor(parent, 'a', () => {});
    ed.show!(1, 'a');
    expect(isDark(parent)).toBe(false);
  });

  // CodeMirror 自身が matchMedia('print') の addEventListener か addListener を使う（設計メモ T07「外部の事実」）。
  // そのため、編集画面では「addEventListener が無い」を、古い形の addListener だけがある環境として確かめる。
  // matchMedia が例外を投げる環境は、CodeMirror 自身が作れないので確かめない（表示画面のテストで確かめる）。
  it('matchMedia の結果に addEventListener が無くても作れて、今の外観の色', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addListener: () => {}, removeListener: () => {} }));
    const parent = mount();
    const ed = createEditor(parent, 'a', () => {});
    expect(isDark(parent)).toBe(true);
    ed.show!(1, 'a');
    ed.setText('b');
    expect(isDark(parent)).toBe(true);
    ed.show!(2, 'c');
    expect(isDark(parent)).toBe(true);
  });
});
