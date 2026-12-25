const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg)$/i;

/**
 * 画像の src が同じフォルダより下のローカル画像であれば、正規化した相対パスを返す。
 * 範囲外・Web URL・絶対パス・画像以外の拡張子などは null を返す。
 */
export function localImagePath(src: string): string | null {
  const raw = src.split(/[?#]/)[0] ?? '';
  if (raw === '' || raw.startsWith('/')) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }

  for (const s of [raw, decoded]) {
    if (s.includes('\\') || s.includes(':') || s.startsWith('/') || s.includes('..')) {
      return null;
    }
  }

  const path = decoded.replace(/^(\.\/)+/, '');
  if (path === '' || path.startsWith('/') || path.endsWith('/') || !IMAGE_EXT_RE.test(path)) {
    return null;
  }
  return path;
}
