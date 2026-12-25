// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// 指示書 §6 T07「README.md」の項目があることを、文字を読んで確かめる。文の言い回しは決めない。
// 書き方の約束（キーは Cmd+S・Ctrl+S の形で書く、など）は設計メモ T07「実装の方針」。

const readme = (): string => readFileSync(path.resolve(process.cwd(), 'README.md'), 'utf-8');
const lines = (): string[] => readme().split(/\r?\n/);
/** Markdown の表の行 */
const tableRows = (): string[] => lines().filter((l) => /^\s*\|/.test(l));

describe('README: 土台のときの説明を直す', () => {
  it('「開発の途中で、今はサンプルの文書を表示するだけ」の文が無い', () => {
    expect(readme()).not.toMatch(/今はサンプル/);
    expect(readme()).not.toMatch(/サンプルの文書を表示するだけ/);
  });
});

describe('README: 使い方（開く・保存・切り替え・検索・ドラッグ＆ドロップ）', () => {
  it.each([
    ['開く', /開く/],
    ['保存', /保存/],
    ['閲覧と編集の切り替え', /切り替/],
    ['検索', /検索/],
    ['ドラッグ＆ドロップ', /ドラッグ|ドロップ/],
  ])('%s の説明がある', (_name, re) => {
    expect(readme()).toMatch(re);
  });

  const mac = (k: string) => new RegExp(`(?:Cmd|Command|⌘)\\s*[+＋]?\\s*${k}(?![A-Za-z])`);
  const win = (k: string) => new RegExp(`Ctrl\\s*[+＋]\\s*${k}(?![A-Za-z])`);

  it.each([
    ['開く', 'O'],
    ['保存', 'S'],
    ['切り替え', 'E'],
    ['検索', 'F'],
  ])('キーの表に %s（macOS の Cmd+%s と Windows の Ctrl）がある', (_name, k) => {
    const rows = tableRows();
    expect(rows.some((r) => mac(k).test(r)), `表に Cmd+${k} が無い`).toBe(true);
    expect(rows.some((r) => win(k).test(r)), `表に Ctrl+${k} が無い`).toBe(true);
  });

  it('検索のキーは、閲覧モードと編集モードの両方で使えると書いてある', () => {
    // 同じ行に「検索」（または Cmd+F・Ctrl+F）と「閲覧」「編集」がある（テストレビューの指摘 3）
    const ok = lines().some((l) => (/検索/.test(l) || mac('F').test(l) || win('F').test(l)) && /閲覧/.test(l) && /編集/.test(l));
    expect(ok, '検索の行に、閲覧モードと編集モードの両方で使えることが書かれていない').toBe(true);
    const rows = tableRows().filter((r) => win('F').test(r) || mac('F').test(r));
    expect(rows.join('\n')).toMatch(/検索/);
  });
});

describe('README: できること・できないこと', () => {
  it('Web の画像は出ないことが書いてある（同じ行に Web と画像）', () => {
    expect(lines().some((l) => /Web|ウェブ|インターネット/.test(l) && /画像/.test(l))).toBe(true);
  });

  it('文字コードは UTF-8 だけであることが書いてある', () => {
    expect(readme()).toMatch(/UTF-8/);
  });
});

describe('README: .md を Markmaid で開く設定の仕方', () => {
  it('macOS:「情報を見る」→「このアプリケーションで開く」→「すべてを変更」', () => {
    const t = readme();
    expect(t).toMatch(/情報を見る/);
    expect(t).toMatch(/このアプリケーションで開く/);
    expect(t).toMatch(/すべてを変更/);
  });

  it('Windows:「既定のアプリ」で .md を選ぶ', () => {
    const t = readme();
    expect(t).toMatch(/既定のアプリ/);
    expect(t).toMatch(/\.md/);
  });
});

describe('README:「配布物の開き方」は残す', () => {
  it('見出しと、Windows・macOS・WebView2 の説明が残っている', () => {
    const t = readme();
    expect(t).toMatch(/^##\s+配布物の開き方\s*$/m);
    expect(t).toContain('「詳細情報」→「実行」');
    expect(t).toContain('このまま開く');
    expect(t).toContain('WebView2 ランタイム');
    expect(t).toContain('https://developer.microsoft.com/microsoft-edge/webview2/consumer/');
  });
});
