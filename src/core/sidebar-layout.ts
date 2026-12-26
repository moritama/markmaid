/** サイドバーの最小幅（px）。 */
export const SIDEBAR_MIN_WIDTH = 160;
/** サイドバーの最大幅（px）。 */
export const SIDEBAR_MAX_WIDTH = 480;
/** 本文側（プレビュー・エディタ）に最低限残す幅（px）。 */
export const SIDEBAR_RESERVED_WIDTH = 260;
/** サイドバーの既定幅（px）。 */
export const SIDEBAR_DEFAULT_WIDTH = 240;

/** 記憶するサイドバーの表示状態と幅。 */
export interface SidebarPrefs {
  visible: boolean;
  width: number;
}

/**
 * サイドバーの幅を有効範囲に収める。
 * 最小は 160、最大は 480 と「画面幅 - 260」の小さい方（ただし 160 未満にはしない）。
 * 指定幅が NaN の場合は既定値の 240 を用いて範囲計算を行う。
 */
export function clampSidebarWidth(width: number, viewportWidth: number): number {
  const safeWidth = Number.isNaN(width) ? SIDEBAR_DEFAULT_WIDTH : width;
  const max = Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(SIDEBAR_MAX_WIDTH, viewportWidth - SIDEBAR_RESERVED_WIDTH),
  );
  return Math.min(max, Math.max(SIDEBAR_MIN_WIDTH, safeWidth));
}

/**
 * 保存された JSON 文字列からサイドバー設定を復元する。
 * 壊れた値や型が異なる項目は安全側（既定値: visible=true, width=240）へ戻し、余分な項目は含めない。
 */
export function parseSidebarPrefs(raw: string | null): SidebarPrefs {
  const defaults: SidebarPrefs = { visible: true, width: SIDEBAR_DEFAULT_WIDTH };
  if (raw === null || raw === '') return defaults;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaults;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return defaults;
  }

  const record = parsed as Record<string, unknown>;
  return {
    visible: typeof record.visible === 'boolean' ? record.visible : true,
    width: typeof record.width === 'number' && Number.isFinite(record.width) ? record.width : SIDEBAR_DEFAULT_WIDTH,
  };
}
