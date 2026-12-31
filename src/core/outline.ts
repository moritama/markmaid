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
