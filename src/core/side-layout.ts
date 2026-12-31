/** 左側の各段の最小の高さ（見出しの行を含む。px）。 */
export const SECTION_MIN_HEIGHT = 80;

/** 記憶する左側の段の開閉状態と高さの割合。 */
export interface SidePrefs {
  folderOpen: boolean;
  split: number;
}

/**
 * 保存された JSON 文字列から左側の段の設定を復元する。
 * 壊れた値や型が異なる項目は安全側（既定値: folderOpen=true, split=0.5）へ戻し、余分な項目は含めない。
 */
export function parseSidePrefs(raw: string | null): SidePrefs {
  const defaults: SidePrefs = { folderOpen: true, split: 0.5 };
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
  const split = record.split;
  return {
    folderOpen: typeof record.folderOpen === 'boolean' ? record.folderOpen : true,
    split:
      typeof split === 'number' && Number.isFinite(split) && split > 0 && split < 1
        ? split
        : 0.5,
  };
}

/**
 * フォルダの段が占める割合を、どちらの段も SECTION_MIN_HEIGHT 以上になる範囲へ収める。
 * 全体の高さが最小の 2 倍以下（0・負・NaN を含む）または割合が NaN の場合は 0.5 を返す。
 */
export function clampSplit(split: number, height: number): number {
  if (!(height > SECTION_MIN_HEIGHT * 2) || Number.isNaN(split)) {
    return 0.5;
  }
  const min = SECTION_MIN_HEIGHT / height;
  return Math.min(1 - min, Math.max(min, split));
}
