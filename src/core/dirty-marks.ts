import type { TreeNote, TreeRow } from './folder-tree';

/** フォルダ一覧の行に付ける未保存の印。 */
export type RowMark = 'dirty' | 'inside';

interface CountablePath {
  raw: string;
  segments: string[];
}

/** パスを区切り文字（/ と \）で分解し、空の要素を除いて返す。 */
function splitSegments(filePath: string): string[] {
  return filePath.split(/[/\\]/).filter((part) => part.length > 0);
}

/** 一覧の対象拡張子（.md または .markdown、大文字小文字を区別しない）かを判定する。 */
function isMarkdownFileName(fileName: string): boolean {
  return /\.(md|markdown)$/i.test(fileName);
}

/**
 * 2 つのパスが同一のパスかどうかを判定する。
 * Unicode 正規化（NFC / NFD）の違いのみであれば同一とみなし、大文字小文字は区別する。
 */
export function samePath(a: string, b: string): boolean {
  return a === b || a.normalize('NFC') === b.normalize('NFC');
}

/**
 * 指定されたフォルダ行（閉じたフォルダ）の配下に未保存のファイルが含まれるかを判定する。
 * フォルダ行より下の階層に '.' で始まる名前や 'node_modules' を含むパスは対象外とする。
 */
function hasDirtyInside(folderSegments: readonly string[], targetSegments: readonly string[]): boolean {
  if (targetSegments.length <= folderSegments.length) return false;
  for (let i = 0; i < folderSegments.length; i += 1) {
    if (!samePath(folderSegments[i]!, targetSegments[i]!)) return false;
  }
  for (let j = folderSegments.length; j < targetSegments.length; j += 1) {
    const seg = targetSegments[j]!;
    if (seg.startsWith('.') || seg === 'node_modules') return false;
  }
  return true;
}

/**
 * フォルダ一覧の行と未保存パスの配列から、各行に付ける印のマップを返す。
 * 戻り値のキーは行の relative。印の無い行および知らせの行にはキーを作らない。
 */
export function dirtyMarks(
  rows: readonly (TreeRow | TreeNote)[],
  dirtyPaths: readonly string[],
): Map<string, RowMark> {
  const result = new Map<string, RowMark>();
  if (rows.length === 0 || dirtyPaths.length === 0) return result;

  const countable: CountablePath[] = [];
  for (const p of dirtyPaths) {
    const rawParts = p.split(/[/\\]/);
    const last = rawParts[rawParts.length - 1] ?? '';
    if (!isMarkdownFileName(last)) continue;
    const segments = splitSegments(p);
    if (segments.length === 0) continue;
    countable.push({ raw: p, segments });
  }
  if (countable.length === 0) return result;

  for (const row of rows) {
    if ('message' in row) continue;

    if (row.kind === 'file') {
      if (countable.some((item) => samePath(row.path, item.raw))) {
        result.set(row.relative, 'dirty');
      }
      continue;
    }

    if (row.expanded) continue;
    const folderSegments = splitSegments(row.path);
    if (countable.some((item) => hasDirtyInside(folderSegments, item.segments))) {
      result.set(row.relative, 'inside');
    }
  }

  return result;
}
