// tests/find-wiring.test.ts が使う、style.css の簡単な読み取り（*.test.ts ではないので、これだけでは実行されない）

/** CSS のコメントを除く */
export const stripCssComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '');

/** セレクタが selector に合う規則の中身（{ } の中）を、すべてつないで返す。@media の中も含む */
export const rulesFor = (text: string, selector: RegExp | ((selectors: string) => boolean)): string =>
  [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => (typeof selector === 'function' ? selector(m[1]!) : selector.test(m[1]!)))
    .map((m) => m[2]!)
    .join(';');

/** 規則の中の background・background-color で使う変数の名前 */
const backgroundVars = (rules: string): string[] =>
  [...rules.matchAll(/background(?:-color)?\s*:[^;]*?var\((--[\w-]+)/g)].map((m) => m[1]!);

/**
 * 検索の色（.find-hit と .find-current）の決まりに合わない所を返す。合っていれば空。
 * - どちらも background を var(--…) で決める
 * - 今の 1 件は、ほかの件と違う変数を使う
 * - 使う変数は、light-dark() で 2 つの値を持つか、2 回以上（暗い画面の @media などで）決める
 */
export function findColorProblems(css: string): string[] {
  const problems: string[] = [];
  // mark.find-hit.find-current のような今の 1 件の規則は、ほかの件の規則に数えない
  const hit = rulesFor(css, (s) => /\.find-hit(?![\w-])/.test(s) && !/\.find-current(?![\w-])/.test(s));
  const current = rulesFor(css, /\.find-current(?![\w-])/);
  const hitVars = backgroundVars(hit);
  const currentVars = backgroundVars(current);
  if (hitVars.length === 0) problems.push('.find-hit の background が var(--…) でない');
  if (currentVars.length === 0) problems.push('.find-current の background が var(--…) でない');
  if (currentVars.length > 0 && currentVars.every((v) => hitVars.includes(v))) {
    problems.push('.find-current の色が .find-hit と同じ変数');
  }
  for (const v of new Set([...hitVars, ...currentVars])) {
    const defs = [...css.matchAll(new RegExp(`${v}\\s*:([^;}]+)`, 'g'))].map((m) => m[1]!);
    if (defs.length === 0) problems.push(`${v} が決められていない`);
    else if (!defs.some((d) => /light-dark\(/.test(d)) && defs.length < 2) {
      problems.push(`${v} に暗い画面の値が無い`);
    }
  }
  return problems;
}

/**
 * 検索欄（.find-bar か #find-bar）の規則の問題を返す。display を決めるなら [hidden] で display: none にする。
 * セレクタの前に親（`.panes .find-bar`、`.panes > #find-bar[hidden]` など）が付いていてもよい。
 * 欄の中の要素（`.find-bar input` など）の規則は、欄の規則に数えない。
 */
export function findBarProblems(css: string): string[] {
  const selects = (re: RegExp) => (selectors: string): boolean => selectors.split(',').some((s) => re.test(s.trim()));
  const bar = rulesFor(css, selects(/(^|[\s>+~])(div)?[.#]find-bar$/));
  if (bar === '') return ['.find-bar の規則が無い'];
  if (
    /display\s*:\s*(?!none)/.test(bar) &&
    !/display\s*:\s*none/.test(rulesFor(css, selects(/^\[hidden\]$|(^|[\s>+~])(div)?[.#]find-bar\[hidden\]$/)))
  ) {
    return ['.find-bar の display を決めているのに、[hidden] で隠れない'];
  }
  return [];
}
