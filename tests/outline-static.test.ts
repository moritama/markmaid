import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { rulesFor, stripCssComments } from './helpers/css-rules';

// 指示書 §5.2 の index.html と style.css、H13・H15 のうち、文字を読んで確かめられる部分。
// 動きは tests/outline.test.ts・tests/outline-wiring.test.ts。見た目（1 行で切れる、暗い画面で読める、
// 420 px でツールバーが 1 行）は目視（設計メモ T04・T07「目視確認」）。左側の二段（§5.5）は tests/side-static.test.ts。

const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');
const parse = (): Document => new DOMParser().parseFromString(read('index.html'), 'text/html');
const css = (): string => stripCssComments(read('src/ui/style.css'));

/** セレクタの並び（, 区切り）のどれかが re に合う */
const selects =
  (re: RegExp) =>
  (selectors: string): boolean =>
    selectors.split(',').some((s) => re.test(s.trim()));
/** 目次そのもの（.outline か #outline、属性の条件付きも）の規則。中の要素（.outline-row など）は含めない */
const OUTLINE = /(^|[\s>+~])(nav)?(\.outline|#outline)(?![\w-])(\[[^\]]+\])*$/;
/** 目次の行の規則（:hover などの状態は含めない） */
const ROW = /(^|[\s>+~])(button)?\.outline-row$/;

describe('index.html（§5.2）', () => {
  // T08 で書き換えた（設計メモ T08「期待値を変えた既存テスト」）。前は「ツールバーの「編集」のすぐ右に「目次」のボタン
  // #toggle-outline がある」。今はツールバーにボタンを置かず、目次の段の見出し #outline-header で開閉する（§5.6）
  it('ツールバーに「目次」のボタン #toggle-outline は無い。目次の段の見出し #outline-header（「目次」）が #outline のすぐ前にある', () => {
    const doc = parse();
    expect(doc.querySelector('#toggle-outline')).toBeNull();
    const b = doc.querySelector('#outline-header');
    expect(b?.tagName).toBe('BUTTON');
    expect(b?.getAttribute('type')).toBe('button');
    expect(b?.getAttribute('aria-expanded')).toBe('false');
    expect(b?.getAttribute('aria-controls')).toBe('outline');
    expect(b?.textContent?.trim()).toBe('目次');
    expect(b?.nextElementSibling?.id).toBe('outline');
  });

  // T07 で書き換えた（設計メモ T07「期待値を変えた既存テスト」）。前は「.workspace の最後の子で、.content の後」（右端）。
  // 今は左側の #side の中で、#sidebar の下の段（§5.5）。T08 で、親を #side から #outline-section に直した（§5.6）
  it('#outline は nav.outline（aria-label="目次"）で、初めは hidden。左側の #side の中で、#sidebar より後（下の段）', () => {
    const doc = parse();
    const o = doc.querySelector('#outline');
    expect(o?.tagName).toBe('NAV');
    expect(o?.classList.contains('outline')).toBe(true);
    expect(o?.getAttribute('aria-label')).toBe('目次');
    expect(o?.hasAttribute('hidden')).toBe(true);
    expect(o?.parentElement?.id).toBe('outline-section');
    expect(o?.closest('#side')).not.toBeNull();
    const s = doc.querySelector('#sidebar')!;
    expect(s.compareDocumentPosition(o!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(o?.children.length).toBe(0);
    const content = doc.querySelector('.workspace > .content')!;
    expect(o!.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it('前からある要素（一覧・タブの列・検索欄・エディタ・表示画面）は .workspace の中にそのまま残る', () => {
    const doc = parse();
    for (const q of ['#sidebar', '#sidebar-resizer', '.content #tab-bar', '.content #find-bar', '.content #editor', '.content .preview-pane #preview']) {
      expect(doc.querySelector(`.workspace ${q}`), q).not.toBeNull();
    }
  });
});

// T07 で、右端・220 px・重ねる判定を確かめていた 3 件（「目次の幅は 220px で固定」「重ねるときは .workspace の右端に重ねる」
// 「重ねるときも、検索欄より後ろ」）を消した。左側の二段の確かめは tests/side-static.test.ts（設計メモ T07）。
describe('style.css（§5.2、H13、H15）', () => {
  it('目次が display を決めるなら、[hidden] で display: none になる', () => {
    const all = css();
    const rules = rulesFor(all, selects(OUTLINE));
    if (/display\s*:\s*(?!none)/.test(rules)) {
      const hidden = rulesFor(all, selects(/^\[hidden\]$|(\.outline|#outline)\[hidden\]$/));
      expect(hidden).toMatch(/display\s*:\s*none/);
    }
  });

  it('行は 1 行で切る（white-space: nowrap、overflow: hidden、text-overflow: ellipsis）', () => {
    const rules = rulesFor(css(), selects(ROW));
    expect(rules).toMatch(/white-space\s*:\s*nowrap/);
    expect(rules).toMatch(/overflow(-x)?\s*:\s*hidden/);
    expect(rules).toMatch(/text-overflow\s*:\s*ellipsis/);
  });

  it('字下げは data-level で CSS が行う（2〜6 の規則がある）', () => {
    const all = css();
    for (const level of [2, 3, 4, 5, 6]) {
      const rules = rulesFor(all, selects(new RegExp(`\\.outline-row\\[data-level=(['"]?)${level}\\1\\]$`)));
      expect(rules, `data-level=${level}`).toMatch(/padding(-left|-inline-start)?\s*:|margin(-left|-inline-start)?\s*:|text-indent\s*:/);
    }
  });

  it('目次の色は style.css の変数を使う（色を直に書くなら light-dark() の中だけ）', () => {
    const all = css();
    const rules = rulesFor(all, (s) => /\.outline|#outline/.test(s));
    expect(rules).not.toBe('');
    // light-dark( … ) の中身を除いてから、直に書いた色を探す
    const outside = rules.replace(/light-dark\((?:[^()]|\([^()]*\))*\)/g, '');
    expect(outside).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    expect(rules).toMatch(/var\(--[\w-]+\)/);
  });
});
