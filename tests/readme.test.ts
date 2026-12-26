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
  it.each([
    ['タブの並べ替え', /並べ替え/],
    ['タブの復元', /復元/],
    ['別のウィンドウへの移動', /別(?:の)?ウィンドウ/],
    ['一覧からの新規作成', /新規作成/],
    ['一覧からの名前の変更', /名前(?:の)?変更/],
    ['一覧からの削除', /削除/],
    ['複数のフォルダ', /複数(?:の)?フォルダ/],
    ['自動保存', /自動保存/],
    ['PDF 出力', /PDF/],
    ['目次', /目次/],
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
