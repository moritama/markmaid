import { readFileSync } from 'node:fs';
import { defaultHighlightStyle, ensureSyntaxTree, highlightingFor } from '@codemirror/language';
import { highlightTree, tags as t, type Highlighter, type Tag } from '@lezer/highlight';
import { EditorView } from 'codemirror';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditor } from '../src/ui/editor';
import { stubAppearance } from './helpers/appearance';
import { stripCssComments } from './helpers/css-rules';

// 指示書 §6 T08「暗い表示での、編集画面の文字の色の直し」の受け入れ条件を、本物の CodeMirror（jsdom）で確かめる。
// - 明るい表示: CodeMirror の既定の色（defaultHighlightStyle）と、見た目（色・太字・下線・斜体など）が同じ
// - 暗い表示: 色の付く文字が、背景（--bg）とカーソルの行（--bg に #99eeff33 を重ねた色）の両方で、コントラスト比 4.5 以上
// 色の値の一字一句は見ない。CodeMirror が要素に付けるクラスと、CodeMirror が document に入れた <style> の規則を読み、
// var(--…) と light-dark(…) を src/ui/style.css の :root の値で解いて比べる（jsdom は var() を解かないため）。

// jsdom の Range には getClientRects・getBoundingClientRect が無い（tests/editor-theme.test.ts と同じ補い。判定には使わない）
beforeAll(() => {
  const proto = Range.prototype as unknown as Record<string, unknown>;
  const empty = { x: 0, y: 0, left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
  if (typeof proto['getClientRects'] !== 'function') {
    Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] });
  }
  if (typeof proto['getBoundingClientRect'] !== 'function') {
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => empty });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

// ---- style.css の変数を解く ----

const css = stripCssComments(readFileSync('src/ui/style.css', 'utf8'));

/** :root の規則にある変数（同じ名前が何度もあれば、後のもの） */
const rootVars = (): Map<string, string> => {
  const vars = new Map<string, string>();
  for (const block of css.matchAll(/(?:^|[}\s,]):root\s*\{([^{}]*)\}/g)) {
    for (const d of block[1]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)) vars.set(d[1]!, d[2]!.trim());
  }
  return vars;
};
const VARS = rootVars();

/** 括弧の外のカンマで分ける */
const splitTop = (s: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
};

/** var(--…) と light-dark(明るい, 暗い) を、style.css の :root の値で解いた色の文字列 */
const resolve = (value: string, dark: boolean): string => {
  let v = value.trim().replace(/\s*!important$/, '');
  for (let i = 0; i < 20; i += 1) {
    const ref = /^var\(\s*(--[\w-]+)\s*(?:,(.*))?\)$/s.exec(v);
    const pair = /^light-dark\((.*)\)$/s.exec(v);
    if (ref) {
      const found = VARS.get(ref[1]!);
      if (found === undefined) {
        if (ref[2] === undefined) throw new Error(`style.css の :root に ${ref[1]} がありません`);
        v = ref[2].trim();
      } else v = found;
    } else if (pair) {
      const parts = splitTop(pair[1]!);
      if (parts.length !== 2) throw new Error(`light-dark() の形が読めません: ${v}`);
      v = dark ? parts[1]! : parts[0]!;
    } else return v;
  }
  throw new Error(`変数が循環しています: ${value}`);
};

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

/** #rgb・#rgba・#rrggbb・#rrggbbaa・rgb()・rgba() を読む（a は 0〜1） */
const parseColor = (value: string): Rgba => {
  const v = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v)?.[1];
  if (hex !== undefined) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const n = (i: number): number => parseInt(full.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), full.length === 8 ? n(6) / 255 : 1];
  }
  const fn = /^rgba?\((.*)\)$/.exec(v)?.[1];
  if (fn !== undefined) {
    const parts = fn.split(/[\s,/]+/).filter(Boolean);
    const num = (s: string, max: number): number => (s.endsWith('%') ? (parseFloat(s) / 100) * max : parseFloat(s));
    if (parts.length === 3 || parts.length === 4) {
      return [num(parts[0]!, 255), num(parts[1]!, 255), num(parts[2]!, 255), parts[3] === undefined ? 1 : num(parts[3], 1)];
    }
  }
  if (v === 'white') return [255, 255, 255, 1];
  if (v === 'black') return [0, 0, 0, 1];
  if (v === 'red') return [255, 0, 0, 1];
  throw new Error(`読めない色です: ${value}`);
};

/** 透明度のある色を、下の色に重ねた色 */
const over = (top: Rgba, under: Rgb): Rgb => under.map((u, i) => top[i]! * top[3] + u * (1 - top[3])) as Rgb;

/** WCAG 2 の相対輝度 */
const luminance = (c: Rgb): number => {
  const [r, g, b] = c.map((n) => {
    const s = n / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG 2 のコントラスト比 (明るい方 + 0.05) / (暗い方 + 0.05) */
const contrast = (a: Rgb, b: Rgb): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

const BG_DARK: Rgb = over(parseColor(resolve('var(--bg)', true)), [0, 0, 0]);
/** CodeMirror の暗い表示の、カーソルのある行（.cm-activeLine の #99eeff33 を --bg に重ねた色） */
const ROW_DARK: Rgb = over(parseColor('#99eeff33'), BG_DARK);

// ---- CodeMirror の規則を読む ----

interface Rule {
  selectors: string[];
  decls: [string, string][];
}
const parseRules = (text: string): Rule[] =>
  [...stripCssComments(text).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: m[1]!.split(',').map((s) => s.trim()),
    decls: m[2]!
      .split(';')
      .map((d) => d.trim())
      .filter((d) => d.includes(':'))
      .map((d) => {
        const at = d.indexOf(':');
        return [d.slice(0, at).trim().toLowerCase(), d.slice(at + 1).trim()] as [string, string];
      }),
  }));

/** クラス（空白区切り）が付いた文字に当たる宣言。規則の順に後のものが勝つ */
const declsFor = (classes: string | null, rules: Rule[]): Map<string, string> => {
  const names = new Set((classes ?? '').split(/\s+/).filter(Boolean).map((c) => `.${c}`));
  const out = new Map<string, string>();
  for (const r of rules) {
    if (!r.selectors.some((s) => names.has(s))) continue;
    for (const [k, v] of r.decls) out.set(k, v);
  }
  return out;
};

/** 見た目: 色（解いた値。無ければ編集画面の文字の色 --fg）と、色のほかの指定 */
interface Look {
  color: Rgb;
  rest: Record<string, string>;
}
const lookOf = (decls: Map<string, string>, dark: boolean): Look => {
  const bg = dark ? BG_DARK : over(parseColor(resolve('var(--bg)', false)), [255, 255, 255]);
  const color = over(parseColor(resolve(decls.get('color') ?? 'var(--fg)', dark)), bg);
  // 宣言の書き順は見た目に関わらないので、プロパティ名の順に並べてから詰める（比べるときに順番に頼らない）
  const rest: Record<string, string> = {};
  for (const [k, v] of [...decls].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (k === 'color') continue;
    let n = v.replace(/\s*!important$/, '').replace(/\s+/g, ' ').toLowerCase();
    if (k === 'font-weight' && n === '700') n = 'bold';
    rest[k] = n;
  }
  return { color: color.map((n) => Math.round(n)) as Rgb, rest };
};

/** 既定の色（defaultHighlightStyle）の規則 */
const DEFAULT_RULES = parseRules(defaultHighlightStyle.module?.getRules() ?? '');
const defaultClasses = (tags: readonly Tag[]): string | null => defaultHighlightStyle.style(tags);

/** 既定の色が扱うタグ（全部）と、Markdown・HTML の文書で使われるタグ */
const ALL_TAGS: Tag[] = [
  ...new Set<Tag>([
    ...defaultHighlightStyle.specs.flatMap((s) => (Array.isArray(s.tag) ? (s.tag as Tag[]) : [s.tag as Tag])),
    t.processingInstruction,
    t.heading1,
    t.heading2,
    t.heading3,
    t.heading4,
    t.heading5,
    t.heading6,
    t.contentSeparator,
    t.labelName,
    t.url,
    t.monospace,
    t.quote,
    t.list,
    t.character,
    t.content,
    t.tagName,
    t.angleBracket,
    t.attributeName,
    t.attributeValue,
  ]),
];

/** 編集画面を作り、その状態と、document に入った <style> の規則を返す */
const open = (dark: boolean, text = '# a') => {
  const look = stubAppearance(dark);
  const parent = document.createElement('div');
  document.body.append(parent);
  createEditor(parent, text, () => {});
  const dom = parent.querySelector<HTMLElement>('.cm-editor');
  if (dom === null) throw new Error('.cm-editor が無い');
  const view = EditorView.findFromDOM(dom);
  if (view === null) throw new Error('EditorView が見つからない');
  const rules = (): Rule[] => parseRules([...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n'));
  const classes = (tags: readonly Tag[]): string | null => highlightingFor(view.state, tags);
  return { look, view, rules, classes };
};

const describeLook = (l: Look): string => `rgb(${l.color.join(',')}) ${JSON.stringify(l.rest)}`;

describe('既定の色が扱う種類と、Markdown・HTML で使う種類（タグごと）', () => {
  it('既定の色（basicSetup の defaultHighlightStyle）は使われていない', () => {
    const e = open(false);
    const used = ALL_TAGS.flatMap((tag) => {
      const mine = (e.classes([tag]) ?? '').split(/\s+/);
      const theirs = (defaultClasses([tag]) ?? '').split(/\s+/).filter(Boolean);
      return theirs.some((c) => mine.includes(c)) ? [String(tag)] : [];
    });
    expect(used).toEqual([]);
  });

  it('明るい表示では、どのタグも見た目（色・太字・下線・斜体・打ち消し線など）が既定と同じ', () => {
    const e = open(false);
    const rules = e.rules();
    const diff = ALL_TAGS.flatMap((tag) => {
      const want = lookOf(declsFor(defaultClasses([tag]), DEFAULT_RULES), false);
      const got = lookOf(declsFor(e.classes([tag]), rules), false);
      return JSON.stringify(want) === JSON.stringify(got) ? [] : [`${String(tag)}: ${describeLook(got)} ≠ 既定 ${describeLook(want)}`];
    });
    expect(diff).toEqual([]);
  });

  it('暗い表示では、どのタグも背景とカーソルの行の両方でコントラスト比 4.5 以上', () => {
    const e = open(true);
    const rules = e.rules();
    const weak = ALL_TAGS.flatMap((tag) => {
      const { color } = lookOf(declsFor(e.classes([tag]), rules), true);
      const least = Math.min(contrast(color, BG_DARK), contrast(color, ROW_DARK));
      return least >= 4.5 ? [] : [`${String(tag)}: rgb(${color.join(',')}) ${least.toFixed(2)}`];
    });
    expect(weak).toEqual([]);
  });

  it('暗い表示でも、色のほかの指定（見出しの太字と下線、太字、斜体、打ち消し線、リンクの下線）は既定と同じ', () => {
    const e = open(true);
    const rules = e.rules();
    const diff = ALL_TAGS.flatMap((tag) => {
      const want = lookOf(declsFor(defaultClasses([tag]), DEFAULT_RULES), true).rest;
      const got = lookOf(declsFor(e.classes([tag]), rules), true).rest;
      return JSON.stringify(want) === JSON.stringify(got) ? [] : [`${String(tag)}: ${JSON.stringify(got)} ≠ 既定 ${JSON.stringify(want)}`];
    });
    expect(diff).toEqual([]);
    // 具体的な指定も、念のため名前で確かめる
    const rest = (tag: Tag): Record<string, string> => lookOf(declsFor(e.classes([tag]), rules), true).rest;
    expect(rest(t.heading)).toMatchObject({ 'font-weight': 'bold', 'text-decoration': 'underline' });
    expect(rest(t.strong)).toMatchObject({ 'font-weight': 'bold' });
    expect(rest(t.emphasis)).toMatchObject({ 'font-style': 'italic' });
    expect(rest(t.strikethrough)).toMatchObject({ 'text-decoration': 'line-through' });
    expect(rest(t.link)).toMatchObject({ 'text-decoration': 'underline' });
  });

  it('色は var(--…) で style.css の :root の light-dark(明るい色, 暗い色) の変数を使う', () => {
    const e = open(false);
    const rules = e.rules();
    const bad = ALL_TAGS.flatMap((tag) => {
      const color = declsFor(e.classes([tag]), rules).get('color');
      if (color === undefined) return [];
      const ref = /^var\(\s*(--[\w-]+)/.exec(color.trim())?.[1];
      if (ref === undefined) return [`${String(tag)}: ${color}`];
      const def = VARS.get(ref);
      return def !== undefined && /^light-dark\(/.test(def) ? [] : [`${String(tag)}: ${ref} = ${String(def)}`];
    });
    expect(bad).toEqual([]);
  });

  it('外観が変わっても、付くクラスは同じ（色は CSS の変数だけで変わる）', () => {
    const e = open(false);
    const before = ALL_TAGS.map((tag) => e.classes([tag]));
    e.look.set(true);
    expect(e.view.state.facet(EditorView.darkTheme)).toBe(true);
    expect(ALL_TAGS.map((tag) => e.classes([tag]))).toEqual(before);
    e.look.set(false);
    expect(ALL_TAGS.map((tag) => e.classes([tag]))).toEqual(before);
  });
});

// ---- 本当の文書で、文字ごとに確かめる ----

const DOC = [
  '# 見出し',
  '',
  '本文の **太字** と *斜体* と `code` と \\* と &amp;。',
  '',
  '---',
  '',
  '[リンク](https://example.com/a "題") と <https://example.org>',
  '',
  '```md',
  '# 見出しではない',
  '```',
  '',
  '<div class="box" id="a">HTML の中</div>',
  '<!-- コメント -->',
  '',
  '- 項目',
  '> 引用',
  '',
].join('\n');

/** 文字の位置ごとの、付くクラス */
const classesByPos = (e: ReturnType<typeof open>, highlighter: Highlighter): (string | null)[] => {
  const tree = ensureSyntaxTree(e.view.state, e.view.state.doc.length, 10_000);
  if (tree === null) throw new Error('構文木を作れない');
  const out: (string | null)[] = Array.from({ length: e.view.state.doc.length }, () => null);
  highlightTree(tree, highlighter, (from, to, cls) => {
    for (let i = from; i < to; i += 1) out[i] = out[i] === null ? cls : `${out[i]} ${cls}`;
  });
  return out;
};

const mineOf = (e: ReturnType<typeof open>): Highlighter => ({ style: (tags) => e.classes(tags) });

/** 文書の中の、文字列 word の最初の位置（after の後から探す） */
const at = (word: string, after = ''): number => {
  const from = after === '' ? 0 : DOC.indexOf(after) + after.length;
  const i = DOC.indexOf(word, from);
  if (i < 0) throw new Error(`文書に ${word} が無い`);
  return i;
};

describe('Markdown の文書（文字ごと）', () => {
  it('明るい表示では、すべての文字の見た目が既定と同じ', () => {
    const e = open(false, DOC);
    const rules = e.rules();
    const mine = classesByPos(e, mineOf(e));
    const theirs = classesByPos(e, defaultHighlightStyle);
    const diff: string[] = [];
    for (let i = 0; i < DOC.length; i += 1) {
      if (DOC[i] === '\n') continue;
      const want = lookOf(declsFor(theirs[i]!, DEFAULT_RULES), false);
      const got = lookOf(declsFor(mine[i]!, rules), false);
      if (JSON.stringify(want) !== JSON.stringify(got)) diff.push(`${i}「${DOC[i]}」: ${describeLook(got)} ≠ 既定 ${describeLook(want)}`);
    }
    expect(diff).toEqual([]);
  });

  it('暗い表示では、すべての文字が背景とカーソルの行の両方でコントラスト比 4.5 以上', () => {
    const e = open(true, DOC);
    const rules = e.rules();
    const mine = classesByPos(e, mineOf(e));
    const weak: string[] = [];
    for (let i = 0; i < DOC.length; i += 1) {
      if (DOC[i] === '\n') continue;
      const { color } = lookOf(declsFor(mine[i]!, rules), true);
      const least = Math.min(contrast(color, BG_DARK), contrast(color, ROW_DARK));
      if (least < 4.5) weak.push(`${i}「${DOC[i]}」: rgb(${color.join(',')}) ${least.toFixed(2)}`);
    }
    expect(weak).toEqual([]);
  });

  it.each([
    ['見出しの #', () => at('# 見出し')],
    ['太字の **', () => at('**太字')],
    ['コードの `', () => at('`code')],
    ['水平線 ---', () => at('---')],
    ['リンク先の URL', () => at('https://example.com')],
    ['コードの言語名 md', () => at('md', '```')],
    ['HTML のタグ名 div', () => at('div')],
    ['HTML の属性の値', () => at('"box"')],
    ['HTML のコメント', () => at('<!--')],
  ] as const)('暗い表示で読める: %s（既定では色が付いていたもの）', (_name, pos) => {
    const e = open(true, DOC);
    const rules = e.rules();
    const i = pos();
    // 既定でも色の付く文字であること（文書の作りの確かめ）
    expect(declsFor(classesByPos(e, defaultHighlightStyle)[i]!, DEFAULT_RULES).has('color')).toBe(true);
    const { color } = lookOf(declsFor(classesByPos(e, mineOf(e))[i]!, rules), true);
    expect(contrast(color, BG_DARK)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color, ROW_DARK)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([false, true])('コードのブロックの中の # は見出しではないので、本文と同じ見た目のまま（暗い表示: %s）', (dark) => {
    const e = open(dark, DOC);
    const rules = e.rules();
    const mine = classesByPos(e, mineOf(e));
    const plain = lookOf(new Map(), dark);
    const i = at('# 見出しではない');
    for (let k = i; k < i + '# 見出しではない'.length; k += 1) {
      expect(lookOf(declsFor(mine[k]!, rules), dark)).toEqual(plain);
    }
  });
});
