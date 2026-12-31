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

// ---------------------------------------------------------------- 指示書 §6 T07（タブ・フォルダの一覧・チェックボックス）
// タブ・フォルダの一覧・チェックボックス・キーの表の 3 行（§3.5）・Windows で .md を開くとタブに足されること（T06）・
// できないこと（H14）。言い回しは決めない。要る語が「同じ 1 行」にあることを見る（別の箇所の語で通らないように）。
// 書き方の約束は設計メモ T07「実装の方針」。

const macKey = (k: string) => new RegExp(`(?:Cmd|Command|⌘)\\s*[+＋]?\\s*${k}(?![A-Za-z])`);
const ctrlKey = (k: string) => new RegExp(`Ctrl\\s*[+＋]\\s*${k}(?![A-Za-z])`);
const ctrlShiftTab = /Ctrl\s*[+＋]\s*Shift\s*[+＋]\s*Tab(?![A-Za-z])/;

interface KeyRow {
  label: string;
  mac: string;
  win: string;
}

/** 見出しの行に macOS と Windows の列がある表の、本体の行（区切りの行を除く）。1 列目を label とする */
const keyRowsOf = (ls: string[]): KeyRow[] => {
  const cells = (l: string): string[] =>
    l
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());
  const out: KeyRow[] = [];
  let i = 0;
  while (i < ls.length) {
    const head = ls[i] ?? '';
    const h = /^\s*\|/.test(head) ? cells(head) : [];
    const mi = h.findIndex((c) => /macOS/.test(c));
    const wi = h.findIndex((c) => /Windows/.test(c));
    if (mi < 0 || wi < 0) {
      i++;
      continue;
    }
    let j = i + 1;
    for (; j < ls.length && /^\s*\|/.test(ls[j] ?? ''); j++) {
      const c = cells(ls[j] ?? '');
      if (c.every((x) => /^:?-+:?$/.test(x))) continue;
      out.push({ label: c[0] ?? '', mac: c[mi] ?? '', win: c[wi] ?? '' });
    }
    i = j;
  }
  return out;
};
const keyRows = (): KeyRow[] => keyRowsOf(lines());

/** 「できないこと」の部分: 最後の「できないこと」の見出しか太字の項目の次の行から、次の #・## の見出しの前まで */
const cannotPartOf = (ls: string[]): string[] => {
  let start = -1;
  ls.forEach((l, i) => {
    if (/^\s*#/.test(l) ? /できないこと/.test(l) : /\*\*[^*\n]*できないこと[^*\n]*\*\*/.test(l)) start = i;
  });
  if (start < 0) return [];
  const rest = ls.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,2}\s/.test(l));
  return end < 0 ? rest : rest.slice(0, end);
};
const cannotPart = (): string[] => cannotPartOf(lines());

/**
 * 「複数タブ」「フォルダ一覧」を、機能そのものとして挙げている書き方。
 * 「フォルダ一覧からの新規作成」「複数タブの並べ替え」のように、後ろに から・の・内・上 が続くもの（H14 の説明）は当たらない。
 * 「フォルダ一覧には対応していません」「複数タブ、フォルダ一覧、目次」は当たる。
 */
const featureAsItem = /(?:複数(?:の)?タブ|フォルダ一覧)(?!\s*(?:から|の|内|上))/;

describe('道具そのものの確かめ（見本の文で）', () => {
  it('keyRowsOf: 0 件（キーの表が無い）', () => {
    expect(keyRowsOf(['# a', '| コマンド | 内容 |', '| --- | --- |', '| a | b |'])).toEqual([]);
  });

  it('keyRowsOf: 列を見出しで見つけ（順が逆でも）、区切りの行と別の表を飛ばす', () => {
    const sample = ['| 操作 | Windows | macOS |', '| --- | :--- | ---: |', '| 開く | Ctrl+O | Cmd+O |', '| 保存 | Ctrl+S | Cmd+S |', '', '| コマンド | 内容 |', '| --- | --- |', '| a | b |'];
    expect(keyRowsOf(sample)).toEqual([
      { label: '開く', mac: 'Cmd+O', win: 'Ctrl+O' },
      { label: '保存', mac: 'Cmd+S', win: 'Ctrl+S' },
    ]);
  });

  it('cannotPartOf: 太字の項目から次の ## の前まで。見出しの形でも取れる。無ければ空', () => {
    const a = ['## できること・できないこと', '- **できること**:', '  - x', '- **できないこと**:', '  - y', '  - z', '## 次', '- w'];
    expect(cannotPartOf(a)).toEqual(['  - y', '  - z']);
    const b = ['## できないこと', '', '- y', '### 細目', '- z', '## 次', '- w'];
    expect(cannotPartOf(b)).toEqual(['', '- y', '### 細目', '- z']);
    expect(cannotPartOf(['## 使い方', '- できないことは無い'])).toEqual([]);
  });

  it('キーの正規表現: Ctrl+W は Ctrl+Shift+W に当たらない。Ctrl+Tab は Ctrl+Shift+Tab に当たらない', () => {
    expect(ctrlKey('W').test('Ctrl+W')).toBe(true);
    expect(ctrlKey('W').test('Ctrl+Shift+W')).toBe(false);
    expect(ctrlKey('Tab').test('Ctrl+Tab')).toBe(true);
    expect(ctrlKey('Tab').test('Ctrl+Shift+Tab')).toBe(false);
    expect(ctrlShiftTab.test('Ctrl+Shift+Tab')).toBe(true);
    expect(macKey('B').test('Cmd+B')).toBe(true);
    expect(macKey('B').test('Cmd+Backspace')).toBe(false);
    expect(macKey('B').test('⌘B')).toBe(true);
  });

  it('featureAsItem: 機能そのものとしての「複数タブ」「フォルダ一覧」だけに当たり、H14 の説明（〜からの・〜の）には当たらない', () => {
    expect(featureAsItem.test('PDF 出力、複数タブ、フォルダ一覧、目次には対応していません')).toBe(true);
    expect(featureAsItem.test('フォルダ一覧には対応していません')).toBe(true);
    expect(featureAsItem.test('複数のタブはできません')).toBe(true);
    expect(featureAsItem.test('フォルダ一覧からの新規作成・名前の変更・削除はできません')).toBe(false);
    expect(featureAsItem.test('複数タブの並べ替えはできません')).toBe(false);
    expect(featureAsItem.test('フォルダ一覧の中の検索はできません')).toBe(false);
  });
});

describe('README: v0.2.0 の説明を直す（§6 T07）', () => {
  it('「別のファイルを開いたり…すると、確認が出ます」が無い', () => {
    expect(readme()).not.toMatch(/別のファイルを開いたり/);
  });

  it('別のファイルを開くと確認が出る、とは書いていない（H10）', () => {
    const bad = lines().filter((l) => /別の(?:ファイル|文書)を開/.test(l) && /確認|確か/.test(l) && !/ません|ない|せず/.test(l));
    expect(bad).toEqual([]);
  });

  it('複数タブ・フォルダ一覧を「対応していません」「できません」の行に書いていない', () => {
    // 「対応していません」と同じ行には、どんな形でも書かない（総合チェック T07-6 が同じ行の組み合わせを見るため）。
    // 「できません」は、機能そのものとして挙げた形だけを落とす（「フォルダ一覧からの新規作成はできません」はよい。H14）
    const bad = lines().filter(
      (l) => (/複数(?:の)?タブ|フォルダ一覧/.test(l) && /対応していません/.test(l)) || (featureAsItem.test(l) && /できません/.test(l)),
    );
    expect(bad).toEqual([]);
  });

  it('「できないこと」に、複数タブ・フォルダ一覧そのものが挙がっていない', () => {
    const part = cannotPart();
    expect(part.length, '「できないこと」が見つからない').toBeGreaterThan(0);
    expect(part.filter((l) => featureAsItem.test(l))).toEqual([]);
  });
});

describe('README: 未保存の確かめ（H10）', () => {
  it('タブを閉じるときに確かめることが、同じ行に書いてある', () => {
    expect(lines().some((l) => /確認|確か/.test(l) && /タブ/.test(l) && /閉じ/.test(l))).toBe(true);
  });

  it('ウィンドウを閉じる・終了するときに確かめることが、同じ行に書いてある', () => {
    expect(lines().some((l) => /確認|確か/.test(l) && (/ウィンドウ/.test(l) || /終了/.test(l)) && /閉じ|終了/.test(l))).toBe(true);
  });
});

describe('README: タブ（§3）', () => {
  it('開いたファイルがタブになることが書いてある', () => {
    expect(lines().some((l) => /タブ/.test(l) && /開/.test(l))).toBe(true);
  });

  it('Windows で .md を開くと、開いているウィンドウのタブに足されることが書いてある（T06）', () => {
    expect(lines().some((l) => /\.md(?![A-Za-z])/.test(l) && /タブ/.test(l) && /Windows/.test(l))).toBe(true);
  });
});

describe('README: フォルダの一覧（§4、H7・H11）', () => {
  it('「フォルダを開く」で一覧を出すことが書いてある', () => {
    expect(lines().some((l) => /フォルダを開く/.test(l) && /一覧/.test(l))).toBe(true);
  });

  it('一覧の隠し方が書いてある（同じ行に「一覧」と「隠」）', () => {
    expect(lines().some((l) => /一覧/.test(l) && /隠/.test(l))).toBe(true);
  });

  it('一覧に出すファイルの種類（.md・.markdown）が書いてある', () => {
    expect(lines().some((l) => /一覧/.test(l) && /\.md(?![A-Za-z])/.test(l) && /\.markdown/.test(l))).toBe(true);
  });

  it('次に起動したとき、前のフォルダを出すことが書いてある', () => {
    expect(lines().some((l) => /フォルダ/.test(l) && /起動/.test(l))).toBe(true);
  });
});

describe('README: チェックボックス（§5、H8）', () => {
  it('閲覧モードで付け外しできることが書いてある', () => {
    expect(lines().some((l) => /チェック/.test(l) && /閲覧/.test(l))).toBe(true);
  });

  it('保存するまでファイルは変わらないことが、チェックと同じ行に書いてある', () => {
    // 「自動保存」（できないこと）の「保存」では通らないようにする
    expect(lines().some((l) => /チェック/.test(l) && /(?<!自動)保存/.test(l))).toBe(true);
  });
});

describe('README: キーの表に §3.5 の 3 行', () => {
  it('キーの表（macOS と Windows の列）がある', () => {
    expect(keyRows().length).toBeGreaterThan(0);
  });

  it('タブを閉じる: macOS は Cmd+W、Windows は Ctrl+W', () => {
    const rows = keyRows().filter((r) => /タブ/.test(r.label) && /閉じ/.test(r.label));
    expect(rows.length, '「タブを閉じる」の行が無い').toBeGreaterThan(0);
    expect(rows.some((r) => macKey('W').test(r.mac) && ctrlKey('W').test(r.win))).toBe(true);
  });

  it('macOS の「タブを閉じる」を Ctrl+W と書いていない（macOS の Ctrl+W は何もしない）', () => {
    const rows = keyRows().filter((r) => /タブ/.test(r.label) && /閉じ/.test(r.label));
    expect(rows.filter((r) => ctrlKey('W').test(r.mac))).toEqual([]);
  });

  it('右・左のタブへ: macOS と Windows の両方の列に Ctrl+Tab と Ctrl+Shift+Tab', () => {
    const rows = keyRows().filter((r) => /タブ/.test(r.label) && !/閉じ/.test(r.label));
    expect(rows.length, 'タブを移る行が無い').toBeGreaterThan(0);
    const mac = rows.map((r) => r.mac).join(' ');
    const win = rows.map((r) => r.win).join(' ');
    expect(mac).toMatch(ctrlKey('Tab'));
    expect(mac).toMatch(ctrlShiftTab);
    expect(win).toMatch(ctrlKey('Tab'));
    expect(win).toMatch(ctrlShiftTab);
  });

  it('タブを移るキーを Cmd+Tab と書いていない（macOS ではアプリの切り替え）', () => {
    expect(readme()).not.toMatch(/(?:Cmd|Command|⌘)\s*[+＋]?\s*(?:Shift\s*[+＋]\s*)?Tab(?![A-Za-z])/);
  });

  it('一覧を出す・隠す: macOS は Cmd+B、Windows は Ctrl+B', () => {
    const rows = keyRows().filter((r) => /一覧/.test(r.label));
    expect(rows.length, '一覧の行が無い').toBeGreaterThan(0);
    expect(rows.some((r) => macKey('B').test(r.mac) && ctrlKey('B').test(r.win))).toBe(true);
  });

  it('今までのキー（開く・保存・切り替え・検索）の行も、同じ表の列に残っている', () => {
    const rows = keyRows();
    for (const k of ['O', 'S', 'E', 'F']) {
      expect(
        rows.some((r) => macKey(k).test(r.mac) && ctrlKey(k).test(r.win)),
        `Cmd+${k} / Ctrl+${k}`,
      ).toBe(true);
    }
  });
});

describe('README:「できないこと」に H14 のうち利用者に関係するもの', () => {
  // この版の §6 T06 で、「タブの復元」「目次」の 2 項目を外した（できるようになったため。§2「期待値を変えてよい今のテスト」）
  it.each([
    ['タブの並べ替え', /並べ替え/],
    ['別のウィンドウへの移動', /別(?:の)?ウィンドウ/],
    ['一覧からの新規作成', /新規作成/],
    ['一覧からの名前の変更', /名前(?:の)?変更/],
    ['一覧からの削除', /削除/],
    ['複数のフォルダ', /複数(?:の)?フォルダ/],
    ['自動保存', /自動保存/],
    ['PDF 出力', /PDF/],
  ])('%s', (_name, re) => {
    expect(cannotPart().some((l) => re.test(l))).toBe(true);
  });

  it('一覧の中の検索ができないことが、同じ行に書いてある', () => {
    expect(cannotPart().some((l) => /一覧/.test(l) && /検索/.test(l))).toBe(true);
  });

  it('フォルダの中の変化を自動では一覧に出さない（監視しない）ことが、同じ行に書いてある', () => {
    // 「自動保存」「自動更新」（アプリの更新）の語では通らないように、「監視」か「自動で」「自動では」を求める
    expect(cannotPart().some((l) => /一覧|フォルダ/.test(l) && /監視|自動で/.test(l))).toBe(true);
  });

  it('編集モードではチェックを付け外しできないことが、同じ行に書いてある', () => {
    expect(cannotPart().some((l) => /編集/.test(l) && /チェック/.test(l))).toBe(true);
  });
});

// ---------------------------------------------------------------- 指示書 §6 T06（この版の動き）
// 一覧の未保存の印・スクロールの連動・切り替えても同じ所・新規作成・名前を付けて保存・Windows と macOS のメニュー・
// キーの表の 2 行・「できないこと」に H14 の残り。言い回しは決めない。要る語が「同じ 1 行」にあることを見る。
// 「できないこと」の中の行（例:「フォルダ一覧からの新規作成…はできません」）では、できることの説明として通らないようにする。
// 書き方の約束は設計メモ T06「実装の方針」。

const macShiftS = /(?:Cmd|Command|⌘)\s*[+＋]?\s*(?:Shift|⇧)\s*[+＋]?\s*S(?![A-Za-z])/;
const ctrlShiftS = /Ctrl\s*[+＋]\s*Shift\s*[+＋]\s*S(?![A-Za-z])/;
/** Cmd・Command・⌘ のどれか（macOS だけのキー） */
const anyCmd = /Cmd|Command|⌘/;

/** 「できないこと」の部分（cannotPartOf と同じ範囲）を除いた行 */
const outsideCannotOf = (ls: string[]): string[] => {
  let start = -1;
  ls.forEach((l, i) => {
    if (/^\s*#/.test(l) ? /できないこと/.test(l) : /\*\*[^*\n]*できないこと[^*\n]*\*\*/.test(l)) start = i;
  });
  if (start < 0) return ls.slice();
  const rest = ls.slice(start + 1);
  const endInRest = rest.findIndex((l) => /^#{1,2}\s/.test(l));
  const end = endInRest < 0 ? ls.length : start + 1 + endInRest;
  return [...ls.slice(0, start + 1), ...ls.slice(end)];
};
const outsideCannot = (): string[] => outsideCannotOf(lines());
/** 「できないこと」の外の、表の行でない行（キーの表の行だけで、本文の説明があることにしない。テストレビューの指摘 2） */
const proseOutsideCannot = (): string[] => outsideCannot().filter((l) => !/^\s*\|/.test(l));

const indentOf = (l: string): number => (/^\s*/.exec(l) ?? [''])[0].length;
/**
 * アプリのメニューの説明のかたまり（テストレビューの指摘 3）。`メニュー` を含む行（Finder の「情報を見る」の行を除く）ごとに、
 * - 見出しなら、次の同じか上の階層の見出しの前まで
 * - そうでなければ、その行と、続く「より深く字下げした行」「表の行」（空行をはさんだ表も）
 * を 1 つのかたまりにして、つなげた文字列を返す。
 */
const menuBlocksOf = (ls: string[]): string[] => {
  const blocks: string[] = [];
  ls.forEach((l, i) => {
    if (!/メニュー/.test(l) || /情報を見る/.test(l)) return;
    const h = /^\s*(#{1,6})\s/.exec(l);
    const level = h ? (h[1] ?? '').length : 0;
    const block = [l];
    for (let j = i + 1; j < ls.length; j++) {
      const m = ls[j] ?? '';
      if (h) {
        const hj = /^\s*(#{1,6})\s/.exec(m);
        if (hj && (hj[1] ?? '').length <= level) break;
        block.push(m);
        continue;
      }
      if (/^\s*\|/.test(m)) {
        block.push(m);
        continue;
      }
      if (m.trim() === '') {
        if (/^\s*\|/.test(ls[j + 1] ?? '')) continue;
        break;
      }
      if (indentOf(m) > indentOf(l)) {
        block.push(m);
        continue;
      }
      break;
    }
    blocks.push(block.join('\n'));
  });
  return blocks;
};

describe('道具そのものの確かめ（T06。見本の文で）', () => {
  it('outsideCannotOf: 「できないこと」の部分だけを除く。見出しの形でも。無ければ全部', () => {
    const a = ['## できること・できないこと', '- **できること**:', '  - x', '- **できないこと**:', '  - y', '  - z', '## 次', '- w'];
    expect(outsideCannotOf(a)).toEqual(['## できること・できないこと', '- **できること**:', '  - x', '- **できないこと**:', '## 次', '- w']);
    const b = ['# t', '## できないこと', '- y', '### 細目', '- z'];
    expect(outsideCannotOf(b)).toEqual(['# t', '## できないこと']);
    const c = ['## 使い方', '- a'];
    expect(outsideCannotOf(c)).toEqual(c);
  });

  it('menuBlocksOf: 1 行・字下げした箇条書き・表・見出しの形でかたまりにする。続く同じ深さの行や「情報を見る」の行は入れない', () => {
    expect(menuBlocksOf(['- **メニュー**: ファイル・編集・表示', '- 次の項目'])).toEqual(['- **メニュー**: ファイル・編集・表示']);
    expect(menuBlocksOf(['- **メニュー**:', '  - ファイル', '  - 編集', '- 表示モード'])).toEqual(['- **メニュー**:\n  - ファイル\n  - 編集']);
    expect(menuBlocksOf(['- メニュー:', '', '| 名前 |', '| --- |', '| ファイル |', '', '- 次'])).toEqual([
      '- メニュー:\n| 名前 |\n| --- |\n| ファイル |',
    ]);
    expect(menuBlocksOf(['## メニュー', '- ファイル', '### 細目', '- 編集', '## 次', '- 表示'])).toEqual([
      '## メニュー\n- ファイル\n### 細目\n- 編集',
    ]);
    expect(menuBlocksOf(['- Finder のメニューの「ファイル」→「情報を見る」', '  - 編集・表示'])).toEqual([]);
  });

  it('Shift+S の正規表現: Cmd+Shift+S・⌘⇧S・Ctrl+Shift+S に当たり、Cmd+S・Ctrl+S には当たらない', () => {
    expect(macShiftS.test('Cmd+Shift+S')).toBe(true);
    expect(macShiftS.test('⌘⇧S')).toBe(true);
    expect(macShiftS.test('Cmd+S')).toBe(false);
    expect(macShiftS.test('Cmd+Shift+Space')).toBe(false);
    expect(ctrlShiftS.test('Ctrl+Shift+S')).toBe(true);
    expect(ctrlShiftS.test('Ctrl+S')).toBe(false);
    // 今までの Cmd+S・Ctrl+S の正規表現は、Shift 付きには当たらない（保存の行と名前を付けて保存の行を取り違えない）
    expect(macKey('S').test('Cmd+Shift+S')).toBe(false);
    expect(ctrlKey('S').test('Ctrl+Shift+S')).toBe(false);
  });
});

describe('README: 一覧の未保存の印（§3、H6）', () => {
  it('一覧で、未保存のファイルに印（● か 太字）が付くことが、同じ行に書いてある', () => {
    expect(outsideCannot().some((l) => /一覧/.test(l) && /未保存/.test(l) && /●|太字/.test(l))).toBe(true);
  });
});

describe('README: スクロールの連動と、切り替えたときの位置（§4、H7・H8）', () => {
  it('編集モードで、編集画面と表示画面のスクロールが連動することが、同じ行に書いてある', () => {
    expect(
      outsideCannot().some((l) => /スクロール/.test(l) && /編集/.test(l) && /連動|合わせ|そろ|追従|ついて/.test(l)),
    ).toBe(true);
  });

  it('連動は、どちらを動かしても働く（両方向）ことが、スクロールと同じ行に書いてある', () => {
    expect(outsideCannot().some((l) => /スクロール/.test(l) && /どちら|両方|互い|双方/.test(l))).toBe(true);
  });

  it('閲覧と編集を切り替えても同じ所を見せることが、同じ行に書いてある', () => {
    expect(
      outsideCannot().some((l) => /切り替/.test(l) && /同じ(?:所|ところ|位置|場所|箇所)|読んでいた(?:所|ところ|位置|場所)/.test(l)),
    ).toBe(true);
  });
});

describe('README: 新規作成と、名前を付けて保存（§5.1、H9・H10）', () => {
  it('新規作成の説明が、「できないこと」の外にある（「無題」かタブと同じ行）', () => {
    expect(proseOutsideCannot().some((l) => /新規作成/.test(l) && /無題|タブ/.test(l))).toBe(true);
  });

  it('名前を付けて保存の説明が、「できないこと」の外の、キーの表でない所にある', () => {
    expect(proseOutsideCannot().some((l) => /名前を付けて保存/.test(l))).toBe(true);
  });

  it('「できないこと」で、新規作成ができないと書くのは一覧からのものだけ（H14）', () => {
    expect(cannotPart().filter((l) => /新規作成/.test(l) && !/一覧/.test(l))).toEqual([]);
  });

  it('「できないこと」に、名前を付けて保存が挙がっていない', () => {
    expect(cannotPart().filter((l) => /名前を付けて保存/.test(l))).toEqual([]);
  });
});

describe('README: キーの表に 新規作成 と 名前を付けて保存 の行（§6 T06）', () => {
  it('新規作成: macOS は Cmd+N、Windows は Ctrl+N', () => {
    const rows = keyRows().filter((r) => /新規作成/.test(r.label));
    expect(rows.length, '「新規作成」の行が無い').toBeGreaterThan(0);
    expect(rows.some((r) => macKey('N').test(r.mac) && ctrlKey('N').test(r.win))).toBe(true);
  });

  it('名前を付けて保存: macOS は Cmd+Shift+S、Windows は Ctrl+Shift+S', () => {
    const rows = keyRows().filter((r) => /名前を付けて保存/.test(r.label));
    expect(rows.length, '「名前を付けて保存」の行が無い').toBeGreaterThan(0);
    expect(rows.some((r) => macShiftS.test(r.mac) && ctrlShiftS.test(r.win))).toBe(true);
  });

  it('2 つの行の macOS の列に Ctrl を、Windows の列に Cmd を書いていない（macOS の Ctrl・Windows の Meta では動かない。§5.1）', () => {
    const rows = keyRows().filter((r) => /新規作成|名前を付けて保存/.test(r.label));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => /Ctrl/.test(r.mac) || anyCmd.test(r.win))).toEqual([]);
  });

  it('「保存」の行（Cmd+S / Ctrl+S）は、名前を付けて保存の行とは別に残っている', () => {
    const rows = keyRows().filter((r) => !/名前を付けて保存/.test(r.label));
    expect(rows.some((r) => /保存/.test(r.label) && macKey('S').test(r.mac) && ctrlKey('S').test(r.win))).toBe(true);
  });
});

describe('README: Windows と macOS のメニュー（§5.3）', () => {
  /** Finder の「メニューの「ファイル」→「情報を見る」」の行は、アプリのメニューの説明に数えない */
  const appMenuLines = (): string[] => outsideCannot().filter((l) => /メニュー/.test(l) && !/情報を見る/.test(l));

  it('Windows にもメニューがあることが、同じ行に書いてある', () => {
    expect(appMenuLines().some((l) => /Windows/.test(l))).toBe(true);
  });

  it('macOS のメニューのことが、同じ行に書いてある', () => {
    expect(appMenuLines().some((l) => /macOS/.test(l))).toBe(true);
  });

  it('メニューの「ファイル」「編集」「表示」の名前が、メニューの説明のかたまり（同じ行か、その下の箇条書き・表）に書いてある', () => {
    expect(menuBlocksOf(outsideCannot()).some((b) => /ファイル/.test(b) && /編集/.test(b) && /表示/.test(b))).toBe(true);
  });
});

describe('README:「できないこと」に、この版の H14 のうち利用者に関係するもの', () => {
  it('スクロールの連動を切る設定が無いことが、同じ行に書いてある', () => {
    expect(cannotPart().some((l) => /連動|スクロール/.test(l) && /切|オフ|止め/.test(l))).toBe(true);
  });

  it('カーソルの行の強調が無いことが、同じ行に書いてある', () => {
    expect(cannotPart().some((l) => /カーソル/.test(l) && /強調/.test(l))).toBe(true);
  });

  // この版の §6 T06 で「最近使ったファイルが無いことが書いてある」を外した（できるようになったため）。
  // 代わりに、下の「この版の §6 T06」の部分で、書いていないことを確かめる。

  it('メニューの項目の入れ替えができないことが、同じ行に書いてある', () => {
    expect(cannotPart().some((l) => /メニュー/.test(l) && /入れ替え|並べ替え|変更|カスタマイズ/.test(l))).toBe(true);
  });

  it('「できないこと」に、スクロールの連動そのものが挙がっていない（挙げてよいのは、切る設定だけ）', () => {
    expect(cannotPart().filter((l) => /連動|スクロール/.test(l) && !/切|オフ|止め/.test(l))).toEqual([]);
  });
});

// ---------------------------------------------------------------- この版の §6 T06（前回のタブの復元・最近使ったもの・目次）
// 言い回しは決めない。要る語が「同じ 1 行」にあることを見る。できることの説明は「できないこと」の外の、表でない行で探す。
// 書き方の約束は設計メモ T06「実装の方針」。

const macShiftO = /(?:Cmd|Command|⌘)\s*[+＋]?\s*(?:Shift|⇧)\s*[+＋]?\s*O(?![A-Za-z])/;
const ctrlShiftO = /Ctrl\s*[+＋]\s*Shift\s*[+＋]\s*O(?![A-Za-z])/;

/**
 * 「できないこと」で、この版でできるようになった機能（タブの復元・最近使ったファイル／フォルダ・目次）を、
 * 機能そのものとして挙げている書き方。後ろに「、」が続く（並べて挙げる）か、「はありません」「はできません」
 * 「には対応していません」が続くもの。「目次の折りたたみ」「最近使ったファイルのキー」「閉じたタブを開き直す」
 * 「「無題」の下書きの復元」のように、細かい機能を挙げる書き方は当たらない。
 */
const nowSupportedAsItem =
  /(?:タブ(?:の|を)復元|最近使った(?:ファイル|フォルダ)(?:の一覧)?|目次)(?=\s*(?:[、,，・]|や|など|(?:は|も)、?\s*(?:ありません|できません|ない|出ません)|に(?:は)?、?\s*対応していません|$))/;

/**
 * README のどこであっても、この版でできるようになった機能（タブの復元・最近使ったファイル／フォルダ・目次）が
 * 無い・できないと書いている形（テストレビューの指摘 5）。「「無題」のタブの復元はできません」のように、
 * 「」の」の後ろの（細かい機能を挙げる）書き方は当たらない。
 */
const nowSupportedDenied =
  /(?<!」の)(?:タブ(?:の|を)復元|最近使った(?:ファイル|フォルダ)(?:の一覧)?|目次)(?:は|も|には|に)、?\s*(?:ありません|できません|ない|無い|出ません|使えません|対応していません)/;

/**
 * タブそのものが戻らないと書いた打ち消しの形（v0.4.0 の「（タブは復元されません）」など。テストレビューの指摘 3・4）。
 * 「「無題」のタブは戻りません」のように、「」の」の後ろの（戻さないものを挙げる）書き方は当たらない。
 * 「前回のタブは復元されます」のような肯定の形も当たらない。
 */
const tabNotRestored = /(?<!」の)タブは、?\s*(?:復元され|戻り|戻され)ません/;

/**
 * 前回のタブの復元を説明している行（「できないこと」の外の、表でない行）。
 * v0.4.0 の「次に起動したときは前に開いていたフォルダが出ます（タブは復元されません）」の行では通らないように、
 * tabNotRestored の形を含む行は数えない。
 */
const restoreLines = (): string[] =>
  proseOutsideCannot().filter(
    (l) => /タブ/.test(l) && /前回|終了|起動/.test(l) && /戻|復元/.test(l) && !tabNotRestored.test(l),
  );

describe('道具そのものの確かめ（この版の T06。見本の文で）', () => {
  it('nowSupportedAsItem: 機能そのものとして挙げた書き方に当たる', () => {
    expect(nowSupportedAsItem.test('自動保存、PDF 出力、目次、検索時の置換には対応していません。')).toBe(true);
    expect(nowSupportedAsItem.test('タブの並べ替え、別ウィンドウへの移動、再起動時のタブの復元はできません。')).toBe(true);
    expect(nowSupportedAsItem.test('最近使ったファイルの一覧はありません。')).toBe(true);
    expect(nowSupportedAsItem.test('最近使ったフォルダはありません。')).toBe(true);
    expect(nowSupportedAsItem.test('目次には対応していません。')).toBe(true);
    // 並べて挙げる形（テストレビューの指摘 5）
    expect(nowSupportedAsItem.test('目次・検索時の置換には対応していません。')).toBe(true);
    expect(nowSupportedAsItem.test('自動保存、目次などには対応していません。')).toBe(true);
    expect(nowSupportedAsItem.test('目次や検索時の置換には対応していません。')).toBe(true);
  });

  it('nowSupportedDenied: 機能が無い・できないと書いた形に当たり、細かい機能や「できる」の説明には当たらない', () => {
    expect(nowSupportedDenied.test('目次には対応していません。')).toBe(true);
    expect(nowSupportedDenied.test('目次はありません。')).toBe(true);
    expect(nowSupportedDenied.test('目次はできません。')).toBe(true);
    expect(nowSupportedDenied.test('タブの復元には対応していません。')).toBe(true);
    expect(nowSupportedDenied.test('タブの復元はありません。')).toBe(true);
    expect(nowSupportedDenied.test('最近使ったファイルはありません。')).toBe(true);
    expect(nowSupportedDenied.test('最近使ったフォルダの一覧はありません。')).toBe(true);
    expect(nowSupportedDenied.test('「無題」のタブの復元はできません。')).toBe(false);
    expect(nowSupportedDenied.test('目次の折りたたみ・並べ替えや、文書への目次の書き込みはできません。')).toBe(false);
    expect(nowSupportedDenied.test('目次は左側の、フォルダの一覧の下の段に出ます。')).toBe(false);
    expect(nowSupportedDenied.test('一覧と目次の高さの割合は変えられません。')).toBe(false);
  });

  it('tabNotRestored: タブそのものの打ち消しに当たり、戻さないものを挙げる形や肯定の形には当たらない', () => {
    expect(tabNotRestored.test('次に起動したときは前に開いていたフォルダが出ます（タブは復元されません）。')).toBe(true);
    expect(tabNotRestored.test('前回のタブは戻りません。')).toBe(true);
    expect(tabNotRestored.test('起動すると、前回のタブは復元されます。')).toBe(false);
    expect(tabNotRestored.test('起動すると前回のタブが戻ります。「無題」のタブは戻りません。')).toBe(false);
    expect(tabNotRestored.test('「無題」、編集モード、取り消しの履歴は戻りません。')).toBe(false);
  });

  it('restoreLines の条件: 肯定の文や、「無題」のタブを挙げる文は、復元の説明として数える', () => {
    const isRestore = (l: string): boolean => /タブ/.test(l) && /前回|終了|起動/.test(l) && /戻|復元/.test(l) && !tabNotRestored.test(l);
    expect(isRestore('起動すると、前回のタブは復元されます。')).toBe(true);
    expect(isRestore('起動すると前回のタブが戻ります。「無題」のタブは戻りません。')).toBe(true);
    expect(isRestore('次に起動したときは前に開いていたフォルダが出ます（タブは復元されません）。')).toBe(false);
  });

  it('nowSupportedAsItem: 細かい機能を挙げる書き方（H16）には当たらない', () => {
    expect(nowSupportedAsItem.test('目次の折りたたみ・並べ替えや、文書への目次の書き込みはできません。')).toBe(false);
    expect(nowSupportedAsItem.test('閉じたタブを開き直すキー、「無題」の下書きの復元、読んでいた位置の復元はありません。')).toBe(false);
    expect(nowSupportedAsItem.test('最近使ったファイルのキーやボタンはありません。')).toBe(false);
    expect(nowSupportedAsItem.test('一覧と目次の高さの割合は変えられません。')).toBe(false);
  });

  it('Shift+O の正規表現: Cmd+Shift+O・⌘⇧O・Ctrl+Shift+O に当たり、Cmd+O・Ctrl+O には当たらない', () => {
    expect(macShiftO.test('Cmd+Shift+O')).toBe(true);
    expect(macShiftO.test('⌘⇧O')).toBe(true);
    expect(macShiftO.test('Cmd+O')).toBe(false);
    expect(ctrlShiftO.test('Ctrl+Shift+O')).toBe(true);
    expect(ctrlShiftO.test('Ctrl+O')).toBe(false);
    // 「開く」の正規表現は、Shift 付きには当たらない（開くの行と目次の行を取り違えない）
    expect(macKey('O').test('Cmd+Shift+O')).toBe(false);
    expect(ctrlKey('O').test('Ctrl+Shift+O')).toBe(false);
  });
});

describe('README: 前回のタブの復元（§3.4、H8〜H10）', () => {
  it('起動すると前回のタブが戻ることが、同じ行に書いてある（タブ・前回か起動・戻るか復元）', () => {
    expect(restoreLines().length, '前回のタブの復元の説明が無い').toBeGreaterThan(0);
  });

  it('「無題」は戻さないことが、復元の説明と同じ行に書いてある（H8）', () => {
    expect(restoreLines().some((l) => /無題/.test(l))).toBe(true);
  });

  it('閲覧モードで戻す（編集モードは戻さない）ことが、復元の説明と同じ行に書いてある（H8）', () => {
    expect(restoreLines().some((l) => /閲覧モード|編集モード/.test(l))).toBe(true);
  });

  it('取り消しの履歴は戻さないことが、復元の説明と同じ行に書いてある（H8）', () => {
    expect(restoreLines().some((l) => /取り消し|アンドゥ|元に戻す/.test(l))).toBe(true);
  });

  it('「（タブは復元されません）」などの古い説明が残っていない', () => {
    // 禁じるのはタブそのものの打ち消しだけ（「読んでいた位置は復元されません」などの H16 の書き方は通す。テストレビューの指摘 4）
    expect(readme()).not.toMatch(tabNotRestored);
    expect(readme()).not.toMatch(/(?<!」の)タブ(?:の|を)?復元(?:は|が)?、?(?:でき|し)ません/);
  });
});

describe('README: 最近使ったファイル・フォルダ（§4、H7・H11）', () => {
  it('「最近使ったファイル」がメニューから選べることが、同じ行に書いてある', () => {
    expect(proseOutsideCannot().some((l) => /最近使ったファイル/.test(l) && /メニュー/.test(l))).toBe(true);
  });

  it('「最近使ったフォルダ」の説明がある', () => {
    expect(proseOutsideCannot().some((l) => /最近使ったフォルダ/.test(l))).toBe(true);
  });

  it('10 件までであることが、「最近」と同じ行に書いてある', () => {
    expect(proseOutsideCannot().some((l) => /最近/.test(l) && /(?<![0-9０-９])(?:10|１０)\s*件/.test(l))).toBe(true);
  });

  it('「一覧を消去」の説明が、「最近」と同じ行にある', () => {
    expect(proseOutsideCannot().some((l) => /一覧を消去/.test(l) && /最近/.test(l))).toBe(true);
  });

  it('記録はパソコンの中だけにあること（外へ送らない）が、同じ行に書いてある（H7・H15）', () => {
    expect(
      proseOutsideCannot().some(
        (l) =>
          /最近|記録|履歴/.test(l) &&
          /パソコン|PC|コンピューター|コンピュータ|端末|ローカル/.test(l) &&
          /だけ|のみ|送(?:信し|り)ません|出ません|外に/.test(l),
      ),
    ).toBe(true);
  });

  it('「最近使ったファイルの一覧はありません」などの古い説明が残っていない', () => {
    expect(readme()).not.toMatch(/最近使った(?:ファイル|フォルダ)の一覧は、?(?:ありません|無い|ない)/);
  });
});

describe('README: 目次（§5、H13）', () => {
  it('目次が左側の、フォルダの一覧の下の段に出ることが、同じ行に書いてある', () => {
    expect(proseOutsideCannot().some((l) => /目次/.test(l) && /左/.test(l) && /一覧/.test(l) && /下/.test(l))).toBe(true);
  });

  it('片方だけなら 1 段になることが、目次と同じ行に書いてある', () => {
    expect(proseOutsideCannot().some((l) => /目次/.test(l) && /片方|どちらか|一方/.test(l))).toBe(true);
  });

  it('見出しを押すとそこへ移ることが、目次と同じ行に書いてある', () => {
    expect(
      proseOutsideCannot().some((l) => /目次/.test(l) && /見出し/.test(l) && /押|クリック/.test(l) && /移|ジャンプ|飛|スクロール/.test(l)),
    ).toBe(true);
  });

  it('今いる所に印が付くことが、目次と同じ行に書いてある', () => {
    expect(
      proseOutsideCannot().some((l) => /目次/.test(l) && /今いる|現在|読んでいる|見ている/.test(l) && /印|強調|色|示/.test(l)),
    ).toBe(true);
  });
});

describe('README: キーの表に「目次を出す・隠す」の行（§5.4）', () => {
  it('目次: macOS は Cmd+Shift+O、Windows は Ctrl+Shift+O', () => {
    const rows = keyRows().filter((r) => /目次/.test(r.label));
    expect(rows.length, '「目次」の行が無い').toBeGreaterThan(0);
    expect(rows.some((r) => macShiftO.test(r.mac) && ctrlShiftO.test(r.win))).toBe(true);
  });

  it('目次の行の macOS の列に Ctrl を、Windows の列に Cmd を書いていない（§5.4）', () => {
    const rows = keyRows().filter((r) => /目次/.test(r.label));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => /Ctrl/.test(r.mac) || anyCmd.test(r.win))).toEqual([]);
  });

  it('「開く」の行（Cmd+O / Ctrl+O）は、目次の行とは別に残っている', () => {
    const rows = keyRows().filter((r) => !/目次/.test(r.label));
    expect(rows.some((r) => /開く/.test(r.label) && macKey('O').test(r.mac) && ctrlKey('O').test(r.win))).toBe(true);
  });
});

describe('README:「できないこと」を、この版に合わせる（§6 T06、H16）', () => {
  it('「できないこと」に、タブの復元・最近使ったファイル／フォルダ・目次そのものが挙がっていない', () => {
    const part = cannotPart();
    expect(part.length, '「できないこと」が見つからない').toBeGreaterThan(0);
    expect(part.filter((l) => nowSupportedAsItem.test(l))).toEqual([]);
  });

  it('README のどこにも、タブの復元・最近使ったファイル／フォルダ・目次が無い・できないと書いていない（テストレビューの指摘 5）', () => {
    expect(lines().filter((l) => nowSupportedDenied.test(l))).toEqual([]);
  });

  it.each([
    ['閉じたタブを開き直すこと', /閉じたタブ/, /開き直|もう一度開|再び開|戻/],
    ['文書の中の見出しへのリンクで移ること', /リンク/, /見出し/],
    ['「無題」の下書きの復元', /無題/, /復元|戻|残/],
    ['読んでいた位置の復元', /位置|読んでいた所|見ていた所/, /復元|戻/],
    ['目次の折りたたみ', /目次/, /折りたた|折り畳/],
    ['目次の並べ替え', /目次/, /並べ替え/],
    ['目次の文書への書き込み', /目次/, /書き込|書き出|挿入|差し込/],
    // T08 で「一覧と目次の高さの割合を変えること」を外した（境目で変えられるようになった。§6 T08「README」）
  ])('「できないこと」に、%s が同じ行に書いてある', (_name, a, b) => {
    expect(cannotPart().some((l) => a.test(l) && b.test(l))).toBe(true);
  });

  it('「できないこと」に自動保存が残っている（H16）', () => {
    expect(cannotPart().some((l) => /自動保存/.test(l))).toBe(true);
  });
});

// T08 で足した（指示書 §6 T08「README」）。言い回しは決めず、同じ行に要る言葉があることを見る
describe('README: 左側の段（§5.6、§6 T08）', () => {
  it('段の見出しで開け閉めできることが、同じ行に書いてある（「段」「見出し」と、畳む・閉じる・開け閉め）', () => {
    expect(proseOutsideCannot().some((l) => /段/.test(l) && /見出し/.test(l) && /畳|折りたた|折り畳|閉/.test(l))).toBe(true);
  });

  it('段の境目で高さを変えられることが、同じ行に書いてある', () => {
    expect(proseOutsideCannot().some((l) => /境目/.test(l) && /高さ/.test(l))).toBe(true);
  });

  it('Cmd+B / Ctrl+B と「表示」メニューで、左側全体を出し入れできることが、同じ行に書いてある', () => {
    expect(
      proseOutsideCannot().some(
        (l) => macKey('B').test(l) && ctrlKey('B').test(l) && /表示/.test(l) && /メニュー/.test(l) && /左側|サイドバー/.test(l),
      ),
    ).toBe(true);
  });

  it('ツールバーの「一覧」「目次」ボタンの説明と、高さの割合を変えられないという文が無い', () => {
    expect(readme()).not.toMatch(/「一覧」ボタン|「目次」ボタン/);
    expect(lines().filter((l) => /高さ|割合|比率/.test(l) && /変えられません|変更できません|できません/.test(l))).toEqual([]);
  });

  it('キーの表の Cmd+B / Ctrl+B の行の名前に「一覧」が残っている（例: 「サイドバー（一覧と目次）を出す・隠す」）', () => {
    const rows = keyRows().filter((r) => macKey('B').test(r.mac) && ctrlKey('B').test(r.win));
    expect(rows.length, 'Cmd+B / Ctrl+B の行が無い').toBeGreaterThan(0);
    expect(rows.every((r) => /一覧/.test(r.label))).toBe(true);
  });
});
