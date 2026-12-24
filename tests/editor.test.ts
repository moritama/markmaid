import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { EditorView } from 'codemirror';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditor } from '../src/ui/editor';

// 指示書 §4.3（src/ui/editor.ts）と §6 T04 の受け入れ条件を、本物の CodeMirror（jsdom）で確かめる。
// キーは CodeMirror の keymap と同じ決め方で送る: navigator.platform に Mac を含めば Cmd、そうでなければ Ctrl が Mod
// （jsdom の navigator.platform は空なので Ctrl。設計メモの「外部の事実」）。

const MOD: KeyboardEventInit = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };

// jsdom の Range には、配置を測る getClientRects・getBoundingClientRect が無い。CodeMirror は次の描画の時に
// 文字の大きさを測るので、無いと処理されない例外になる。大きさ 0 を返すものを、このファイルの中だけで補う
// （Vitest はテストファイルごとに環境を分ける）。エディタの動きの判定には使わない。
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

/** parent の中のエディタ（setText で作り直す実装もあるので、毎回探す） */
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

/** エディタの中で Mod+キー を押す。CodeMirror が受けたら true */
const pressMod = (parent: HTMLElement, key: string): boolean => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...MOD });
  viewIn(parent).contentDOM.dispatchEvent(event);
  return event.defaultPrevented;
};

/** やり直しのキーを押す。CodeMirror の既定（historyKeymap）は Mod+Y、macOS だけ Mod+Shift+Z */
const pressRedo = (parent: HTMLElement): boolean => {
  const isMac = /Mac/.test(navigator.platform);
  const event = new KeyboardEvent('keydown', {
    key: isMac ? 'Z' : 'y',
    shiftKey: isMac,
    bubbles: true,
    cancelable: true,
    ...MOD,
  });
  viewIn(parent).contentDOM.dispatchEvent(event);
  return event.defaultPrevented;
};

describe('作る', () => {
  it('parent の中に、渡した文字のエディタを 1 つだけ作る', () => {
    const parent = mount();
    createEditor(parent, '# 見出し\n\n日本語の本文\n', () => {});
    expect(parent.querySelectorAll('.cm-editor')).toHaveLength(1);
    expect(docOf(parent)).toBe('# 見出し\n\n日本語の本文\n');
  });

  it('空の文書でも作れる', () => {
    const parent = mount();
    createEditor(parent, '', () => {});
    expect(parent.querySelectorAll('.cm-editor')).toHaveLength(1);
    expect(docOf(parent)).toBe('');
  });

  it('作っただけでは onChange を呼ばない', () => {
    const parent = mount();
    const onChange = vi.fn((_t: string) => {});
    createEditor(parent, 'abc', onChange);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('行番号を出し、行を折り返す', () => {
    const parent = mount();
    createEditor(parent, 'a\nb', () => {});
    expect(parent.querySelector('.cm-lineNumbers')).not.toBeNull();
    // EditorView.lineWrapping は .cm-content に cm-lineWrapping のクラスを付ける
    expect(viewIn(parent).contentDOM.classList.contains('cm-lineWrapping')).toBe(true);
  });

  it('Markdown として色付けする（見出しの行の文字が、色付けの要素で囲まれる）', () => {
    const parent = mount();
    createEditor(parent, '# 見出し', () => {});
    const line = parent.querySelector('.cm-line');
    expect(line).not.toBeNull();
    expect(line!.textContent).toBe('# 見出し');
    expect(line!.querySelector('span[class]')).not.toBeNull();
  });
});

describe('編集', () => {
  it('編集されるたびに、全体の文字で onChange を呼ぶ（1 回・2 回）', () => {
    const parent = mount();
    const onChange = vi.fn((_t: string) => {});
    createEditor(parent, 'one', onChange);
    typeAtEnd(parent, '!');
    expect(onChange.mock.calls).toEqual([['one!']]);
    typeAtEnd(parent, '?');
    expect(onChange.mock.calls).toEqual([['one!'], ['one!?']]);
  });

  it('取り消し（Mod+Z）で、編集の前に戻る', () => {
    const parent = mount();
    const onChange = vi.fn((_t: string) => {});
    createEditor(parent, 'one', onChange);
    typeAtEnd(parent, '!');
    expect(pressMod(parent, 'z')).toBe(true);
    expect(docOf(parent)).toBe('one');
    // 取り消しも文書の変更なので、利用者に見える内容と onChange の値がそろう
    expect(onChange.mock.calls.at(-1)).toEqual(['one']);
  });

  it('やり直し（Mod+Y。macOS は Mod+Shift+Z）で、取り消した編集が戻り、onChange に届く', () => {
    const parent = mount();
    const onChange = vi.fn((_t: string) => {});
    createEditor(parent, 'one', onChange);
    typeAtEnd(parent, '!');
    expect(pressMod(parent, 'z')).toBe(true);
    expect(docOf(parent)).toBe('one');
    expect(pressRedo(parent)).toBe(true);
    expect(docOf(parent)).toBe('one!');
    expect(onChange.mock.calls.at(-1)).toEqual(['one!']);
  });

  it('取り消していなければ、やり直しで文書は変わらず、onChange も呼ばない', () => {
    const parent = mount();
    const onChange = vi.fn((_t: string) => {});
    createEditor(parent, 'one', onChange);
    typeAtEnd(parent, '!');
    onChange.mockClear();
    pressRedo(parent);
    expect(docOf(parent)).toBe('one!');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('検索（Mod+F）で、検索の欄が開く', () => {
    const parent = mount();
    createEditor(parent, 'one two', () => {});
    expect(parent.querySelector('.cm-search')).toBeNull();
    expect(pressMod(parent, 'f')).toBe(true);
    expect(parent.querySelector('.cm-search')).not.toBeNull();
  });

  it('focus でエディタにフォーカスが移る', () => {
    const parent = mount();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    const editor = createEditor(parent, 'abc', () => {});
    editor.focus();
    expect(parent.contains(document.activeElement)).toBe(true);
    outside.remove();
  });
});

describe('setText（別の文書に差し替える）', () => {
  it('中身が変わり、onChange は呼ばず、エディタは 1 つのまま', () => {
    const parent = mount();
    const onChange = vi.fn((_t: string) => {});
    const editor = createEditor(parent, 'one', onChange);
    editor.setText('two\nlines');
    expect(docOf(parent)).toBe('two\nlines');
    expect(onChange).not.toHaveBeenCalled();
    expect(parent.querySelectorAll('.cm-editor')).toHaveLength(1);
  });

  it('編集の後に差し替えると、取り消しで前の文書に戻らない', () => {
    const parent = mount();
    const onChange = vi.fn((_t: string) => {});
    const editor = createEditor(parent, 'one', onChange);
    typeAtEnd(parent, '!');
    onChange.mockClear();
    editor.setText('two');
    pressMod(parent, 'z');
    pressMod(parent, 'z');
    expect(docOf(parent)).toBe('two');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('差し替えた後の編集は onChange に届き、取り消すと差し替えた文書に戻る（前の文書には戻らない）', () => {
    const parent = mount();
    const onChange = vi.fn((_t: string) => {});
    const editor = createEditor(parent, 'one', onChange);
    typeAtEnd(parent, '!');
    editor.setText('two');
    onChange.mockClear();
    typeAtEnd(parent, '+');
    expect(onChange.mock.calls).toEqual([['two+']]);
    pressMod(parent, 'z');
    pressMod(parent, 'z');
    expect(docOf(parent)).toBe('two');
  });

  it('2 回続けて差し替えても、最後の文書のエディタが 1 つだけ', () => {
    const parent = mount();
    const onChange = vi.fn((_t: string) => {});
    const editor = createEditor(parent, 'one', onChange);
    editor.setText('two');
    editor.setText('three');
    expect(docOf(parent)).toBe('three');
    expect(parent.querySelectorAll('.cm-editor')).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();
    pressMod(parent, 'z');
    expect(docOf(parent)).toBe('three');
  });

  it('差し替えた後も、行番号・折り返し・検索が効く', () => {
    const parent = mount();
    const editor = createEditor(parent, 'one', () => {});
    editor.setText('two');
    expect(parent.querySelector('.cm-lineNumbers')).not.toBeNull();
    expect(viewIn(parent).contentDOM.classList.contains('cm-lineWrapping')).toBe(true);
    expect(pressMod(parent, 'f')).toBe(true);
    expect(parent.querySelector('.cm-search')).not.toBeNull();
  });
});

describe('読み込み方（§4.3: CodeMirror を import するのは src/ui/editor.ts だけで、このファイルは import() で読む）', () => {
  // jsdom の環境では import.meta.url が file: でないので、リポジトリ直下（Vitest の実行場所）から数える
  const srcDir = path.resolve(process.cwd(), 'src');
  const listTs = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return listTs(full);
      return /\.(ts|tsx|js|mjs)$/.test(name) ? [full] : [];
    });
  const editorFile = path.join(srcDir, 'ui', 'editor.ts');
  /** 静的な import・export … from の指定（import() は含めない。import type も含めない） */
  const staticSpecifiers = (code: string): string[] =>
    [...code.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]!);
  /** import() の指定 */
  const dynamicSpecifiers = (code: string): string[] => [...code.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]!);
  const isCodeMirror = (s: string): boolean => s === 'codemirror' || s.startsWith('@codemirror/');

  it('src/ui/editor.ts のほかに、CodeMirror を import するファイルが無い（import() も含めて）', () => {
    const offenders = listTs(srcDir)
      .filter((f) => f !== editorFile)
      .filter((f) => {
        const code = readFileSync(f, 'utf8');
        return [...staticSpecifiers(code), ...dynamicSpecifiers(code)].some(isCodeMirror);
      })
      .map((f) => path.relative(srcDir, f));
    expect(offenders).toEqual([]);
  });

  it('src/ui/editor.ts を静的に import するファイルが無い', () => {
    const offenders = listTs(srcDir)
      .filter((f) => f !== editorFile)
      .filter((f) =>
        staticSpecifiers(readFileSync(f, 'utf8')).some((s) => s.startsWith('.') && path.resolve(path.dirname(f), s).replace(/\.ts$/, '') === editorFile.replace(/\.ts$/, '')),
      )
      .map((f) => path.relative(srcDir, f));
    expect(offenders).toEqual([]);
  });
});
