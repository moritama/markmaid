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

/** タブ操作のショートカット種別。 */
export type TabKey = 'close-tab' | 'next-tab' | 'previous-tab';

/**
 * タブ操作のキー入力を判定する。
 * macOS の Cmd+W はネイティブメニューが受けるため null を返す。
 */
export function tabKeyFor(e: KeyInput, isMac: boolean): TabKey | null {
  if (e.isComposing || e.altKey) return null;
  if (e.key === 'Tab' && e.ctrlKey && !e.metaKey) {
    return e.shiftKey ? 'previous-tab' : 'next-tab';
  }
  if (!isMac && e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'w') {
    return 'close-tab';
  }
  return null;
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

/**
 * キー入力がフォルダ一覧の表示切り替えショートカット（Mod+B）に一致するかを判定する。
 * 修飾キー（Shift / Alt）の併用や IME 変換中は false を返す。
 */
export function isSidebarKey(e: KeyInput, isMac: boolean): boolean {
  if (e.isComposing || e.shiftKey || e.altKey) return false;
  const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  return mod && e.key.toLowerCase() === 'b';
}

/**
 * キー入力が目次の表示切り替えショートカット（Mod+Shift+O）に一致するかを判定する。
 * 変換中・Alt 併用・Shift 無し、または OS に対応しない修飾キーの場合は false を返す。
 */
export function isOutlineKey(e: KeyInput, isMac: boolean): boolean {
  if (e.isComposing || e.altKey || !e.shiftKey) return false;
  const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  return mod && e.key.toLowerCase() === 'o';
}

/**
 * ファイル操作（新規作成・名前を付けて保存）のキー入力を判定する。
 * Alt 併用や IME 変換中は誤動作防止のため null を返す。
 */
export function fileKeyFor(e: KeyInput, isMac: boolean): 'new' | 'save-as' | null {
  if (e.isComposing || e.altKey) return null;
  const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod) return null;
  const k = e.key.toLowerCase();
  if (k === 'n' && !e.shiftKey) return 'new';
  if (k === 's' && e.shiftKey) return 'save-as';
  return null;
}
