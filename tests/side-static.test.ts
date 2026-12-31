import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { rulesFor, stripCssComments } from './helpers/css-rules';

// 指示書 §5.5（置き場所：左側の二段）の index.html と style.css、§6 T07 のうち、文字を読んで確かめられる部分。
// T08 で、§5.6 と食い違う所（#side の中の形・#side の hidden・::before の「目次」・段の間の線）を書き換えた（設計メモ T08）。
// T08 で足した段の見出し・境目・hidden の規則は tests/side-sections-static.test.ts。
// jsdom には大きさが無いので、二段の高さ・それぞれの中だけのスクロール・窓が伸びないことは CSS の文字で確かめ、
// 見た目は目視（設計メモ T07「目視確認」）。動きは tests/side-wiring.test.ts。

const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');
const parse = (): Document => new DOMParser().parseFromString(read('index.html'), 'text/html');
const css = (): string => stripCssComments(read('src/ui/style.css'));

/** TypeScript のコメントを除く（文字列の中の // までは気にしない） */
const stripTsComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');

/** セレクタの並び（, 区切り）のどれかが re に合う */
const selects =
  (re: RegExp) =>
  (selectors: string): boolean =>
    selectors.split(',').some((s) => re.test(s.trim()));
/** 要素そのものの規則（属性の条件・状態・::before は含めない）。親のセレクタ（`.side > .outline` など）は付いてもよい */
const base = (name: 'side' | 'sidebar' | 'outline'): RegExp => new RegExp(`(^|[\\s>+~])(div|nav)?(\\.${name}|#${name})$`);

/** 規則の中身から、名前が prop の宣言の値を、書いた順に返す */
const values = (body: string, prop: string): string[] =>
  [...body.matchAll(new RegExp(`(?:^|[;\\s{])${prop}\\s*:\\s*([^;]+)`, 'g'))].map((m) => m[1]!.trim());

/** style.css の規則（@media の中も含む） */
const cssRules = (): { selectors: string; body: string }[] =>
  [...css().matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1]!.trim(), body: m[2]! }));

/** el に合うセレクタがある規則の中身。jsdom が読めないセレクタ（::before など）は合わないとみなす */
const rulesMatching = (el: Element): string[] =>
  cssRules()
    .filter((r) =>
      r.selectors.split(',').some((s) => {
        try {
          return el.matches(s.trim());
        } catch {
          return false;
        }
      }),
    )
    .map((r) => r.body);

afterEach(() => {
  document.body.replaceChildren();
});

describe('index.html（§5.5）', () => {
  it('.workspace の中は、#side（div.side）→ 境目 #sidebar-resizer → 本文 .content の順', () => {
    const doc = parse();
    const ws = doc.querySelector('.workspace')!;
    const kids = [...ws.children];
    expect(kids.map((e) => e.id || e.className)).toEqual(['side', 'sidebar-resizer', 'content']);
    expect(kids[0]!.tagName).toBe('DIV');
    expect(kids[0]!.classList.contains('side')).toBe(true);
    expect(kids[2]!.classList.contains('content')).toBe(true);
  });

  // T08 で書き換えた（設計メモ T08「期待値を変えた既存テスト」）。前は「#side の中は #sidebar と #outline の 2 つだけ」。
  // 今は §5.6 の形（フォルダの段・境目・目次の段）。一覧が上の段、目次が下の段なのは同じ
  it('#side の中は、フォルダの段（#folder-section）→ 段の境目（#side-divider）→ 目次の段（#outline-section）。一覧と目次は初めは hidden', () => {
    const doc = parse();
    const side = doc.querySelector('#side')!;
    expect([...side.children].map((e) => e.id)).toEqual(['folder-section', 'side-divider', 'outline-section']);
    expect([...side.querySelector('#folder-section')!.children].map((e) => e.id)).toEqual(['folder-header', 'sidebar', 'folder-empty']);
    expect([...side.querySelector('#outline-section')!.children].map((e) => e.id)).toEqual(['outline-header', 'outline']);
    for (const q of ['#sidebar', '#outline', '#folder-empty', '#side-divider']) {
      expect(side.querySelector(q)?.hasAttribute('hidden'), q).toBe(true);
    }
  });

  // T08 で書き換えた。前は「#side には hidden も幅（style）も付けない」。今は初めは hidden で、main.ts が出す（§5.6 の index.html）
  it('#side は初めは hidden で、幅（style）は index.html に書かない', () => {
    const side = parse().querySelector('#side')!;
    expect(side.hasAttribute('hidden')).toBe(true);
    expect(side.hasAttribute('style')).toBe(false);
  });

  it('一覧と境目の属性は今のまま（§5.5「…今のまま…」）', () => {
    const doc = parse();
    const s = doc.querySelector('#sidebar')!;
    expect(s.tagName).toBe('NAV');
    expect(s.classList.contains('sidebar')).toBe(true);
    expect(s.getAttribute('aria-label')).toBe('フォルダの一覧');
    const r = doc.querySelector('#sidebar-resizer')!;
    expect(r.classList.contains('sidebar-resizer')).toBe(true);
    expect(r.getAttribute('role')).toBe('separator');
    expect(r.getAttribute('aria-orientation')).toBe('vertical');
    expect(r.getAttribute('aria-label')).toBe('一覧の幅');
    expect(r.hasAttribute('hidden')).toBe(true);
  });

  it('本文（.content）の中に、一覧も目次も無い（目次は本文に重ならない）', () => {
    const content = parse().querySelector('.workspace > .content')!;
    expect(content.querySelector('#outline, #sidebar, #side')).toBeNull();
  });
});

describe('style.css: 二段の並び（§5.5、§6 T07）', () => {
  it('.side は縦に並べる flex（display: flex、flex-direction: column）', () => {
    const rules = rulesFor(css(), selects(base('side')));
    expect(rules).toMatch(/(^|[;\s])display\s*:\s*flex/);
    expect(rules).toMatch(/flex-direction\s*:\s*column/);
  });

  it('.side 自身は幅・余白・枠を持たず、伸びない（両方隠れれば幅は 0 になる）', () => {
    const rules = rulesFor(css(), selects(base('side')));
    const nonZero = (v: string): boolean => !/^0(px|rem|em|%)?$/.test(v.trim());
    for (const prop of ['width', 'min-width', 'flex-basis', 'padding', 'padding-left', 'padding-right', 'padding-inline', 'margin', 'margin-left', 'margin-right', 'margin-inline', 'border', 'border-left', 'border-right', 'border-width']) {
      expect(values(rules, prop).filter((v) => nonZero(v) && v !== 'none'), `.side の ${prop}`).toEqual([]);
    }
    expect(values(rules, 'flex-grow').filter(nonZero), '.side の flex-grow').toEqual([]);
    // flex の省略形で伸ばさない（flex: 1 など）。none・0 0 auto などはよい
    expect(values(rules, 'flex').filter((v) => /^[1-9]/.test(v)), '.side の flex').toEqual([]);
  });

  it.each(['sidebar', 'outline'] as const)('.%s は flex: 1 1 0 と min-height: 0 で、自分の中だけがスクロールする', (name) => {
    const rules = rulesFor(css(), selects(base(name)));
    const flex = values(rules, 'flex');
    // 後に書いた方が効くので、最後の宣言を見る（T04 の flex: none が残っていないこと）
    expect(flex.at(-1), `.${name} の flex`).toMatch(/^1 1 0(px|%)?$/);
    expect(values(rules, 'min-height').at(-1), `.${name} の min-height`).toMatch(/^0(px)?$/);
    const overflow = [...values(rules, 'overflow'), ...values(rules, 'overflow-y')];
    expect(overflow.at(-1), `.${name} の overflow`).toMatch(/^auto$|^(hidden|visible|clip) auto$|^auto auto$/);
  });

  // T08 で書き換えた。前は「目次の段の頭に「目次」と出すのは CSS の ::before」。§5.6「目次の段の .outline::before の「目次」は消す」。
  // 段の頭の「目次」は、段の見出し #outline-header の文字になった（tests/side-sections-static.test.ts）
  it('#outline の ::before に「目次」の文字を出さない（段の見出しと二重にしない）', () => {
    const before = rulesFor(css(), selects(/(\.outline|#outline)(?![\w-])[^\s>+~]*::before$/));
    expect(before).not.toMatch(/目次/);
  });
});

describe('style.css: 段の間の線は、両方出ているときだけ（§5.5「両方出ているときだけ、段の間に線」）', () => {
  /** 規則の中身を、宣言（名前と値）の並びにする。!important は除く */
  const declarations = (body: string): { prop: string; value: string }[] =>
    body
      .split(';')
      .map((d) => {
        const i = d.indexOf(':');
        return i < 0 ? null : { prop: d.slice(0, i).trim().toLowerCase(), value: d.slice(i + 1).replace(/!important/i, '').trim() };
      })
      .filter((d): d is { prop: string; value: string } => d !== null && d.prop !== '');
  /** prop が、その辺（上・下）の枠に効く宣言か（border・border-top・border-block・border-block-start と、その -width・-style・-color） */
  const touches = (prop: string, edge: 'top' | 'bottom'): boolean => {
    const logical = edge === 'top' ? 'start' : 'end';
    return new RegExp(`^border(-(${edge}|block|block-${logical}))?(-(width|style|color))?$`).test(prop);
  };
  /**
   * el に合う規則を書いた順に見て、その辺に var(--line) の線が最後に残るか（後に書いた宣言が前を打ち消す）。
   * - var(--line) を含む宣言 → 線あり
   * - 省略形（-width・-style・-color の付かないもの）で var(--line) を含まない → 線なし（border-top: none など）
   * - -width・-style・-color で none・hidden・0・transparent → 線なし
   * 詳細度は見ず、書いた順だけで近似する（打ち消す規則は、属性・状態の条件が付いて詳細度も高いのがふつう）
   */
  const lineIn = (bodies: string[], edge: 'top' | 'bottom'): boolean => {
    let on = false;
    for (const body of bodies) {
      for (const { prop, value } of declarations(body)) {
        if (!touches(prop, edge)) continue;
        if (/var\(--line\)/.test(value)) on = true;
        else if (!/-(width|style|color)$/.test(prop)) on = false;
        else if (/^(none|hidden|0(px)?|transparent)$/.test(value)) on = false;
      }
    }
    return on;
  };
  const setup = (sidebarShown: boolean, outlineShown: boolean): { sidebar: Element; outline: Element } => {
    const doc = parse();
    document.body.replaceChildren(...[...doc.body.children].filter((e) => e.tagName !== 'SCRIPT').map((e) => document.importNode(e, true)));
    const sidebar = document.querySelector('#sidebar')!;
    const outline = document.querySelector('#outline')!;
    sidebar.toggleAttribute('hidden', !sidebarShown);
    outline.toggleAttribute('hidden', !outlineShown);
    return { sidebar, outline };
  };
  const hasLine = (el: Element): boolean => {
    const bodies = rulesMatching(el);
    return lineIn(bodies, 'top') || lineIn(bodies, 'bottom');
  };

  // 判定の道具そのものの確かめ（テストレビューの指摘: 基本の規則に線を書き、後の規則で打ち消す書き方を落とさない）
  it('（道具）後に書いた規則で打ち消した線は、無いとみなす。打ち消さなければ、あるとみなす', () => {
    document.body.innerHTML = '<div class="side"><nav class="sidebar" hidden></nav><nav class="outline"></nav></div>';
    const el = document.querySelector('.outline')!;
    const bodiesOf = (cssText: string): string[] =>
      [...cssText.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.split(',').some((sel) => el.matches(sel.trim()))).map((m) => m[2]!);
    const cancelled = '.outline { border-top: 1px solid var(--line); } .sidebar[hidden] + .outline { border-top: none; }';
    expect(lineIn(bodiesOf(cancelled), 'top')).toBe(false);
    const kept = '.outline { border-top: 1px solid var(--line); } .sidebar:not([hidden]) + .outline { border-top-width: 1px; }';
    expect(lineIn(bodiesOf(kept), 'top')).toBe(true);
    const otherSide = '.outline { border-bottom: 1px solid var(--line); }';
    expect(lineIn(bodiesOf(otherSide), 'top')).toBe(false);
    expect(lineIn(bodiesOf(otherSide), 'bottom')).toBe(true);
  });

  // T08 で書き換えた。前は「両方出ているときは、一覧か目次のどちらかに、var(--line) の上・下の線がある」。
  // 今は両方の段が開いているときだけ出る境目（#side-divider）が段の間の線になる（§5.6。出る・隠れるは tests/side-sections-wiring.test.ts）
  it('両方出ているときに出る段の境目（#side-divider）は、var(--line) の色で見える（背景か線）', () => {
    setup(true, true);
    const divider = document.querySelector('#side-divider')!;
    divider.removeAttribute('hidden');
    const bodies = rulesMatching(divider);
    const line = bodies.some((b) => /(?:^|[;\s])(?:background(?:-color)?|border(?:-[a-z-]+)?)\s*:[^;]*var\(--line\)/.test(b));
    expect(line).toBe(true);
  });

  it('目次だけのときは、目次に上・下の線が無い', () => {
    const { outline } = setup(false, true);
    expect(hasLine(outline)).toBe(false);
  });

  it('一覧だけのときは、一覧に上・下の線が無い', () => {
    const { sidebar } = setup(true, false);
    expect(hasLine(sidebar)).toBe(false);
  });
});

describe('T04 の右端の作りは残っていない（§5.5「T04 の右端の作りは消す」）', () => {
  it('style.css に data-overlay の規則が無い', () => {
    expect(css()).not.toMatch(/data-overlay/);
  });

  it('目次の規則に、重ねる位置（position: absolute・fixed、right）と右端の線（border-left）が無い', () => {
    const rules = rulesFor(css(), (s) => /(\.outline|#outline)(?![\w-])/.test(s) && !/::before/.test(s));
    expect(rules).not.toMatch(/position\s*:\s*(absolute|fixed)/);
    expect(rules).not.toMatch(/(^|[;\s])right\s*:/);
    expect(rules).not.toMatch(/border-(left|inline-start)\s*:/);
  });

  it('.workspace は重ねる基準（position: relative）を持たない', () => {
    expect(rulesFor(css(), selects(/^\.workspace$/))).not.toMatch(/position\s*:\s*relative/);
  });

  it('main.ts は outlineOverlays・data-overlay・目次の style.top を使わない', () => {
    const src = stripTsComments(read('src', 'main.ts'));
    expect(src).not.toMatch(/outlineOverlays|OUTLINE_WIDTH/);
    expect(src).not.toMatch(/overlay/i);
    expect(src).not.toMatch(/\.style\.top\b/);
  });
});
