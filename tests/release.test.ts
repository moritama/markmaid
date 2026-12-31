// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// 指示書 §6 T07 の「版を上げる」「npm run build の最後に実行する」と、scripts/ の 2 つのスクリプトが
// コミットされないもの（scripts/dev/ など）に頼らないこと。
// §K3: テストに今回の版の文字列を書かない。版は package.json から読む。

const repo = process.cwd();
const read = (...p: string[]): string => readFileSync(path.resolve(repo, ...p), 'utf-8');

type PackageJson = {
  name: string;
  version: string;
  scripts: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
const pkg = (): PackageJson => JSON.parse(read('package.json')) as PackageJson;

/** 土台（main の c9e3b50）の版。これより新しくなっていること */
const BASE_VERSION = [0, 1, 0];
/** 前に出した版（今回の作業の起点 4875a25 の package.json の版）。これより新しくなっていること */
const PREVIOUS_VERSION = [0, 2, 0];
/** 前の作業の後に出した版（今回の作業の起点 a0a5475 の package.json の版）。これより新しくなっていること（§6 T06） */
const PREVIOUS_RELEASE_V030 = [0, 3, 0];
/** v0.5.0 の作業の起点（main の 8ee82b0）の package.json の版。これより新しくなっていること（v0.5.0 の §6 T06） */
const PREVIOUS_RELEASE_V040 = [0, 4, 0];

const parseVersion = (v: string): number[] => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  expect(m, `版の形が x.y.z でない: ${v}`).not.toBeNull();
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [];
};
const newer = (a: number[], b: number[]): boolean => {
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
};

describe('版（§6 T07「版を上げる」）', () => {
  it('package.json の版は x.y.z の形で、土台の版より新しい', () => {
    expect(newer(parseVersion(pkg().version), BASE_VERSION), pkg().version).toBe(true);
  });

  it('package.json の版は、前に出した版（v0.2.0。docs/dev/v0.2.0 に記録がある）より新しい（§6 T07）', () => {
    // 今回の版の文字列は書かない（§K3）。前の版より新しいことだけを見る。前の版の記録が残っていることも確かめる
    expect(read('docs', 'dev', 'v0.2.0', 'COMPLETION_REPORT.md').length).toBeGreaterThan(0);
    expect(newer(parseVersion(pkg().version), PREVIOUS_VERSION), pkg().version).toBe(true);
  });

  it('package.json の版は、v0.3.0（docs/dev/v0.3.0 に記録がある、前に出した版）より新しい（§6 T06）', () => {
    // 今回の版の文字列は書かない（§K3）。前の版より新しいことだけを見る。5 か所がそろっていることは、下のテストが見る
    expect(read('docs', 'dev', 'v0.3.0', 'COMPLETION_REPORT.md').length).toBeGreaterThan(0);
    expect(newer(parseVersion(pkg().version), PREVIOUS_RELEASE_V030), pkg().version).toBe(true);
  });

  it('package.json の版は、v0.4.0（docs/dev/v0.4.0 に記録がある、前に出した版）より新しい（v0.5.0 の §6 T06）', () => {
    // 今回の版の文字列は書かない（§K3）。5 か所がそろっていることは、下のテストが見る
    expect(read('docs', 'dev', 'v0.4.0', 'COMPLETION_REPORT.md').length).toBeGreaterThan(0);
    expect(newer(parseVersion(pkg().version), PREVIOUS_RELEASE_V040), pkg().version).toBe(true);
  });

  it('newer の確かめ: 同じ版・古い版は新しくない', () => {
    expect(newer([0, 2, 0], [0, 2, 0])).toBe(false);
    expect(newer([0, 1, 9], [0, 2, 0])).toBe(false);
    expect(newer([0, 2, 1], [0, 2, 0])).toBe(true);
    expect(newer([1, 0, 0], [0, 2, 0])).toBe(true);
  });

  it('package-lock.json の版（先頭と packages[""]）が package.json と同じ', () => {
    const lock = JSON.parse(read('package-lock.json')) as { name?: string; version?: string; packages?: Record<string, { name?: string; version?: string }> };
    const v = pkg().version;
    expect(lock.version).toBe(v);
    expect(lock.packages?.['']?.version).toBe(v);
    expect(lock.name).toBe(pkg().name);
  });

  it('package-lock.json の自分の依存の一覧は package.json と同じ（版のほかは変えない）', () => {
    const lock = JSON.parse(read('package-lock.json')) as {
      packages?: Record<string, { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>;
    };
    const root = lock.packages?.[''];
    expect(root?.dependencies).toEqual(pkg().dependencies);
    expect(root?.devDependencies).toEqual(pkg().devDependencies);
  });

  it('src-tauri/Cargo.toml の [package] の版が package.json と同じ', () => {
    const section = read('src-tauri', 'Cargo.toml')
      .split(/^\[/m)
      .find((s) => s.startsWith('package]'));
    expect(section, '[package] が無い').toBeDefined();
    expect(/^version\s*=\s*"([^"]+)"/m.exec(section ?? '')?.[1]).toBe(pkg().version);
  });

  it('src-tauri/Cargo.lock の markmaid の版が package.json と同じ', () => {
    const m = /\[\[package\]\]\r?\nname = "markmaid"\r?\nversion = "([^"]+)"/.exec(read('src-tauri', 'Cargo.lock'));
    expect(m, 'Cargo.lock に markmaid が無い').not.toBeNull();
    expect(m?.[1]).toBe(pkg().version);
  });

  it('tauri.conf.json の版は package.json から読む（今のまま）', () => {
    const conf = JSON.parse(read('src-tauri', 'tauri.conf.json')) as { version?: string };
    expect([pkg().version, '../package.json']).toContain(conf.version);
  });
});

describe('npm run build の最後に軽さの検査を実行する（§6 T07）', () => {
  it('build は 型検査 → vite build → node scripts/check-bundle.mjs の順で、検査が最後', () => {
    const b = pkg().scripts.build ?? '';
    expect(b).toMatch(/^tsc --noEmit && vite build && node scripts\/check-bundle\.mjs\s*$/);
  });

  it('ほかの scripts（dev・test・typecheck・tauri）は変えない', () => {
    const s = pkg().scripts;
    expect(s.dev).toBe('vite');
    expect(s.test).toBe('tsc --noEmit && vitest run');
    expect(s.typecheck).toBe('tsc --noEmit');
    expect(s.tauri).toBe('tauri');
  });

  it('GitHub Actions は今までどおり npm run build を使う（ワークフローは変えない）', () => {
    expect(read('.github', 'workflows', 'build.yml')).toMatch(/run: npm run build\s*$/m);
  });
});

describe('scripts/ の 2 つのスクリプトは、コミットされるものだけに頼る', () => {
  /**
   * 注釈を空白に、文字列・テンプレート・正規表現リテラルの中身を x に置き換える（長さと位置は変えない）。
   * 注釈の説明文や、作る Markdown の中のコード（文字列）にある「import」を、import と数えないため（テストレビューの指摘 1）。
   */
  const mask = (src: string): string => {
    const out = src.split('');
    const fill = (from: number, to: number, ch: string): void => {
      for (let k = from; k < to && k < out.length; k++) if (out[k] !== '\n') out[k] = ch;
    };
    // 直前の意味のある字句: '' = 文の頭、'w' = 語・数、そのほかは記号そのもの
    let prev = '';
    let prevWord = '';
    const regexAfterWord = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await']);
    let i = 0;
    while (i < src.length) {
      const c = src[i] ?? '';
      const n = src[i + 1] ?? '';
      if (c === '/' && n === '/') {
        const e = src.indexOf('\n', i);
        const end = e < 0 ? src.length : e;
        fill(i, end, ' ');
        i = end;
        continue;
      }
      if (c === '/' && n === '*') {
        const e = src.indexOf('*/', i + 2);
        const end = e < 0 ? src.length : e + 2;
        fill(i, end, ' ');
        i = end;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') {
        let j = i + 1;
        while (j < src.length && src[j] !== c) {
          if (src[j] === '\\') j++;
          else if (c !== '`' && src[j] === '\n') break;
          j++;
        }
        fill(i + 1, j, 'x');
        i = j + 1;
        prev = c;
        continue;
      }
      if (c === '/' && (prev === '' || (prev === 'w' ? regexAfterWord.has(prevWord) : !')]'.includes(prev)))) {
        let j = i + 1;
        let inClass = false;
        while (j < src.length && src[j] !== '\n') {
          const d = src[j];
          if (d === '\\') j++;
          else if (d === '[') inClass = true;
          else if (d === ']') inClass = false;
          else if (d === '/' && !inClass) break;
          j++;
        }
        fill(i + 1, j, 'x');
        i = j + 1;
        prev = '/';
        continue;
      }
      if (/\s/.test(c)) {
        i++;
        continue;
      }
      if (/[\w$]/.test(c)) {
        let j = i;
        while (j < src.length && /[\w$]/.test(src[j] ?? '')) j++;
        prevWord = src.slice(i, j);
        prev = 'w';
        i = j;
        continue;
      }
      prev = c;
      i++;
    }
    return out.join('');
  };

  /** 静的な import・export … from、import()、require() の指定子。注釈・文字列・正規表現の中は数えない */
  const specifiers = (src: string): string[] => {
    const masked = mask(src);
    const pick = (re: RegExp): string[] =>
      [...masked.matchAll(re)].map((m) => {
        const end = (m.index ?? 0) + m[0].length - 1; // 閉じる引用符の位置
        return src.slice(end - (m[1] ?? '').length, end);
      });
    return [
      ...pick(/(?<![\w$.])(?:import|export)\s*(?:[^"'`;()]*?\bfrom\s*)?["'](x+)["']/g),
      ...pick(/(?<![\w$.])import\s*\(\s*["'`](x+)["'`]/g),
      ...pick(/(?<![\w$.])require\s*\(\s*["'`](x+)["'`]/g),
    ];
  };

  describe('指定子を集める道具そのものの確かめ', () => {
    it.each([
      ["import fs from 'node:fs';", ['node:fs']],
      ["import'./a.js'", ['./a.js']],
      ['export * from "./b.js";', ['./b.js']],
      ["import {\n  a,\n  b,\n} from '../c.js';", ['../c.js']],
      ["const m = await import('./d.js');", ['./d.js']],
      ['const m = await import(`./e.js`);', ['./e.js']],
      ["const r = require('./f.cjs');", ['./f.cjs']],
      ["const re = /[\"'](?:import|export)/g;\nimport x from './g.js';", ['./g.js']],
      ["const s = 'a//b';\nimport x from './h.js';", ['./h.js']],
      ["const n = 4 / 2; import x from './i.js'; const k = n / 2;", ['./i.js']],
    ])('見つける: %j', (src, want) => {
      expect(specifiers(src)).toEqual(want);
    });

    it.each([
      "// 動的な import(\"./x.js\") はたどらない\nimport fs from 'node:fs';",
      "/* import x from './x.js' */\nimport fs from 'node:fs';",
      "/**\n * import x from './x.js';\n */\nimport fs from 'node:fs';",
      "const s = \"import x from './x.js'\";\nimport fs from 'node:fs';",
      "const code = `\nimport x from './x.js';\nexport * from './y.js';\n`;\nimport fs from 'node:fs';",
      "const re = /import\\s*\\([\"']x/g;\nimport fs from 'node:fs';",
    ])('注釈・文字列・正規表現の中は数えない: %j', (src) => {
      expect(specifiers(src)).toEqual(['node:fs']);
    });
  });

  it.each(['check-bundle.mjs', 'make-large-md.mjs'])('scripts/%s は node: の組み込みと package.json の依存だけを import する', (name) => {
    const src = read('scripts', name);
    const p = pkg();
    const allowed = new Set([...Object.keys(p.dependencies ?? {}), ...Object.keys(p.devDependencies ?? {})]);
    const bad = specifiers(src).filter((s) => {
      if (s.startsWith('node:')) return false;
      if (s.startsWith('.') || s.startsWith('/')) return true; // scripts/dev/ などはコミットされない
      const pkgName = s.startsWith('@') ? s.split('/').slice(0, 2).join('/') : (s.split('/')[0] ?? s);
      return !allowed.has(pkgName);
    });
    expect(bad).toEqual([]);
  });
});
