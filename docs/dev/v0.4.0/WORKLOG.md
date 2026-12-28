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
