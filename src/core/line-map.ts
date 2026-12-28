/**
 * 元の文書の行番号（0 始まり）と描画領域の縦位置（px）の対応を表す。
 * インデックス i は 0 以上 count 未満で、上から順に単調非減少である前提。
 */
export interface LineMap {
  count: number;
  line(i: number): number;
  top(i: number): number;
}

/**
 * スクロール可能な領域の現在位置と寸法を表す。
 */
export interface ScrollBox {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

/**
 * 二分探索により区間を特定し、点と点の間を線形補間する。
 * 同値点が連続する場合でもゼロ除算せず有限の値を返す。
 */
function interpolate(
  count: number,
  key: (i: number) => number,
  other: (i: number) => number,
  value: number,
): number {
  if (count <= 0 || Number.isNaN(value)) return 0;
  if (count === 1) return other(0);

  if (value <= key(0)) return other(0);
  const last = count - 1;
  if (value >= key(last)) return other(last);

  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (key(mid) <= value) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const k0 = key(lo);
  const k1 = key(hi);
  const span = k1 - k0;
  if (span <= 0) return other(lo);
  return other(lo) + ((value - k0) / span) * (other(hi) - other(lo));
}

/**
 * 指定した行（小数を含む）に対応する縦位置（px）を返す。
 */
export function topOfLine(map: LineMap, line: number): number {
  return interpolate(map.count, map.line, map.top, line);
}

/**
 * 指定した縦位置（px）に対応する行番号（小数を含む）を返す。
 */
export function lineAtTop(map: LineMap, top: number): number {
  return interpolate(map.count, map.top, map.line, top);
}

/**
 * もう一方の画面と合わせる基準位置（中身の上端からの px）を返す。
 * 先頭からは見えている範囲の上端を用い、最後の 1 画面分で少しずつ下端へ移る。
 */
export function referenceTop(box: ScrollBox): number {
  const max = box.scrollHeight - box.clientHeight;
  if (max <= 0) return 0;
  const zone = Math.min(box.clientHeight, max);
  if (zone <= 0) return box.scrollTop;
  return box.scrollTop + (Math.max(0, box.scrollTop - (max - zone)) / zone) * box.clientHeight;
}

/**
 * referenceTop が y になる scrollTop を求め、0 から最大スクロール量までに収めて返す。
 * box.scrollTop の現在値には依存しない。
 */
export function scrollTopFor(y: number, box: ScrollBox): number {
  const max = box.scrollHeight - box.clientHeight;
  if (max <= 0) return 0;
  const zone = Math.min(box.clientHeight, max);
  const start = max - zone;
  let target: number;
  if (y <= start || zone <= 0) {
    target = y;
  } else {
    const ratio = box.clientHeight / zone;
    target = (y + start * ratio) / (1 + ratio);
  }
  return Math.max(0, Math.min(max, target));
}
