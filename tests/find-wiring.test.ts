import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/core/markdown';
import { findBarProblems, findColorProblems, stripCssComments } from './helpers/css-rules';

// T08（指示書 §4.5「つなぎ」「検索欄は index.html に…」）のうち、画面のつなぎの、文字を読んで確かめられる部分。
// 動き（閲覧モードの Mod+F で開く、編集モードでは何もしない、右上に重ねて出す、暗い画面の色）は
// 目視で確かめる（設計メモ T08「目視確認」）。

// Vitest の実行場所（リポジトリ直下）から数える
const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');
/** TypeScript のコメント（行・ブロック）を除く。文字列の中の // までは気にしない（判定はゆるい側にしか倒れない） */
const stripTsComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const css = (): string => stripCssComments(read('src', 'ui', 'style.css'));

describe('index.html', () => {
  it('#find-bar が <div id="find-bar" class="find-bar" role="search" hidden> として 1 つある', () => {
    const doc = new DOMParser().parseFromString(read('index.html'), 'text/html');
    const bars = doc.querySelectorAll('#find-bar');
    expect(bars).toHaveLength(1);
    const bar = bars[0]!;
    expect(bar.tagName).toBe('DIV');
    expect(bar.classList.contains('find-bar')).toBe(true);
    expect(bar.getAttribute('role')).toBe('search');
    expect(bar.hasAttribute('hidden')).toBe(true);
    // 中身は createFindBar が作る。プレビューの中には置かない（再描画で消えない）
    expect(doc.querySelector('#preview #find-bar')).toBeNull();
    // 既存の要素は残る
    for (const id of ['preview', 'editor', 'toggle-mode', 'open']) expect(doc.getElementById(id), id).not.toBeNull();
  });
});

describe('main.ts のつなぎ', () => {
  it('isFindKey・createFinder・createFindBar・onRender・#find-bar を使う', () => {
    const main = stripTsComments(read('src', 'main.ts'));
    expect(main).toMatch(/\bisFindKey\s*\(/);
    expect(main).toMatch(/\bcreateFinder\s*\(/);
    expect(main).toMatch(/\bcreateFindBar\s*\(/);
    expect(main).toMatch(/\bonRender\b/);
    // querySelector('#find-bar') でも getElementById('find-bar') でもよい
    expect(main).toMatch(/['"]#find-bar['"]|getElementById\(\s*['"]find-bar['"]\s*\)/);
    expect(main).toMatch(/from\s*['"]\.\/ui\/find['"]/);
  });
});

describe('style.css', () => {
  it('.find-hit と .find-current の色は変数（var(--…)）で、明るい画面と暗い画面の両方の値がある。2 つは違う色', () => {
    expect(findColorProblems(css())).toEqual([]);
  });

  it('.find-bar の規則があり、display を決めるなら [hidden] で隠れる', () => {
    expect(findBarProblems(css())).toEqual([]);
  });
});

describe('style.css の読み取り（上の 2 件の判定）が、決まりに合う CSS と合わない CSS を見分ける', () => {
  const good = `:root {
  --find-hit: light-dark(#fff1a8, #5c4b00);
  --find-current: light-dark(#ffb340, #b86200)
}
.find-bar { position: absolute; display: flex; }
.find-bar[hidden] { display: none; }
.find-bar input { display: block; }
.preview mark.find-hit { background: var(--find-hit); color: inherit; }
.preview mark.find-hit.find-current { background: var(--find-current); }`;

  it('合う CSS（light-dark()、または暗い画面の @media）では、問題が無い', () => {
    expect(findColorProblems(good)).toEqual([]);
    expect(findBarProblems(good)).toEqual([]);
    const media = `:root { --hit: #ff0; --cur: #f80; }
@media (prefers-color-scheme: dark) { :root { --hit: #550; --cur: #a50; } }
#find-bar { position: fixed; }
mark.find-hit { background-color: var(--hit); }
mark.find-current { background-color: var(--cur); }`;
    expect(findColorProblems(media)).toEqual([]);
    expect(findBarProblems(media)).toEqual([]);
    // 親のセレクタが付いていてもよい
    expect(findBarProblems('.panes .find-bar { display: flex; } .panes > .find-bar[hidden] { display: none; }')).toEqual([]);
    expect(findBarProblems('main > #find-bar { display: grid; } [hidden] { display: none; }')).toEqual([]);
    // 欄の中の要素の display は、欄の [hidden] とは関係しない
    expect(findBarProblems('.find-bar { position: absolute; } .find-bar span { display: flex; }')).toEqual([]);
  });

  it('合わない CSS（色を直に書く・同じ色・暗い画面の値が無い・[hidden] で隠れない）では、問題を返す', () => {
    expect(findColorProblems('mark.find-hit { background: yellow; } mark.find-current { background: orange; }')).not.toEqual([]);
    expect(findColorProblems(':root{--a: light-dark(#ff0,#550)} .find-hit{background:var(--a)} .find-current{background:var(--a)}')).not.toEqual([]);
    expect(findColorProblems(':root{--a:#ff0;--b:#f80} .find-hit{background:var(--a)} .find-current{background:var(--b)}')).not.toEqual([]);
    expect(findBarProblems('.find-bar { display: flex; }')).not.toEqual([]);
    expect(findBarProblems('.preview { display: flex; }')).not.toEqual([]);
    expect(findBarProblems('.panes .find-bar { display: flex; }')).not.toEqual([]);
    // 欄の中の要素の規則は、欄の規則に数えない
    expect(findBarProblems('.find-bar input { display: block; }')).not.toEqual([]);
  });
});

describe('文書の id は検索欄とぶつからない', () => {
  it('文書に id="find-bar" や class="find-bar" と書かれても、#find-bar にならない', () => {
    const el = document.createElement('div');
    el.innerHTML = renderMarkdown('<div id="find-bar">偽</div>\n\n<p name="find-bar">偽</p>');
    expect(el.querySelector('#find-bar')).toBeNull();
    expect(el.querySelector('[name="find-bar"]')).toBeNull();
  });
});
