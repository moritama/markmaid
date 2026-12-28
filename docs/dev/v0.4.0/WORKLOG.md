# v0.4.0 作業記録

各工程の終わりに、次の形式で追記してください。完了報告書の材料になります。このファイルはコミットされ、公開されるので、ユーザー名・ローカルパスは書かないでください（担当は「設計とテストの担当」「実装の担当」と書く）。

```
## T00 設計  (YYYY-MM-DD HH:MM)
- 変更ファイル: <path>, <path>
- 判断したこと: <指示書に書かれていなかったことをどう決めたか>
- 外部の事実: <事実 — 一次資料の URL（確認日）。無ければ「なし」>
- 未解決: <あれば>

## T00 実装  (YYYY-MM-DD HH:MM)
- 変更ファイル: <path>, <path>
- 判断したこと: <…>
- 未解決: <あれば>
```

---

## T01 設計  (2026-12-28 09:22)
- 変更ファイル: docs/dev/v0.4.0/design/T01.md, tests/dirty-marks.test.ts, tests/folder-list-marks.test.ts, tests/dirty-marks-wiring.test.ts
- 判断したこと:
  - フォルダの中かどうかは、パスを `/` と `\` で名前に分け、名前ごとに `samePath` で比べる（`/d/ab` は `/d/a` の中にならない）。`.` で始まる名前と `node_modules` は、フォルダの行より下の名前だけで見る
  - `node_modules` を「含まない」は、Rust の一覧（`skipped`）と同じく、名前が等しいものと解釈した（`node_modules_x` の中は数える）
  - `samePath` で `/` と `\` を同じとみなすかは §3 に無いので、テストで決めない
  - `.txt` のファイルの行が来ても、印を付けない（§3「数えるのは .md・.markdown だけ」）
  - `render` で印が無い行は `data-mark` を外す。`marks` を省いた呼び出しも「印なし」として外す
  - 「描き直すのは変わったときだけ」は、`#sidebar` の DOM の変更が 0 件であることを `MutationObserver` で確かめる（実装の内部の関数に頼らない）
  - main.ts のテストは、エディタを偽物にして onChange を手で呼ぶ（打つ・元に戻す）。CodeMirror に頼らない
  - 既存のテストは変えていない
- 外部の事実: `String.prototype.normalize` の形と、NFC・NFD の比較 — https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/normalize（2026-12-28）。`font-weight: bold` は 700 — https://developer.mozilla.org/en-US/docs/Web/CSS/font-weight（2026-12-28）。`::before` の文字が `textContent` に入らないことは未確認（テストは jsdom で `textContent` を直接確かめる）
- 未解決: なし。型検査は、まだ無い `src/core/dirty-marks` と、`render` の 4 つ目の引数のエラーだけ（実装の後に消える）。実装の後の型を、仮の実装で試すことはできなかった（書き込める場所の外になるため）。手で型を確かめた
- テストレビューへの対応: 採用 2 件・却下 0 件（閉じたフォルダの中の .txt の結合テストを追加、知らせの行のテストのフォルダを閉じた状態に。詳しくは design/T01.md「テストレビューへの対応」）

## T01 実装  (2026-12-28 09:35)
- 変更ファイル: src/core/dirty-marks.ts, src/ui/folder-list.ts, src/ui/style.css, src/main.ts
- 判断したこと:
  - `dirtyMarks` では `.md` / `.markdown`（大文字小文字を区別しない）のみを数え、ファイルの行は `samePath` で一致判定、閉じたフォルダはセグメント配列に分解してフォルダ行より下層に `.` 始まりや `node_modules` を含まないかを判定した
  - `FolderList.render` の第 4 引数 `marks` は省略可能（`ReadonlyMap<string, RowMark>`）とし、印が無い場合は `data-mark` 属性を外して既存の要素を再利用し、`aria-current` の比較にも `samePath` を使うようにした
  - `main.ts` では `activePath` と `dirtyPaths` のソート済み配列からなる `lastSidebarKey` を保持し、`sync()` では鍵が変わったときのみ `renderSidebar()` を呼ぶようにした（`tree` の `onChange` 等では引き続き毎回描画する）
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` で型エラーなし。Vitest / ビルドはスクリプト側で実行）

## T02 設計  (2026-12-28 09:39)
- 変更ファイル: docs/dev/v0.4.0/design/T02.md, tests/line-map.test.ts, tests/markdown-lines.test.ts, tests/preview-lines.test.ts
- 判断したこと:
  - `lineToken` を渡さないときの「1 文字も違わない」は、今のコードで記録した出力と `toBe` で比べる。渡したときは、目印を除いた DOM を、要素の間の空白をならして比べる（渡したときの空白は §4.1 に無い）
  - 同じ行・同じ位置の点が続くときの値は、前後の点の値の範囲のどれでもよいとした（§4.2 は有限であることだけを決めている）。点が 1 個のときは、どこでもその点の値
  - 二分探索は「点が 10,000 個で `line`・`top` を 100 回未満」で確かめる
  - 置き換わった図・画像は「含めないか、置き換わった後の要素」のどちらでもよいテストにした（`root` の中の要素だけ、それ以外の行が全部ある、順番）
  - 目印の次に要素が無いまとまり（無害化で消えた HTML、HTML の要素の中で終わる）は、飛ばしてよいとした。後のまとまりの行がずれないことだけを確かめる
  - `scrollTopFor` は `box.scrollTop` に左右されない
  - テストが正しい実装で通ることを、コミットしない仮の実装（`src/` は変えていない）で確かめた。新しい 3 ファイルの 67 件と、既存の全テストが通った。仮の実装の無い今は、新しいテストは「機能がまだ無い」理由で失敗する
  - 既存のテストは変えていない
- 外部の事実: marked 18.4.4 の `Marked#lexer`・`Marked#parser`・`TokensList`・`Tokens.HTML` の形 — `node_modules/marked/lib/marked.d.ts`（package-lock.json の版、2026-12-28）。`space`・`def`・`html` のトークンの `raw` の実際の形 — jsdom の Vitest で実行した結果（2026-12-28）。ほかは §7.1
- 未解決: なし。型検査の残りは、まだ無い `src/core/line-map`、`renderMarkdown` の `lineToken`、`Preview.lines` のエラーだけ（実装の後に消える）
- テストレビューへの対応: 採用 1 件・却下 1 件。採用は「画面の文字」のテストを、要素の間の空白をならして比べる形に（空白以外の文字は厳密に比べる）。却下は `lineAtTop` の有限性の確かめの抜けの指摘で、今のテストに既にある。詳しくは設計メモの「テストレビューへの対応」

## T02 実装  (2026-12-28 09:50)
- 変更ファイル: src/core/line-map.ts, src/core/markdown.ts, src/ui/preview.ts
- 判断したこと:
  - `src/core/line-map.ts` の `topOfLine` / `lineAtTop` は共通の二分探索・補間関数 `interpolate` で実装し、`count <= 0` や `NaN` は点を読まず `0`、同値点区間はゼロ除算せず `other(lo)` を返すようにした。`referenceTop` / `scrollTopFor` も `max <= 0`（および `zone <= 0`）を先に扱い、`scrollTopFor` は `0..max` に収めた
  - `src/core/markdown.ts` では `lineToken === undefined` のとき既存の `marked.parse(source)` をそのまま使い、`lineToken` 指定時のみ `marked.lexer(source)` の最上位トークン列（`space`・`def` 以外）の直前に `<i data-line="…"></i>` を差し込み、`links` を引き継いで `marked.parser` に渡した
  - `src/ui/preview.ts` では `Preview.lines` を任意メソッドとして追加し、`update` ごとに `createTaskToken()` で新しい `lineToken` を生成して `renderMarkdown` に渡した。`template` 内で本物の目印と直後の要素（別の本物の目印や `null` は除外）を記録してから目印を除去し、`root.replaceChildren` の直後に `total` と `blocks` を更新した。`lines()` は `root.contains(b.element)` で画面内の要素のみを新しい配列として返す
  - `data-task` と `data-line` のトークン番号解析を共通ヘルパー `parseTokenNumber` に統合した
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` で型エラーなし。Vitest / ビルドはスクリプト側で実行）
