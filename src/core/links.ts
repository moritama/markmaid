/** リンク先の分類結果。外部アプリで開くか、何もしないかを表す */
export type LinkAction = { kind: 'external'; url: string } | { kind: 'blocked' };

/**
 * リンク先の href を検証し、外部で開いてよいか判定する。
 * http:・https:・mailto: の絶対 URL だけを external とし、相対パスや危険なスキームは blocked にする。
 */
export function classifyLink(href: string): LinkAction {
  let url: URL;
  try {
    // 相対パスを現在地で解決させないため、第 2 引数（base）は渡さない
    url = new URL(href);
  } catch {
    return { kind: 'blocked' };
  }

  if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:') {
    return { kind: 'external', url: url.href };
  }
  return { kind: 'blocked' };
}
