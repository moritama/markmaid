// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';

// T03（指示書 §4.1）の src-tauri/src/history.rs の push_recent・labels を、tests/history-rust.test.ts と同じく
// 標準ライブラリだけで単独にコンパイルして試す（設計メモ T03「テスト一覧」）。
// 各ケースは Rust の main の中身（assert!）として書き、1 つの実行ファイルにまとめて、引数でケースを選ぶ。
// rustc が無い環境と Windows（"/a.md" が絶対パスにならない）では飛ばす。

const repo = process.cwd();
const source = path.resolve(repo, 'src-tauri', 'src', 'history.rs');
const rustcFound = spawnSync('rustc', ['--version'], { encoding: 'utf8' }).status === 0;
const canRun = rustcFound && process.platform !== 'win32';

/** ケースの名前と、その中身（Rust）。s(&[...]) は Vec<String>、L(&[...]) は labels の結果 */
const CASES: Record<string, string> = {
  // ──────────────── push_recent（うまくいく場合）
  push_empty_one_two: String.raw`
    let mut v: Vec<String> = Vec::new();
    push_recent(&mut v, "/docs/a.md", |_| false);
    assert_eq!(v, s(&["/docs/a.md"]), "0 件に入れると 1 件");
    push_recent(&mut v, "/docs/b.md", |_| false);
    assert_eq!(v, s(&["/docs/b.md", "/docs/a.md"]), "新しいものが先頭");
    push_recent(&mut v, "/docs/c.md", |_| false);
    assert_eq!(v, s(&["/docs/c.md", "/docs/b.md", "/docs/a.md"]), "3 件");
  `,
  push_moves_to_front: String.raw`
    let mut v = s(&["/c.md", "/b.md", "/a.md"]);
    push_recent(&mut v, "/a.md", |_| false);
    assert_eq!(v, s(&["/a.md", "/c.md", "/b.md"]), "いちばん古いものを選ぶと先頭に移る（重ならない）");
    push_recent(&mut v, "/c.md", |_| false);
    assert_eq!(v, s(&["/c.md", "/a.md", "/b.md"]), "真ん中のものを選ぶと先頭に移る");
    push_recent(&mut v, "/c.md", |_| false);
    assert_eq!(v, s(&["/c.md", "/a.md", "/b.md"]), "先頭のものは、そのまま");
    let mut one = s(&["/a.md"]);
    push_recent(&mut one, "/a.md", |_| false);
    assert_eq!(one, s(&["/a.md"]), "1 件で同じものなら 1 件のまま");
  `,
  push_limit_ten: String.raw`
    let mut v: Vec<String> = Vec::new();
    for i in 0..12 { push_recent(&mut v, &format!("/r/{i}.md"), |_| false); }
    assert_eq!(v.len(), MAX_RECENT, "10 件に切る");
    assert_eq!(v[0], "/r/11.md", "最後に入れたものが先頭");
    assert_eq!(v[9], "/r/2.md", "古い 2 件（0・1）が落ちる");
    assert!(!v.contains(&"/r/0.md".to_string()) && !v.contains(&"/r/1.md".to_string()));
    // 10 件のとき、すでにあるもの（いちばん古い /r/2.md）を入れても、ほかは落ちない
    push_recent(&mut v, "/r/2.md", |_| false);
    assert_eq!(v.len(), 10);
    assert_eq!(v[0], "/r/2.md");
    for i in 3..12 { assert!(v.contains(&format!("/r/{i}.md")), "{i} が落ちた: {v:?}"); }
    // 9 件 + 新しい 1 件 = 10 件は、何も落ちない
    let mut nine: Vec<String> = (0..9).map(|i| format!("/n/{i}.md")).collect();
    push_recent(&mut nine, "/n/new.md", |_| false);
    assert_eq!(nine.len(), 10);
    assert_eq!(nine[0], "/n/new.md");
    assert_eq!(nine[9], "/n/8.md");
  `,
  push_same_removes: String.raw`
    // same が true のもの（同じファイルの別の書き方）を外す。外すのは、そのすべて
    let mut v = s(&["/x/LINK.md", "/b.md", "/x/link.md", "/a.md"]);
    // same は Fn なので、聞かれたものは RefCell に覚える
    let asked: std::cell::RefCell<Vec<String>> = std::cell::RefCell::new(Vec::new());
    push_recent(&mut v, "/x/Link.md", |p| { asked.borrow_mut().push(p.to_string()); p.eq_ignore_ascii_case("/x/link.md") });
    assert_eq!(v, s(&["/x/Link.md", "/b.md", "/a.md"]), "same が true のものをすべて外し、先頭に入れる");
    let asked = asked.into_inner();
    for p in ["/b.md", "/a.md"] { assert!(asked.contains(&p.to_string()), "same に今の項目 {p} を聞いていない: {asked:?}"); }
    // same がすべて true なら、新しいものだけ
    let mut w = s(&["/a.md", "/b.md"]);
    push_recent(&mut w, "/c.md", |_| true);
    assert_eq!(w, s(&["/c.md"]));
    // same が false でも、同じ文字のものは外す
    let mut u = s(&["/a.md", "/b.md"]);
    push_recent(&mut u, "/b.md", |_| false);
    assert_eq!(u, s(&["/b.md", "/a.md"]));
  `,
  push_any_text: String.raw`
    let mut v: Vec<String> = Vec::new();
    for p in ["/docs/a & b.md", "/docs/日本語 の 文書.md", "/docs/絵文字 😀.md", "/R&D/x.md"] { push_recent(&mut v, p, |_| false); }
    assert_eq!(v, s(&["/R&D/x.md", "/docs/絵文字 😀.md", "/docs/日本語 の 文書.md", "/docs/a & b.md"]), "& ・日本語・空白・絵文字のパスも、そのまま入れる");
    // 入れたものは記録に書けて、読み直すと同じ
    let h = History { tabs: Vec::new(), active: None, files: v.clone(), folders: v.clone() };
    assert_eq!(History::parse(&h.to_text()), h);
  `,
  // ──────────────── push_recent（うまくいかない場合）
  push_rejects_unwritable: String.raw`
    let before = s(&["/b.md", "/a.md"]);
    for bad in ["", "rel.md", "docs/a.md", " /a.md", "/a\nb.md", "/a\rb.md", "/a\tb.md", "/a\u{0}b.md", "/a\u{1b}b.md", "/a\u{7f}b.md"] {
        let mut v = before.clone();
        push_recent(&mut v, bad, |_| true);
        assert_eq!(v, before, "記録に書けないパス {bad:?} を入れた・ほかを外した");
    }
    let mut empty: Vec<String> = Vec::new();
    push_recent(&mut empty, "rel.md", |_| false);
    assert!(empty.is_empty(), "0 件のときも入れない");
  `,
  // ──────────────── labels（うまくいく場合）
  labels_counts: String.raw`
    assert_eq!(labels(&[]), Vec::<String>::new(), "0 件");
    assert_eq!(labels(&s(&["/docs/a.md"])), s(&["a.md"]), "1 件は名前だけ");
    assert_eq!(labels(&s(&["/x/docs/a.md", "/y/b.md", "/c.md"])), s(&["a.md", "b.md", "c.md"]), "名前が違えば名前だけ。並びはそのまま");
    assert_eq!(labels(&s(&["/c.md", "/y/b.md", "/x/docs/a.md"])), s(&["c.md", "b.md", "a.md"]), "並びを入れ替えても、そのまま");
  `,
  labels_same_name_parent: String.raw`
    assert_eq!(labels(&s(&["/x/docs/a.md", "/y/memo/a.md"])), s(&["a.md — docs", "a.md — memo"]), "同じ名前には 1 つ上のフォルダの名前");
    assert_eq!(labels(&s(&["/y/memo/a.md", "/b.md", "/x/docs/a.md"])), s(&["a.md — memo", "b.md", "a.md — docs"]), "同じ名前のものだけに添える（並びを入れ替え・間に別のもの）");
    // フォルダ（最近使ったフォルダ）も同じ規則
    assert_eq!(labels(&s(&["/x/docs", "/y/docs", "/z/memo"])), s(&["docs — x", "docs — y", "memo"]));
  `,
  labels_case_sensitive: String.raw`
    assert_eq!(labels(&s(&["/x/A.md", "/y/a.md"])), s(&["A.md", "a.md"]), "大文字小文字が違えば別の名前");
    assert_eq!(labels(&s(&["/x/Docs/a.md", "/y/docs/a.md"])), s(&["a.md — Docs", "a.md — docs"]), "親の名前も大文字小文字を含めて比べる");
  `,
  labels_full_path: String.raw`
    assert_eq!(labels(&s(&["/1/s/f.md", "/2/s/f.md"])), s(&["f.md — /1/s/f.md", "f.md — /2/s/f.md"]), "親の名前も同じなら場所の全体");
    // 3 つのうち 2 つだけ親が同じ: その 2 つは場所の全体、残りは親の名前
    assert_eq!(
        labels(&s(&["/1/s/f.md", "/z/memo/f.md", "/2/s/f.md"])),
        s(&["f.md — /1/s/f.md", "f.md — memo", "f.md — /2/s/f.md"]),
    );
    // 親の名前が無い（いちばん上にある）ものは場所の全体
    assert_eq!(labels(&s(&["/a.md", "/x/a.md"])), s(&["a.md — /a.md", "a.md — x"]));
  `,
  labels_separators: String.raw`
    assert_eq!(labels(&s(&["C:\\w\\g.md"])), s(&["g.md"]), "\\ でも区切る");
    assert_eq!(labels(&s(&["C:\\x\\docs\\a.md", "C:\\y\\memo\\a.md"])), s(&["a.md — docs", "a.md — memo"]));
    assert_eq!(labels(&s(&["C:\\x\\docs\\a.md", "/y/memo/a.md"])), s(&["a.md — docs", "a.md — memo"]), "/ と \\ がまざっても");
  `,
  labels_ampersand: String.raw`
    assert_eq!(labels(&s(&["/y/b & c.md"])), s(&["b && c.md"]), "名前の & は &&");
    assert_eq!(labels(&s(&["/y/a&&b.md"])), s(&["a&&&&b.md"]), "&& は &&&&（1 つずつ倍にする）");
    assert_eq!(labels(&s(&["/p/R&D/e.md", "/q/z/e.md"])), s(&["e.md — R&&D", "e.md — z"]), "添えた親の名前の & も");
    assert_eq!(labels(&s(&["/p&q/s/f.md", "/r/s/f.md"])), s(&["f.md — /p&&q/s/f.md", "f.md — /r/s/f.md"]), "添えた場所の全体の & も");
    assert_eq!(labels(&s(&["/x/a&b.md", "/y/a&b.md"])), s(&["a&&b.md — x", "a&&b.md — y"]), "& のある同じ名前");
    assert_eq!(labels(&s(&["/日本語/メモ.md", "/x/😀.md"])), s(&["メモ.md", "😀.md"]), "日本語・絵文字はそのまま");
  `,
};

let work = '';
let bin = '';
let compileError = '';

const harness = (src: string): string => {
  const fns = Object.entries(CASES)
    .map(([name, body]) => `#[allow(unused_variables, unused_mut)]\nfn case_${name}() {\n${body}\n}\n`)
    .join('\n');
  const arms = Object.keys(CASES)
    .map((name) => `        "${name}" => case_${name}(),`)
    .join('\n');
  return [
    `#[path = ${JSON.stringify(src)}]`,
    '#[allow(dead_code)]',
    'mod history;',
    '#[allow(unused_imports)]',
    'use history::*;',
    '',
    'fn s(v: &[&str]) -> Vec<String> { v.iter().map(|x| x.to_string()).collect() }',
    '',
    fns,
    'fn main() {',
    '    let args: Vec<String> = std::env::args().collect();',
    '    match args[1].as_str() {',
    arms,
    '        other => panic!("知らないケース: {other}"),',
    '    }',
    '}',
    '',
  ].join('\n');
};

/** ケースを動かす。assert! が落ちたら、その文を付けて失敗にする */
const run = (name: string): void => {
  if (compileError !== '') throw new Error(`history.rs を単独でコンパイルできません（push_recent・labels がまだ無い・形が違う）:\n${compileError}`);
  const r = spawnSync(bin, [name], { encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0) throw new Error(`${name} が失敗:\n${r.stderr}${r.error ? String(r.error) : ''}`);
};

describe.skipIf(!canRun)('history.rs の push_recent・labels（§4.1）を単独でコンパイルして試す', () => {
  beforeAll(() => {
    work = mkdtempSync(path.join(os.tmpdir(), 'markmaid-recent-'));
    const main = path.join(work, 'main.rs');
    bin = path.join(work, 'run');
    writeFileSync(main, harness(source));
    const c = spawnSync('rustc', ['--edition', '2021', '-o', bin, main], { encoding: 'utf8' });
    if (c.status !== 0) compileError = c.error?.message ?? c.stderr;
  }, 180_000);

  afterAll(() => {
    if (work !== '') rmSync(work, { recursive: true, force: true });
  });

  describe('push_recent: うまくいく場合', () => {
    it('0 件・1 件・2 件以上に入れると、新しいものが先頭', () => run('push_empty_one_two'));
    it('すでにあるもの（古い方・真ん中・先頭）を入れると先頭に移り、重ならない', () => run('push_moves_to_front'));
    it('10 件に切る。10 件のときにすでにあるものを入れても、ほかは落ちない', () => run('push_limit_ten'));
    it('same が true のもの（同じファイルの別の書き方）をすべて外す。同じ文字のものも外す', () => run('push_same_removes'));
    it('&・日本語・空白・絵文字のパスもそのまま入れ、記録に書いて読み直すと同じ', () => run('push_any_text'));
  });

  describe('push_recent: うまくいかない場合', () => {
    it('記録に書けないパス（絶対パスでない・制御文字）は入れず、ほかも外さない', () => run('push_rejects_unwritable'));
  });

  describe('labels: メニューに出す文字', () => {
    it('0 件・1 件・名前が違うものは名前だけ。並びはそのまま', () => run('labels_counts'));
    it('同じ名前には 1 つ上のフォルダの名前を「 — 」で添える（同じ名前のものだけ。フォルダも）', () => run('labels_same_name_parent'));
    it('名前は大文字小文字も含めて比べる', () => run('labels_case_sensitive'));
    it('親の名前も同じ・親の名前が無いときは、場所の全体を添える', () => run('labels_full_path'));
    it('区切りは / と \\ の両方', () => run('labels_separators'));
    it('& は && にする（名前・添えた親の名前・場所の全体のどれも）', () => run('labels_ampersand'));
  });
});
