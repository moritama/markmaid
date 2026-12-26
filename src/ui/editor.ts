import { markdown } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { basicSetup, EditorView } from 'codemirror';
import type { CreateEditor } from './workspace';

/**
 * OS の外観設定（prefers-color-scheme）がダークモードかどうかを判定する。
 */
function isDarkTheme(): boolean {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
  } catch {
    // matchMedia が利用できない・例外を投げる環境では明るいテーマとして扱う
  }
  return false;
}

/**
 * CodeMirror を用いた Markdown エディタを生成する。
 * タブごとに EditorState を保持して取り消し履歴を引き継ぎ、setText 時は履歴を破棄する。
 */
export const createEditor: CreateEditor = (parent, text, onChange) => {
  let freshDoc = true;
  const extensions = [
    basicSetup,
    markdown(),
    EditorView.lineWrapping,
    EditorView.darkTheme.of(isDarkTheme()),
    EditorView.theme({
      '&': { height: '100%', backgroundColor: 'var(--bg)', color: 'var(--fg)' },
      '.cm-scroller': { fontFamily: 'ui-monospace, Menlo, Consolas, monospace', lineHeight: '1.6' },
      '.cm-gutters': { backgroundColor: 'var(--soft)', color: 'var(--muted)', borderRightColor: 'var(--line)' },
      '.cm-content': { caretColor: 'var(--fg)' },
      '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--fg)' },
    }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        freshDoc = false;
        onChange(update.state.doc.toString());
      }
    }),
  ];

  const fresh = (doc: string): EditorState => EditorState.create({ doc, extensions });
  const view = new EditorView({ state: fresh(text), parent });
  const saved = new Map<number, EditorState>();
  let current: number | null = null;

  return {
    setText(next: string): void {
      const hadFocus = view.hasFocus;
      if (current !== null) saved.delete(current);
      view.setState(fresh(next));
      freshDoc = true;
      if (hadFocus) view.focus();
    },
    show(id: number, next: string): void {
      const hadFocus = view.hasFocus;
      if (current !== null) saved.set(current, view.state);
      const keep = saved.get(id);
      if (keep !== undefined && keep.doc.toString() === next) {
        if (view.state !== keep) view.setState(keep);
      } else {
        saved.delete(id);
        // 生成直後の初回 show で本文が同じなら作り直さずそのまま使う
        if (!(current === null && freshDoc && view.state.doc.toString() === next)) {
          view.setState(fresh(next));
        }
      }
      freshDoc = false;
      current = id;
      if (hadFocus) view.focus();
    },
    forget(id: number): void {
      saved.delete(id);
      if (current === id) current = null;
    },
    focus(): void {
      view.focus();
    },
  };
};
