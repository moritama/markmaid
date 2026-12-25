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
  /** 行の頭の import・export … from と、import() の指定子（文字列の中の「import」は、行の頭でなければ数えない） */
  const specifiers = (src: string): string[] => [
    ...[...src.matchAll(/^\s*(?:import|export)\s*(?:[^"'`;()]*?\bfrom\s*)?["']([^"']+)["']/gm)].map((m) => m[1] ?? ''),
    ...[...src.matchAll(/\bimport\s*\(\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1] ?? ''),
  ];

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
