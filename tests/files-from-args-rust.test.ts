// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 指示書 §6 T06 の Rust 側 files_from_args（src-tauri/src/paths.rs）を確かめる。
// tests/paths-rust.test.ts と同じく、paths.rs を標準ライブラリだけで単独にコンパイルして試す。
// rustc が無い環境と Windows（ほかの Rust のテストと同じ。Windows の実際の動きは目視）では飛ばす。
//
// 試すプログラムは、1 つ目の引数を cwd、2 つ目からを「起動の引数」（その 1 つ目がアプリ自身）として
// files_from_args に渡し、結果を 1 行に 1 つ「+パス」で出して、最後に「.」の行を出す。
// プログラム自身は cwd とは別のフォルダ（elsewhere）で動かす（「cwd から見る」を、今のフォルダと分けて確かめるため）。

const repo = process.cwd();
const rustcFound = spawnSync('rustc', ['--version'], { encoding: 'utf8' }).status === 0;
const canRun = rustcFound && process.platform !== 'win32';

let work = '';
let bin = '';
/** 試す場所（実際のパス。macOS の /var → /private/var のような symlink もたどった後） */
let box = '';
/** files_from_args に渡す cwd */
let cwd = '';
/** プログラムを動かす、今のフォルダ（cwd とは別） */
let elsewhere = '';

/** files_from_args(args, cwd) の結果 */
const run = (args: string[], at: string = cwd): string[] => {
  const r = spawnSync(bin, [at, ...args], { encoding: 'utf8', cwd: elsewhere });
  if (r.status !== 0) throw new Error(`実行できません: ${r.stderr}`);
  const lines = r.stdout.split('\n');
  const end = lines.indexOf('.');
  if (end < 0) throw new Error(`出力の終わりが無い: ${r.stdout}`);
  return lines.slice(0, end).map((l) => {
    if (!l.startsWith('+')) throw new Error(`出力の形が違う: ${l}`);
    return l.slice(1);
  });
};
/** 結果を、. と .. を除いた形にそろえる（実在の確かめは files_from_args の役目。ここでは場所だけを見る） */
const norm = (list: string[]): string[] => list.map((p) => path.resolve(p));
const inCwd = (...p: string[]): string => path.join(cwd, ...p);
/** 1 つ目（アプリ自身）の引数。実在しない */
const APP = '/Applications/Markmaid.app/Contents/MacOS/markmaid';

describe.skipIf(!canRun)('files_from_args（src-tauri/src/paths.rs）', () => {
  beforeAll(() => {
    work = mkdtempSync(path.join(os.tmpdir(), 'markmaid-args-'));
    box = path.join(realpathSync(work), 'box');
    cwd = path.join(box, 'root');
    elsewhere = path.join(box, 'elsewhere');
    for (const d of ['root/sub', 'root/dir.md', 'root/dir.txt', 'elsewhere']) mkdirSync(path.join(box, d), { recursive: true });
    for (const f of [
      'root/a.md',
      'root/b c.txt',
      'root/日本語.md',
      'root/d.MARKDOWN',
      'root/E.MD',
      'root/sub/c.md',
      'root/x.png',
      'root/y.jpg',
      'root/README',
      'root/page.html',
      'up.md',
      // 今のフォルダ（elsewhere）にだけある・両方にある
      'elsewhere/only.md',
      'elsewhere/a.md',
    ]) {
      writeFileSync(path.join(box, f), 'x');
    }

    const main = path.join(work, 'main.rs');
    bin = path.join(work, 'files-from-args');
    writeFileSync(
      main,
      [
        `#[path = ${JSON.stringify(path.join(repo, 'src-tauri', 'src', 'paths.rs'))}]`,
        '#[allow(dead_code)]',
        'mod paths;',
        'fn main() {',
        '    let all: Vec<std::ffi::OsString> = std::env::args_os().skip(1).collect();',
        '    let cwd = std::path::PathBuf::from(&all[0]);',
        '    let args: &[std::ffi::OsString] = &all[1..];',
        '    let found: Vec<std::path::PathBuf> = paths::files_from_args(args, &cwd);',
        '    for p in found {',
        '        println!("+{}", p.display());',
        '    }',
        '    println!(".");',
        '}',
        '',
      ].join('\n'),
    );
    const r = spawnSync('rustc', ['--edition', '2021', '-o', bin, main], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`paths.rs をコンパイルできません（files_from_args がまだ無い・形が違う）:\n${r.stderr}`);
  }, 120_000);

  afterAll(() => {
    if (work !== '') rmSync(work, { recursive: true, force: true });
  });

  // ---------------------------------------------------------------- うまくいく場合
  describe('うまくいく場合', () => {
    it('相対のパスの .md は、cwd から見たパスになる（今のフォルダからではない）', () => {
      const out = run([APP, 'a.md']);
      expect(out).toHaveLength(1);
      expect(path.isAbsolute(out[0]!)).toBe(true);
      expect(norm(out)).toEqual([inCwd('a.md')]);
    });

    it('絶対のパスの .txt（空白の入った名前）は、そのまま渡る', () => {
      expect(run([APP, inCwd('b c.txt')])).toEqual([inCwd('b c.txt')]);
    });

    it('下のフォルダ・上のフォルダ・./ を含む相対のパスも、cwd から見る', () => {
      expect(norm(run([APP, 'sub/c.md', '../up.md', './a.md']))).toEqual([inCwd('sub', 'c.md'), path.join(box, 'up.md'), inCwd('a.md')]);
    });

    it('.markdown と、大文字の拡張子（.MARKDOWN・.MD）、日本語の名前も渡る', () => {
      expect(norm(run([APP, 'd.MARKDOWN', 'E.MD', '日本語.md']))).toEqual([inCwd('d.MARKDOWN'), inCwd('E.MD'), inCwd('日本語.md')]);
    });

    it('2 つ以上なら、引数の順番どおりに渡る（順番を入れ替えても、その順番）', () => {
      const forward = ['b c.txt', 'a.md', 'sub/c.md'];
      expect(norm(run([APP, ...forward]))).toEqual(forward.map((f) => inCwd(f)));
      const backward = [...forward].reverse();
      expect(norm(run([APP, ...backward]))).toEqual(backward.map((f) => inCwd(f)));
    });

    it('相対と絶対が混じっても、順番どおり', () => {
      expect(norm(run([APP, 'a.md', inCwd('b c.txt'), 'sub/c.md']))).toEqual([inCwd('a.md'), inCwd('b c.txt'), inCwd('sub', 'c.md')]);
    });

    it('cwd を変えると、同じ相対のパスでも、その cwd から見る', () => {
      expect(norm(run([APP, 'c.md'], inCwd('sub')))).toEqual([inCwd('sub', 'c.md')]);
      // cwd を elsewhere にすれば、elsewhere の a.md になる
      expect(norm(run([APP, 'a.md', 'only.md'], elsewhere))).toEqual([path.join(elsewhere, 'a.md'), path.join(elsewhere, 'only.md')]);
    });

    it('ファイルが無い起動（アプリ自身だけ・引数が空）では、何も渡さない', () => {
      expect(run([APP])).toEqual([]);
      expect(run([])).toEqual([]);
    });
  });

  // ---------------------------------------------------------------- うまくいかない場合
  describe('うまくいかない場合', () => {
    it('1 つ目の引数（アプリ自身）は、開ける .md が実在しても渡さない', () => {
      expect(run(['a.md'])).toEqual([]);
      expect(norm(run(['a.md', 'b c.txt']))).toEqual([inCwd('b c.txt')]);
      expect(run([inCwd('a.md')])).toEqual([]);
    });

    it.each([
      ['--flag の形', '--flag'],
      ['--flag=値 の形', '--flag=a.md'],
      ['- で始まる短い形', '-x'],
      ['無いファイル', 'none.md'],
      ['無いフォルダの下', 'nodir/a.md'],
      ['絶対のパスの無いファイル', '/nowhere/none.md'],
      ['フォルダ', 'sub'],
      ['.md の付いたフォルダ', 'dir.md'],
      ['.txt の付いたフォルダ', 'dir.txt'],
      ['画像（.png）', 'x.png'],
      ['画像（.jpg）', 'y.jpg'],
      ['拡張子の無いファイル', 'README'],
      ['開けない拡張子（.html）', 'page.html'],
      ['空の文字列', ''],
      ['今のフォルダ（cwd ではない）にだけある .md', 'only.md'],
    ])('%s（%s）は渡さない', (_name, arg) => {
      expect(run([APP, arg])).toEqual([]);
    });

    it('渡さないものが混じっても、残りは順番どおりに渡る', () => {
      const out = run([APP, 'x.png', 'b c.txt', '--flag', 'none.md', 'a.md', 'sub', 'dir.md', 'sub/c.md', '-x', 'README']);
      expect(norm(out)).toEqual([inCwd('b c.txt'), inCwd('a.md'), inCwd('sub', 'c.md')]);
    });
  });
});
