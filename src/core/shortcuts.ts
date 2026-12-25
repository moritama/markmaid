/** アプリ全体で扱うショートカット種別。 */
export type Shortcut = 'save' | 'open' | 'toggle-mode';

/** ショートカット判定に必要なキー入力情報（DOM 型に依存しない）。 */
export interface KeyInput {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing: boolean;
}

/**
 * キー入力から対応するショートカットを判定する。
 * 修飾キー（Shift / Alt）の併用や IME 変換中は誤動作防止のため null を返す。
 */
export function shortcutFor(e: KeyInput, isMac: boolean): Shortcut | null {
  if (e.isComposing || e.shiftKey || e.altKey) return null;

  const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod) return null;

  switch (e.key.toLowerCase()) {
    case 's':
      return 'save';
    case 'o':
      return 'open';
    case 'e':
      return 'toggle-mode';
    default:
      return null;
  }
}

/**
 * キー入力が閲覧モードの検索ショートカット（Mod+F）に一致するかを判定する。
 * 修飾キー（Shift / Alt）の併用や IME 変換中は false を返す。
 */
export function isFindKey(e: KeyInput, isMac: boolean): boolean {
  if (e.isComposing || e.shiftKey || e.altKey) return false;
  const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  return mod && e.key.toLowerCase() === 'f';
}
