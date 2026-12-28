import { EditorView } from 'codemirror';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditor } from '../src/ui/editor';

// 指示書 §4.4 のうち、本物のエディタ（src/ui/editor.ts、CodeMirror）に足す scroller・lineAt・topOf・revealCursor を確かめる。
// jsdom には大きさが無く、CodeMirror は行の高さを見積もり（1 行 14 px ほど）で持つ。期待値は、その値を
// CodeMirror の API（lineBlockAt・lineBlockAtHeight・documentTop）で読んで決め、数を決め打ちしない。
// CodeMirror は、描いていない行（はじめに描くのは先頭の 30 行ほど）の位置を見積もりで持ち、行から位置を引く道と
// 位置から行を引く道とで値が食い違うことがある（§7.1）。だから、行と位置の往復は描いている行の中で確かめる。
// スクロールした状態は、ブラウザと同じ関係（scrollDOM の scrollTop が S なら、contentDOM の上端は画面で −S ずれる）を偽の値で作る。

const MOD: KeyboardEventInit = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
const LINES = 200;
const TEXT = Array.from({ length: LINES }, (_, i) => `行 ${i}`).join('\n');
/** 見える範囲の上端（scrollTop）と高さ。行の高さが 14 px ほどなので、およそ 10〜14 行目が見えている */
const TOP = 140;
const CLIENT = 70;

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
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mount(text = TEXT) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const onChange = vi.fn((_t: string): void => {});
  const ed = createEditor(parent, text, onChange);
  const dom = parent.querySelector<HTMLElement>('.cm-editor');
  if (dom === null) throw new Error('.cm-editor が無い');
  const view = EditorView.findFromDOM(dom);
  if (view === null) throw new Error('EditorView が見つからない');
  return { parent, ed, view, onChange };
}

/**
 * scrollDOM を、見える高さ client px で、scrollTop が top の所までスクロールした状態にする（偽の値）。
 * 画面での scrollDOM の上端は pageTop。contentDOM の上端は、ブラウザと同じく pageTop − top になる。
 */
function scrolledTo(view: EditorView, top: number, client = CLIENT, pageTop = 0): void {
  // 待っている測り直しを、偽の値を入れる前に済ませる（lineBlockAtHeight は、待っている測り直しをその場で行う。
  // 偽の値のまま測り直すと、jsdom の 0 の大きさで行の高さが変わり、期待値を読む前後で対応がずれる）
  view.lineBlockAtHeight(0);
  const sd = view.scrollDOM;
  Object.defineProperty(sd, 'scrollTop', { configurable: true, get: () => top, set: () => {} });
  Object.defineProperty(sd, 'clientHeight', { configurable: true, get: () => client });
  sd.getBoundingClientRect = () => new DOMRect(0, pageTop, 300, client);
  view.contentDOM.getBoundingClientRect = () => new DOMRect(0, pageTop - top, 300, 3000);
}

/** CodeMirror が持つ、0 から数えた line 行目の上端（文書の上端から） */
const blockTop = (view: EditorView, line: number): number => view.lineBlockAt(view.state.doc.line(line + 1).from).top;
/** 文書の上端が、スクロールする中身の上端から何 px 下にあるか（余白）。scrolledTo の後に読む */
const padding = (view: EditorView): number =>
  view.documentTop - view.scrollDOM.getBoundingClientRect().top + view.scrollDOM.scrollTop;
/** カーソルが何行目（0 から）にあるか */
const cursorLine = (view: EditorView): number => view.state.doc.lineAt(view.state.selection.main.head).number - 1;
/** 見えている先頭の行の候補。上端が少しだけ見えている行と、その次の行のどちらでもよい（設計メモ「仕様の解釈」） */
const firstVisible = (view: EditorView): [number, number] => {
  const y = TOP - padding(view); // 見えている範囲の上端（文書の上端から）
  const at = view.state.doc.lineAt(view.lineBlockAtHeight(y).from).number - 1;
  return [at, at + 1];
};

describe('scroller・lineAt・topOf（§4.4）', () => {
  it('scroller は CodeMirror のスクロールする要素（.cm-scroller）', () => {
    const { parent, ed } = mount();
    expect(ed.scroller).toBe(parent.querySelector('.cm-scroller'));
  });

  it('topOf(0) は 0（スクロールしていても）', () => {
    const { ed, view } = mount();
    scrolledTo(view, 0);
    expect(ed.topOf!(0)).toBe(0);
    scrolledTo(view, TOP);
    expect(ed.topOf!(0)).toBe(0);
  });

  it('topOf は、CodeMirror の行の上端に、scrollDOM の上端との差（余白）を足した値。スクロールしても変わらない', () => {
    const { ed, view } = mount();
    for (const top of [0, 70, TOP]) {
      scrolledTo(view, top, CLIENT, 50);
      expect(padding(view)).toBeGreaterThanOrEqual(0);
      for (const line of [5, 12, 100]) {
        expect(ed.topOf!(line)).toBeCloseTo(padding(view) + blockTop(view, line), 6);
      }
    }
  });

  it('lineAt は topOf の逆。行の途中は小数になる', () => {
    const { ed, view } = mount();
    scrolledTo(view, TOP);
    for (const line of [1, 5, 12, 20]) {
      expect(ed.lineAt!(ed.topOf!(line))).toBeCloseTo(line, 6);
    }
    const mid = (ed.topOf!(12) + ed.topOf!(13)) / 2;
    expect(ed.lineAt!(mid)).toBeCloseTo(12.5, 6);
    expect(ed.topOf!(12.5)).toBeCloseTo(mid, 6);
  });

  it('lineAt は、CodeMirror の lineBlockAtHeight の行に、余白を引いた位置で答える', () => {
    const { ed, view } = mount();
    scrolledTo(view, TOP, CLIENT, 50);
    const y = 180; // 文書の上端から
    const line = view.state.doc.lineAt(view.lineBlockAtHeight(y).from).number - 1;
    const got = ed.lineAt!(y + padding(view));
    expect(got).toBeGreaterThanOrEqual(line);
    expect(got).toBeLessThanOrEqual(line + 1);
  });

  it('範囲の外でも有限の値。lineAt は 0 から行数まで、topOf は増えていく', () => {
    const { ed, view } = mount();
    scrolledTo(view, 0);
    const low = ed.lineAt!(-500);
    const high = ed.lineAt!(1e9);
    expect(Number.isFinite(low) && Number.isFinite(high)).toBe(true);
    expect(low).toBeGreaterThanOrEqual(0);
    expect(low).toBeLessThan(1);
    expect(high).toBeGreaterThanOrEqual(LINES - 1);
    expect(high).toBeLessThanOrEqual(LINES);
    const far = ed.topOf!(99_999);
    expect(Number.isFinite(far)).toBe(true);
    expect(far).toBeGreaterThanOrEqual(ed.topOf!(LINES - 1));
    expect(ed.topOf!(20)).toBeGreaterThan(ed.topOf!(10));
  });

  it('空の文書でも落ちない', () => {
    const { ed, view } = mount('');
    scrolledTo(view, 0);
    expect(ed.topOf!(0)).toBe(0);
    expect(Number.isFinite(ed.lineAt!(100))).toBe(true);
    expect(Number.isFinite(ed.topOf!(5))).toBe(true);
    expect(() => ed.revealCursor!()).not.toThrow();
  });
});

describe('revealCursor（§4.4、H8）', () => {
  it.each([
    ['先頭（見える範囲より上）', 0],
    ['見える範囲より少し下', 25],
    ['末尾（見える範囲よりずっと下）', LINES - 1],
  ])('カーソルが%sにあれば、見えている先頭の行へ移す。文字・onChange は変わらない', (_name, line) => {
    const { ed, view, onChange } = mount();
    view.dispatch({ selection: { anchor: view.state.doc.line(line + 1).from } });
    scrolledTo(view, TOP);
    const [lo, hi] = firstVisible(view);
    ed.revealCursor!();
    expect(cursorLine(view)).toBeGreaterThanOrEqual(lo);
    expect(cursorLine(view)).toBeLessThanOrEqual(hi);
    expect(view.state.doc.toString()).toBe(TEXT);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('カーソルが見えていれば、何もしない', () => {
    const { ed, view } = mount();
    const pos = view.state.doc.line(13).from + 2; // 12 行目の途中
    view.dispatch({ selection: { anchor: pos } });
    scrolledTo(view, TOP);
    const before = view.state.selection;
    ed.revealCursor!();
    expect(view.state.selection.eq(before)).toBe(true);
  });

  it('動かすときに scrollIntoView を求めない', () => {
    const { ed, view } = mount();
    scrolledTo(view, TOP);
    const dispatch = vi.spyOn(view, 'dispatch');
    ed.revealCursor!();
    expect(dispatch).toHaveBeenCalled();
    for (const args of dispatch.mock.calls) {
      for (const a of args) {
        const spec = a as { scrollIntoView?: boolean; effects?: unknown };
        expect(spec.scrollIntoView ?? false).toBe(false);
        const effects = spec.effects === undefined ? [] : Array.isArray(spec.effects) ? spec.effects : [spec.effects];
        for (const ef of effects) {
          expect((ef as { is(t: unknown): boolean }).is(EditorView.scrollIntoView)).toBe(false);
        }
      }
    }
  });

  it('取り消しの履歴に入れない（選択の取り消し Mod+U で、元のカーソルへ戻らない）', () => {
    const { ed, view } = mount();
    scrolledTo(view, TOP);
    const [lo, hi] = firstVisible(view);
    ed.revealCursor!();
    const moved = cursorLine(view);
    expect(moved).toBeGreaterThanOrEqual(lo);
    expect(moved).toBeLessThanOrEqual(hi);
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'u', bubbles: true, cancelable: true, ...MOD }));
    expect(cursorLine(view)).toBe(moved);
  });

  it('利用者の編集の取り消し（Mod+Z）は、今までどおり効く', () => {
    const { ed, view, onChange } = mount();
    const end = view.state.doc.length;
    view.dispatch({ changes: { from: end, insert: 'X' }, selection: { anchor: end + 1 }, userEvent: 'input.type' });
    expect(onChange).toHaveBeenCalledTimes(1);
    scrolledTo(view, TOP);
    ed.revealCursor!();
    expect(onChange).toHaveBeenCalledTimes(1);
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true, cancelable: true, ...MOD }));
    expect(view.state.doc.toString()).toBe(TEXT);
  });
});
