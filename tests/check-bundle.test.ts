// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 指示書 §6 T07「scripts/check-bundle.mjs」の受け入れ条件を確かめる。
// 見本の dist/ はテストが一時フォルダに作る。CodeMirror と mermaid の見本は、node_modules にある本物のコードから作る
// （検査が何を目印にしていてもよいように）。設計メモ T07「仕様の解釈」「テスト一覧」。

const repo = process.cwd();
const script = path.join(repo, 'scripts', 'check-bundle.mjs');
const LIMIT = 307_200; // 300 KB（§6 T07）

type CheckBundle = (dist: string) => { total: number; problems: string[] };
let checkBundle: CheckBundle;
let work = '';
let count = 0;

beforeAll(async () => {
  work = mkdtempSync(path.join(os.tmpdir(), 'markmaid-t07-bundle-'));
  // §6 T07 の注意: .mjs は静的に import せず、この形で読む
  const mod = (await import(pathToFileURL(script).href)) as { checkBundle?: unknown };
  expect(typeof mod.checkBundle, 'checkBundle が export されていない').toBe('function');
  checkBundle = mod.checkBundle as CheckBundle;
});

afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

// ---------------------------------------------------------------- 見本を作る道具

/** 見本の dist/ を作る。files のキーは dist/ からの相対パス */
const makeDist = (html: string | null, files: Record<string, string> = {}): string => {
  const dist = path.join(work, `dist-${++count}`);
  mkdirSync(path.join(dist, 'assets'), { recursive: true });
  if (html !== null) writeFileSync(path.join(dist, 'index.html'), html);
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dist, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return dist;
};

/** Vite が作る index.html の形（script の src は /assets/…） */
const page = (...head: string[]): string =>
  [
    '<!doctype html>',
    '<html lang="ja">',
    '  <head>',
    '    <meta charset="UTF-8" />',
    '    <title>Markmaid</title>',
    ...head.map((h) => `    ${h}`),
    '    <link rel="stylesheet" crossorigin href="/assets/index-s.css">',
    '  </head>',
    '  <body><main id="preview"></main></body>',
    '</html>',
  ].join('\n');
const scriptTag =(src: string): string => `<script type="module" crossorigin src="${src}"></script>`;
const preload = (href: string): string => `<link rel="modulepreload" crossorigin href="${href}">`;

/** 本物のライブラリのコードから、import と export … from の文を除いたもの（ビルドの後の 1 つのファイルに近い形） */
const stripModuleSyntax = (s: string): string => s.replace(/(?:import|export)\s*(?:[^"';]*?from\s*)?["'][^"']+["'];?/g, '');

let codemirrorCache = '';
/** CodeMirror の本物のコード（codemirror と @codemirror/* の dist/index.js をつないだもの） */
const codemirrorText = (): string => {
  if (codemirrorCache) return codemirrorCache;
  const nm = path.join(repo, 'node_modules');
  const dirs = [
    path.join(nm, 'codemirror'),
    ...readdirSync(path.join(nm, '@codemirror')).map((d) => path.join(nm, '@codemirror', d)),
  ];
  const files = dirs.map((d) => path.join(d, 'dist', 'index.js')).filter((f) => existsSync(f));
  expect(files.length, 'node_modules に CodeMirror が無い').toBeGreaterThan(1);
  codemirrorCache = files.map((f) => stripModuleSyntax(readFileSync(f, 'utf-8'))).join('\n');
  return codemirrorCache;
};

let mermaidCache = '';
/** mermaid の本物のコード（全部入りの最小化済みのもの） */
const mermaidText = (): string => {
  if (mermaidCache) return mermaidCache;
  const file = path.join(repo, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js');
  expect(existsSync(file), 'node_modules に mermaid が無い').toBe(true);
  mermaidCache = stripModuleSyntax(readFileSync(file, 'utf-8'));
  return mermaidCache;
};

/**
 * 今のアプリの入口に近い、小さな JS。mermaid という語や図のクラス名を含み、
 * CodeMirror と mermaid は import() と Vite の先読みの一覧（__vite__mapDeps）からだけ参照する。
 */
const appEntry = [
  'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/mermaid-m.js","assets/editor-e.js","assets/view-v.js"])))=>i.map(i=>d[i]);',
  'import{t as r}from"./preload-p.js";',
  'const e=document.querySelectorAll(`div.mermaid`);',
  'n.className=`mermaid-error`;',
  'let m=(await r(()=>import(`./mermaid-m.js`),__vite__mapDeps([0]))).default;',
  'let c=(await r(()=>import("./editor-e.js"),__vite__mapDeps([1,2]))).createEditor;',
  'console.log(`Markmaid`,e,m,c);',
].join('\n');
const preloadHelper = 'const t=(e,n)=>e();export{t};';

const bytes = (s: string): number => Buffer.byteLength(s, 'utf-8');
/** ちょうど n バイトの JS（行のコメント） */
const pad = (n: number): string => `//${'a'.repeat(n - 2)}`;

const mentions = (problems: string[], name: RegExp): boolean => problems.some((p) => name.test(p));

// ---------------------------------------------------------------- うまくいく場合

describe('checkBundle: 起動時の JS に重い部品が無く、300 KB 以下なら合格（§6 T07）', () => {
  it('import() でだけ読むファイルに CodeMirror と mermaid が入っていても、problems は空', () => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': appEntry,
      'assets/preload-p.js': preloadHelper,
      'assets/mermaid-m.js': mermaidText(),
      // import() の先から、さらに静的に import されるファイルも起動時ではない
      'assets/editor-e.js': 'import{EditorView as V}from"./view-v.js";export const createEditor=()=>V;',
      'assets/view-v.js': codemirrorText(),
    });
    expect(checkBundle(dist).problems).toEqual([]);
  });

  it('total は、起動時の JS（index.html の script と、その静的な import）のバイト数の合計。import() の先と CSS は数えない', () => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': appEntry,
      'assets/preload-p.js': preloadHelper,
      'assets/mermaid-m.js': mermaidText(),
      'assets/editor-e.js': 'export const createEditor=()=>1;',
      'assets/view-v.js': codemirrorText(),
      'assets/index-s.css': `.x{color:red}${' '.repeat(5000)}`,
    });
    expect(checkBundle(dist).total).toBe(bytes(appEntry) + bytes(preloadHelper));
  });

  it('起動時の JS が 1 つだけのとき、total はそのファイルのバイト数', () => {
    const entry = 'console.log("Markmaid");';
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), { 'assets/index-a.js': entry });
    expect(checkBundle(dist)).toEqual({ total: bytes(entry), problems: [] });
  });

  it('同じファイルを 2 か所から静的に import しても、1 回だけ数える', () => {
    const files = {
      'assets/index-a.js': 'import"./b.js";import{c}from"./c.js";console.log(c);',
      'assets/b.js': 'import{c}from"./c.js";console.log("b",c);',
      'assets/c.js': 'export const c=1;',
    };
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), files);
    const sum = Object.values(files).reduce((s, t) => s + bytes(t), 0);
    expect(checkBundle(dist)).toEqual({ total: sum, problems: [] });
  });

  it('import() の先のファイルがどれだけ大きくても、大きさの問題にしない', () => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': 'const m=import(`./big.js`);',
      'assets/big.js': pad(1_000_000),
    });
    expect(checkBundle(dist).problems).toEqual([]);
  });

  it.each([
    ['import(`./b.js`)', 'const x=import(`./b.js`);'],
    ['import("./b.js")', 'const x=import("./b.js");'],
    ["import ( './b.js' )", "const x = import ( './b.js' );"],
    ['Vite の先読みの一覧の文字列', 'const d=["assets/b.js"];const p=r(()=>import(`./b.js`),d);'],
  ])('%s でだけ読むファイルの mermaid は問題にしない', (_name, entry) => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': entry,
      'assets/b.js': mermaidText(),
    });
    expect(checkBundle(dist).problems).toEqual([]);
  });
});

// ---------------------------------------------------------------- 重い部品

describe('checkBundle: 起動時の JS に CodeMirror か mermaid が入っていれば problems に出る（§6 T07）', () => {
  it('入口のファイルに CodeMirror が入っている', () => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': `${appEntry}\n${codemirrorText()}`,
      'assets/preload-p.js': preloadHelper,
    });
    const { problems } = checkBundle(dist);
    expect(mentions(problems, /codemirror/i), problems.join('\n')).toBe(true);
    expect(mentions(problems, /mermaid/i), problems.join('\n')).toBe(false);
  });

  it('入口のファイルに mermaid が入っている', () => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': `${appEntry}\n${mermaidText()}`,
      'assets/preload-p.js': preloadHelper,
    });
    const { problems } = checkBundle(dist);
    expect(mentions(problems, /mermaid/i), problems.join('\n')).toBe(true);
    expect(mentions(problems, /codemirror/i), problems.join('\n')).toBe(false);
  });

  it('入口から 2 段の静的な import の先にある CodeMirror と mermaid を、両方とも見つける', () => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': 'import"./b.js";',
      'assets/b.js': 'import{x}from"./c.js";import{y}from"./d.js";console.log(x,y);',
      'assets/c.js': codemirrorText(),
      'assets/d.js': mermaidText(),
    });
    const { problems } = checkBundle(dist);
    expect(mentions(problems, /codemirror/i), problems.join('\n')).toBe(true);
    expect(mentions(problems, /mermaid/i), problems.join('\n')).toBe(true);
  });

  it.each([
    ['import"./b.js"', 'import"./b.js";'],
    ['import{x as y}from"./b.js"', 'import{x as y}from"./b.js";console.log(y);'],
    ["import * as m from './b.js'", "import * as m from './b.js';\nconsole.log(m);"],
    ['import d,{x}from"./b.js"', 'import d,{x}from"./b.js";console.log(d,x);'],
    ['複数行の import { … } from', 'import {\n  x,\n  y as z,\n} from "./b.js";\nconsole.log(x, z);'],
    ['export{x}from"./b.js"', 'export{x}from"./b.js";'],
    ['export*from"./b.js"', 'export*from"./b.js";'],
    ['../ を含むパス', 'import"../assets/b.js";'],
  ])('静的な import の形 %s の先の mermaid を見つける', (_name, entry) => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': entry,
      'assets/b.js': mermaidText(),
    });
    expect(mentions(checkBundle(dist).problems, /mermaid/i)).toBe(true);
  });

  it('index.html の modulepreload で読むファイルも起動時の JS として調べる', () => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js'), preload('/assets/vendor-v.js')), {
      'assets/index-a.js': 'console.log(1);',
      'assets/vendor-v.js': codemirrorText(),
    });
    expect(mentions(checkBundle(dist).problems, /codemirror/i)).toBe(true);
  });

  it('index.html に script が 2 つあれば、2 つ目の先も調べる', () => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js'), scriptTag('/assets/second-b.js')), {
      'assets/index-a.js': 'console.log(1);',
      'assets/second-b.js': mermaidText(),
    });
    expect(mentions(checkBundle(dist).problems, /mermaid/i)).toBe(true);
  });
});

// ---------------------------------------------------------------- 大きさ（境界）

describe('checkBundle: 起動時の JS の合計が 307,200 バイトを超えれば problems に出る（§6 T07）', () => {
  // 期待値の式は設計メモ T07「テスト一覧」の「大きさの境界」
  const one = (n: number) => makeDist(page(scriptTag('/assets/index-a.js')), { 'assets/index-a.js': pad(n) });
  const two = (a: number, b: number) =>
    makeDist(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': `import"./b.js";${pad(a - 15)}`, // 'import"./b.js";' は 15 バイト
      'assets/b.js': pad(b),
    });

  it('1 つのファイルで 307,200 バイトちょうどなら合格', () => {
    expect(checkBundle(one(LIMIT))).toEqual({ total: LIMIT, problems: [] });
  });

  it('1 つのファイルで 307,201 バイトなら problems に出る。重い部品の問題とは言わない', () => {
    const r = checkBundle(one(LIMIT + 1));
    expect(r.total).toBe(LIMIT + 1);
    expect(r.problems.length).toBeGreaterThan(0);
    expect(mentions(r.problems, /codemirror|mermaid/i), r.problems.join('\n')).toBe(false);
  });

  it('2 つのファイルの合計が 307,200 バイトちょうどなら合格', () => {
    expect(checkBundle(two(200_000, LIMIT - 200_000))).toEqual({ total: LIMIT, problems: [] });
  });

  it('2 つのファイルの合計が 307,201 バイトなら、1 つずつは小さくても problems に出る', () => {
    const r = checkBundle(two(200_000, LIMIT + 1 - 200_000));
    expect(r.total).toBe(LIMIT + 1);
    expect(r.problems.length).toBeGreaterThan(0);
  });

  it('文字の数ではなくバイト数で数える（「あ」は UTF-8 で 3 バイト）', () => {
    // 102,400 文字 × 3 = 307,200 バイト（合格）。102,401 文字 × 3 = 307,203 バイト（文字の数は上限より小さいが、超える）
    const ok = makeDist(page(scriptTag('/assets/index-a.js')), { 'assets/index-a.js': 'あ'.repeat(102_400) });
    const over = makeDist(page(scriptTag('/assets/index-a.js')), { 'assets/index-a.js': 'あ'.repeat(102_401) });
    expect(checkBundle(ok)).toEqual({ total: LIMIT, problems: [] });
    const r = checkBundle(over);
    expect(r.total).toBe(LIMIT + 3);
    expect(r.problems.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- 調べられないとき

describe('checkBundle: 調べられないときは合格にしない（設計メモ T07「仕様の解釈」）', () => {
  /** problems が出るか、例外を投げれば「合格にしない」 */
  const notPassed = (dist: string): boolean => {
    try {
      return checkBundle(dist).problems.length > 0;
    } catch {
      return true;
    }
  };

  it('index.html が無い', () => {
    expect(notPassed(makeDist(null, { 'assets/index-a.js': 'console.log(1);' }))).toBe(true);
  });

  it('index.html に起動時の JS が 1 つも無い', () => {
    expect(notPassed(makeDist(page(), { 'assets/index-a.js': 'console.log(1);' }))).toBe(true);
  });

  it('index.html の script が指すファイルが無い', () => {
    expect(notPassed(makeDist(page(scriptTag('/assets/index-a.js')), {}))).toBe(true);
  });

  it('静的に import するファイルが無い', () => {
    expect(notPassed(makeDist(page(scriptTag('/assets/index-a.js')), { 'assets/index-a.js': 'import"./gone.js";' }))).toBe(
      true,
    );
  });
});

// ---------------------------------------------------------------- コマンドとして

describe('node scripts/check-bundle.mjs <dist>: だめなら終了コード 1（§6 T07）', () => {
  const run = (dist: string) => spawnSync(process.execPath, [script, dist], { cwd: repo, encoding: 'utf-8' });

  it('合格する dist なら終了コード 0', () => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': appEntry,
      'assets/preload-p.js': preloadHelper,
      'assets/mermaid-m.js': mermaidText(),
    });
    const r = run(dist);
    expect(r.status, r.stderr).toBe(0);
  });

  it('起動時の JS に mermaid が入っていれば終了コード 1', () => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': 'import"./b.js";',
      'assets/b.js': mermaidText(),
    });
    expect(run(dist).status).toBe(1);
  });

  it('起動時の JS に CodeMirror が入っていれば終了コード 1', () => {
    const dist = makeDist(page(scriptTag('/assets/index-a.js')), { 'assets/index-a.js': codemirrorText() });
    expect(run(dist).status).toBe(1);
  });

  it('307,201 バイトなら終了コード 1、307,200 バイトなら 0', () => {
    const ok = makeDist(page(scriptTag('/assets/index-a.js')), { 'assets/index-a.js': pad(LIMIT) });
    const over = makeDist(page(scriptTag('/assets/index-a.js')), { 'assets/index-a.js': pad(LIMIT + 1) });
    expect(run(ok).status).toBe(0);
    expect(run(over).status).toBe(1);
  });

  it('index.html が無ければ終了コード 1', () => {
    expect(run(makeDist(null)).status).toBe(1);
  });

  // npm run build の最後と同じく、引数なしで実行したときは、今いるフォルダの dist/ を調べる（テストレビューの指摘 2）
  /** 一時フォルダの下に「プロジェクトのフォルダ/dist/」を作り、そのプロジェクトのフォルダを返す */
  const makeProject = (html: string | null, files: Record<string, string> = {}): string => {
    const project = path.join(work, `project-${++count}`);
    mkdirSync(project, { recursive: true });
    renameSync(makeDist(html, files), path.join(project, 'dist'));
    return project;
  };
  const runHere = (cwd: string) => spawnSync(process.execPath, [script], { cwd, encoding: 'utf-8' });

  it('引数なしで、今いるフォルダの dist/ が合格なら終了コード 0', () => {
    const project = makeProject(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': appEntry,
      'assets/preload-p.js': preloadHelper,
      'assets/mermaid-m.js': mermaidText(),
    });
    const r = runHere(project);
    expect(r.status, r.stderr).toBe(0);
  });

  it('引数なしで、今いるフォルダの dist/ の起動時の JS に mermaid があれば終了コード 1', () => {
    const project = makeProject(page(scriptTag('/assets/index-a.js')), {
      'assets/index-a.js': 'import"./b.js";',
      'assets/b.js': mermaidText(),
    });
    expect(runHere(project).status).toBe(1);
  });

  it('引数なしで、今いるフォルダの dist/ が 307,201 バイトなら終了コード 1', () => {
    const project = makeProject(page(scriptTag('/assets/index-a.js')), { 'assets/index-a.js': pad(LIMIT + 1) });
    expect(runHere(project).status).toBe(1);
  });

  it('引数なしで、今いるフォルダに dist/ が無ければ終了コード 1', () => {
    const empty = path.join(work, `project-${++count}`);
    mkdirSync(empty, { recursive: true });
    expect(runHere(empty).status).toBe(1);
  });

  it('ほかのプログラムから import しただけでは、コマンドとしての処理（検査と終了コード）が動かない', () => {
    // 総合チェックと同じく `node -e` から import する。process.argv[1] がこのスクリプトのパス、argv[2] が不合格の dist になる
    const bad = makeDist(page(scriptTag('/assets/index-a.js')), { 'assets/index-a.js': pad(LIMIT + 1) });
    const code = [
      "const { pathToFileURL } = await import('node:url');",
      'const m = await import(pathToFileURL(process.argv[1]).href);',
      'console.log(JSON.stringify(m.checkBundle(process.argv[2])));',
    ].join('\n');
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, script, bad], { cwd: repo, encoding: 'utf-8' });
    expect(r.status, r.stderr).toBe(0);
    const last = r.stdout.trim().split('\n').pop() ?? '';
    const result = JSON.parse(last) as { total: number; problems: string[] };
    expect(result.total).toBe(LIMIT + 1);
    expect(result.problems.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- 今のビルド

describe('今のビルド（dist/）で合格する（§6 T07「うまくいく場合」）', () => {
  // dist/ は npm run build で作られる。CI では npm test が先に動くので、無ければ飛ばす（npm run build の最後の検査で確かめる）
  const dist = path.join(repo, 'dist');
  it.skipIf(!existsSync(path.join(dist, 'index.html')))('dist/ の起動時の JS に CodeMirror と mermaid が無く、300 KB 以下', () => {
    const r = checkBundle(dist);
    expect(r.problems).toEqual([]);
    expect(r.total).toBeGreaterThan(0);
    expect(r.total).toBeLessThanOrEqual(LIMIT);
  });
});
