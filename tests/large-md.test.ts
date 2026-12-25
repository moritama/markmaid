// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lexer } from 'marked';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 指示書 §6 T07「scripts/make-large-md.mjs: 約 1 MB の Markdown（見出し・段落・表・コード）を、指定した場所に作る」。
// 「約 1 MB」は 900,000 バイトより大きく 1,300,000 バイトより小さい、と解釈した（設計メモ T07「仕様の解釈」）。

const repo = process.cwd();
const script = path.join(repo, 'scripts', 'make-large-md.mjs');

let work = '';
beforeAll(() => {
  work = mkdtempSync(path.join(os.tmpdir(), 'markmaid-t07-large-'));
});
afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf-8', timeout: 60_000 });

describe('node scripts/make-large-md.mjs <ファイル>（§6 T07）', () => {
  let file = '';
  let text = '';

  beforeAll(() => {
    // 空白と日本語を含むフォルダの名前でも、指定した場所に作る
    const dir = path.join(work, 'フォルダ a');
    mkdirSync(dir, { recursive: true });
    file = path.join(dir, 'large.md');
    const r = run(file);
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(file), '指定した場所にファイルが無い').toBe(true);
    text = readFileSync(file, 'utf-8');
  }, 60_000);

  it('約 1 MB（900,000 バイトより大きく、1,300,000 バイトより小さい）', () => {
    const size = statSync(file).size;
    expect(size).toBeGreaterThan(900_000);
    expect(size).toBeLessThan(1_300_000);
  });

  it('UTF-8 として正しい（Markmaid で開ける）', () => {
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file))).not.toThrow();
  });

  it('見出し・段落・表・コードのブロックが入っている（marked で読んだ結果）', () => {
    const types = new Set(lexer(text).map((t) => t.type));
    for (const t of ['heading', 'paragraph', 'table', 'code']) expect(types.has(t), `${t} が無い`).toBe(true);
  }, 30_000);
});

describe('node scripts/make-large-md.mjs（場所を指定しない）', () => {
  it('終了コードが 0 でない（作る場所が分からないので作らない）', () => {
    const r = run();
    expect(r.status).not.toBe(0);
  });
});
