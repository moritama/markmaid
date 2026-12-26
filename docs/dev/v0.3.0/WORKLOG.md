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

## T02 設計  (2026-12-26 09:58)
- 変更ファイル: docs/dev/v0.3.0/design/T02.md, tests/tab-bar.test.ts, tests/shortcuts-tabs.test.ts, tests/workspace-tabs.test.ts, tests/editor-tabs.test.ts, tests/tabs-wiring.test.ts, tests/tabs-static.test.ts
- 判断したこと:
  - `main.ts` のつなぎは、`index.html` と `main.ts` を本物のまま動かし、`src/platform/` の部品だけを今の export 名の偽物に差し替えて確かめる（`tests/app-version.test.ts` と同じやり方）。エディタは本物の CodeMirror で、取り消しは Mod+Z のキーで行う。テストを 1 件ずつ独立させるため、`main.ts` が `window`・`document` に付けた受け手を、試験の後に外す。
  - 2 秒ごとの外での変更の確かめは、偽のタイマーにせず `setInterval` を差し替えて、試験の中で呼ぶ。偽のタイマーでは `vi.waitFor` が待つたびに時間を進め、見ていないタブの確かめが知らないうちに動いて、テストが誤った理由で通った（わざと誤りを入れた仮の実装で気づいた）。
  - 「待っている間に別のタブへ移っていたら、そのタブのモードを変えない」の「そのタブ」は、移った先のタブと解釈した。元のタブは編集モードのまま残るので、戻ったときに `showTab(…, 'edit')` が失敗したら閲覧モードに戻して知らせる、とした（エディタの無い編集モードを出さない）。
  - スクロールの位置は、描き終える前に離れたタブの分を上書きしないこととした（Ctrl+Tab を押し続けると、前のタブの位置で上書きされる）。
  - 閲覧モードのタブへすぐ移ったときにエディタを読み込むかは、どちらでもよいとした（H12 と今の `setMode` の動きの両方を許す）。最初に「読み込む」ことを求めていたテストを、仮の実装を書いていて書きすぎと気づき、直した。
  - 中ボタンは、× の上でも 1 回だけ閉じる。`.tab-hint` は `.tab-label` の中に置く。`.tab-label`・`.tab-close` は `<button>`。
  - `main.ts` の `forgetTab` の呼び出しと `.preview-pane` を `scroller` に渡すことは、`id` を使い回さないので動きからは見えず、ソースの文字で確かめる。
  - 書いたテストが満たせることを、コミットされない仮の実装（作業用の場所）で確かめた: 新しい 6 ファイルの 98 件、総合チェックの T02 の 8 件、関係する今のテスト（workspace・editor・app-version・find-wiring・find-bar・preview・preview-find・shortcuts・shortcuts-find・tabs・session）が通り、`tests/` を含めた型検査も通った。わざと誤りを入れた仮の実装（スクロールの位置を古い `showTab` が戻す、履歴をタブごとに取っておかない、失敗の後に移った先のモードを変える、切り替えで外での変更を調べない、エラーの文を消さない・検索欄を閉じない）では、それぞれ落ちた。
  - 実装の前は、6 ファイルとも「関数・モジュール・要素が無い」ことで落ちる（74 件が落ち、`tab-bar.test.ts` はファイルごと読み込めない。前から通る 9 件は今の動きを守るもの）。`npx tsc --noEmit` の誤りは、`tabKeyFor`・`src/ui/tab-bar`・`EditorHandle.show`／`forget`・`Workspace.showTab`／`forgetTab`・`WorkspaceDeps.scroller` が無いことだけ。
- 外部の事実: `MenuItem::with_id`・`Submenu::with_items`・`Builder::on_menu_event`・`MenuId` の比べ方・`Emitter::emit` — https://docs.rs/tauri/2.13.1/tauri/（2026-12-26）。`listen` の形 — `node_modules/@tauri-apps/api/event.d.ts`（2.13.0）。`EditorState.create`・`view.setState`・`EditorViewConfig.state` — `node_modules/@codemirror/{state,view}`（6.7.6・6.44.4）。`auxclick`・`MouseEvent.button`・`scrollIntoView` — MDN（2026-12-26）。`vi.waitFor` は偽のタイマーの時間を進める — https://vitest.dev/api/vi.html#vi-waitfor（2026-12-26）。
- 未解決: `auxclick` の Safari での対応（18.2 から）を原文で確かめられなかった。古い macOS では中ボタンで閉じられないかもしれない（朝の目視で確かめる。閉じられないだけで内容は失わない）。
- テストレビューへの対応（2026-12-26 10:05）: 採用 5 件・却下 0 件。
  - 閲覧モードのタブどうしで切り替えると、検索欄を閉じずに新しい内容で探し直すテストを足した（`tabs-wiring`）。
  - Ctrl+S で見ているタブだけを保存し、● が消えるテストを足した（`tabs-wiring`）。
  - 見ているタブを `forget` してから別のタブを `show` しても、閉じたタブの状態を取っておかないテストを足した（`editor-tabs`）。
  - `workspace-tabs` の「読み込みを待つ間」の 2 件を、`loadEditor` が呼ばれてから 2 回目の `showTab` を呼ぶ形に直した（前の形では、待つ間の切り替えを通っていなかった）。
  - `tabs-wiring` の「読み込みを待つ間に別のタブへ移っていたら…」を、`createEditor` が呼ばれたことを待たない形に直した（H12 で許している、エディタを作らない実装を落としていた）。エディタのモジュールを先に読み込み、処理を流しきってから確かめる。`vi.mock` の factory は `vi.resetModules` の後に作り直されないことを試しのテストで確かめた（試しのテストは消した）。
  - 実装の前は、足した・直したテストも、実装が無いことで落ちる。`npx tsc --noEmit` の誤りは、まだ無いものだけ。仮の実装は手元に無いので、足したテストが設計メモの実装で通ることは実行しては確かめていない（流れをたどって確かめた）。

## T02 実装  (2026-12-26 10:12)
- 変更ファイル: src/ui/tab-bar.ts, src/core/shortcuts.ts, src/ui/workspace.ts, src/ui/editor.ts, src/platform/tauri-menu.ts, src/main.ts, index.html, src/ui/style.css, src-tauri/src/main.rs
- 判断したこと:
  - `src/ui/tab-bar.ts` の `createTabBar` はコンテナ `#tab-bar` に 1 回だけ `click`・`auxclick`・`mousedown`（Windows WebView2 での中ボタン自動スクロール抑止）の受け手を付け、`render` で要素を組み立てて見ているタブの要素に `scrollIntoView?.({ block: 'nearest', inline: 'nearest' })` を呼ぶ形にした。文字と属性はすべて `textContent` と `setAttribute` で設定した。
  - `src/ui/editor.ts` は `EditorState` をタブごとに保持し、`freshDoc` で生成直後の状態と `forget` 後の状態を区別して、閉じたタブの履歴が残らないようにした。`setText` も `view.setState` を使って履歴を破棄しつつ `.cm-editor` を 1 つに保った。
  - `src/ui/workspace.ts` は `showTab` の先頭で `render.cancel()` を呼び、`generation` と `restored` により古い `showTab` のスクロール・表示の遅れ上書きと、描画未完了で離れたタブのスクロール位置上書きを防いだ。
  - `src/main.ts` は `createSession` を `createTabs` に置き換え、`checkExternal` に `recheck` フラグを設けて確認中のタブ切り替え後に再確認できるようにした。エディタ読み込み失敗時は同じタブが編集モードのままのときだけ閲覧モードへ戻して知らせる。
  - `src-tauri/src/main.rs` の `macos_menu` から `close_window` を 2 か所とも外し、「ファイル」に「タブを閉じる」（`CmdOrCtrl+W`）を追加して `markmaid://close-tab` を `emit` するようにした。
- 未解決: `npx tsc --noEmit` はサンドボックス制限（exit code 255）により未実行のため、後続スクリプトの型検査・テスト・ビルド・`cargo check` で検証する。

## T08 設計  (2026-12-26 14:22)
- 変更ファイル: docs/dev/v0.3.0/design/T08.md, tests/workspace-scroll-draw.test.ts（新規）
- 判断したこと:
  - 偽のプレビューは本物と同じく `update` を呼んだときに本文が入り、図の描き終わりはテストが手で決める。偽のスクロールの要素は、ブラウザと同じく届かない値を届く最大の位置に収める（CSSOM View）。これで「本文だけでは届かず、図で届く」場合と、「位置を合わせるのは `update` を呼んだ後」を確かめられる。
  - 「動いていない」は、合わせた直後に読み返した `scrollTop` と今の値が同じこと、とした。`scroll` イベントは、プログラムで位置を変えても後から来るので使わない。
  - 描き終える前に離れたタブは、動いていなければ合わせたかった値を、動いていれば今の値を覚える。
  - エディタは図を待たずに出すので、その読み込みの失敗も図を待たずに返す、と解釈した（`main.ts` の「閲覧モードに戻して知らせる」が図の分だけ遅れず、未処理の失敗にもならない）。
  - 件数と順番: 3 つのタブを描き終える前に続けて切り替え、新しい順に描き終わる場合、古い方・新しい方のどちらが先に描き終わる場合、エディタの読み込みと図のどちらが先に終わる場合を分けた。
  - 設計メモの方針の仮の実装（コミットしない作業用の場所 `.agy-out/scratch/`）で、新しいテスト（CSS の 1 件を除く）と `tests/workspace-tabs.test.ts`・`tests/workspace.test.ts` が通った。わざと誤りを入れた仮の実装（離れるときに収められた値を覚える、描き終わりで動いていても合わせ直す、古い `showTab` が描き終わりで位置を変える、図を待ってからエディタの失敗を返す）では落ちた（前の 3 つは一緒に入れて 5 件が落ち、4 つ目は単独で 1 件が落ちた。3 つを 1 つずつは試していない）。
  - 実装の前は 23 件中 21 件が「機能が無い」ことで落ちる。通る 2 件は今の動きを守るもの。`npx tsc --noEmit` は誤り無し。既存のテストの期待値は変えていない。
- 外部の事実: `scrollTop` の setter は値を収める — https://drafts.csswg.org/cssom-view/#dom-element-scrolltop（2026-12-26）。`overflow-anchor: none` の意味と初期値 — https://developer.mozilla.org/en-US/docs/Web/CSS/overflow-anchor（2026-12-26）。
- 未解決: `overflow-anchor` の WebView2・WKWebView での対応の版は未確認（対応していなければ無視されるだけ）。朝の目視で、戻るたびに下へずれないことを確かめる。`.agy-out/scratch/` は作業用の写しなので、消してよい。
- テストレビューへの対応（2026-12-26）: 採用 1 件・却下 0 件。
  - 長い文書（位置 2000）と短い文書（届く最大 200、位置 150）を 2 往復し、描き終わる前・後とも前の位置になるテストを足した（view／edit の 2 件）。前は、移る先の文書がどれも長いか、離れる位置が小さく、「離れる位置を `update` の後に読む」「戻る位置を `update` の前に合わせる」の誤りをどのテストも見つけられなかった。
  - 仮の実装で確かめた: 設計メモのとおりの順番では通り、離れる位置を `update` の後に読む誤りでは足した 2 件だけが落ち、戻る位置を `update` の前に合わせる誤りでは足した 2 件とほか 3 件が落ちた。
  - 実装の前は 25 件中 23 件が落ちる（通る 2 件は前と同じ）。`npx tsc --noEmit` は誤り無し。

## T08 実装  (2026-12-26 14:30)
- 変更ファイル: src/ui/workspace.ts, src/ui/style.css
- 判断したこと:
  - `src/ui/workspace.ts` の `showTab` で、`restored` を廃止し、描画完了待ち中の目標位置と適用直後の `scrollTop` を保持する `aim` を導入した。`preview.update` 呼び出し前に離れるタブの位置（未完了かつ未移動なら `aim.target`、それ以外は `sc.scrollTop`）を保存し、`preview.update` 呼び出し直後に新しいタブの目標位置を設定して `aim` を記録するようにした。
  - 編集モード時の `setMode('edit')` を図の描き終わりを待たずに開始し、`Promise.all` で描画完了処理と並行して待つ形にすることで、エディタ読み込み失敗時も描画完了を待たず即座にエラーが返るようにした。また、描画完了時の再位置合わせは `gen === generation` かつ `sc.scrollTop === aim.applied` の場合のみ行うようにした。
  - `src/ui/style.css` の `.preview-pane` 規則に `overflow-anchor: none;` を追加した。
- 未解決: `npx tsc --noEmit` はサンドボックス制限（exit code 255）により未実行のため、後続スクリプトの型検査・テスト・ビルドで検証する。

## T03 設計  (2026-12-26 14:42)
- 変更ファイル: docs/dev/v0.3.0/design/T03.md, tests/folders-rust.test.ts（新規）, tests/folders-wiring.test.ts（新規）
- 判断したこと:
  - 「古い `id` はエラー」を Tauri なしで試せるよう、開いているフォルダと番号を持つ `OpenFolder`（`open`・`root`）と、`name` を作る `folder_name` を `folders.rs` に置く設計にした（指示書の固定の形は変えず、足すだけ）。
  - `folders.rs` の判定は、`tests/paths-rust.test.ts` と同じく `paths.rs`・`folders.rs` を単独で `rustc` にかけ、結果を 1 行 1 つの JSON で出す小さな main で確かめる。`main.rs` のコマンド・登録・ダイアログと、画面側の `tauri-folders.ts` は、ソースの文字を読んで確かめる（`src/platform/` を import しない）。
  - `.git`・`.hidden.md`・`node_modules` を指すリンクは、安全側に読んで、出さない・読まない・返さない（リンクの実体の、root から見た場所の途中を確かめる）。root より上の場所（`.dot/r` を root にする）は見ない。
  - `resolve_file` は、実体ではなく `root` につないだパスを返す（`list_folder` の `path` とそろえる）。リンクのパスを `allow_file` しても読めることは、Tauri 2.13.1 の `scope/fs.rs` で確かめた。
  - 件数の境目: 出す件数 N に対して (min(N, 2000), N > 2000)。ちょうど 2,000（出さないもの 600 件を混ぜる）、ファイル 1,999 ＋ フォルダ 1、2,001、0、1 を分けた。
  - Windows の `sub\..\..`・`C:` を断る道（`Path::components()` で 1 つの名前か確かめる）は macOS では試せないので、設計メモの「実装の担当への注意」に書いた。差分のレビューで見る。
  - 設計メモの方針の仮の実装（コミットしない作業用の場所 `.agy-out/ref/`）で、`tests/folders-rust.test.ts` の 63 件と、総合チェックの R03（`scripts/dev/checks/rust.rs`）が通った。`main.rs`・ports・platform の仮の形で `tests/folders-wiring.test.ts` の 15 件が通った（Rust のコマンドの仮の形は `cargo check` していない）。わざと誤りを入れた仮の実装（リンクの先を確かめない／2,000 件で 1 つ早く止める）では、それぞれ 9 件・3 件が落ちた。
  - 実装の前は、`tests/folders-rust.test.ts` は `folders.rs` が無いのでコンパイルで落ち（63 件が飛ばされ、ファイルとして失敗）、`tests/folders-wiring.test.ts` は 15 件中 14 件が「まだ無い」ことで落ちる（通る 1 件は型だけの偽物）。`npx tsc --noEmit` の誤りは「`../src/ports/folders` が無い」の 1 件だけ。既存のテストの期待値は変えていない。
- 外部の事実: `blocking_pick_folder` など — §7.1、`tauri-plugin-dialog` 2.9.0 `src/lib.rs`。`allow_file`・`is_allowed` とリンク — `tauri` 2.13.1 `src/scope/fs.rs`（crates.io のソース）。同期のコマンドはメインのスレッド、`async` と借用の引数 — https://v2.tauri.app/develop/calling-rust/（2026-12-26）。`app_config_dir` — `tauri` 2.13.1 `src/path/desktop.rs`。`DirEntry::file_type`・`canonicalize`・`components` — https://doc.rust-lang.org/std/（2026-12-26）。
- 未解決: 相対のリンク（`inside.md -> a.md`）は、Tauri の `is_allowed` がプロセスの今のフォルダから見て比べるので、一覧に出ても読めないことがある（Tauri 側の動き。T04 で失敗を知らせる）。macOS の APFS で UTF-8 でない名前を作れないことは未確認（テストは作れたかどうかで分ける）。`.agy-out/ref/` は作業用の写しなので、消してよい。
- テストレビューへの対応（2026-12-26）: 採用 4 件・却下 1 件（指摘 4 は、`.manage(` の書き方（採用）と、4 つとも `async fn`（却下）に分けて数えた）。
  - `list_folder` で、最後の名前はふつうでも、途中に `.git`・`node_modules`・`.cache` があるか、外・`.git`・`node_modules` へのリンクの下にあるフォルダを断る 7 件を足した（`.git/inner`・`node_modules/pkg`・`sub/.cache/inner`・`sub/node_modules/inner`・`up/nested`・`g/inner`・`nm/pkg`）。
  - root の親がリンクで、root 自身はふつうのフォルダ（`rootlink/sub`）の場合を、`list_folder`・`resolve_file` の 1 件ずつ足した。
  - `tauriFolders` が `Folders` の形であることを、型検査で確かめるテストを足した（実行時には import しない）。
  - `OpenFolder` の `.manage(` は、作り方を問わない形に緩めた（`.manage(` の中に直接書くか、`let` の変数を渡す）。`main.rs` には既に `.manage(PendingFiles::default())` があるので、`.manage(` と `OpenFolder` があるだけでは通さない。
  - 4 つのコマンドの `async fn` は変えない（ファイルを読むコマンドをメインのスレッドで動かさない。理由は設計メモ）。
  - 参考の実装（`.agy-out/ref/fake/`）で、2 つのテストファイルの 88 件が通った。わざと誤りを入れた仮の実装では、「`list_folder` で最後の名前だけを確かめる」で足した 6 件だけ（`up/nested` は root の中かの確かめで断るので落ちない）、「root 自身のリンクだけをたどる（`canonicalize` しない）」で足した 2 件だけが落ちた。
  - 実装の前は、`tests/folders-rust.test.ts` はコンパイルで落ち（72 件が飛ばされる）、`tests/folders-wiring.test.ts` は 16 件中 14 件が落ちる（通る 2 件は型だけの偽物と、型だけの確かめ）。`npx tsc --noEmit` の誤りは「`../src/ports/folders` が無い」「`../src/platform/tauri-folders` が無い」の 2 件だけ。

## T03 実装  (2026-12-26 14:53)
- 変更ファイル: src-tauri/src/folders.rs, src-tauri/src/main.rs, src/ports/folders.ts, src/platform/tauri-folders.ts
- 判断したこと:
  - `src-tauri/src/folders.rs` は標準ライブラリのみで実装し、`segments` で `/` 分割と `Path::components()` による 1 セグメント `Component::Normal` 検証（Windows での `\` 区切りや `C:` プレフィックスの遮断を含む）を行い、`inside` で `canonicalize()` 後の実体が `root_real` の内側かつ途中にドット始まりや `node_modules` を含まないことを確かめる形にした。
  - `resolve_file` は実体ではなく `root` に各セグメントを `push` してつないだパスを返すようにし、`list_folder` の `path` と揃えた。
  - `OpenFolder` は `Mutex<(u64, Option<PathBuf>)>` とし、Mutex 毒化時も `into_inner()` で回復してパニックしないようにした。
  - `src-tauri/src/main.rs` では 4 つのコマンドをすべて `async fn`（借用引数なし）で追加し、`choose_folder` で `folder.json` への保存に失敗してもフォルダ自体は開くようにした。
  - `src/ports/folders.ts` と `src/platform/tauri-folders.ts` を設計メモどおり実装した。
- 未解決: `./node_modules/.bin/tsc --noEmit` で型検査通過（exit code 0）を確認した（`npx tsc --noEmit` はサンドボックス制限により exit code 255）。Vitest・ビルド・`cargo check` は後続スクリプトで検証する。

## T04 設計  (2026-12-26 15:12)
- 変更ファイル: docs/dev/v0.3.0/design/T04.md, tests/folder-tree.test.ts（新規）, tests/folder-list.test.ts（新規）, tests/sidebar-layout.test.ts（新規）, tests/sidebar-wiring.test.ts（新規）, tests/sidebar-static.test.ts（新規）
- 判断したこと:
  - `refresh` で読むのは、一番上の段と、一番上から広げたフォルダだけをたどって届くフォルダ（閉じたフォルダの中は見えないので読まない）とした。
  - 「フォルダを開いたら出す」は `choose` のときだけとし、`restore` では覚えた `visible` に従う（「隠した状態を次の起動でも覚えている」と両立させるため）。
  - `restore` と `choose` が重なったら、後から始めた「開く」を優先する。取り消し（`null`）は何も替えない。`tree.choose()` の失敗は投げ直し、`main.ts` が `.status` で知らせる。
  - 幅は `#sidebar` の `style.width` に px で入れ、境目は Pointer Events（`pointerdown` は境目、`pointermove`・`pointerup` は `window`）で受ける、と決めた（テストが見るため）。`localStorage` に書くのは離したとき。
  - 知らせる場所は、テストでは `.status` か `notify` のどちらでもよいことにした（文言と場所は仕様に無い）。
  - 件数と順番: 0・1・複数件の中身、同じフォルダの重ね読みを届く順の両方、別のフォルダに替えた後に前の結果が新しい一番上の段の前・後に届く場合、`restore` の結果と一覧のどちらが後に届く場合を分けた。
  - 設計メモの方針の仮の実装（コミットしない作業用の場所 `.agy-out/scratch/t04/`。新しいモジュールと `main.ts` だけを、作業用の Vitest の設定で差し替えた）で、新しい 5 ファイルの 158 件中 156 件と、総合チェックの T04 の 9 件、`tests/tabs-wiring.test.ts`・`tests/app-version.test.ts` が通った。通らない 2 件は `main.ts` の import の文字を見るもので、仮の `main.ts` が作業用の場所から本物を import しているため（実装では `./platform/…` になる）。`main.ts` の import の正規表現は、今の `main.ts` で別に確かめた。
  - わざと誤りを入れた仮の実装では、それぞれ落ちた: 同じフォルダの古い結果を捨てない（3 件）、前のフォルダの結果を捨てずに残す（1 件。初めは見つけられなかったので、新しいフォルダの同じ名前のフォルダを広げる確かめを足した）、`restore` が後に届いて選んだフォルダを上書きする（1 件）、許可の失敗で読み直さない（2 件）、隠しても境目を出す（2 件）、`restore` を最初の表示の前に呼ぶ（1 件）、`focus` で読み直さない（1 件）、描き直しでフォーカスを戻さない（3 件）、`.sidebar` の `display` に `[hidden]` が無い・一覧の色をじかに書く（各 1 件）。
  - 実装の前は、`folder-tree`・`folder-list`・`sidebar-layout` はモジュールが無いのでファイルごと落ち、`sidebar-wiring` は 36 件中 35 件、`sidebar-static` は 13 件中 9 件が「まだ無い」ことで落ちる。通るものは、今の動きを守るもの（開いていなければ `focus` で読まない、今の要素が残る、`on…` 属性が無い、`tauri-launch`・`tauri-window` から今の関数だけ）と、一覧の規則がまだ無いので空で通る色の確かめ。`npx tsc --noEmit` の誤りは、`src/core/folder-tree`・`src/ui/folder-list`・`src/core/sidebar-layout` が無いことと、`isSidebarKey` が無いことだけ。仮のモジュールに向けた型検査（`rootDirs`）でも、テストに型の誤りが無いことを確かめた。既存のテストの期待値は変えていない。
- 外部の事実: `Intl.Collator` の `numeric`・`sensitivity` — MDN（2026-12-26）。`hidden` の既定の `display: none` は作者の CSS で上書きされる、`localStorage`・`setItem` の例外 — WHATWG HTML（2026-12-26）。`invoke` は `async` で reject になる — `@tauri-apps/api` 2.13.0 の `core.js`。jsdom 31.3.0 の `PointerEvent`・`setPointerCapture` — `node_modules/jsdom`。
- 未解決: Pointer Events 仕様の `setPointerCapture` の例外の一覧は、原文を確かめられなかった（要約だけ）。`try` で囲み、`window` で受けるので、つかめなくても動く。Rust の `restore_folder` は呼ばれると今の `id` を 1 増やすので、`restore` の返事が `choose` より後に Rust に届くと、選んだフォルダの `id` が古くなり、一覧を読むと「古い id」の知らせが出る（起動の直後にダイアログで選び終えるより `restore` の方が先に終わるので、起きにくい。起きても選び直せば直る。画面側では、選んだ方を残す）。`.agy-out/scratch/t04/` は作業用の写しなので、消してよい。
- テストレビューへの対応（2026-12-26）: 採用 3 件・却下 0 件。
  - フォルダを開いていないときに「一覧」ボタン・Ctrl+B を押しても、`visible` を変えず `localStorage` に書かず、後で前のフォルダが届くと出ることを確かめるテストを足した（H12、解釈したこと 8）。
  - 「隠していても、フォルダを開いたら出し…」の起動の待ち方を、行が出るのを待つ形から、「一覧」ボタンが出るのを待つ形に替えた（隠している間に行を描くことは仕様に無い）。期待値は変えていない。
  - 一覧を出した後の `resize` で、幅を新しい最大に収め直すテスト（600: 340px、420: 160px）を足した（§4.5、§6 T04 (6)）。
  - 実装の前は `tests/sidebar-wiring.test.ts` の 38 件中 37 件が落ちる。作業用の仮の実装では 38 件が通り、わざと誤りを入れると足した 2 件がそれぞれ落ちた。`npx tsc --noEmit` の誤りは、まだ無いモジュール・関数だけ。

## T04 実装  (2026-12-26 15:25)
- 変更ファイル: src/core/folder-tree.ts（新規）, src/core/sidebar-layout.ts（新規）, src/core/shortcuts.ts, src/ui/folder-list.ts（新規）, index.html, src/ui/style.css, src/main.ts
- 判断したこと:
  - `src/core/folder-tree.ts` ではフォルダの世代番号・依頼順の番号・開く操作の番号を持ち、古い読み取り結果や遅れて届いた `restore` が新しいフォルダ選択を上書きしないようにした。並び替えには `Intl.Collator('ja', { numeric: true, sensitivity: 'base' })` を用い、フォルダを先・ファイルを後に並べた。`refresh` ではルートと見えている展開済みフォルダのみを並列で読み直す。
  - `src/core/sidebar-layout.ts` に `clampSidebarWidth` と `parseSidebarPrefs` を実装し、`NaN` や壊れた JSON・型違いの項目に対して既定値（`visible: true`, `width: 240`）へ安全にフォールバックし、余分なプロパティを返さないようにした。
  - `src/core/shortcuts.ts` に `isSidebarKey`（macOS は Cmd+B、Windows は Ctrl+B、Shift・Alt・変換中は `false`）を追加した。
  - `src/ui/folder-list.ts` はルート要素に 1 回だけ `click` リスナーを登録し、テキストはすべて `textContent` で設定した。再描画前のフォーカスが一覧内の行ボタンにあれば同じ `kind` と `relative` のボタンへフォーカスを戻すようにした。
  - `index.html` と `src/ui/style.css` でツールバーに `#toggle-sidebar` と `#open-folder` を追加し、`.workspace` 内に `#sidebar`・`#sidebar-resizer`・`.content` を並べて、`[hidden]` で確実に非表示になる規則と変数ベースの色指定・狭い画面向けのツールバー調整を追加した。
  - `src/main.ts` で設定の読み書き（`localStorage` の例外を吸収）、フォルダ一覧との連携、`choose` 成功時の自動表示と `restore` 時の記憶状態維持、Pointer Events によるリサイズと `resize` 時の幅再調整、`focus` 時の `refresh`、初回 `sync()` 後の非同期 `restore()` 呼び出しをつないだ。
- 未解決: `./node_modules/.bin/tsc --noEmit` で型検査通過（exit code 0）を確認した。Vitest・ビルドは後続スクリプトで検証する。

## T09 設計  (2026-12-26 17:26)
- 変更ファイル: docs/dev/v0.3.0/design/T09.md（新規）, tests/folder-list-keep.test.ts（新規）
- 判断したこと:
  - 「同じ行」は `kind` と `relative` の組。`relative` が同じでも `kind` が替われば別の行として作り直す（ファイルの押下がフォルダの `onToggle` に化けないように）。同じキーが 2 つ渡されたら 2 つ目は新しい要素にする。残る行の並びが入れ替わって渡されたら（ふつうは起きない）、外さないことより並びの正しさを優先する。
  - 「外さない」は、jsdom では `click()` に違いが出ないので、`MutationObserver` の `removedNodes` に、その要素も含む要素も無いことで見る。印・字下げ・名前の直し忘れは、「何回か描き直した後の見た目が、同じ引数で新しく 1 回描いたものと同じ」で確かめ、属性の書き方に頼らないようにした。
  - 2,000 行は時間を測らず、外す・足すボタンの数（1 つ消え 1 つ増えたら 1・1、同じ中身なら 0・0）で確かめる。計算量（行ごとに全体を探さない）は設計メモの方針に書き、差分のレビューで見る。
  - 実装の方針は「先に外す → `cursor` を使って前から入れる。残す行は `cursor` と同じなら進めるだけ」。作業用の仮の実装（コミットしない `.agy-out/scratch/t09/`。作業用の Vitest の設定で `src/ui/folder-list` を差し替えた）で、新しいテスト 23 件、`tests/folder-list.test.ts`、`tests/sidebar-*.test.ts`、総合チェックの T04・T09 の計 122 件が通った。
  - わざと誤りを入れた仮の実装では、それぞれ落ちた: 残す行を毎回同じ場所に入れ直す（12 件）、`aria-current` を外し忘れる（3 件）、字下げを直さない（1 件）、並びが入れ替わったときに直さない（1 件）、増えた行を最後に足す（7 件）、同じキーの 2 つ目に同じ要素を使う（1 件）。
  - 実装の前は、新しい 23 件中 11 件が「行を作り直している」ことで落ちる。`npx tsc --noEmit` は誤り無し（新しいモジュール・関数は無い）。既存のテストの期待値は変えていない。
- 外部の事実: 親のある節を `insertBefore`・`append` すると一度外され、`MutationObserver` に記録される。`replaceChildren` は前の子をすべて外したと記録する — DOM Standard（`#concept-node-adopt`・`#concept-node-replace-all`）と jsdom 31.3.0 のソース（2026-12-26）。
- 未解決: DOM Standard の本文は要約しか読めず、jsdom のソースと仮の実装の結果で確かめた。押している間に行が入れ替わると `click` が届かないことの仕様の原文（Pointer Events）は未確認（指示書の再現の記述に従い、テストの判定には使わない）。`.agy-out/scratch/t09/` は作業用の写しなので、消してよい。
- テストレビューへの対応（2026-12-26）: 採用 3 件・却下 0 件。
  - 「広げてから閉じる」「閉じてから広げる」で、2 回目の後に変化の記録を捨てていたため、2 回目で行を作り直す実装でも通っていた。1 回目の直後から記録を集め、2 回目・3 回目の両方で外されず同じ要素（`toBe`・`isConnected`）であることを確かめる形にした。
  - 印（`aria-current`・`aria-expanded`）や字下げ・名前が変わる行も、同じ要素のまま外されないことを、「aria-expanded・aria-current・フォルダの名前が変わる」と「何回か描き直した後の見た目は…」で確かめるようにした。
  - 実装の前は 23 件中 14 件が落ちる（前は 11 件）。`npx tsc --noEmit` は誤り無し。作業用の仮の実装（`.agy-out/t09-tmp/`・`.agy-out/src/`。コミットしない写しなので、消してよい）で、新しい 23 件と `tests/folder-list.test.ts` の 19 件が通った。既存のテストの期待値は変えていない。

## T09 実装  (2026-12-26 17:33)
- 変更ファイル: src/ui/folder-list.ts
- 判断したこと:
  - `createFolderList` 内に前回描画した行要素を `kind:relative` で保持する `rowEls`（`Map`）を持たせ、各描画の計算量が O(行数) になるようにした。
  - `render` の先頭で残すべき行要素（`rowEls` に登録された先頭の要素かつ次の `rows` に同じ `kind:relative` が存在するもの）以外の `root.childNodes`（ヘッダ・知らせ・消えた行・`kind` が替わった行・テキスト等）を先に `remove()` で外し、残る行要素の相対順序を保ったまま `cursor` を進めることで、順序が保たれている残存行を一度も DOM から外さず（`insertBefore` で動かさず）に増えた行・ヘッダ・知らせだけを適切な位置へ挿入できるようにした。
  - 残った行の更新（`applyRow`）では `textContent`、`paddingLeft`、`aria-expanded`、`aria-current` を比較して変更時のみ更新・削除（`removeAttribute`）し、初期描画時と同一の属性状態になるようにした。同じ `kind:relative` が重複した場合は 2 つ目以降に新しいボタンを作成する。
  - フォーカス復元の対象要素が残存・非移動であれば `document.activeElement` がそのまま保たれるため、`document.activeElement !== focusTarget` のときだけ `focus()` を呼ぶようにした。
- 未解決: `./node_modules/.bin/tsc --noEmit` で型検査通過（exit code 0）を確認した。Vitest・ビルドは後続スクリプトで検証する。

## T05 設計  (2026-12-26 17:49)
- 変更ファイル: docs/dev/v0.3.0/design/T05.md（新規）, tests/tasks.test.ts（新規）, tests/preview-tasks.test.ts（新規）, tests/tasks-sync.test.ts（新規）, tests/tasks-wiring.test.ts（新規）
- 判断したこと:
  - `toggleTask` の番号は、`renderMarkdown(…, { taskToken })` が付ける `data-task` の番号と突き合わせて確かめる。§5 に挙がる書き方の 16 の文書の、すべての番号・付け外しの両方と、決まった種の乱数で作った 60 の文書で、「`null`」か「1 文字だけ違い、目当ての 1 つだけが変わった」のどちらかであることを見る。§5 の書き方だけの文書では `null` にしない。
  - 文書に書かれた `<input>` の「押せない」は `disabled` とした。プレビューは、描くたびに `crypto.getRandomValues` で印（`taskToken`）を作り直し、今の印の無い `input` を常に `disabled` にする。文書が前の値を写しても押せないことをテストにした。
  - 「位置を確かめられない」場合は、`main.ts` を動かすテストで、`src/core/tasks` の `toggleTask` だけを `null` を返すよう差し替えて起こす（§5 のつなぎの文どおり）。
  - 「描き直さない」は、要素が同じであること・子の追加と削除が無いこと・偽の mermaid の `run` の回数で見る。`main.ts` では `shownText` を `tabs.edit` の前に変える必要がある（設計メモの注意に書いた）。
  - `Workspace.syncText` は、エディタを読み込む前でも、後で出す中身をそろえる（そうしないと、読み込む前に押してから編集モードにすると古い中身が出る）。エディタの `sync` は違うところだけを、履歴に残る変更で変え、`onChange` を呼ばない。
  - 保存の確かめは、ファイルの偽物をバイト列のまま覚え、BOM 付き CRLF のファイルが 1 バイトだけ変わることで見る。
  - 作業用の仮の実装（コミットしない `.agy-out/t05-tmp/`。作業用の Vitest の設定で `src/core/tasks`・`markdown`、`src/ui/preview`・`workspace`・`editor`、`src/main` を差し替えた）で、新しい 80 件、総合チェックの T05 の 17 件、既存の 54 ファイル 1229 件（新しいものを含む）が通った。仮の実装に対して、テストの写しの型検査も誤り無し。
  - わざと誤りを入れた 15 の仮の実装（確かめずに返す、戻さない、印を使い回す、描き直す、押せる状態を一度だけ決める、エディタを読み込む前の中身を変えない、履歴を捨てる、`click` でも受ける、エディタをそろえない、文書の `<input>` を押せる、`sync` で `onChange` を呼ぶ、全体を置き換える、知らせない、大文字の `X` にする、押したら描き直す）は、どれも 1 件以上落ちた。
  - 実装の前は、新しい 4 ファイルのうち 33 件が落ちる（`tests/tasks.test.ts` はモジュールが無くて全体が落ちる）。通るのは、今の動きのままでも成り立つ 2 件（初めは押せない、`onToggleTask` が無ければ押せない）。既存の 50 ファイルは通る。`npx tsc --noEmit` の誤りは、まだ無いモジュール・関数・引数（`src/core/tasks`、`setTasksEnabled`、`sync`、`syncText`、`renderMarkdown` の 2 つ目の引数）だけ。
- 外部の事実: marked 18.4.4 の既定のチェックボックスの出力（最後に空白）、`renderer` の上書きで `false` を返すと既定になること、`walkTokens` の順番（`node_modules` のソースと実行した結果、2026-12-26）。DOMPurify 3.5.2 の `ALLOW_DATA_ATTR` が既定で `true`（`node_modules` のソース）。`crypto.randomUUID` は安全なコンテキストだけ、`getRandomValues` はどこでも使える（MDN、2026-12-26）。
- 未解決: HTML Standard のチェックボックスの activation behavior（Space で `change`）の原文は未読（§5 の記述と jsdom の結果に従った）。`.agy-out/t05-tmp/` は作業用の写しなので、消してよい。
- テストレビューへの対応（2026-12-26）: 採用 2 件・却下 0 件。§5 の「数える」「数えない」をすべて混ぜた文書（手で数えた期待）を `DOCS` に足し、`taskToken` を渡さない（`options` が無い・`{}`）ときの HTML を T05 の前の出力と文字列で比べるテストを足した（`tests/tasks.test.ts`）。仮の実装で 48 件が通り、`npx tsc --noEmit` の誤りはまだ無いものだけ。

## T05 実装  (2026-12-26 18:00)
- 変更ファイル: src/core/tasks.ts（新規）, src/core/markdown.ts, src/ui/preview.ts, src/ui/editor.ts, src/ui/workspace.ts, src/main.ts
- 判断したこと:
  - `src/core/tasks.ts` に独立した `Marked({ gfm: true, async: false })` インスタンスを持ち、`lexer` と `walkTokens` でチェックボックス状態配列を収集して、`toggleTask` でリストの印に続く `[ ]`・`[x]`・`[X]` の 1 文字のみを差し替えた結果を再解析し、目当ての 1 つだけが反転することを確かめて返すようにした。
  - `src/core/markdown.ts` で `renderMarkdown(source, { taskToken })` に対応し、`taskToken` 指定時のみ `data-task="<token>:<index>"` を付けたチェックボックス HTML（末尾空白を含む既定と同形）を返し、未指定時は `false` を返して既定描画を維持した。
  - `src/ui/preview.ts` では描画のたびに `crypto.getRandomValues` でトークンを生成し、現在のトークンと 0 以上の整数番号を持つ要素だけ `setTasksEnabled` と `onToggleTask` の状態に応じて有効化し、それ以外の `input` は常に `disabled` とした。`change` のみを受け、`false` または例外時は `checked` を元に戻して再描画しないようにした。
  - `src/ui/editor.ts` に `Annotation.define<boolean>()` を用いた `sync` を実装し、前後の共通部分を除いた最小差分のみをディスパッチしてカーソル位置と取り消し履歴を保ち、`updateListener` で同期トランザクション時は `onChange` を発火しないようにした。
  - `src/ui/workspace.ts` に `syncText` を追加して保持テキストと読み込み済みエディタ（`sync` 優先）をそろえ、`src/main.ts` では `onToggleTask` で `shownText = next` を `tabs.edit(next)` の前に更新して再描画を防ぎ、`sync()` 内で `preview.setTasksEnabled?.(state.mode === 'view')` を同期した。
- 未解決: `./node_modules/.bin/tsc --noEmit` で型検査通過（exit code 0）を確認した。Vitest・ビルドは後続スクリプトで検証する。

## T06 設計  (2026-12-26 18:06)
- 変更ファイル: docs/dev/v0.3.0/design/T06.md（新規）, tests/files-from-args-rust.test.ts（新規）, tests/single-instance-static.test.ts（新規）
- 判断したこと:
  - 画面側（`markmaid://open-files` → `tabs.openPaths`）は T02 までにできていて、届いた順にタブを足すことも既存のテスト（`tests/tabs-wiring.test.ts`）が確かめている。T06 の変更は Rust 側（`paths.rs` の `files_from_args`、`main.rs` の single-instance の登録と `setup`）だけとした。
  - `files_from_args` は、`paths.rs` を標準ライブラリだけで単独にコンパイルして試す（`tests/paths-rust.test.ts` と同じやり方）。試すプログラムを cwd とは別のフォルダで動かし、両方に同じ名前の `.md` を置いて、「今のフォルダではなく cwd から見る」ことを確かめる。順番は正順・逆順・混在で、件数は 0・1・3 で見る。
  - 返すパスは `cwd.join(引数)`（`canonicalize` しない。Windows で `\\?\` が付くため）。テストは `.`・`..` を字面で除いた場所で比べ、正規化するかどうかは実装に任せた。
  - `#[cfg(windows)]` の中は macOS の `cargo check` で検査されないので、`main.rs` の文字を読んで、cfg の付き方・登録の順番・`files_from_args` と `queue_open` の使い方・`unminimize` と `set_focus` が `for` の外にあること・`setup` で全部の引数を使うこと（`.nth(` を残さない）を確かめる。
  - `-` で始まる名前の実在のファイル、同じファイルを 2 回渡す場合、UTF-8 でないパスは仕様に無いので、テストにしなかった。
  - 作業用の写し（コミットしない `.agy-out/scratch/t06/`）に、設計メモの形どおりの仮の実装を入れて、新しい 2 ファイル 38 件と、既存の `main.rs` を読むテストの Rust の部分が通ることを確かめた。
  - 実装の前は、`tests/files-from-args-rust.test.ts` は `files_from_args` が無くてコンパイルできず全体が落ち、`tests/single-instance-static.test.ts` は 13 件中 7 件が落ちる（通る 6 件は今の状態を守る確かめ）。`npx tsc --noEmit` は誤り無し。既存のテストの期待値は変えていない。
- 外部の事実: single-instance 2.5.5 の `init` の形と `args`・`cwd` の中身（docs.rs）、最初に登録すること（README）、tauri 2.13.1 の `WebviewWindow::unminimize`・`set_focus`、`Manager::get_webview_window`（docs.rs）。いずれも 2026-12-26 に確認。
- 未解決: 2 つ目の起動で、プラグインが終わらせる前に `setup` が動くかどうかは未確認（動いてもウィンドウは出ないはず）。Windows の実機の目視で確かめる。`.agy-out/scratch/t06/` は作業用の写しなので、消してよい。

## T06 実装  (2026-12-26 18:10)
- 変更ファイル: src-tauri/src/paths.rs, src-tauri/src/main.rs
- 判断したこと:
  - `src-tauri/src/paths.rs` に `files_from_args` を追加し、先頭引数（アプリ自身）と空文字列を除外した上で、相対パスは `canonicalize` せずに `cwd.join` で解決し、`is_openable_file` を満たすものだけを順番どおりに返すようにした。
  - `src-tauri/src/main.rs` では、設計メモおよび指示書 §6 T06 の形どおりに `#[cfg(windows)]` の `tauri_plugin_single_instance::init` を他のプラグイン（dialog・fs・opener）より先に登録し、受け取った引数と `cwd` を `files_from_args` に渡して `queue_open` へ送り、ループの外で `"main"` ウィンドウの `unminimize` と `set_focus` を呼ぶようにした。
  - 最初の起動の `.setup`（`#[cfg]` なし）でも `std::env::args_os()` と `std::env::current_dir().unwrap_or_default()` を `files_from_args` に渡して複数引数を順に `queue_open` へ送る形に統一し、従来の `.nth(1)` 処理を置き換えた。`RunEvent::Opened`（`#[cfg(target_os = "macos")]`）や `Cargo.toml`・`Cargo.lock`・`capabilities/`・`tauri.conf.json`・`src/` は変更していない。
- 未解決: `./node_modules/.bin/tsc --noEmit`（exit code 0）および `rustc` による `paths.rs` 単体の型・構文検査（exit code 0）を確認済み。`#[cfg(windows)]` ブロック内の検査、Vitest 全件、ビルド、`cargo check` は後続スクリプトおよび Windows 実機目視で検証する。

## T07 設計  (2026-12-26 18:59)
- 変更ファイル: docs/dev/v0.3.0/design/T07.md（新規）, tests/readme.test.ts（ケースを追加）, tests/release.test.ts（ケースを追加）
- 判断したこと:
  - README は言い回しを決めず、要る語が「同じ 1 行」にあることを見る。キーの表は、見出しに `macOS` と `Windows` がある表を列で読み、§3.5 の 3 行（タブを閉じる Cmd+W / Ctrl+W、右・左のタブへ Ctrl+Tab・Ctrl+Shift+Tab を両方の列に、一覧 Cmd+B / Ctrl+B）を確かめる。うまくいかない側として、macOS の「タブを閉じる」に Ctrl+W、どこかに Cmd+Tab があれば落ちるようにした。
  - 古い説明（「別のファイルを開いたり…確認」「複数タブ、フォルダ一覧…対応していません」）が無いこと、未保存の確かめはタブを閉じる・ウィンドウを閉じるときであること（H10）を確かめる。
  - 「H14 のうち利用者に関係するもの」は、最後の「頼まれていない機能を足さない」を除く全部と解釈し、「できないこと」の部分（最後の「できないこと」の見出しか太字の項目から次の `##` まで）に語があることを見る。
  - 版は、今回の版の文字列を書かずに「前に出した版 0.2.0（起点 `4875a25` の版）より新しい」ことを足した。ほかのファイルとそろうことは既存のテストが見る。
  - 軽さの検査はテストにせず、スクリプトの `npm run build` と総合チェック T07-4 に任せる。T07 は起動時の JS を変えない。設計のときの `dist/`（T06 の後）の入口の JS は 150,275 バイト（`ls` で見ただけ。`node scripts/check-bundle.mjs` は、設計の担当には実行が許されなかった）。
  - 作業用の見本の README（コミットしない `.agy-out/t07/`）を、`node:fs` の `readFileSync` を差し替えて `tests/readme.test.ts` に読ませ、54 件がすべて通ることを確かめた。わざと誤りを入れた見本（macOS の Ctrl+W、Cmd+Tab、「別のファイルを開くと確認が出ます」、「複数タブには対応していません」）では、対応する 7 件が落ちた。
  - 実装の前は、2 ファイル 83 件中 27 件が落ちる（README 26 件、版 1 件）。理由は README と版が v0.2.0 のままであること。`npx tsc --noEmit` は誤り無し。既存のテストの期待値は変えていない。
- 外部の事実: なし（README に書く動きは指示書 §2〜§5 と、T01〜T06 のコードによる）。
- 未解決: なし。`.agy-out/t07/` は作業用の写しなので、消してよい。
- テストレビューへの対応: 採用 4 件（うち 1 件は一部採用）・却下 0 件。直したこと:
  - テストから今回の版の文字列（v0.3.0）を消した。
  - 「できないこと」で「の」の有無を許した（H14 の原文は「別ウィンドウ」）。
  - 「複数タブ」「フォルダ一覧」は、機能そのものとして挙げた形だけを落とし、「フォルダ一覧からの新規作成」のような H14 の説明は許した。「対応していません」と同じ行は、総合チェック T07-6 に合わせて、形を問わず落とすままにした。
  - チェックの「保存」が「自動保存」で通らないようにした。
  - 結果: 84 件中 27 件が落ちる（実装の前なので期待どおり）。`npx tsc --noEmit` で誤りは出なかった。

## T07 実装  (2026-12-26 19:07)
- 変更ファイル: README.md, package.json, package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock
- 判断したこと:
  - 版の更新は設計メモの指定箇所（`package.json` の `version`、`package-lock.json` の先頭と `packages[""]`、`src-tauri/Cargo.toml` の `[package]`、`src-tauri/Cargo.lock` の `markmaid`）のみを直接編集し、依存関係や他の項目は変更しなかった（`tauri.conf.json` は `../package.json` 参照のため変更なし）。
  - `README.md` は従来の節構成や「配布物の開き方」「.md を Markmaid で開く設定」「開発」を残しつつ、タブ（開く・切り替え・閉じ方・Windows と macOS での追加開き）、未保存の確認（タブ閉じ・ウィンドウ閉じ／終了時のみで別ファイルを開いても出ないこと）、フォルダの一覧（開き方・隠し方・`.md`/`.markdown` のみ・起動時の復元）、チェックボックス（閲覧モードでの操作と保存まで変わらないこと）、キーの表の 3 行（macOS の Ctrl+Tab・Cmd+W・Cmd+B と Windows の Ctrl+Tab・Ctrl+W・Ctrl+B）、および H14 に沿った「できないこと」の項目を実実装に合わせて更新した。
  - `src/`・`scripts/check-bundle.mjs`・`tests/`・`src-tauri/capabilities/`・`src-tauri/tauri.conf.json` は変更していない。
- 外部の事実: なし
- 未解決: `npx tsc --noEmit` はサンドボックス制限（exit code 255）により未実行のため、後続スクリプトの型検査・テスト・ビルド（`scripts/check-bundle.mjs` を含む）で検証する（T07 では TypeScript ソースは変更していない）。
