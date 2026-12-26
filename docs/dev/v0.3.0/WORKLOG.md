# v0.3.0 作業記録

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

## T01 設計  (2026-12-26 09:17)
- 変更ファイル: docs/dev/v0.3.0/design/T01.md, tests/tabs.test.ts, tests/file-key-rust.test.ts, tests/file-key-wiring.test.ts
- 判断したこと:
  - タブごとに `createSession` を 1 つ持ち、開くたびに新しいセッションで開く（今のセッションで開くと未保存の確かめが出るため）。「別のタブで開いているファイルへは保存しない」は、タブごとに `pickSavePath` を包んで確かめる形にした（`SessionDeps`・`FileAccess` に項目を足さずに済む）。
  - 対象外の拡張子の「まとめて 1 回」の知らせには、対象外のファイル名をすべて入れることにした（v0.2.0 のドロップの知らせと同じく、どれが開かなかったか分かるように）。
  - 見ていない未保存のタブを閉じた後に、どのタブを見るか、3 つ以上が同じ名前のときの `hint` のそろえ方は、指示書に無いのでテストしない。
  - `main.rs` のコマンドと `tauriFileKey` は、Tauri を動かさずには試せないので、ソースの文字で確かめるテストにした（`tests/launch-config.test.ts` と同じやり方）。
  - 書いたテストが満たせることを、コミットされない仮の実装（作業用の場所）で確かめた: `tabs.test.ts` 65 件、`file-key-rust.test.ts` 9 件が通り、型検査も通った。`fileKey` の `null` どうしを同じにする誤りと、開くを直列にしない誤りを入れると、それぞれ 3 件が落ちた。
  - 実装の前は 3 ファイルとも、「`src/core/tabs` が無い」「`file_key` が無い」「コマンドが無い」で落ちることを確かめた。`npx tsc --noEmit` の誤りは `Cannot find module '../src/core/tabs'` だけ。
- 外部の事実: `MetadataExt::dev`・`ino` — https://doc.rust-lang.org/std/os/unix/fs/trait.MetadataExt.html（2026-12-26）。`fs::metadata` はリンクをたどる — https://doc.rust-lang.org/std/fs/fn.metadata.html（2026-12-26）。`fs::canonicalize` — https://doc.rust-lang.org/std/fs/fn.canonicalize.html（2026-12-26）。コマンドの引数名・戻り値・登録・async の制約 — https://v2.tauri.app/develop/calling-rust/（2026-12-26）。`fs_scope().is_allowed` は既存の `read_image` と同じ形（docs.rs は 404）。
- 未解決: Windows の `canonicalize` が大文字小文字だけ違うパスを同じ文字列にそろえるかは未確認（Windows の実機で人が確かめる。そろわなくても内容は失わない）。`Option` の `None` が JS で `null` になることは Tauri の文書に無く未確認（`tauriFileKey` は `?? null` と `catch` で `null` に倒す）。
- テストレビューへの対応（2026-12-26 09:30）: 採用 4 件・却下 0 件。
  - `confirmCloseAll` で「無題」の保存先の選択を取り消したら止まって `false` になるテストを足した。
  - `hint` のテストを足した: 同じ名前が 3 つ（すぐ上のフォルダで見分けが付くものは値で、段数が違うものは「空でない・互いに違う・フォルダの並びの末尾」で）、片方がもう片方の途中のフォルダ、片方がいちばん上、フォルダの並びが同じ別のパス（止まらないこと）。`k` の探索に上限を付けることを設計メモに書いた。
  - `file-key-wiring.test.ts` で、`canonicalize` をファイル全体ではなく `#[cfg(not(unix))]` の `file_key` の中で探すようにした（今ある `resolve_image` の分で通ってしまうため）。`#[cfg(unix)]` の側は `.dev()`・`.ino()` を確かめる。
  - 作業用の仮の実装で `tabs.test.ts` 71 件が通り、仮の `paths.rs` に同じ抜き出しを当てて通ることを確かめた。実装の前は新しいテストも落ちる。`npx tsc --noEmit` の誤りは `Cannot find module '../src/core/tabs'` だけ。
  - 未解決: いちばん上のフォルダのファイルの `hint` の文字（`''` など）と、同じ名前が 3 つ以上のときに段数を全員でそろえるかは、指示書に無いので決めていない（T02 の画面で人が見る）。

## T01 実装  (2026-12-26 09:28)
- 変更ファイル: src/core/session.ts, src/core/tabs.ts, src/platform/tauri-file-key.ts, src-tauri/src/paths.rs, src-tauri/src/main.rs
- 判断したこと:
  - `src/core/tabs.ts` の `createTabs` は、開く操作のたびに新しいセッションを作成して `openPath` を呼び、配列へ組み込む前の初期化中の `onChange` 通知を抑止して、配列更新・アクティブタブ切り替え後に `deps.onChange()` を呼ぶ形にした。
  - `computeHints` は同じ名前かつ `path !== null` のタブ群ごとに末尾 `k` 個（`k = 1..maxLen`）で衝突しない最短のフォルダ並びを選び、全フォルダが一致する場合は `dirs.join('/')` を返して停止しないようにした。
  - `save` と `checkExternalChange` は呼び出し時点のアクティブタブを変数に保持してから `serial` に積む形にした。
  - `src-tauri/src/paths.rs` の `file_key` と `src-tauri/src/main.rs` の `file_key` コマンド、`src/platform/tauri-file-key.ts` の `tauriFileKey` は設計メモのとおり実装した。
- 未解決: `npx tsc --noEmit` はサンドボックス制限（exit code 255）により未実行のため、後続スクリプトの型検査・テスト・ビルドで検証する。
