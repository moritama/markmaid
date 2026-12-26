// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 指示書 §4.1（src-tauri/src/folders.rs の list_folder・resolve_file・MAX_ENTRIES）と、
// §4.2「id は開くたびに 1 増やす。今の id と違えばエラー」を、folders.rs に置く OpenFolder で確かめる（設計メモ T03）。
// tests/paths-rust.test.ts と同じく、paths.rs と folders.rs を標準ライブラリだけで単独にコンパイルして試す。
// rustc が無い環境と Windows（symlink を作るのに権限が要る）では飛ばす。

const repo = process.cwd();
const rustcFound = spawnSync('rustc', ['--version'], { encoding: 'utf8' }).status === 0;
const canRun = rustcFound && process.platform !== 'win32';

let work = '';
let bin = '';
/** 試す場所（実際のパス。macOS の /var → /private/var のような symlink もたどった後） */
let box = '';
/** list_folder・resolve_file に渡す root */
let root = '';
const at = (...p: string[]): string => path.join(box, ...p);
const inRoot = (...p: string[]): string => path.join(root, ...p);

interface Entry {
  name: string;
  relative: string;
  path: string;
  isDir: boolean;
}
type Listing = { ok: true; more: boolean; entries: Entry[] } | { ok: false; error: string };

const runBin = (args: string[]): unknown[] => {
  const r = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`実行できません: ${r.stderr}`);
  return r.stdout
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => JSON.parse(l) as unknown);
};

/** list_folder(base, rel) の結果 */
const list = (rel: string, base: string = root): Listing => runBin(['list', base, rel])[0] as Listing;
const listOk = (rel: string, base: string = root): { more: boolean; entries: Entry[] } => {
  const r = list(rel, base);
  if (!r.ok) throw new Error(`list_folder(${JSON.stringify(rel)}) が失敗した: ${r.error}`);
  return { more: r.more, entries: r.entries };
};
/** 一覧の [relative, is_dir] を、比べやすいように並べたもの */
const shown = (rel: string, base: string = root): [string, boolean][] =>
  listOk(rel, base)
    .entries.map((e): [string, boolean] => [e.relative.normalize('NFC'), e.isDir])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
/** resolve_file(base, rel) の結果。None は null */
const resolve = (rel: string, base: string = root): string | null => (runBin(['resolve', base, rel])[0] as { path: string | null }).path;

/** OpenFolder を 1 つ作り、操作（open:<path>・root:<id>）を順に行った結果 */
type IdStep = { id: number } | { ok: true; path: string } | { ok: false; error: string };
const ids = (ops: string[]): IdStep[] => runBin(['ids', ...ops]) as IdStep[];

/** 試すための main.rs。結果は 1 行に 1 つの JSON で出す */
const HARNESS = (pathsRs: string, foldersRs: string): string => String.raw`#[path = ${JSON.stringify(pathsRs)}]
#[allow(dead_code)]
mod paths;
#[path = ${JSON.stringify(foldersRs)}]
#[allow(dead_code)]
mod folders;
use std::path::{Path, PathBuf};

/// JSON の文字列にする
fn q(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn assert_state<T: Default + Send + Sync>() {}

fn main() {
    // 指示書 §4.1 の形（名前・引数・戻り値）と、設計メモ T03 の folder_name・OpenFolder
    let max: usize = folders::MAX_ENTRIES;
    let list_fn: fn(&Path, &str) -> Result<(Vec<folders::Entry>, bool), String> = folders::list_folder;
    let resolve_fn: fn(&Path, &str) -> Option<PathBuf> = folders::resolve_file;
    let name_fn: fn(&Path) -> String = folders::folder_name;
    assert_state::<folders::OpenFolder>();
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args[0].as_str() {
        "max" => println!("{}", max),
        "name" => {
            for p in &args[1..] {
                println!("{}", q(&name_fn(Path::new(p))));
            }
        }
        "list" => match list_fn(Path::new(&args[1]), &args[2]) {
            Ok((entries, more)) => {
                let items: Vec<String> = entries
                    .iter()
                    .map(|e| {
                        let folders::Entry { name, relative, path, is_dir, .. } = e;
                        let (name, relative, path, is_dir): (&String, &String, &PathBuf, &bool) = (name, relative, path, is_dir);
                        format!(
                            "{{\"name\":{},\"relative\":{},\"path\":{},\"isDir\":{}}}",
                            q(name),
                            q(relative),
                            q(&path.to_string_lossy()),
                            is_dir
                        )
                    })
                    .collect();
                println!("{{\"ok\":true,\"more\":{},\"entries\":[{}]}}", more, items.join(","));
            }
            Err(m) => println!("{{\"ok\":false,\"error\":{}}}", q(&m)),
        },
        "resolve" => match resolve_fn(Path::new(&args[1]), &args[2]) {
            Some(p) => println!("{{\"path\":{}}}", q(&p.to_string_lossy())),
            None => println!("{{\"path\":null}}"),
        },
        "ids" => {
            let state = folders::OpenFolder::default();
            for op in &args[1..] {
                if let Some(p) = op.strip_prefix("open:") {
                    let id: u64 = state.open(PathBuf::from(p));
                    println!("{{\"id\":{}}}", id);
                } else if let Some(n) = op.strip_prefix("root:") {
                    let id: u64 = n.parse().unwrap();
                    let r: Result<PathBuf, String> = state.root(id);
                    match r {
                        Ok(p) => println!("{{\"ok\":true,\"path\":{}}}", q(&p.to_string_lossy())),
                        Err(m) => println!("{{\"ok\":false,\"error\":{}}}", q(&m)),
                    }
                }
            }
        }
        _ => panic!("知らない操作"),
    }
}
`;

describe.skipIf(!canRun)('フォルダの読み取り（src-tauri/src/folders.rs）', () => {
  beforeAll(() => {
    work = mkdtempSync(path.join(os.tmpdir(), 'markmaid-t03-'));
    box = path.join(realpathSync(work), 'box');
    root = at('root');
    mkdirSync(inRoot('sub', 'deep'), { recursive: true });
    for (const d of ['.git/inner', 'node_modules/pkg', 'sub/node_modules/inner', 'sub/.cache/inner', 'folder.md', 'スペース のある フォルダ', 'empty', 'many', 'exact', 'over', 'mixed']) {
      mkdirSync(inRoot(d), { recursive: true });
    }
    for (const f of [
      'a.md',
      'b.MARKDOWN',
      'E.Md',
      'c.txt',
      'd.png',
      'README',
      'x.md.txt',
      '.hidden.md',
      '.md',
      '日本語 1.md',
      'sub/e.md',
      'sub/deep/f.md',
      'sub/node_modules/n.md',
      'sub/.cache/c.md',
      '.git/x.md',
      'node_modules/y.md',
      'スペース のある フォルダ/中 の 文書.md',
    ]) {
      writeFileSync(inRoot(f), 'x');
    }
    mkdirSync(at('outside', 'nested'), { recursive: true });
    writeFileSync(at('out.md'), 'x');
    writeFileSync(at('outside', 'o.md'), 'x');

    // リンク: root の中を指すもの・外を指すもの・先の無いもの・隠したものを指すもの
    symlinkSync(inRoot('a.md'), inRoot('inside.md'));
    symlinkSync(inRoot('sub'), inRoot('subs'));
    symlinkSync(at('out.md'), inRoot('link.md'));
    symlinkSync(at('outside'), inRoot('up'));
    symlinkSync(inRoot('none.md'), inRoot('broken.md'));
    symlinkSync(inRoot('.git'), inRoot('g'));
    symlinkSync(inRoot('.hidden.md'), inRoot('h.md'));
    symlinkSync(inRoot('node_modules'), inRoot('nm'));

    // root 自身がリンクの下・隠したフォルダの下にある場合
    symlinkSync(root, at('rootlink'));
    mkdirSync(at('.dot', 'r'), { recursive: true });
    writeFileSync(at('.dot', 'r', 'z.md'), 'x');

    // 件数の境目（出さないもの（画像・隠したもの・テキスト）は数えない）
    for (let i = 0; i < 2000; i += 1) {
      writeFileSync(inRoot('exact', `${i}.md`), '');
      writeFileSync(inRoot('over', `${i}.md`), '');
      if (i % 10 === 0) {
        writeFileSync(inRoot('exact', `${i}.png`), '');
        writeFileSync(inRoot('exact', `.${i}.md`), '');
        writeFileSync(inRoot('exact', `${i}.txt`), '');
      }
    }
    writeFileSync(inRoot('over', 'last.md'), '');
    // フォルダも数える: 1,999 のファイル ＋ 1 つのフォルダ = 2,000
    for (let i = 0; i < 1999; i += 1) writeFileSync(inRoot('mixed', `${i}.markdown`), '');
    mkdirSync(inRoot('mixed', 'one-folder'));
    writeFileSync(inRoot('many', 'only.md'), '');

    const main = path.join(work, 'main.rs');
    bin = path.join(work, 'folders');
    writeFileSync(
      main,
      HARNESS(path.join(repo, 'src-tauri', 'src', 'paths.rs'), path.join(repo, 'src-tauri', 'src', 'folders.rs')),
    );
    const r = spawnSync('rustc', ['--edition', '2021', '-A', 'warnings', '-o', bin, main], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`folders.rs をコンパイルできません（まだ無い・形が違う・標準ライブラリ以外を使っている）:\n${r.stderr}`);
  }, 180_000);

  afterAll(() => {
    if (work !== '') {
      try {
        chmodSync(inRoot('locked'), 0o755);
      } catch {
        // 作っていなければ何もしない
      }
      rmSync(work, { recursive: true, force: true });
    }
  });

  describe('list_folder: うまくいく場合', () => {
    it('root（""）は、フォルダと .md・.markdown（大文字小文字を区別しない）のファイルを出す。名前が . で始まるもの・node_modules・ほかの拡張子は出さない', () => {
      const now = shown('').filter(([r]) => !['inside.md', 'subs', 'link.md', 'up', 'broken.md', 'g', 'h.md', 'nm'].includes(r));
      expect(now).toEqual([
        ['E.Md', false],
        ['a.md', false],
        ['b.MARKDOWN', false],
        ['empty', true],
        ['exact', true],
        ['folder.md', true],
        ['many', true],
        ['mixed', true],
        ['over', true],
        ['sub', true],
        ['スペース のある フォルダ', true],
        ['日本語 1.md', false],
      ]);
    });

    it('日本語や空白の名前も出し、name は名前だけ、relative は "/" でつなぎ、path は root に relative をつないだもの', () => {
      const top = listOk('').entries;
      const jp = top.find((e) => e.name.normalize('NFC') === '日本語 1.md');
      expect(jp).toMatchObject({ relative: jp?.name, isDir: false });
      expect(jp?.path).toBe(path.join(root, jp?.name ?? ''));
      const inner = listOk('スペース のある フォルダ').entries;
      expect(inner).toHaveLength(1);
      expect(inner[0]!.name.normalize('NFC')).toBe('中 の 文書.md');
      expect(inner[0]!.relative.normalize('NFC')).toBe('スペース のある フォルダ/中 の 文書.md');
      expect(inner[0]!.path).toBe(`${root}/${inner[0]!.relative}`);
      for (const e of [...top, ...inner]) {
        expect(e.relative.split('/').pop()).toBe(e.name);
      }
    });

    it('1 段だけを読む。下の段は relative を "/" でつないで読む', () => {
      expect(shown('sub')).toEqual([
        ['sub/deep', true],
        ['sub/e.md', false],
      ]);
      expect(shown('sub/deep')).toEqual([['sub/deep/f.md', false]]);
      const deep = listOk('sub/deep').entries[0]!;
      expect(deep).toEqual({ name: 'f.md', relative: 'sub/deep/f.md', path: `${root}/sub/deep/f.md`, isDir: false });
    });

    it('件数 0: 空のフォルダは、空の一覧と false', () => {
      expect(listOk('empty')).toEqual({ more: false, entries: [] });
    });

    it('件数 1: 1 つだけのフォルダ', () => {
      expect(listOk('many')).toEqual({
        more: false,
        entries: [{ name: 'only.md', relative: 'many/only.md', path: `${root}/many/only.md`, isDir: false }],
      });
    });

    it('リンクの先が root の中なら出す（ファイルはファイル、フォルダはフォルダとして。名前はリンクの名前）', () => {
      const now = shown('');
      expect(now).toContainEqual(['inside.md', false]);
      expect(now).toContainEqual(['subs', true]);
      const link = listOk('').entries.find((e) => e.name === 'inside.md');
      expect(link?.path).toBe(inRoot('inside.md'));
    });

    it('root の中のフォルダへのリンクの下も読める（relative はリンクの名前でつなぐ）', () => {
      expect(shown('subs')).toEqual([
        ['subs/deep', true],
        ['subs/e.md', false],
      ]);
    });

    it('root 自身がリンクの下にあってもよい。path は渡した root につなぐ', () => {
      const base = at('rootlink');
      const r = listOk('sub', base);
      expect(r.entries.map((e) => [e.relative, e.path]).sort()).toEqual([
        ['sub/deep', `${base}/sub/deep`],
        ['sub/e.md', `${base}/sub/e.md`],
      ]);
      // root の中を指すリンクは、root をリンクで渡しても出る
      expect(shown('', base)).toContainEqual(['inside.md', false]);
    });

    it('root の親がリンクで、root 自身はふつうのフォルダでもよい。path は渡した root につなぐ', () => {
      // rootlink → root なので、rootlink/sub は「親がリンク」のふつうのフォルダ（テストレビューへの対応 2）
      const base = at('rootlink', 'sub');
      expect(listOk('', base).entries.map((e) => [e.relative, e.path, e.isDir]).sort()).toEqual([
        ['deep', `${base}/deep`, true],
        ['e.md', `${base}/e.md`, false],
      ]);
      expect(listOk('deep', base).entries.map((e) => [e.relative, e.path])).toEqual([['deep/f.md', `${base}/deep/f.md`]]);
    });

    it('root 自身が、名前が . で始まるフォルダの下にあってもよい（断るのは relative の中だけ）', () => {
      expect(shown('', at('.dot', 'r'))).toEqual([['z.md', false]]);
    });
  });

  describe('list_folder: うまくいかない場合', () => {
    it.each([
      ['親', '..'],
      ['親を通って root へ', '../root'],
      ['途中から親', 'sub/..'],
      ['途中から 2 つ上', 'sub/../..'],
      ['途中に親を挟む', 'sub/../sub'],
      ['ルート', '/'],
      ['名前が . で始まるフォルダ', '.git'],
      ['node_modules', 'node_modules'],
      ['途中の node_modules', 'sub/node_modules'],
      ['途中の、名前が . で始まるフォルダ', 'sub/.cache'],
      ['無いフォルダ', 'none'],
      ['ファイル', 'a.md'],
      ['外のフォルダへのリンク', 'up'],
      ['.git へのリンク', 'g'],
      ['node_modules へのリンク', 'nm'],
      // 最後の名前はふつうでも、途中に断るものがある場合（テストレビューへの対応 1）
      ['.git の中のフォルダ', '.git/inner'],
      ['node_modules の中のフォルダ', 'node_modules/pkg'],
      ['途中の、名前が . で始まるフォルダの中のフォルダ', 'sub/.cache/inner'],
      ['途中の node_modules の中のフォルダ', 'sub/node_modules/inner'],
      ['外のフォルダへのリンクの下のフォルダ', 'up/nested'],
      ['.git へのリンクの下のフォルダ', 'g/inner'],
      ['node_modules へのリンクの下のフォルダ', 'nm/pkg'],
    ])('%s（%s）は Err', (_name, rel) => {
      const r = list(rel);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.trim()).not.toBe('');
    });

    it('絶対パスは、root の外でも中でも Err（相対の場所だけを受ける）', () => {
      for (const abs of [box, at('outside'), root, inRoot('sub')]) {
        expect(list(abs).ok, abs).toBe(false);
      }
    });

    it('外へのリンク・先の無いリンク・隠したものや node_modules へのリンクは、一覧に出さない', () => {
      const names = shown('').map(([r]) => r);
      for (const x of ['link.md', 'up', 'broken.md', 'g', 'h.md', 'nm']) {
        expect(names, x).not.toContain(x);
      }
    });

    it('読めないフォルダは Err（理由の文がある）', () => {
      // root の利用者は権限を無視して読めるので、確かめられない
      if (typeof process.getuid === 'function' && process.getuid() === 0) return;
      mkdirSync(inRoot('locked'));
      writeFileSync(inRoot('locked', 'l.md'), 'x');
      chmodSync(inRoot('locked'), 0o000);
      try {
        const r = list('locked');
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error.trim()).not.toBe('');
      } finally {
        chmodSync(inRoot('locked'), 0o755);
        rmSync(inRoot('locked'), { recursive: true, force: true });
      }
    });

    it('UTF-8 で表せない名前は出さない（作れるファイルシステムだけで確かめる）', () => {
      const dir = inRoot('bytes');
      mkdirSync(dir);
      writeFileSync(path.join(dir, 'ok.md'), 'x');
      let created = false;
      try {
        writeFileSync(Buffer.concat([Buffer.from(`${dir}/`), Buffer.from([0x66, 0xff, 0x2e, 0x6d, 0x64])]), 'x');
        created = true;
      } catch {
        // macOS の APFS などは、UTF-8 でない名前を作れない
      }
      try {
        const r = listOk('bytes');
        // 作れたときも作れなかったときも、出るのは ok.md だけ（作れなかったときは、この確かめは意味を持たない）
        expect(r.entries.map((e) => e.name), `UTF-8 でない名前を作れた: ${String(created)}`).toEqual(['ok.md']);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('list_folder: 件数の上限（MAX_ENTRIES = 2000）', () => {
    it('MAX_ENTRIES は 2000', () => {
      expect(runBin(['max'])).toEqual([2000]);
    });

    it('出すものがちょうど 2,000 件なら、2,000 件と false（出さないもの 600 件は数えない）', () => {
      // exact: .md 2,000 ＋ .png 200 ＋ 隠した .md 200 ＋ .txt 200 → 出すのは 2,000
      const r = listOk('exact');
      expect(r.entries).toHaveLength(2000);
      expect(r.more).toBe(false);
      expect(r.entries.every((e) => e.name.endsWith('.md') && !e.name.startsWith('.'))).toBe(true);
    });

    it('フォルダも数える: 1,999 のファイル ＋ 1 つのフォルダ = 2,000 件で false', () => {
      const r = listOk('mixed');
      expect(r.entries).toHaveLength(2000);
      expect(r.more).toBe(false);
      expect(r.entries.filter((e) => e.isDir).map((e) => e.name)).toEqual(['one-folder']);
    });

    it('2,001 件なら、2,000 件で止めて true', () => {
      const r = listOk('over');
      expect(r.entries).toHaveLength(2000);
      expect(r.more).toBe(true);
      // 出したものは重ならない
      expect(new Set(r.entries.map((e) => e.relative)).size).toBe(2000);
    });
  });

  describe('resolve_file', () => {
    it('一覧に出してよいファイルで、実際にあるときは、root に relative をつないだパスを返す', () => {
      expect(resolve('a.md')).toBe(inRoot('a.md'));
      expect(resolve('b.MARKDOWN')).toBe(inRoot('b.MARKDOWN'));
      expect(resolve('E.Md')).toBe(inRoot('E.Md'));
      expect(resolve('sub/e.md')).toBe(`${root}/sub/e.md`);
      expect(resolve('sub/deep/f.md')).toBe(`${root}/sub/deep/f.md`);
      expect(resolve('日本語 1.md')).toBe(inRoot('日本語 1.md'));
      expect(resolve('スペース のある フォルダ/中 の 文書.md')).toBe(`${root}/スペース のある フォルダ/中 の 文書.md`);
    });

    it('root の中を指すリンクと、その下は返す', () => {
      expect(resolve('inside.md')).toBe(inRoot('inside.md'));
      expect(resolve('subs/e.md')).toBe(`${root}/subs/e.md`);
    });

    it('root 自身がリンクの下にあっても、渡した root につないで返す', () => {
      expect(resolve('sub/e.md', at('rootlink'))).toBe(`${at('rootlink')}/sub/e.md`);
    });

    it('root の親がリンクで、root 自身はふつうのフォルダでも、渡した root につないで返す', () => {
      const base = at('rootlink', 'sub');
      expect(resolve('e.md', base)).toBe(`${base}/e.md`);
      expect(resolve('deep/f.md', base)).toBe(`${base}/deep/f.md`);
    });

    it.each([
      ['空', ''],
      ['フォルダ', 'sub'],
      ['拡張子の付いたフォルダ', 'folder.md'],
      ['テキスト', 'c.txt'],
      ['画像', 'd.png'],
      ['拡張子の無いファイル', 'README'],
      ['無いファイル', 'none.md'],
      ['親', '../out.md'],
      ['途中から親', 'sub/../a.md'],
      ['途中から 2 つ上', 'sub/../../out.md'],
      ['名前が . で始まるファイル', '.hidden.md'],
      ['.git の中', '.git/x.md'],
      ['node_modules の中', 'node_modules/y.md'],
      ['途中の node_modules の中', 'sub/node_modules/n.md'],
      ['途中の、名前が . で始まるフォルダの中', 'sub/.cache/c.md'],
      ['外のファイルへのリンク', 'link.md'],
      ['外のフォルダへのリンクの下', 'up/o.md'],
      ['先の無いリンク', 'broken.md'],
      ['.git へのリンクの下', 'g/x.md'],
      ['隠したファイルへのリンク', 'h.md'],
      ['node_modules へのリンクの下', 'nm/y.md'],
    ])('%s（%s）は None', (_name, rel) => {
      expect(resolve(rel)).toBeNull();
    });

    it('絶対パスは、root の外でも中でも None', () => {
      expect(resolve(at('out.md'))).toBeNull();
      expect(resolve(inRoot('a.md'))).toBeNull();
    });
  });

  describe('folder_name（choose_folder・restore_folder が返す name）', () => {
    it('フォルダの名前（日本語・空白もそのまま）', () => {
      const [a, b] = runBin(['name', root, inRoot('スペース のある フォルダ')]) as string[];
      expect(a).toBe('root');
      expect(b?.normalize('NFC')).toBe('スペース のある フォルダ');
    });

    it('名前の無いパス（ルート）でも、空でない文字列', () => {
      const [r] = runBin(['name', '/']) as string[];
      expect(typeof r).toBe('string');
      expect(r?.trim()).not.toBe('');
    });
  });

  describe('OpenFolder（§4.2「id は開くたびに 1 増やす。今の id と違えばエラー」）', () => {
    it('まだ開いていなければ、どの id もエラー', () => {
      const r = ids(['root:0', 'root:1', 'root:2']);
      expect(r).toHaveLength(3);
      for (const step of r) expect(step).toMatchObject({ ok: false });
    });

    it('開くと id が返り、その id で root を取り出せる。違う id はエラー', () => {
      const [opened] = ids([`open:${root}`]) as { id: number }[];
      const id = opened!.id;
      const r = ids([`open:${root}`, `root:${id}`, `root:${id + 1}`, ...(id > 0 ? [`root:${id - 1}`] : [])]);
      expect(r[0]).toEqual({ id });
      expect(r[1]).toEqual({ ok: true, path: root });
      expect(r.length).toBeGreaterThanOrEqual(3);
      for (const step of r.slice(2)) expect(step).toMatchObject({ ok: false });
    });

    it('開き直すたびに id は 1 増え、古い id はエラーになる（同じフォルダを開き直しても）', () => {
      const other = inRoot('sub');
      const r = ids([`open:${root}`, `open:${other}`, `open:${other}`]) as { id: number }[];
      const [a, b, c] = r.map((s) => s.id) as [number, number, number];
      expect(b).toBe(a + 1);
      expect(c).toBe(b + 1);
      const after = ids([`open:${root}`, `open:${other}`, `open:${other}`, `root:${a}`, `root:${b}`, `root:${c}`]);
      expect(after.slice(3)).toEqual([
        expect.objectContaining({ ok: false }),
        expect.objectContaining({ ok: false }),
        { ok: true, path: other },
      ]);
    });

    it('エラーには理由の文がある', () => {
      const [step] = ids(['root:1']);
      expect(step).toMatchObject({ ok: false });
      if (step && 'ok' in step && !step.ok) expect(step.error.trim()).not.toBe('');
    });
  });
});
