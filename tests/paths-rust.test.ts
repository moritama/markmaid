// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 指示書 §5.5 の Rust 側 resolve_image と、§6 T06「フォルダの外を指す symlink は読まない」を確かめる。
// src-tauri/src/paths.rs を、標準ライブラリだけで単独にコンパイルして試す（§5.3「総合チェックが単独でコンパイルして試す」）。
// rustc が無い環境と Windows（symlink を作るのに権限が要る）では飛ばす。

const repo = process.cwd();
const rustcFound = spawnSync('rustc', ['--version'], { encoding: 'utf8' }).status === 0;
const canRun = rustcFound && process.platform !== 'win32';

let work = '';
let bin = '';
/** 試す場所（実際のパス。macOS の /var → /private/var のような symlink もたどった後） */
let sandbox = '';
let doc = '';

/** resolve_image(doc, rel) の結果。None は null */
const resolve = (rels: string[]): (string | null)[] => {
  const r = spawnSync(bin, [doc, ...rels], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`実行できません: ${r.stderr}`);
  const lines = r.stdout.split('\n').slice(0, rels.length);
  return lines.map((l) => (l === '-' ? null : l.replace(/^\+/, '')));
};

describe.skipIf(!canRun)('resolve_image（src-tauri/src/paths.rs）', () => {
  beforeAll(() => {
    work = mkdtempSync(path.join(os.tmpdir(), 'markmaid-t06-'));
    sandbox = path.join(realpathSync(work), 'box');
    mkdirSync(path.join(sandbox, 'doc', 'img'), { recursive: true });
    doc = path.join(sandbox, 'doc', 'a.md');
    for (const f of ['doc/a.md', 'doc/x.png', 'doc/img/y.JPG', 'doc/a b.png', 'doc/画像.png', 'doc/z.html', 'out.png']) {
      writeFileSync(path.join(sandbox, f), 'x');
    }
    mkdirSync(path.join(sandbox, 'doc', 'dir.png'));
    // フォルダの外を指す symlink
    symlinkSync(path.join(sandbox, 'out.png'), path.join(sandbox, 'doc', 'link.png'));
    symlinkSync(sandbox, path.join(sandbox, 'doc', 'up'));
    // フォルダの中を指す symlink
    symlinkSync(path.join(sandbox, 'doc', 'x.png'), path.join(sandbox, 'doc', 'inside.png'));
    symlinkSync(path.join(sandbox, 'doc', 'img'), path.join(sandbox, 'doc', 'imgs'));
    // 先の無い symlink
    symlinkSync(path.join(sandbox, 'doc', 'none.png'), path.join(sandbox, 'doc', 'broken.png'));

    const main = path.join(work, 'main.rs');
    bin = path.join(work, 'resolve');
    writeFileSync(
      main,
      [
        `#[path = ${JSON.stringify(path.join(repo, 'src-tauri', 'src', 'paths.rs'))}]`,
        '#[allow(dead_code)]',
        'mod paths;',
        'fn main() {',
        '    let args: Vec<String> = std::env::args().collect();',
        '    let doc = std::path::Path::new(&args[1]);',
        '    for rel in &args[2..] {',
        '        match paths::resolve_image(doc, rel) {',
        '            Some(p) => println!("+{}", p.display()),',
        '            None => println!("-"),',
        '        }',
        '    }',
        '}',
        '',
      ].join('\n'),
    );
    const r = spawnSync('rustc', ['--edition', '2021', '-o', bin, main], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`paths.rs をコンパイルできません（resolve_image がまだ無い・形が違う）:\n${r.stderr}`);
  }, 120_000);

  afterAll(() => {
    if (work !== '') rmSync(work, { recursive: true, force: true });
  });

  it('文書のフォルダより下の、実在する画像のファイルは、そのパスを返す', () => {
    const [x, y, ab, jp] = resolve(['x.png', 'img/y.JPG', 'a b.png', '画像.png']);
    expect(x && realpathSync(x)).toBe(realpathSync(path.join(sandbox, 'doc', 'x.png')));
    expect(y && realpathSync(y)).toBe(realpathSync(path.join(sandbox, 'doc', 'img', 'y.JPG')));
    expect(ab && realpathSync(ab)).toBe(realpathSync(path.join(sandbox, 'doc', 'a b.png')));
    expect(jp && realpathSync(jp)).toBe(realpathSync(path.join(sandbox, 'doc', '画像.png')));
  });

  it('フォルダの中を指す symlink は読める', () => {
    const [inside, viaDir] = resolve(['inside.png', 'imgs/y.JPG']);
    expect(inside && realpathSync(inside)).toBe(realpathSync(path.join(sandbox, 'doc', 'x.png')));
    expect(viaDir && realpathSync(viaDir)).toBe(realpathSync(path.join(sandbox, 'doc', 'img', 'y.JPG')));
  });

  it.each([
    ['フォルダの外を指す symlink', 'link.png'],
    ['外のフォルダを指す symlink の下', 'up/out.png'],
    ['先の無い symlink', 'broken.png'],
    ['親のフォルダ', '../out.png'],
    ['途中から親へ', 'img/../../out.png'],
    ['画像の拡張子でない', 'z.html'],
    ['無いファイル', 'none.png'],
    ['拡張子の付いたフォルダ', 'dir.png'],
    ['空', ''],
  ])('%s（%s）は None', (_name, rel) => {
    expect(resolve([rel])).toEqual([null]);
  });

  it('絶対パスは、フォルダの外でも中でも None（相対パスだけを受ける）', () => {
    expect(resolve([path.join(sandbox, 'out.png'), path.join(sandbox, 'doc', 'x.png')])).toEqual([null, null]);
  });
});
