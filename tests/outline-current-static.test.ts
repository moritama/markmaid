// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { rulesFor, stripCssComments } from './helpers/css-rules';

// 指示書 §5.3「今いる見出しの行に aria-current="true"。見た目は、フォルダの一覧の今の行と同じにする」と H15（色は変数）を、
// style.css の文字で確かめる。見た目そのものは目視（設計メモ T05「目視確認」）。
// 「同じ見た目」は、今の行の背景（background / background-color）と文字の色（color）の値が、一覧の今の行と同じことで代表させる。

const css = (): string => stripCssComments(readFileSync(path.resolve(process.cwd(), 'src/ui/style.css'), 'utf8'));

/** セレクタの並び（, 区切り）のどれかが re に合う */
const selects =
  (re: RegExp) =>
  (selectors: string): boolean =>
    selectors.split(',').some((s) => re.test(s.trim()));
/** 今の行（aria-current が true）の規則。:hover などの状態や ::before は含めない */
const currentOf = (cls: string): RegExp =>
  new RegExp(`(^|[\\s>+~])(button)?\\.${cls}\\[aria-current=(['"]?)true\\3\\]$`);

/** 宣言の最後の値（後のものが勝つ）。無ければ null */
const lastValue = (rules: string, props: RegExp): string | null => {
  const all = [...rules.matchAll(new RegExp(`(?:^|[;{\\s])(${props.source})\\s*:\\s*([^;]+)`, 'g'))];
  const v = all.at(-1)?.[2];
  return v === undefined ? null : v.replace(/\s*!important\s*$/, '').trim();
};

describe('目次の今いる行の見た目（§5.3、H15）', () => {
  it('.outline-row[aria-current="true"] の規則がある', () => {
    expect(rulesFor(css(), selects(currentOf('outline-row')))).not.toBe('');
  });

  it('背景と文字の色は、フォルダの一覧の今の行（.folder-row[aria-current="true"]）と同じ値', () => {
    const text = css();
    const folder = rulesFor(text, selects(currentOf('folder-row')));
    const outline = rulesFor(text, selects(currentOf('outline-row')));
    const bg = /background(?:-color)?/;
    const folderBg = lastValue(folder, bg);
    const folderColor = lastValue(folder, /color/);
    expect(folderBg, '一覧の今の行の背景（今のまま）').not.toBeNull();
    expect(folderColor, '一覧の今の行の文字の色（今のまま）').not.toBeNull();
    expect(lastValue(outline, bg)).toBe(folderBg);
    expect(lastValue(outline, /color/)).toBe(folderColor);
  });

  it('色は変数（var(--…)）で決める（暗い画面でも読める）', () => {
    const outline = rulesFor(css(), selects(currentOf('outline-row')));
    for (const v of [lastValue(outline, /background(?:-color)?/), lastValue(outline, /color/)]) {
      expect(v ?? '').toMatch(/var\(--[\w-]+\)/);
    }
  });
});
