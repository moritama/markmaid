import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { openSearchPanel } from '@codemirror/search';
import { Annotation, Compartment, EditorState, Transaction } from '@codemirror/state';
import { tags as t } from '@lezer/highlight';
import { basicSetup, EditorView } from 'codemirror';
import type { CreateEditor } from './workspace';

/** 外部同期による更新を識別するアノテーション（onChange を発火させないため）。 */
const syncAnnotation = Annotation.define<boolean>();

/**
 * 明るい表示・暗い表示の両方で読める構文強調の色定義。
 * defaultHighlightStyle と同じ規則順・タグ構成を保ち、色は style.css の CSS 変数で切り替える。
 */
const colors = HighlightStyle.define([
  { tag: t.meta, color: 'var(--cm-meta)' },
  { tag: t.link, textDecoration: 'underline' },
  { tag: t.heading, textDecoration: 'underline', fontWeight: 'bold' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.keyword, color: 'var(--cm-keyword)' },
  { tag: [t.atom, t.bool, t.url, t.contentSeparator, t.labelName], color: 'var(--cm-atom)' },
  { tag: [t.literal, t.inserted], color: 'var(--cm-literal)' },
  { tag: [t.string, t.deleted], color: 'var(--cm-string)' },
  { tag: [t.regexp, t.escape, t.special(t.string)], color: 'var(--cm-regexp)' },
  { tag: t.definition(t.variableName), color: 'var(--cm-def-var)' },
  { tag: t.local(t.variableName), color: 'var(--cm-local-var)' },
  { tag: [t.typeName, t.namespace], color: 'var(--cm-type)' },
  { tag: t.className, color: 'var(--cm-class)' },
  { tag: [t.special(t.variableName), t.macroName], color: 'var(--cm-special-var)' },
  { tag: t.definition(t.propertyName), color: 'var(--cm-def-prop)' },
  { tag: t.comment, color: 'var(--cm-comment)' },
  { tag: t.invalid, color: 'var(--cm-invalid)' },
]);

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
  const darkness = new Compartment();
  const extensions = [
    basicSetup,
    markdown(),
    syntaxHighlighting(colors),
    EditorView.lineWrapping,
    EditorView.theme({
      '&': { height: '100%', backgroundColor: 'var(--bg)', color: 'var(--fg)' },
      '.cm-scroller': { fontFamily: 'ui-monospace, Menlo, Consolas, monospace', lineHeight: '1.6' },
      '.cm-gutters': { backgroundColor: 'var(--soft)', color: 'var(--muted)', borderRightColor: 'var(--line)' },
      '.cm-content': { caretColor: 'var(--fg)' },
      '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--fg)' },
    }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        const isSync =
          update.transactions.length > 0 &&
          update.transactions.every((tr) => tr.annotation(syncAnnotation) === true);
        if (!isSync) {
          freshDoc = false;
          onChange(update.state.doc.toString());
        }
      }
    }),
  ];

  const fresh = (doc: string): EditorState =>
    EditorState.create({
      doc,
      extensions: [extensions, darkness.of(EditorView.darkTheme.of(isDarkTheme()))],
    });
  const view = new EditorView({ state: fresh(text), parent });
  const saved = new Map<number, EditorState>();
  let current: number | null = null;

  /**
   * 現在の OS の外観に合わせて EditorView.darkTheme を切り替える。
   * 取り消し履歴には残さず、ドキュメント変更も起こさない。
   */
  const matchLook = (): void => {
    const dark = isDarkTheme();
    if (view.state.facet(EditorView.darkTheme) === dark) return;
    view.dispatch({
      effects: darkness.reconfigure(EditorView.darkTheme.of(dark)),
      annotations: Transaction.addToHistory.of(false),
    });
  };

  /**
   * 文書の上端（view.documentTop）とスクロールする中身の上端との差（余白 px）を返す。
   */
  const pad = (): number =>
    view.documentTop - view.scrollDOM.getBoundingClientRect().top + view.scrollDOM.scrollTop;

  /**
   * スクロールする中身の上端からの縦位置（px）に対応する行番号（0 から、小数）を返す。
   */
  const lineAt = (top: number): number => {
    const doc = view.state.doc;
    if (!Number.isFinite(top)) return top > 0 ? doc.lines : 0;
    const h = top - pad();
    const b = view.lineBlockAtHeight(h);
    const n = doc.lineAt(b.from).number - 1;
    const f = b.height > 0 ? Math.max(0, Math.min(1, (h - b.top) / b.height)) : 0;
    return Math.max(0, Math.min(doc.lines, n + f));
  };

  /**
   * 行番号（0 から、小数）に対応するスクロールする中身の上端からの縦位置（px）を返す。
   */
  const topOf = (line: number): number => {
    if (!(line > 0)) return 0;
    const p = pad();
    const doc = view.state.doc;
    if (line >= doc.lines) {
      return p + view.lineBlockAt(doc.length).bottom;
    }
    const n = Math.floor(line);
    const b = view.lineBlockAt(doc.line(n + 1).from);
    return p + b.top + (line - n) * b.height;
  };

  /**
   * カーソルが見えている範囲の外にあれば、スクロールや履歴変更を起こさずに見えている先頭の行頭へ移す。
   */
  const revealCursor = (): void => {
    const sc = view.scrollDOM;
    const scrollTop = sc.scrollTop;
    const first = lineAt(scrollTop);
    const last = lineAt(scrollTop + sc.clientHeight);
    const doc = view.state.doc;
    const c = doc.lineAt(view.state.selection.main.head).number - 1;
    if (c >= Math.floor(first) && c <= last) return;
    const targetLine = Math.max(1, Math.min(doc.lines, Math.floor(first) + 1));
    view.dispatch({
      selection: { anchor: doc.line(targetLine).from },
      annotations: [syncAnnotation.of(true), Transaction.addToHistory.of(false)],
    });
  };

  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      if (mql && typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', matchLook);
      }
    }
  } catch {
    // matchMedia や addEventListener が無い・例外を投げる環境でもエディタ生成を失敗させない
  }

  return {
    setText(next: string): void {
      const hadFocus = view.hasFocus;
      if (current !== null) saved.delete(current);
      view.setState(fresh(next));
      freshDoc = true;
      if (hadFocus) view.focus();
    },
    sync(next: string): void {
      const prev = view.state.doc.toString();
      if (prev === next) return;
      // 変更されていない箇所のカーソル位置を保つため、前後の一致部分を除いた範囲だけを置換する
      let from = 0;
      const minLen = Math.min(prev.length, next.length);
      while (from < minLen && prev.charCodeAt(from) === next.charCodeAt(from)) {
        from += 1;
      }
      let prevEnd = prev.length;
      let nextEnd = next.length;
      while (
        prevEnd > from &&
        nextEnd > from &&
        prev.charCodeAt(prevEnd - 1) === next.charCodeAt(nextEnd - 1)
      ) {
        prevEnd -= 1;
        nextEnd -= 1;
      }
      view.dispatch({
        changes: { from, to: prevEnd, insert: next.slice(from, nextEnd) },
        annotations: syncAnnotation.of(true),
      });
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
      matchLook();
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
    openFind(): void {
      openSearchPanel(view);
    },
    scroller: view.scrollDOM,
    lineAt,
    topOf,
    revealCursor,
  };
};
