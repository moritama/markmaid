// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 指示書 §3.2 の Rust 側 file_key（src-tauri/src/paths.rs）を確かめる。
// tests/paths-rust.test.ts と同じく、paths.rs を標準ライブラリだけで単独にコンパイルして試す。
// rustc が無い環境と Windows（symlink を作るのに権限が要る。Windows の canonicalize の形は実機の目視）では飛ばす。

const repo = process.cwd();
const rustcFound = spawnSync('rustc', ['--version'], { encoding: 'utf8' }).status === 0;
const canRun = rustcFound && process.platform !== 'win32';

let work = '';
let bin = '';
/** 試す場所（実際のパス。macOS の /var → /private/var のような symlink もたどった後） */
let box = '';

/** file_key(path) の結果。None は null */
const keys = (paths: string[]): (string | null)[] => {
  const r = spawnSync(bin, paths, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`実行できません: ${r.stderr}`);
  const lines = r.stdout.split('\n').slice(0, paths.length);
  return lines.map((l) => (l === '-' ? null : l.replace(/^\+/, '')));
};
const key = (p: string): string | null => keys([p])[0] ?? null;
const at = (...p: string[]): string => path.join(box, ...p);

describe.skipIf(!canRun)('file_key（src-tauri/src/paths.rs）', () => {
  beforeAll(() => {
    work = mkdtempSync(path.join(os.tmpdir(), 'markmaid-t01-'));
    box = path.join(realpathSync(work), 'box');
    mkdirSync(at('sub'), { recursive: true });
    writeFileSync(at('a.md'), 'same');
    writeFileSync(at('b.md'), 'same');
    writeFileSync(at('sub', 'c.md'), 'c');
    // 同じファイルへのリンク（symlink とハードリンク）、フォルダへのリンク、先の無いリンク
    symlinkSync(at('a.md'), at('link.md'));
    linkSync(at('a.md'), at('hard.md'));
    symlinkSync(at('sub'), at('subs'));
    symlinkSync(at('none.md'), at('broken.md'));

    const main = path.join(work, 'main.rs');
    bin = path.join(work, 'file-key');
    writeFileSync(
      main,
      [
        `#[path = ${JSON.stringify(path.join(repo, 'src-tauri', 'src', 'paths.rs'))}]`,
        '#[allow(dead_code)]',
        'mod paths;',
        'fn main() {',
        '    for p in std::env::args().skip(1) {',
        '        let k: Option<String> = paths::file_key(std::path::Path::new(&p));',
        '        match k {',
        '            Some(k) => println!("+{}", k),',
        '            None => println!("-"),',
        '        }',
        '    }',
        '}',
        '',
      ].join('\n'),
    );
    const r = spawnSync('rustc', ['--edition', '2021', '-o', bin, main], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`paths.rs をコンパイルできません（file_key がまだ無い・形が違う）:\n${r.stderr}`);
  }, 120_000);

  afterAll(() => {
    if (work !== '') rmSync(work, { recursive: true, force: true });
  });

  it('あるファイルには印があり、同じ呼び方なら毎回同じ', () => {
    const [k1, k2] = keys([at('a.md'), at('a.md')]);
    expect(k1).not.toBeNull();
    expect(k1).not.toBe('');
    expect(k2).toBe(k1);
  });

  it('Unix では device:inode（10 進）の形', () => {
    const st = statSync(at('a.md'), { bigint: true });
    expect(key(at('a.md'))).toBe(`${st.dev}:${st.ino}`);
  });

  it('別の書き方（.. を含む・symlink・フォルダの symlink の下・ハードリンク）でも、同じファイルなら同じ印', () => {
    const a = key(at('a.md'));
    expect(keys([at('sub', '..', 'a.md'), at('link.md'), at('hard.md')])).toEqual([a, a, a]);
    expect(key(at('subs', 'c.md'))).toBe(key(at('sub', 'c.md')));
  });

  it('大文字小文字を区別しないディスク（macOS の既定）では、大文字小文字だけ違うパスも同じ印', () => {
    // 区別するディスクでは A.MD が無いので、この確かめは意味を持たない（次のテストの「無いファイル」になる）
    if (!existsSync(at('A.MD'))) return;
    expect(key(at('A.MD'))).toBe(key(at('a.md')));
  });

  it('中身が同じでも、別のファイルなら別の印', () => {
    const [a, b] = keys([at('a.md'), at('b.md')]);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a).not.toBe(b);
  });

  it('書き換えて大きさや時刻が変わっても、同じファイルなら同じ印', () => {
    writeFileSync(at('b.md'), 'before');
    const before = key(at('b.md'));
    writeFileSync(at('b.md'), 'changed and much longer than before');
    expect(key(at('b.md'))).toBe(before);
  });

  it.each([
    ['無いファイル', 'none.md'],
    ['先の無い symlink', 'broken.md'],
    ['無いフォルダの下', 'nodir/a.md'],
  ])('%s（%s）は None', (_name, rel) => {
    expect(key(at(rel))).toBeNull();
  });
});
