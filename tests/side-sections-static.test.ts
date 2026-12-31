import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { rulesFor, stripCssComments } from './helpers/css-rules';

// 指示書 §5.6（左側の段）の index.html と style.css、H1・H13・H15 のうち、文字を読んで確かめられる部分。
// jsdom には大きさが無いので、段の高さ・それぞれの中だけのスクロール・窓が伸びないことは CSS の文字で確かめ、
// 見た目は目視（設計メモ T08「目視確認」）。動きは tests/side-sections-wiring.test.ts。

const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');
const parse = (): Document => new DOMParser().parseFromString(read('index.html'), 'text/html');
const css = (): string => stripCssComments(read('src', 'ui', 'style.css'));
/** TypeScript のコメントを除く（文字列の中の // までは気にしない） */
const stripTsComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');

/** セレクタの並び（, 区切り）のどれかが re に合う */
const selects =
  (re: RegExp) =>
  (selectors: string): boolean =>
    selectors.split(',').some((s) => re.test(s.trim()));
/** 規則の中身から、名前が prop の宣言の値を、書いた順に返す */
const values = (body: string, prop: string): string[] =>
  [...body.matchAll(new RegExp(`(?:^|[;\\s{])${prop}\\s*:\\s*([^;]+)`, 'g'))].map((m) => m[1]!.trim());
/** 要素そのものの規則（属性の条件・状態・::before は含めない）。親のセレクタは付いてもよい */
const base = (cls: string, id?: string): RegExp =>
  new RegExp(`(^|[\\s>+~])(\\w+)?(\\.${cls}${id === undefined ? '' : `|#${id}`})$`);

/** 属性を [名前, 値] の並びにする（順番はそろえる） */
const attrs = (el: Element | null): [string, string][] =>
  el === null ? [] : [...el.attributes].map((a): [string, string] => [a.name, a.value]).sort((a, b) => a[0].localeCompare(b[0]));

describe('index.html: §5.6 の #side の形（id・属性・入れ子は変えない）', () => {
  it('ツールバーに「一覧」「目次」のボタン（#toggle-sidebar・#toggle-outline）は無い。ほかのボタンは残る', () => {
    const doc = parse();
    expect(doc.querySelector('#toggle-sidebar')).toBeNull();
    expect(doc.querySelector('#toggle-outline')).toBeNull();
    for (const q of ['#open', '#open-folder', '#toggle-mode']) expect(doc.querySelector(`.toolbar ${q}`), q).not.toBeNull();
  });

  it('#side は div.side で、初めは hidden。.workspace の最初の子で、次が #sidebar-resizer', () => {
    const doc = parse();
    const side = doc.querySelector('.workspace > #side');
    expect(side?.tagName).toBe('DIV');
    expect(attrs(side)).toEqual([
      ['class', 'side'],
      ['hidden', ''],
      ['id', 'side'],
    ]);
    expect(side?.previousElementSibling).toBeNull();
    expect(side?.nextElementSibling?.id).toBe('sidebar-resizer');
  });

  it('#side の子は、section#folder-section → div#side-divider → section#outline-section', () => {
    const side = parse().querySelector('#side')!;
    expect([...side.children].map((e) => `${e.tagName}#${e.id}`)).toEqual(['SECTION#folder-section', 'DIV#side-divider', 'SECTION#outline-section']);
    expect(attrs(side.querySelector('#folder-section'))).toEqual([
      ['class', 'side-section'],
      ['id', 'folder-section'],
    ]);
    expect(attrs(side.querySelector('#outline-section'))).toEqual([
      ['class', 'side-section'],
      ['id', 'outline-section'],
    ]);
  });

  it('フォルダの段: button#folder-header（文字は空）→ nav#sidebar → div#folder-empty（中に button#open-folder-side「フォルダを開く」）', () => {
    const sec = parse().querySelector('#folder-section')!;
    expect([...sec.children].map((e) => `${e.tagName}#${e.id}`)).toEqual(['BUTTON#folder-header', 'NAV#sidebar', 'DIV#folder-empty']);
    const header = sec.querySelector('#folder-header')!;
    expect(attrs(header)).toEqual([
      ['aria-controls', 'sidebar'],
      ['aria-expanded', 'true'],
      ['class', 'side-header'],
      ['id', 'folder-header'],
      ['type', 'button'],
    ]);
    expect(header.textContent).toBe('');
    expect(attrs(sec.querySelector('#sidebar'))).toEqual([
      ['aria-label', 'フォルダの一覧'],
      ['class', 'sidebar'],
      ['hidden', ''],
      ['id', 'sidebar'],
    ]);
    const empty = sec.querySelector('#folder-empty')!;
    expect(attrs(empty)).toEqual([
      ['class', 'folder-empty'],
      ['hidden', ''],
      ['id', 'folder-empty'],
    ]);
    expect([...empty.children].map((e) => `${e.tagName}#${e.id}`)).toEqual(['BUTTON#open-folder-side']);
    const open = empty.querySelector('#open-folder-side')!;
    expect(open.getAttribute('type')).toBe('button');
    expect(open.textContent?.trim()).toBe('フォルダを開く');
  });

  it('段の境目: div#side-divider.side-divider（role="separator"、aria-orientation="horizontal"、aria-label="段の高さ"）で、初めは hidden', () => {
    expect(attrs(parse().querySelector('#side-divider'))).toEqual([
      ['aria-label', '段の高さ'],
      ['aria-orientation', 'horizontal'],
      ['class', 'side-divider'],
      ['hidden', ''],
      ['id', 'side-divider'],
      ['role', 'separator'],
    ]);
  });

  it('目次の段: button#outline-header（「目次」、aria-expanded="false"）→ nav#outline（中は空、hidden）', () => {
    const sec = parse().querySelector('#outline-section')!;
    expect([...sec.children].map((e) => `${e.tagName}#${e.id}`)).toEqual(['BUTTON#outline-header', 'NAV#outline']);
    const header = sec.querySelector('#outline-header')!;
    expect(attrs(header)).toEqual([
      ['aria-controls', 'outline'],
      ['aria-expanded', 'false'],
      ['class', 'side-header'],
      ['id', 'outline-header'],
      ['type', 'button'],
    ]);
    expect(header.textContent).toBe('目次');
    const nav = sec.querySelector('#outline')!;
    expect(attrs(nav)).toEqual([
      ['aria-label', '目次'],
      ['class', 'outline'],
      ['hidden', ''],
      ['id', 'outline'],
    ]);
    expect(nav.children.length).toBe(0);
  });
});

describe('style.css: 段の見た目（§5.6「見た目」、H15）', () => {
  const HEADER = /(\.side-header|#folder-header|#outline-header)/;

  it('見出しの行は太字（font-weight: 600 以上か bold）', () => {
    const w = values(rulesFor(css(), selects(new RegExp(`(^|[\\s>+~])(button)?${HEADER.source}$`))), 'font-weight').at(-1);
    expect(w).toBeDefined();
    expect(w).toMatch(/^(bold|bolder|[6-9]00)$/);
  });

  it('開閉の印は CSS の ::before で aria-expanded を見て出す（畳むと ▸、開くと ▾）', () => {
    const rules = [...css().matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!, body: m[2]! }));
    const befores = rules.filter((r) => r.sel.split(',').some((s) => HEADER.test(s) && /::?before\s*$/.test(s.trim())));
    const isOpen = (sel: string): boolean => sel.split(',').some((s) => /aria-expanded\s*=\s*(['"]?)true\1/.test(s));
    const closed = befores.filter((r) => !isOpen(r.sel)).map((r) => r.body).join(';');
    const open = befores.filter((r) => isOpen(r.sel)).map((r) => r.body).join(';');
    expect(values(closed, 'content').join(' ')).toMatch(/▸/);
    expect(values(open, 'content').join(' ')).toMatch(/▾/);
  });

  it('境目は 4 px の高さで cursor: row-resize。乗せると var(--link)', () => {
    const all = css();
    const rules = rulesFor(all, selects(base('side-divider', 'side-divider')));
    expect(values(rules, 'height').at(-1)).toBe('4px');
    expect(values(rules, 'cursor').at(-1)).toBe('row-resize');
    const hover = rulesFor(all, selects(/(\.side-divider|#side-divider)(\[[^\]]+\])*:hover$/));
    expect(hover).toMatch(/var\(--link\)/);
  });

  it('.side-section は min-height: 0（中の一覧や目次が長くても、段が伸びない）', () => {
    expect(values(rulesFor(css(), selects(base('side-section'))), 'min-height').at(-1)).toMatch(/^0(px)?$/);
  });

  it.each(['sidebar', 'outline'])('.%s には決まった幅（px・rem）を書かない（幅は #side の style.width だけ）', (name) => {
    const w = values(rulesFor(css(), selects(base(name))), 'width');
    expect(w.filter((v) => !/^(auto|100%)$/.test(v))).toEqual([]);
  });

  it('段の見出し・境目・フォルダを開く欄の色は、var(--…) か light-dark() で決める（色をじかに書かない）', () => {
    const colorProps = /(?:^|;|\s)(?:color|background(?:-color)?|border(?:-[a-z]+)*|outline(?:-color)?)\s*:([^;]*)/g;
    const raw = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(black|white|gray|grey|red|blue|green|yellow|orange|silver)\b/;
    const problems: string[] = [];
    for (const m of css().matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/side-header|side-divider|side-section|folder-empty|#folder-header|#outline-header/.test(m[1]!)) continue;
      for (const c of m[2]!.matchAll(colorProps)) {
        const value = c[1]!.replace(/light-dark\((?:[^()]|\([^()]*\))*\)/g, '');
        if (raw.test(value)) problems.push(`${m[1]!.trim()} { ${c[0].trim()} }`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe('ソースの決まり（H1、§6 T08「注意」）', () => {
  it('src/core/side-layout.ts は、Tauri・DOM・localStorage に頼らない', () => {
    const file = path.resolve(repo, 'src', 'core', 'side-layout.ts');
    expect(existsSync(file)).toBe(true);
    const src = stripTsComments(readFileSync(file, 'utf8'));
    expect(src).not.toMatch(/@tauri-apps|\/platform\/|\/ui\//);
    expect(src).not.toMatch(/\b(document|window|localStorage|HTMLElement)\b/);
  });

  // 段の部品の見分け方: 段の id を書いている、core/side-layout を読み込む、見出しの aria-expanded と境目の pointerdown を
  // 両方扱う、のどれか。main.ts で要素を取って引数で渡す形（createOutline などと同じ）でも見分けられるようにする（テストレビュー）
  const isSidePart = (src: string): boolean =>
    /side-divider|folder-header|outline-header/.test(src) ||
    /from\s+['"](?:\.\.?\/)+core\/side-layout['"]/.test(src) ||
    (/aria-expanded/.test(src) && /pointerdown/.test(src));

  it('左側の段の部品は src/ui/ に置く（src/ui/ の、outline.ts 以外のファイルが段の見出しか境目を扱う）', () => {
    const dir = path.resolve(repo, 'src', 'ui');
    const found = readdirSync(dir)
      .filter((f) => f.endsWith('.ts') && f !== 'outline.ts')
      .filter((f) => isSidePart(stripTsComments(readFileSync(path.join(dir, f), 'utf8'))));
    expect(found.length).toBeGreaterThan(0);
  });

  it('src/ui/ の左側の部品と main.ts は、文字列から HTML を作らない（innerHTML・outerHTML・insertAdjacentHTML を使わない）', () => {
    // 段の部品の見分け方に頼らず、preview.ts（renderMarkdown を通した HTML を入れる、ただ 1 つの道）のほかの src/ui/ をすべて見る
    const dir = path.resolve(repo, 'src', 'ui');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts') && x !== 'preview.ts')) {
      const src = stripTsComments(readFileSync(path.join(dir, f), 'utf8'));
      expect(src, f).not.toMatch(/\b(innerHTML|outerHTML|insertAdjacentHTML)\b/);
    }
    expect(stripTsComments(read('src', 'main.ts'))).not.toMatch(/\b(innerHTML|outerHTML|insertAdjacentHTML)\b/);
  });
});
