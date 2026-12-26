import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { stripCssComments } from './helpers/css-rules';

// 指示書 §4.5 の index.html の要素、H1（src/core/ は DOM・Tauri に頼らない）、H3（名前は textContent）、
// H13（色は style.css の変数）のうち、文字を読んで確かめられる部分。動きは tests/sidebar-wiring.test.ts。
// 見た目（420 × 320 ではみ出さない、暗い画面で読める）は目視（設計メモ T04「目視確認」）。

const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');
const parse = (): Document => new DOMParser().parseFromString(read('index.html'), 'text/html');

/** TypeScript のコメントを除く（文字列の中の // までは気にしない。判定はゆるい側にしか倒れない） */
const stripTsComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');

describe('index.html（§4.5「index.html に足すもの」、H12）', () => {
  it('ツールバーに「フォルダを開く」のボタン #open-folder（type="button"）があり、隠れていない', () => {
    const doc = parse();
    const b = doc.querySelector('.toolbar #open-folder');
    expect(b?.tagName).toBe('BUTTON');
    expect(b?.getAttribute('type')).toBe('button');
    expect(b?.textContent?.trim()).toBe('フォルダを開く');
    expect(b?.hasAttribute('hidden')).toBe(false);
  });

  it('ツールバーに「一覧」のボタン #toggle-sidebar（type="button"、aria-pressed）があり、初めは hidden', () => {
    const doc = parse();
    const b = doc.querySelector('.toolbar #toggle-sidebar');
    expect(b?.tagName).toBe('BUTTON');
    expect(b?.getAttribute('type')).toBe('button');
    expect(b?.textContent?.trim()).toBe('一覧');
    expect(['true', 'false']).toContain(b?.getAttribute('aria-pressed'));
    expect(b?.hasAttribute('hidden')).toBe(true);
  });

  it('左側の一覧 #sidebar は nav で、境目 #sidebar-resizer とともに、初めは hidden', () => {
    const doc = parse();
    const side = doc.querySelector('#sidebar');
    const resizer = doc.querySelector('#sidebar-resizer');
    expect(side?.tagName).toBe('NAV');
    expect(side?.hasAttribute('hidden')).toBe(true);
    expect(resizer).not.toBeNull();
    expect(resizer?.hasAttribute('hidden')).toBe(true);
  });

  it('並び: ツールバー → 一覧 → 境目 → タブの列 → プレビュー。一覧はツールバーの外で、タブの列・プレビューを含まない', () => {
    const doc = parse();
    const toolbar = doc.querySelector('.toolbar')!;
    const side = doc.querySelector('#sidebar')!;
    const resizer = doc.querySelector('#sidebar-resizer')!;
    const tabBar = doc.querySelector('#tab-bar')!;
    const preview = doc.querySelector('.preview-pane')!;
    const follows = (a: Element, b: Element): boolean => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(toolbar, side)).toBe(true);
    expect(toolbar.contains(side)).toBe(false);
    expect(follows(side, resizer)).toBe(true);
    expect(follows(resizer, tabBar)).toBe(true);
    expect(follows(tabBar, preview)).toBe(true);
    for (const inner of [resizer, tabBar, preview]) {
      expect(side.contains(inner)).toBe(false);
      expect(resizer.contains(inner) && inner !== resizer).toBe(false);
    }
  });

  it('今までの要素（#open・#toggle-mode・#tab-bar・#find-bar・#editor・#preview・.status・#version）は残っている', () => {
    const doc = parse();
    for (const q of ['#open', '#toggle-mode', '#tab-bar', '#find-bar', '#editor', '#preview', '.preview-pane', '.status', '#version']) {
      expect(doc.querySelector(q), q).not.toBeNull();
    }
  });

  it('インラインのイベントハンドラ（on〜 の属性）を使わない', () => {
    const doc = parse();
    for (const el of doc.querySelectorAll('*')) {
      expect([...el.attributes].map((a) => a.name).filter((n) => n.startsWith('on')), el.tagName).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------- style.css

/** style.css の規則（@media の中も含む）。セレクタはカンマで分けない */
const cssRules = (): { selectors: string; body: string }[] =>
  [...stripCssComments(read('src', 'ui', 'style.css')).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1]!.trim(), body: m[2]! }));

/** el に合うセレクタがある規則の中身。:hover などの状態や ::before は、要素に合うとはみなさない（無視する） */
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

describe('style.css（hidden で隠れる、H13 の色）', () => {
  it('#sidebar・#sidebar-resizer・#toggle-sidebar の display を決めるなら、[hidden] のときに display: none になる規則もある', () => {
    const doc = parse();
    document.body.replaceChildren(...[...doc.body.children].map((e) => document.importNode(e, true)));
    try {
      for (const q of ['#sidebar', '#sidebar-resizer', '#toggle-sidebar']) {
        const el = document.querySelector(q)!;
        el.setAttribute('hidden', '');
        const rules = rulesMatching(el);
        const shows = rules.some((b) => /(^|;|\s)display\s*:\s*(?!none)/.test(b));
        if (!shows) continue;
        const hides = cssRules().some(
          (r) =>
            /display\s*:\s*none/.test(r.body) &&
            r.selectors.split(',').some((s) => {
              if (!/\[hidden\]/.test(s)) return false;
              try {
                return el.matches(s.trim());
              } catch {
                return false;
              }
            }),
        );
        expect(hides, `${q} は display を決めているのに、[hidden] で隠れない`).toBe(true);
      }
    } finally {
      document.body.replaceChildren();
    }
  });

  it('一覧（セレクタに sidebar・folder を含む規則）の色は、var(--…) か light-dark() で決める（色をじかに書かない）', () => {
    // 値は最後の組（m[1]）
    const colorProps = /(?:^|;|\s)(?:color|background(?:-color)?|border(?:-[a-z]+)*|outline(?:-color)?|fill|stroke)\s*:([^;]*)/g;
    const raw = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(black|white|gray|grey|red|blue|green|yellow|orange|silver)\b/;
    const problems: string[] = [];
    for (const r of cssRules()) {
      if (!/sidebar|folder/i.test(r.selectors)) continue;
      for (const m of r.body.matchAll(colorProps)) {
        const value = m[1]!.replace(/light-dark\((?:[^()]|\([^()]*\))*\)/g, '');
        if (raw.test(value)) problems.push(`${r.selectors} { ${m[0].trim()} }`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('一覧の規則がある（#sidebar か .sidebar など、一覧の要素に合う規則）', () => {
    const doc = parse();
    document.body.replaceChildren(...[...doc.body.children].map((e) => document.importNode(e, true)));
    try {
      expect(rulesMatching(document.querySelector('#sidebar')!).length).toBeGreaterThan(0);
      expect(rulesMatching(document.querySelector('#sidebar-resizer')!).length).toBeGreaterThan(0);
    } finally {
      document.body.replaceChildren();
    }
  });
});

// ---------------------------------------------------------------- ソースの決まり

describe('ソースの決まり（H1・H3）', () => {
  it('src/core/folder-tree.ts・src/core/sidebar-layout.ts は、Tauri・DOM・localStorage に頼らない', () => {
    for (const f of ['folder-tree.ts', 'sidebar-layout.ts']) {
      const file = path.resolve(repo, 'src', 'core', f);
      expect(existsSync(file), f).toBe(true);
      const src = stripTsComments(readFileSync(file, 'utf8'));
      expect(src, f).not.toMatch(/@tauri-apps|\/platform\//);
      expect(src, f).not.toMatch(/\b(document|window|localStorage|HTMLElement)\b/);
    }
  });

  it('src/ui/folder-list.ts は、文字列から HTML を作らない（innerHTML・outerHTML・insertAdjacentHTML を使わない）', () => {
    const file = path.resolve(repo, 'src', 'ui', 'folder-list.ts');
    expect(existsSync(file)).toBe(true);
    const src = stripTsComments(readFileSync(file, 'utf8'));
    expect(src).not.toMatch(/\b(innerHTML|outerHTML|insertAdjacentHTML)\b/);
    expect(src).not.toMatch(/@tauri-apps/);
  });

  it('main.ts は tauriFolders を src/platform/tauri-folders.ts から使う', () => {
    const src = stripTsComments(read('src', 'main.ts'));
    expect(src).toMatch(/import\s*\{[^}]*\btauriFolders\b[^}]*\}\s*from\s*['"]\.\/platform\/tauri-folders['"]/);
  });

  it('main.ts は tauri-launch・tauri-window からは今までの関数だけを使う（§2「今あるテストを壊さない」）', () => {
    const src = stripTsComments(read('src', 'main.ts'));
    // tests/app-version.test.ts は、この 2 つのファイルを onOpenFiles・createTauriWindow だけの偽物に差し替える
    const named = (file: string): string[] =>
      [...src.matchAll(new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*['"]\\./platform/${file}['"]`, 'g'))].flatMap((m) =>
        m[1]!
          .split(',')
          .map((s) => s.trim().replace(/^type\s+/, ''))
          .filter((s) => s !== ''),
      );
    expect(named('tauri-launch')).toEqual(['onOpenFiles']);
    expect(named('tauri-window')).toEqual(['createTauriWindow']);
  });
});
