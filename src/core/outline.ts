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
 * 現在の表示位置に対応する見出しの番号（0 始まり）を返す。
 * 見える見出し（null 以外）のうち、上端が y 以下の最後の見出しを選ぶ。
 * まだどの見出しも y に届いていなければ見える最初の見出しを返し、見える見出しが無ければ -1 を返す。
 */
export function currentHeading(tops: readonly (number | null)[], y: number): number {
  let firstVisible = -1;
  let lastReached = -1;
  for (let i = 0; i < tops.length; i += 1) {
    const top = tops[i];
    if (top === null || top === undefined) continue;
    if (firstVisible === -1) firstVisible = i;
    if (top <= y) lastReached = i;
  }
  return lastReached !== -1 ? lastReached : firstVisible;
}
