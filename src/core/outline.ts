/** 目次パネルの固定幅（px）。 */
export const OUTLINE_WIDTH = 220;

/** 記憶する目次の表示状態。 */
export interface OutlinePrefs {
  visible: boolean;
}

/**
 * 保存された JSON 文字列から目次の表示設定を復元する。
 * 壊れた値や型が異なる項目は安全側（非表示）へ戻し、余分な項目は含めない。
 */
export function parseOutlinePrefs(raw: string | null): OutlinePrefs {
  if (raw === null || raw === '') return { visible: false };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { visible: false };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { visible: false };
  }

  const record = parsed as Record<string, unknown>;
  return { visible: record.visible === true };
}

/**
 * ウィンドウ幅・一覧の幅・編集モードの有無から、目次を本文の上に重ねて表示するかを判定する。
 */
export function outlineOverlays(windowWidth: number, sidebarWidth: number, editing: boolean): boolean {
  const rest = windowWidth - sidebarWidth - OUTLINE_WIDTH;
  return rest < (editing ? 480 : 320);
}
