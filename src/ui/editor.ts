import { markdown } from '@codemirror/lang-markdown';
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
 * setText 時は前の文書への取り消し履歴を残さないよう EditorView を作り直す。
 */
export const createEditor: CreateEditor = (parent, text, onChange) => {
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
        onChange(update.state.doc.toString());
      }
    }),
  ];

  const make = (doc: string): EditorView => new EditorView({ doc, parent, extensions });
  let view = make(text);

  return {
    setText(next: string): void {
      const hadFocus = view.hasFocus;
      view.destroy();
      view = make(next);
      if (hadFocus) view.focus();
    },
    focus(): void {
      view.focus();
    },
  };
};
