/** テキスト内の一致範囲（UTF-16 の文字位置）。 */
export interface TextMatch {
  start: number;
  end: number;
}

/**
 * テキスト内から query に一致する箇所を大文字・小文字を区別せずに探す。
 * 語の中の空白は 1 つ以上の空白や改行に一致し、記号は正規表現のメタ文字として扱わない。
 * 重なりは数えず、元の text での開始・終了位置を返す。
 */
export function findMatches(text: string, query: string, limit?: number): TextMatch[] {
  const trimmed = query.trim();
  if (trimmed.length === 0 || text.length === 0) return [];
  if (limit !== undefined && limit <= 0) return [];

  // Unicode モード（u フラグ）では文字クラス外の \- が SyntaxError になるため、ハイフンは逃がさない
  const escapedParts = trimmed
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(escapedParts.join('\\s+'), 'giu');

  const matches: TextMatch[] = [];
  for (const match of text.matchAll(pattern)) {
    const value = match[0];
    if (value.length === 0 || match.index === undefined) continue;
    matches.push({ start: match.index, end: match.index + value.length });
    if (limit !== undefined && matches.length >= limit) break;
  }
  return matches;
}
