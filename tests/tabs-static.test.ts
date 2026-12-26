import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { rulesFor, stripCssComments } from './helpers/css-rules';

// T02（指示書 §3.3・§3.5・§3.6、H13）のうち、Tauri を動かさないと試せない部分（macOS のメニュー、
// onCloseTab のつなぎ）と、画面の置き場所・色を、ソースの文字を読んで確かめる（tests/launch-config.test.ts と同じやり方）。
// 動き（Cmd+W でタブだけが閉じる、暗い画面で読める）は目視で確かめる（設計メモ T02「目視確認」）。

// Vitest の実行場所（リポジトリ直下）から数える
const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf8');
/** コメントを除く。文字列（"…"・'…'・`…`）の中の // は残す（"markmaid://close-tab" を壊さない） */
const stripComments = (src: string, quotes: RegExp): string =>
  src.replace(new RegExp(`${quotes.source}|\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*`, 'g'), (m) => (m.startsWith('/') ? '' : m));
const stripRustComments = (src: string): string => stripComments(src, /"(?:\\.|[^"\\])*"/);
const stripTsComments = (src: string): string => stripComments(src, /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/);
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('index.html（§3.3「要素は index.html の #tab-bar」）', () => {
  const doc = (): Document => new DOMParser().parseFromString(read('index.html'), 'text/html');

  it('#tab-bar が 1 つだけあり、初めは hidden。プレビュー・エディタ・検索欄の中には置かない', () => {
    const d = doc();
    const bars = d.querySelectorAll('#tab-bar');
    expect(bars).toHaveLength(1);
    expect(bars[0]!.hasAttribute('hidden')).toBe(true);
    expect(d.querySelector('#preview #tab-bar, #editor #tab-bar, #find-bar #tab-bar')).toBeNull();
    // 中身は createTabBar が作る
    expect(d.querySelector('#tab-bar .tab-label, #tab-bar .tab-close')).toBeNull();
  });

  it('今までの要素は残る', () => {
    const d = doc();
    for (const id of ['open', 'toggle-mode', 'version', 'find-bar', 'editor', 'preview']) {
      expect(d.getElementById(id), id).not.toBeNull();
    }
    expect(d.querySelector('.preview-pane #preview')).not.toBeNull();
    expect(d.querySelector('.toolbar .status')).not.toBeNull();
  });
});

describe('macOS のメニュー（§3.5、src-tauri/src/main.rs の macos_menu）', () => {
  const main = (): string => stripRustComments(read('src-tauri', 'src', 'main.rs'));
  /** fn macos_menu の中身（行頭の } まで） */
  const menuSource = (): string => {
    const src = main();
    const m = /#\[cfg\(target_os\s*=\s*"macos"\)\]\s*fn\s+macos_menu\b/.exec(src);
    expect(m, '#[cfg(target_os = "macos")] の fn macos_menu が無い').not.toBeNull();
    const start = m?.index ?? 0;
    const end = src.indexOf('\n}', start);
    return src.slice(start, end < 0 ? undefined : end + 2);
  };

  it('close_window を使わない（「ファイル」と「ウインドウ」の 2 か所とも外す）', () => {
    expect(main()).not.toMatch(/close_window/);
  });

  it('「ファイル」に、CmdOrCtrl+W の項目（タブを閉じる）を置く', () => {
    const menu = menuSource();
    const file = /Submenu::with_items\(\s*app\s*,\s*"ファイル"\s*,\s*true\s*,\s*&\[([\s\S]*?)\]\s*,?\s*\)/.exec(menu);
    expect(file, '「ファイル」の Submenu::with_items が無い').not.toBeNull();
    const items = file?.[1] ?? '';
    // 項目をその場で作るか、CmdOrCtrl+W で作った変数を入れる
    const named = [...menu.matchAll(/let\s+(\w+)\s*=\s*MenuItem::with_id\(([^;]*?)\)\s*\?\s*;/g)]
      .filter((m) => /"CmdOrCtrl\+W"/.test(m[2]!))
      .map((m) => m[1]!);
    const inline = /MenuItem::with_id\([^;]*"CmdOrCtrl\+W"/.test(items);
    const byName = named.some((n) => new RegExp(`&\\s*${escapeRe(n)}\\b`).test(items));
    expect(inline || byName, '「ファイル」の中に CmdOrCtrl+W の MenuItem が無い').toBe(true);
  });

  it('今までの項目（終了の CmdOrCtrl+Q、編集のメニュー）は残る', () => {
    const menu = menuSource();
    expect(menu).toMatch(/"CmdOrCtrl\+Q"/);
    expect(menu).toMatch(/PredefinedMenuItem::undo/);
    expect(menu).toMatch(/PredefinedMenuItem::minimize/);
  });

  it('押されたら markmaid://close-tab を送る（emit）', () => {
    const src = main();
    const consts = [...src.matchAll(/const\s+(\w+)\s*:\s*&(?:'static\s+)?str\s*=\s*"markmaid:\/\/close-tab"\s*;/g)].map((m) => m[1]!);
    const names = ['"markmaid://close-tab"', ...consts].map(escapeRe).join('|');
    expect(src).toMatch(new RegExp(`\\.emit\\(\\s*(?:${names})\\s*,`));
  });
});

describe('画面側の onCloseTab（§3.5「src/platform/tauri-menu.ts の onCloseTab(handler: () => void): Promise<void>」）', () => {
  const file = path.resolve(repo, 'src', 'platform', 'tauri-menu.ts');

  it('onCloseTab を export し、markmaid://close-tab を listen する', () => {
    expect(existsSync(file), 'src/platform/tauri-menu.ts が無い').toBe(true);
    const src = stripTsComments(readFileSync(file, 'utf8'));
    expect(src).toMatch(/export\s+(?:async\s+function\s+onCloseTab|function\s+onCloseTab|const\s+onCloseTab)\b/);
    expect(src).toMatch(/from\s*['"]@tauri-apps\/api\/event['"]/);
    expect(src).toMatch(/\blisten\b/);
    expect(src).toMatch(/['"]markmaid:\/\/close-tab['"]/);
  });

  it('tauri-launch.ts・tauri-window.ts には足さない（§2「今あるテストを壊さない」）', () => {
    for (const f of ['tauri-launch.ts', 'tauri-window.ts']) {
      expect(read('src', 'platform', f)).not.toMatch(/close-tab|onCloseTab/);
    }
  });
});

describe('main.ts のつなぎ（§3.6「main.ts の session を tabs に置き換える」）', () => {
  const main = (): string => stripTsComments(read('src', 'main.ts'));

  it('createTabs・createTabBar・tabKeyFor・onCloseTab を使い、createSession を直に使わない', () => {
    const src = main();
    expect(src).toMatch(/\bcreateTabs\s*\(/);
    expect(src).toMatch(/\bcreateTabBar\s*\(/);
    expect(src).toMatch(/\btabKeyFor\s*\(/);
    expect(src).toMatch(/\bonCloseTab\s*\(/);
    expect(src).toMatch(/from\s*['"]\.\/platform\/tauri-menu['"]/);
    expect(src).not.toMatch(/\bcreateSession\b/);
  });

  it('閉じたタブの履歴とスクロールの位置を捨てる（forgetTab を呼ぶ。id は使い回さないので、動きからは見えない）', () => {
    expect(main()).toMatch(/\.forgetTab\s*\(/);
  });

  it('プレビューをスクロールする要素（.preview-pane）を scroller として渡す', () => {
    const src = main();
    expect(src).toMatch(/['"]\.preview-pane['"]/);
    expect(src).toMatch(/\bscroller\b/);
  });
});

describe('style.css（§3.3、H13「色は style.css の変数を使い、暗い画面でも読めるようにする」）', () => {
  const css = (): string => stripCssComments(read('src', 'ui', 'style.css'));
  const selects = (re: RegExp) => (selectors: string): boolean => selectors.split(',').some((s) => re.test(s.trim()));
  const barRules = (): string => rulesFor(css(), selects(/(^|[\s>+~])(nav|div|header)?[.#]tab-bar$/));

  it('タブの列の規則があり、入りきらないときは横にスクロールする', () => {
    const bar = barRules();
    expect(bar, '#tab-bar（.tab-bar）の規則が無い').not.toBe('');
    expect(bar).toMatch(/overflow(?:-x)?\s*:\s*(?:auto|scroll)/);
  });

  it('タブの列の display を決めるなら、[hidden] で隠れる', () => {
    const bar = barRules();
    if (!/display\s*:\s*(?!none)/.test(bar)) return;
    const hidden = rulesFor(css(), selects(/^\[hidden\]$|(^|[\s>+~])(nav|div|header)?[.#]tab-bar\[hidden\]$/));
    expect(hidden).toMatch(/display\s*:\s*none/);
  });

  it('hint（.tab-hint）は薄い色（変数の色か、透明度）で出す', () => {
    const hint = rulesFor(css(), /\.tab-hint(?![\w-])/);
    expect(hint, '.tab-hint の規則が無い').not.toBe('');
    expect(hint).toMatch(/color\s*:[^;]*var\(--[\w-]+|opacity\s*:/);
  });

  it('タブの部品の色は、色を直に書かず変数（var(--…)）を使う', () => {
    const rules = rulesFor(css(), /[.#]tab-(?:bar|label|close|hint)(?![\w-])/);
    const colorDecls = [...rules.matchAll(/(?:^|;)\s*((?:color|background(?:-color)?|border(?:-[\w-]+)?|outline(?:-color)?)\s*:\s*[^;]+)/g)].map((m) => m[1]!);
    const literal = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab|lch)\(|\b(?:white|black|gr[ae]y|silver|red|blue|green|yellow|orange)\b/i;
    const bad = colorDecls.filter((d) => literal.test(d) && !/var\(--/.test(d));
    expect(bad).toEqual([]);
  });
});
