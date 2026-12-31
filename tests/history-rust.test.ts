// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// T01（指示書 §3.1）の src-tauri/src/history.rs を、tests/paths-rust.test.ts と同じく
// 標準ライブラリだけで単独にコンパイルして試す（設計メモ T01「テスト一覧」）。
// 各ケースは Rust の main の中身（assert!）として書き、1 つの実行ファイルにまとめて、引数でケースを選ぶ。
// rustc が無い環境と Windows（"/a.md" が絶対パスにならない）では飛ばす。

const repo = process.cwd();
const source = path.resolve(repo, 'src-tauri', 'src', 'history.rs');
const rustcFound = spawnSync('rustc', ['--version'], { encoding: 'utf8' }).status === 0;
const canRun = rustcFound && process.platform !== 'win32';

/** ケースの名前と、その中身（Rust）。`dir` は、そのケースだけの空の一時フォルダ（PathBuf） */
const CASES: Record<string, string> = {
  // ── うまくいく場合 ──
  roundtrip_store: String.raw`
    let file = dir.join("config").join("nested").join("history.txt");
    let a = Store::default();
    a.open(file.clone());
    assert_eq!(a.read(), History::default(), "無いファイルなら空で始まる");
    let want = h(
        &["/docs/a & b.md", "/docs/日本語 の 文書.md", "/docs/絵文字 😀.md", "/docs/sp ace/x.markdown"],
        Some("/docs/日本語 の 文書.md"),
        &["/docs/絵文字 😀.md", "/docs/a & b.md"],
        &["/docs/sp ace", "/フォルダ & 😀"],
    );
    let w = want.clone();
    assert!(a.update(move |x| *x = w), "変わったのに false");
    assert_eq!(a.read(), want, "覚えている中身");
    assert!(file.is_file(), "フォルダが無くても作って書く");
    let b = Store::default();
    b.open(file.clone());
    assert_eq!(b.read(), want, "読み直すと同じ");
  `,
  roundtrip_text: String.raw`
    let mut many_tabs: Vec<String> = Vec::new();
    for i in 0..12 { many_tabs.push(format!("/t/{i}.md")); }
    let mut ten: Vec<String> = Vec::new();
    for i in 0..10 { ten.push(format!("/r/{i} & 😀.md")); }
    let cases = vec![
        History::default(),
        h(&["/a.md"], Some("/a.md"), &["/a.md"], &["/d"]),
        h(&["/a.md"], None, &[], &[]),
        h(&[], None, &["/only-file.md"], &[]),
        h(&[], None, &[], &["/only-folder"]),
        h(&["/a.md", "/b.md", "/c.md"], Some("/b.md"), &["/c.md", "/b.md"], &["/d2", "/d1"]),
        h(&["/c.md", "/b.md", "/a.md"], Some("/a.md"), &["/b.md", "/c.md"], &["/d1", "/d2"]),
        History { tabs: many_tabs.clone(), active: Some("/t/11.md".into()), files: ten.clone(), folders: ten.clone() },
    ];
    for c in cases {
        let t = c.to_text();
        assert!(t.starts_with("markmaid-history 1\n"), "1 行目が違う: {t:?}");
        assert_eq!(History::parse(&t), c, "読み直すと違う: {t:?}");
    }
  `,
  text_format: String.raw`
    let x = h(&["/a b.md", "/c.md"], Some("/c.md"), &["/f.md"], &["/d"]);
    let t = x.to_text();
    let lines: Vec<&str> = t.lines().collect();
    assert_eq!(lines[0], "markmaid-history 1", "{t:?}");
    for want in ["tab\t/a b.md", "tab\t/c.md", "active\t/c.md", "file\t/f.md", "folder\t/d"] {
        assert!(lines.contains(&want), "{want:?} の行が無い: {t:?}");
    }
    let ia = lines.iter().position(|l| *l == "tab\t/a b.md").unwrap();
    let ic = lines.iter().position(|l| *l == "tab\t/c.md").unwrap();
    assert!(ia < ic, "tab の行は並び順: {t:?}");
    assert_eq!(lines.len(), 6, "余分な行がある: {t:?}");
    assert!(t.ends_with('\n'), "最後の行も改行で終わる: {t:?}");
    assert!(!t.contains('\r'), "CR を書かない: {t:?}");
  `,
  max_recent: String.raw`
    assert_eq!(MAX_RECENT, 10);
  `,
  update_unchanged: String.raw`
    let file = dir.join("history.txt");
    let st = Store::default();
    st.open(file.clone());
    assert!(!st.update(|_| {}), "変わらないのに true");
    assert!(!file.exists(), "変わらないのに書いた");
    assert!(st.update(|x| x.files = s(&["/a.md"])));
    assert!(file.exists());
    std::fs::write(&file, "test が置いた文字").unwrap();
    assert!(!st.update(|x| x.files = s(&["/a.md"])), "同じ中身を入れたのに true");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "test が置いた文字", "変わらないのに書いた");
    let long = h(&["/1.md", "/2.md", "/3.md", "/4.md"], Some("/4.md"), &["/1.md", "/2.md"], &["/x", "/y"]);
    let l2 = long.clone();
    assert!(st.update(move |x| *x = l2));
    assert!(st.update(|x| *x = History { tabs: s(&["/z.md"]), ..Default::default() }));
    let text = std::fs::read_to_string(&file).unwrap();
    assert_eq!(History::parse(&text), History { tabs: s(&["/z.md"]), ..Default::default() }, "短い中身で、前の長い中身が残っている: {text:?}");
  `,
  concurrent: String.raw`
    fn shared<T: Send + Sync + Default + 'static>() {}
    shared::<Store>();
    let file = dir.join("history.txt");
    let st = std::sync::Arc::new(Store::default());
    st.open(file.clone());
    let workers: Vec<_> = (0..8)
        .map(|i| {
            let st = st.clone();
            std::thread::spawn(move || {
                for j in 0..20 {
                    st.update(|x| x.tabs.push(format!("/t/{i}-{j}.md")));
                }
            })
        })
        .collect();
    for w in workers { w.join().unwrap(); }
    assert_eq!(st.read().tabs.len(), 160, "どれかの変更が消えた");
    let back = Store::default();
    back.open(file.clone());
    assert_eq!(back.read(), st.read(), "ファイルが最後の中身とそろっていない");
  `,

  // ── うまくいかない場合: 読めない記録 ──
  parse_broken: String.raw`
    let mut huge = String::from("x");
    for _ in 0..100000 { huge.push_str("\t/a"); }
    let bad: Vec<String> = vec![
        "".into(), "\n".into(), "\r\n".into(), "x".into(), "\t".into(), "\r".into(),
        "markmaid-history 1".into(), "markmaid-history 1\n".into(), "markmaid-history 1\r\n".into(),
        "markmaid-history 2\ntab\t/a.md\n".into(),
        "markmaid-history 10\ntab\t/a.md\n".into(),
        " markmaid-history 1\ntab\t/a.md\n".into(),
        "Markmaid-History 1\ntab\t/a.md\n".into(),
        "tab\t/a.md\nmarkmaid-history 1\n".into(),
        "{\"tabs\":[\"/a.md\"]}".into(),
        "\0\0\0".into(),
        huge,
    ];
    for b in bad {
        let p = History::parse(&b);
        assert_eq!(p, History::default(), "空でない: {:?}", b.chars().take(40).collect::<String>());
    }
  `,
  parse_skips: String.raw`
    let text = concat!(
        "markmaid-history 1\r\n",
        "tab\t/a.md\r\n",
        "\r\n",
        "なし\r\n",
        "other\t/b.md\r\n",
        "TAB\t/b2.md\r\n",
        "tab /b3.md\r\n",
        "tab\trel.md\r\n",
        "tab\t\r\n",
        "tab\t /lead.md\r\n",
        "tab\t/a\u{1b}b.md\r\n",
        "tab\t/a\u{7f}b.md\r\n",
        "tab\t/tab\tin.md\r\n",
        "tab\t/a.md\r\n",
        "tab\t/c d.md\r\n",
        "tab\t/a.md\r\n",
        "tab\t/c d.md\r\n",
        "file\trel.md\r\n",
        "file\t/f.md\r\n",
        "file\t/f.md\r\n",
        "file\t/g.md\r\n",
        "file\t/f.md\r\n",
        "folder\t./d\r\n",
        "folder\t/d\r\n",
        "folder\t/d\r\n",
        "folder\t/e\r\n",
        "folder\t/d\r\n",
        "file\t/g.md\r\n",
    );
    // 重なりは、隣り合わないものも 1 件にし、先に出た方の位置に残す
    assert_eq!(
        History::parse(text),
        h(&["/a.md", "/c d.md"], None, &["/f.md", "/g.md"], &["/d", "/e"]),
    );
  `,
  parse_limits: String.raw`
    let mut text = String::from("markmaid-history 1\n");
    for i in 0..15 { text.push_str(&format!("file\t/{i}.md\nfolder\t/d{i}\ntab\t/t{i}.md\n")); }
    let p = History::parse(&text);
    let want_files: Vec<String> = (0..10).map(|i| format!("/{i}.md")).collect();
    let want_folders: Vec<String> = (0..10).map(|i| format!("/d{i}")).collect();
    let want_tabs: Vec<String> = (0..15).map(|i| format!("/t{i}.md")).collect();
    assert_eq!(p.files, want_files, "file は先頭（新しい方）から 10 件");
    assert_eq!(p.folders, want_folders, "folder は先頭（新しい方）から 10 件");
    assert_eq!(p.tabs, want_tabs, "tab は 10 件で切らない");
  `,
  parse_active: String.raw`
    let p = History::parse("markmaid-history 1\ntab\t/a.md\nactive\t/x.md\n");
    assert_eq!(p, h(&["/a.md"], None, &[], &[]), "tab に無い active は None");
    let p = History::parse("markmaid-history 1\nactive\t/b.md\ntab\t/a.md\ntab\t/b.md\n");
    assert_eq!(p, h(&["/a.md", "/b.md"], Some("/b.md"), &[], &[]), "active の行が tab の行より前でもよい");
    let p = History::parse("markmaid-history 1\nactive\t/f.md\nfile\t/f.md\n");
    assert_eq!(p, h(&[], None, &["/f.md"], &[]), "file にあっても tab に無ければ None");
    let p = History::parse("markmaid-history 1\ntab\t/a.md\nactive\trel.md\n");
    assert_eq!(p.active, None);
  `,
  to_text_skips: String.raw`
    let odd = History {
        tabs: s(&["/a\nfile\t/evil.md", "rel.md", "/ok.md", "/x\ry.md", "/t\tq.md", "", "/e\u{1b}.md"]),
        active: Some("/a\nfile\t/evil.md".into()),
        files: s(&["/f\n.md", "f.md", "/f.md"]),
        folders: s(&["d", "/d\u{0}", "/d"]),
    };
    let t = odd.to_text();
    assert_eq!(History::parse(&t), h(&["/ok.md"], None, &["/f.md"], &["/d"]), "{t:?}");
    assert_eq!(t.lines().count(), 4, "書けないものの行が残っている: {t:?}");
    assert!(!t.lines().any(|l| l.contains("evil")), "改行で別の行が作れる: {t:?}");
  `,

  // ── うまくいかない場合: 開く・書く ──
  open_broken_files: String.raw`
    let cases: Vec<(&str, Vec<u8>)> = vec![
        ("empty.txt", Vec::new()),
        ("binary.txt", vec![0xff, 0xfe, 0x00, 0x80, 0x0a]),
        ("garbage.txt", b"not a history\n\x01\x02".to_vec()),
        ("header-only.txt", b"markmaid-history 1\n".to_vec()),
        ("wrong-version.txt", b"markmaid-history 9\ntab\t/a.md\n".to_vec()),
        ("cut.txt", "markmaid-history 1\ntab\t/a.md\ntab\t/b".as_bytes().to_vec()),
    ];
    for (name, bytes) in cases {
        let file = dir.join(name);
        std::fs::write(&file, &bytes).unwrap();
        let st = Store::default();
        st.open(file.clone());
        let got = st.read();
        if name == "cut.txt" {
            assert_eq!(got, h(&["/a.md", "/b"], None, &[], &[]), "途中で切れた記録は、読める行だけ");
        } else {
            assert_eq!(got, History::default(), "{name}");
        }
        assert!(st.update(|x| x.tabs = s(&["/new.md"])), "{name}: 変わったのに false");
        let back = Store::default();
        back.open(file.clone());
        assert_eq!(back.read().tabs, s(&["/new.md"]), "{name}: 壊れた記録の上に書けない");
    }
  `,
  open_leftover_tmp: String.raw`
    let file = dir.join("history.txt");
    let tmp = dir.join("history.txt.tmp");
    std::fs::write(&file, "markmaid-history 1\ntab\t/a.md\nactive\t/a.md\n").unwrap();
    std::fs::write(&tmp, [0x6d, 0x61, 0xff, 0x00]).unwrap();
    let st = Store::default();
    st.open(file.clone());
    assert_eq!(st.read(), h(&["/a.md"], Some("/a.md"), &[], &[]), "書きかけが残っていると読めない");
    assert!(st.update(|x| x.tabs.push("/b.md".into())));
    let back = Store::default();
    back.open(file.clone());
    assert_eq!(back.read(), h(&["/a.md", "/b.md"], Some("/a.md"), &[], &[]), "書きかけが残っていると書けない");

    let dir2 = dir.join("only-tmp");
    std::fs::create_dir_all(&dir2).unwrap();
    std::fs::write(dir2.join("history.txt.tmp"), "markmaid-history 1\ntab\t/half.md\n").unwrap();
    let st = Store::default();
    st.open(dir2.join("history.txt"));
    assert_eq!(st.read(), History::default(), "書きかけ（一時ファイル）を記録として読んだ");
  `,
  open_directory: String.raw`
    let place = dir.join("history.txt");
    std::fs::create_dir_all(&place).unwrap();
    let st = Store::default();
    st.open(place.clone());
    assert_eq!(st.read(), History::default());
    assert!(st.update(|x| x.files = s(&["/a.md"])), "書けなくても、変わったら true");
    assert_eq!(st.read().files, s(&["/a.md"]), "書けなくても、覚えている中身は新しくする");
    assert!(place.is_dir(), "フォルダを壊した");
  `,
  update_write_fails: String.raw`
    let block = dir.join("block");
    std::fs::write(&block, "x").unwrap();
    let st = Store::default();
    st.open(block.join("history.txt"));
    assert_eq!(st.read(), History::default());
    assert!(st.update(|x| x.files = s(&["/q.md"])), "書けなくても、変わったら true");
    assert_eq!(st.read().files, s(&["/q.md"]), "書けなくても、覚えている中身は新しくする");
    assert!(st.update(|x| x.tabs = s(&["/t.md"])), "続けて変えても落ちない");
    assert_eq!(st.read(), h(&["/t.md"], None, &["/q.md"], &[]));
    assert!(!st.update(|_| {}));
    assert_eq!(std::fs::read_to_string(&block).unwrap(), "x", "ふさいでいるファイルを書き換えた");
  `,
  update_before_open: String.raw`
    let st = Store::default();
    assert!(!st.update(|_| {}), "open の前、変わらないのに true");
    assert!(st.update(|x| x.files = s(&["/q.md"])), "open の前の update");
    assert_eq!(st.read().files, s(&["/q.md"]));
    let file = dir.join("history.txt");
    std::fs::write(&file, "markmaid-history 1\nfolder\t/d\n").unwrap();
    st.open(file.clone());
    assert_eq!(st.read(), h(&[], None, &[], &["/d"]), "open で、ファイルの中身から始める");
    let st = Store::default();
    st.update(|x| x.files = s(&["/q.md"]));
    st.open(dir.join("none.txt"));
    assert_eq!(st.read(), History::default(), "無いファイルを open したら空で始める");
  `,
};

let work = '';
let bin = '';
let compileError = '';

const harness = (src: string): string => {
  const fns = Object.entries(CASES)
    .map(([name, body]) => `#[allow(unused_variables, unused_mut)]\nfn case_${name}(dir: &std::path::Path) {\n${body}\n}\n`)
    .join('\n');
  const arms = Object.keys(CASES)
    .map((name) => `        "${name}" => case_${name}(&dir),`)
    .join('\n');
  return [
    `#[path = ${JSON.stringify(src)}]`,
    '#[allow(dead_code)]',
    'mod history;',
    '#[allow(unused_imports)]',
    'use history::*;',
    '',
    'fn s(v: &[&str]) -> Vec<String> { v.iter().map(|x| x.to_string()).collect() }',
    '#[allow(dead_code)]',
    'fn h(tabs: &[&str], active: Option<&str>, files: &[&str], folders: &[&str]) -> History {',
    '    History { tabs: s(tabs), active: active.map(str::to_string), files: s(files), folders: s(folders) }',
    '}',
    '',
    fns,
    'fn main() {',
    '    let args: Vec<String> = std::env::args().collect();',
    '    let dir = std::path::PathBuf::from(&args[2]);',
    '    match args[1].as_str() {',
    arms,
    '        other => panic!("知らないケース: {other}"),',
    '    }',
    '}',
    '',
  ].join('\n');
};

/** ケースを、そのケースだけの空のフォルダで動かす。assert! が落ちたら、その文を付けて失敗にする */
const run = (name: string): void => {
  if (compileError !== '') throw new Error(`history.rs を単独でコンパイルできません（まだ無い・形が違う）:\n${compileError}`);
  const dir = mkdtempSync(path.join(work, `${name}-`));
  const r = spawnSync(bin, [name, dir], { encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0) throw new Error(`${name} が失敗:\n${r.stderr}${r.error ? String(r.error) : ''}`);
};

describe.skipIf(!canRun)('history.rs（§3.1）を単独でコンパイルして試す', () => {
  beforeAll(() => {
    work = mkdtempSync(path.join(os.tmpdir(), 'markmaid-history-'));
    const main = path.join(work, 'main.rs');
    bin = path.join(work, 'run');
    writeFileSync(main, harness(source));
    const c = spawnSync('rustc', ['--edition', '2021', '-o', bin, main], { encoding: 'utf8' });
    if (c.status !== 0) compileError = c.error?.message ?? c.stderr;
  }, 180_000);

  afterAll(() => {
    if (work !== '') rmSync(work, { recursive: true, force: true });
  });

  describe('うまくいく場合', () => {
    it('Store で書いて読み直すと、並び・見ていたタブ・最近のものが同じ（&・日本語・空白・絵文字のあるパスも）', () => run('roundtrip_store'));
    it('to_text を parse すると元と同じ（0 件・1 件・2 件以上、並びを入れ替えても、タブ 12 件・最近 10 件）', () => run('roundtrip_text'));
    it('形は 1 行目が markmaid-history 1、2 行目から <種類><タブ文字><パス>、tab は並び順', () => run('text_format'));
    it('MAX_RECENT は 10', () => run('max_recent'));
    it('update は、変わらなければ書かずに false。変われば前の中身をすべて置き換える', () => run('update_unchanged'));
    it('いくつかのスレッドから update しても、変更が消えず、ファイルが最後の中身とそろう', () => run('concurrent'));
  });

  describe('うまくいかない場合（読めない記録）', () => {
    it('1 行目が違う・空・JSON・とても長い行でも落ちず、空の History', () => run('parse_broken'));
    it('読めない行・知らない種類・絶対パスでないもの・制御文字を含むパス・重なりを飛ばす。CRLF でも読める', () => run('parse_skips'));
    it('file と folder は 10 件まで（先頭から）。tab は切らない', () => run('parse_limits'));
    it('active は tab にあるときだけ（行の順番によらない）', () => run('parse_active'));
    it('to_text は、制御文字を含むパスと絶対パスでないものを書かない（改行で行を作れない）', () => run('to_text_skips'));
  });

  describe('うまくいかない場合（開く・書く）', () => {
    it('空・UTF-8 でない・壊れた・途中で切れた記録でも落ちずに始まり、その上に書ける', () => run('open_broken_files'));
    it('前の書きかけ（history.txt.tmp）が残っていても、記録を読み、書ける。書きかけだけなら空', () => run('open_leftover_tmp'));
    it('記録の場所がフォルダでも落ちず、覚えている中身は新しくなる', () => run('open_directory'));
    it('書けない場所でも落ちず、update は true を返し、覚えている中身は新しくなる', () => run('update_write_fails'));
    it('open の前の update でも落ちない。open すると、ファイルの中身（無ければ空）から始める', () => run('update_before_open'));
  });
});

describe('history.rs の書き方（§3.1、T01「注意」、H5）', () => {
  /** Rust のコメントを除いた history.rs。無ければ空 */
  const src = (): string => {
    let text = '';
    try {
      text = readFileSync(source, 'utf8');
    } catch {
      return '';
    }
    return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  };

  it('src-tauri/src/history.rs があり、History・Store・MAX_RECENT を pub で持つ', () => {
    const s = src();
    expect(s, 'history.rs が無い').not.toBe('');
    expect(s).toMatch(/pub\s+const\s+MAX_RECENT\s*:\s*usize\s*=\s*10\s*;/);
    expect(s).toMatch(/pub\s+struct\s+History\b/);
    expect(s).toMatch(/pub\s+struct\s+Store\b/);
  });

  it('tauri・serde を使わない（標準ライブラリだけ）', () => {
    const s = src();
    expect(s).not.toBe('');
    expect(s).not.toMatch(/\btauri\b/);
    expect(s).not.toMatch(/\bserde/);
    expect(s).not.toMatch(/\bcrate::|\bsuper::/);
  });

  it('隣の一時ファイルに書いてから rename で置き換える。ファイルを消さない', () => {
    const s = src();
    expect(s).toMatch(/\brename\s*\(/);
    expect(s).toMatch(/\.tmp\b/);
    expect(s).not.toMatch(/\bremove_(?:file|dir|dir_all)\s*\(/);
    expect(s).toMatch(/\bMutex\b/);
  });
});
