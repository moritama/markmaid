import { Marked } from 'marked';

const marked = new Marked({ gfm: true, async: false });

// リストの印（-・*・+・1.・1)）と空白の後ろに続く [ ]・[x]・[X] に一致する正規表現
const CANDIDATE_RE = /(?:^|[ \t>])(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\]/gm;

/**
 * Markdown 文書に含まれるタスクリストのチェックボックス状態を、
 * 画面に出る順番で配列として収集する。
 */
function collectTaskStates(source: string): boolean[] {
  const tokens = marked.lexer(source);
  const states: boolean[] = [];
  marked.walkTokens(tokens, (token) => {
    if (token.type === 'checkbox') {
      states.push(Boolean(token.checked));
    }
  });
  return states;
}

/**
 * 書き換え前後の状態配列を比較し、index 番目のみが checked に反転しているかを検証する。
 */
function isSingleToggleMatch(
  before: readonly boolean[],
  after: readonly boolean[],
  index: number,
  checked: boolean,
): boolean {
  if (after.length !== before.length) return false;
  for (let i = 0; i < before.length; i += 1) {
    const expected = i === index ? checked : before[i];
    if (after[i] !== expected) return false;
  }
  return true;
}

/**
 * 文書内の index 番目（0 から）のタスクリストのチェックボックスを checked に変更した文字列を返す。
 * 書き換えるのは `[ ]`・`[x]`・`[X]` の中の 1 文字のみとし、変更後を再解析して
 * 目当ての 1 つだけが変わったことを確かめられない場合は null を返す。
 */
export function toggleTask(source: string, index: number, checked: boolean): string | null {
  if (!Number.isInteger(index) || index < 0) return null;

  const before = collectTaskStates(source);
  if (index >= before.length || before[index] === checked) return null;

  const positions: number[] = [];
  CANDIDATE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CANDIDATE_RE.exec(source)) !== null) {
    // 一致末尾の `[x]` の中にある 1 文字（末尾から 2 文字目）の位置を記録する
    positions.push(match.index + match[0].length - 2);
  }

  const nextChar = checked ? 'x' : ' ';
  // 本物のチェックボックスは候補の部分列であるため、index 番目以降の候補から検証すれば足りる
  for (let i = index; i < positions.length; i += 1) {
    const pos = positions[i]!;
    const currentChar = source[pos];
    if (checked ? currentChar !== ' ' : currentChar === ' ') continue;

    const nextSource = source.slice(0, pos) + nextChar + source.slice(pos + 1);
    const after = collectTaskStates(nextSource);
    if (isSingleToggleMatch(before, after, index, checked)) {
      return nextSource;
    }
  }

  return null;
}
