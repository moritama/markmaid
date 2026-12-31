# v0.5.0 作業記録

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

## T01 設計  (2026-12-31 11:54)
- 変更ファイル: docs/dev/v0.5.0/design/T01.md, tests/history-rust.test.ts, tests/history-wiring.test.ts, tests/tab-memory.test.ts
- 判断したこと:
  - 記録の 1 行目は `\r` を除いて完全一致のときだけ読む。絶対パスは `Path::is_absolute`、制御文字は `char::is_control`。重なりは先のものを残す。`tab` は件数で切らない（上限の指示が無く、切るとタブが黙って減るため）。`active` 行は最初のものを使い、全部読んだ後に `tabs` に無ければ `None`。
  - 一時ファイルの名前を `history.txt.tmp`（記録のファイル名 + `.tmp`）に決め、「前の書きかけ」のテストに使う。`open` は一時ファイルを読まない。消さない（H5）。
  - `Store::open` はファイルの中身で置き換える（`open` の前の `update` の中身は捨てる）。`update` は鍵を持ったまま書く（続けて変えても、ファイルが最後の中身とそろう）。
  - `createTabMemory`: `start()` の前に `update` が無ければ `start()` でも保存しない（空で上書きしない。安全側）。`start()` の前の `settled()` はすぐ終わる。`save` の同期の例外も外に出さない。失敗の後に自分から繰り返さない。中身（並びと active）で同じかを比べる。
  - `restore_tabs` の `allow_file` は本体の中で直接呼ぶ形に決め、`allow_file` を呼ぶ関数が今までの所と `restore_tabs` だけであることを文字で確かめる（H6）。
  - テスト自身の誤りを除くため、参照用の実装（作業用の場所。コミットしない）でテストが全件通ること、わざと壊すと落ちること、型検査が通ることを確かめた。実装の前は、まだ無いモジュール・関数のためだけに失敗することを確かめた。
- 外部の事実: async のコマンドは借用の引数（`State<'_, T>` など）をそのまま取れず、所有の型にするか `Result` を返す。引数は camelCase のキーで渡す — https://v2.tauri.app/develop/calling-rust/（2026-12-31）。JS の `null` が `Option<String>` の `None` になることは未確認（安全側の扱いを設計メモに記載）。ほかは §7.1。
- 未解決: なし
- テストレビューへの対応（採否とロック）: 採用 4 件・却下 1 件（詳細は設計メモ「テストレビューへの対応」）。
  - 採用: parse の隣り合わない重なり、保存の途中に届いたものがあるときの失敗、`app_config_dir()` を history.txt の組み立てと同じ所で確かめる、`remember_tabs` の引数のキーの順番・省略記法と `tauriHistory` の型の書き方を問わない（一部採用）。
  - 却下: 一時ファイル名 `.tmp` の固定を外す指摘（「前の書きかけ」の受け入れ条件を試すために名前を決めているため）。
  - 参照用の実装で 3 つのテストファイルが全件通ること、新しい文字の確かめが合成した正しい形を通し誤った形を落とすこと、実装の前はまだ無いモジュールのためだけに失敗すること（`npx tsc --noEmit` の誤りはまだ無い 2 つのモジュールだけ）を確かめた。

## T01 実装  (2026-12-31 12:03)
- 変更ファイル: src-tauri/src/history.rs, src-tauri/src/main.rs, src/ports/history.ts, src/platform/tauri-history.ts, src/core/tab-memory.ts
- 判断したこと:
  - `src-tauri/src/history.rs`: テスト要件および設計メモに従い標準ライブラリのみで実装。重複排除には `HashSet` を用いて先に出たパスを残し、`file` と `folder` は `MAX_RECENT` (10件) に制限、`tab` は制限なしとした。`Store::open` でファイルを読み込んだ後にロックを取得し、`Store::update` では一時ファイル（`.tmp`）への書き込みと `rename` をロック内で実行する。
  - `src/core/tab-memory.ts`: 受け取った `SavedTabs` を複製して保持し、連続する同一内容の保存をスキップする。`save` の同期例外と Promise 拒否をどちらも 2 引数の `.then` で捕捉し、失敗時は直前の成功状態を忘れる一方、待機中の更新が残っていればそれを続けて保存する。
- 未解決: `npx tsc --noEmit` がサンドボックス内で終了コード 255 となり実行できなかったため、スクリプト側の全体検査で検証予定。

## T02 設計  (2026-12-31 12:18)
- 変更ファイル: docs/dev/v0.5.0/design/T02.md, tests/tabs-restore.test.ts, tests/restore-wiring.test.ts
- 判断したこと:
  - `restore` の読む順番: `active` の位置を最初に、残りは `paths` の右から左へ。`active` が `paths` に無ければ `null` と同じに扱い、そのファイルは開かず数えない。
  - 見せるタブの判定は、開けた最初のタブを**入れるとき**に行う。条件は「タブが 1 つだけ・それを見ている・パスが無く文字が空・閲覧モード」。編集モードの手つかずの無題（利用者の新規作成）は置き換えず、見せたまま右に残す（§3.4「利用者がすでに新規作成…していれば、見ているタブを変えない」と、読んでいる間の新規作成を奪わないため）。
  - 戻したタブは左の端の塊に `paths` の順で入れる。前からあるタブ・すでに開いているファイル・復元の途中に新規作成したタブは、動かさず右に残す。`paths` の中の重なりは「すでに開いている」として数えない。
  - 知らせを止めるのは、復元で開く間のそのセッションだけ。入れた後のタブと、後の `openPaths` は今までどおり知らせる。
  - `main.ts`: `restoreTabs` の失敗では知らせも状態の文も出さない（数が分からないため）。`.status` は、数が 1 以上のときだけ、復元と最初に渡されたファイルを開く処理の両方が終わった後に書く。
  - テストの文言は、数と「開けません」だけを見る。1.5 秒の下側（それより前に開かないこと）は確かめない（結果の並びと見ているタブは同じになるため）。
  - 作業用の参照実装（コミットしない）で、全件（83 ファイル）と総合チェックの T02 が通ること、7 通りにわざと壊すと落ちること、型検査の誤りが 0 であることを確かめた。実装の前は、新しい 49 件だけが「`restore` が無い」「タブが戻らない」ために落ちる。
- 外部の事実: Vitest の `vi.waitFor` は偽のタイマーの間、待つたびに時間を進める（`node_modules/vitest` 5.1.2 のソース。2026-12-31）ので、時間のテストでは使わない。`vi.useFakeTimers({ toFake })`・`vi.advanceTimersByTimeAsync` は同じ版の型定義で確認。実装に要る新しい API・Tauri の事実は無い。
- 未解決: なし
- 作業の注意（次の担当へ）: Vitest 5 は変換した結果をファイルに覚える（`fsModuleCache`、既定で有効）。設定の `load` で中身を差し替えて試すときは、元のファイルが変わらないと古い結果が使われるので、`fsModuleCache: false` にする。
- テストレビューへの対応（採否とロック）: 採用 3 件・却下 0 件。
  - 1.5 秒の下側も確かめる（1499 ms では開かない）。上の「1.5 秒の下側は確かめない」は取り消す（渡されたファイルが前回の並びの途中にあると、先に開けば並びが崩れるため）。
  - 引数のファイルが前回のタブにもある場合を、前回 `[a, b, c]`・引数 `[b]`（真ん中）にし、偽の `restoreTabs` が 30 ms かけて答える形にした。
  - 見せるタブが開けない場合も、読む順番（開けたファイルは `[b, a]`）を確かめる。無いファイルを `read` で試すかは実装に任せた。
  - 参照実装で 49 件が通り、「待たない」形に壊すと落ちることを確かめた。実装の前は 49 件がすべて落ちる。型検査の誤りは、まだ無い `Tabs.restore` についてのものだけ。

## T02 実装  (2026-12-31 13:05)
- 変更ファイル: src/core/tabs.ts, src/main.ts
- 判断したこと:
  - `Tabs.restore`: `makeTab` に復元中のみ `prompts.notify` を抑止するフラグ `quiet` を渡し、`openPath` 実行の `finally` で解除することで、復元後のタブは通常どおり通知を行うようにした。
  - `Tabs.restore` での無題タブ置き換え判定は、開けた最初のタブを配列に入れる時点で行い、閲覧モードかつパス未設定・空文字の単一タブのときだけ置き換え、編集モードの無題や既存タブは右に残すようにした。
  - `src/main.ts`: `tabMemory` を最初の `sync()` より前に生成し、`startup()` 内の `finally` で `tabMemory.start()` を呼ぶことで、復元完了前や失敗時に前回の記録を上書きしないようにした。`onOpenFiles` は復元完了または `setTimeout` 1500 ms の早いほうまで待機してから開始し、開けなかった合計件数（1 以上の場合のみ）は復元と起動時ファイルオープンの両方が終わった後に `.status` に表示する形にした。
  - `guardClose` は `tabs.confirmCloseAll()` が `true` の場合に `tabMemory.settled()` と 1000 ms タイマーの早いほうを待ち、待機の失敗時も `true` を返すようにした。
  - 2 回目の調整: `Promise.race` による待ち合わせで先に完了した側に合わせて `clearTimeout` する `raceTimeout` へ変更し、未解除の 1500 ms / 1000 ms タイマーが残らないようにした（前回の失敗は `tests/new-save-as-wiring.test.ts` 終了時の `jsdom` teardown 後に `@codemirror/autocomplete` の遅延タイマーが発火した Unhandled Rejection によるもので、テスト自体は全 83 ファイル 1928 件通過していた）。
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` の終了コード 0 を確認）

## T03 設計  (2026-12-31 14:31)
- 変更ファイル: docs/dev/v0.5.0/design/T03.md, tests/recent-rust.test.ts, tests/tabs-opened.test.ts, tests/folder-tree-open-from.test.ts, tests/recent-wiring.test.ts, tests/recent-static.test.ts
- 判断したこと:
  - `push_recent`: 記録に書けないパスなら何もしない（`same` で外すこともしない）。`labels`: 同じ名前が 2 つ以上なら「名前 — 親」、親が無い・その文字がほかと同じなら「名前 — 場所の全体」。比べるのは `&&` にする前、`&` は最後に文字全体で `&&` にする。
  - `onOpened`: すでに開いているファイルへ移ったときも呼ぶ（見ているタブでも）。別の書き方の同じファイルのときは、どちらの書き方を渡してもよい（Rust が `file_key` で 1 件にする）。保存は「前後でタブのパスが変わったとき」だけ。名前を付けて保存で同じ場所（別の書き方を含む）を選んだときは呼ばない。
  - `openFrom` の `pick` が失敗したら、今の `choose` と同じく失敗を返す（テストは失敗か `false` のどちらでも通す）。`main.ts` は、そのとき `.status` に「フォルダを開けませんでした。」（今の `openFolder` と同じ）。
  - `remember_file` は `async` のコマンドにする（`async` の無いコマンドは画面のスレッドで動き、`file_key` でファイルに触るため）。最近使ったフォルダの `same` は同じ文字だけ（指示書は `file_key` をファイルについてだけ書いているため）。`restore_folder` では最近使ったフォルダに入れない。
  - メニューは `setup` より前に作られるので、`setup` で記録を `open` した直後にサブメニューを作り直す（呼ばないと起動直後のメニューが空）。
  - **安全側に足した決まり（H6）**: `core:default` に `core:menu:default` が入っていて、画面の JS からも好きな `id` の項目を持つメニューを作れる。そのため Rust は、選ばれた `recent-file:`・`recent-folder:` のパスが、そのときの記録（`files`・`folders`）にあるときだけ扱う（無ければ何もしない）。文字を見るテストで確かめる。権限（`capabilities/`）は変えない（H4）。
  - テストは文言の一字一句に頼らず、知らせは「「名前」」「見つかりません」「最近使ったファイル／フォルダ」だけを見る。`main.rs` の文字のテストは、関数の分け方を任せるため「その関数か、そこから呼ぶ関数の中」を見る。`spawn` の中かどうかは `spawn(` の引数で見分けるので、`spawn` を包む関数を作らないよう設計メモに書いた。
  - 作業用の参照実装（コミットしない）で、新しい動くテスト 53 件と今あるテストファイル 83 個が通ること（3 回続けて）、Rust と文字のテストが参照の `history.rs`・`main.rs` で通り、今の文字のテスト（`menu-rust`・`history-wiring`・`tabs-static`・`menu-commands-static`）も参照の `main.rs` で通ること、総合チェックの T03-3〜T03-5 が通ることを確かめた。7 通りにわざと壊すと落ちることも確かめた。型検査は参照実装に対して誤り 0。
  - 実装の前は、新しい 94 件のうち 78 件が「機能がまだ無い」ために落ちる。通る 16 件は、呼ばないこと・許可を広げないことの見張り。今あるテストファイル 83 個は通る。`npx tsc --noEmit` の誤りは、まだ無い `src/ports/recent`・`FolderTree.openFrom`・`TabsDeps.onOpened` についてのものだけ。
- 外部の事実: メニューは `Builder::build` の中で `setup` より前に作られ、メニューのイベントは画面のスレッドで届く — `tauri` 2.13.1 `crates/tauri/src/app.rs`（<https://github.com/tauri-apps/tauri>、2026-12-31）。画面のスレッドから `run_on_main_thread` を呼ぶとその場で動く — `tauri-runtime-wry` 2.14.0 `src/lib.rs`（2026-12-31）。`async` の無い `#[tauri::command]` は画面のスレッドで動く — `tauri-macros` 2.8.1 `src/command/wrapper.rs`、<https://v2.tauri.app/develop/calling-rust/#async-commands>（2026-12-31）。`Submenu::new`・`items`・`remove_at` の形 — `tauri` 2.13.1 `crates/tauri/src/menu/submenu.rs`（2026-12-31）。`MenuId` は `ToString` から作れる — `muda` 0.22.3 `src/menu_id.rs`（2026-12-31）。`core:default` が `core:menu:default`（メニューの命令をすべて許す）を含む — `src-tauri/gen/schemas/desktop-schema.json`、`tauri` 2.13.1 `permissions/menu/autogenerated/reference.md`（2026-12-31）。どれも `Cargo.lock` の版の crate のソースで確認した。ほかは §7.1。
- 未解決: なし。人に伝えたいこと: `core:default` で画面の JS がメニューを作れることは、T03 では Rust 側の確かめ（記録にあるパスだけを扱う）で塞いだ。権限を絞るかは、この版の範囲の外（H4 で `capabilities/` を変えない）。
- テストレビューへの対応（採否とロック）: 採用 6 件・却下 0 件（表は設計メモ T03 の「テストレビューへの対応」）。
  - 灰色の判定: `set_enabled(false)` を、中身が空かの分岐（`is_empty()`・`len()`）と同じ関数で呼ぶ形も認めた（`set_enabled(true)` だけ・呼ばないは今までどおり落ちる）。
  - 記録にあるかの判定: `.files.contains` の形に頼らず、`queue_open`・`is_dir` を呼ぶ関数（か、それを呼ぶ関数）で、`update(` の外に `contains`・`iter().any/position/find` があることを見る形にした。変数に入れてから調べる・ファイルとフォルダを共通にする書き方も通る。
  - 閉じるとき: 前回のタブの記録（`rememberTabs`）と `rememberFile` の両方を合わせて 1 秒で待つことを 3 件で確かめた（両方終わらない／600 ms と終わらない／500 ms と終わらない）。1 秒ずつ続けて待つ形と、`rememberFile` だけを待つ形に壊すと落ちる。
  - 閉じる前の確かめから上書き保存したときは `onOpened` を呼ばない（`close`・`confirmCloseAll`）を足した。`confirmClose` の成功で必ず呼ぶ形に壊すと落ちる。
  - メニューで記録が変わる所（先頭へ・外す・消去）でも作り直すことを足した。限界: 1 つの関数の中で、片方の分岐だけ作り直しを忘れた形は文字では見分けない（共通の `changed` で最後に作り直す正しい書き方を落とさないため）。目視 (6) で確かめる。
  - `splitArgs` の `<` `>` は型の引数だけを数えるようにした（比べる演算子・`->`・`=>` で壊れない）。
  - 参照実装で、変えた 3 つのテストファイルと今あるテストファイルが全件通り、型検査の誤りが 0 であることを確かめた。実装の前は、T03 の 5 つのファイルの 99 件のうち 83 件が落ち、今ある 83 ファイルは通る。`npx tsc --noEmit` の誤りは、まだ無いモジュール・関数についてのものだけ。

## T03 実装  (2026-12-31 14:50)
- 変更ファイル: src-tauri/src/history.rs, src-tauri/src/main.rs, src/ports/recent.ts, src/platform/tauri-recent.ts, src/core/tabs.ts, src/core/folder-tree.ts, src/main.ts
- 判断したこと:
  - `src-tauri/src/history.rs`: 設計メモに従い標準ライブラリのみで `push_recent` と `labels` を実装。`push_recent` は `is_valid_path` が偽のときリストを変更せず即復帰し、`labels` は大文字小文字を区別した同名の有無・親フォルダ名・フルパス・`&` の `&&` 化を順に解決する形にした。
  - `src-tauri/src/main.rs`: `RecentMenus` と `PendingRecentFolder` の状態を `manage` し、Windows / macOS 共通の `recent_submenus` で「最近使ったファイル」「最近使ったフォルダ」を生成、`setup` で `Store::open` の直後に `refresh_recent_menus` を呼んで起動直後のメニューを復元した。`remember_file` は `async` コマンドとして `fs_scope().is_allowed` を確認後に `Store` ロック外で `file_key` 比較を行い、`on_recent_menu` からの実体確認（`is_openable_file`・`is_dir`）は `std::thread::spawn` 内で記録（`files`・`folders`）に存在するパスのみを扱うようにした。
  - `src/core/tabs.ts`: `TabsDeps.onOpened`（任意）を追加し、`openOne`（既存タブ遷移と新規オープン）および `watchPath` によるパス変化時（`save` / `saveAs` / `close` / `confirmCloseAll`）にのみ呼び、`restore` や上書き保存・外部変更再読込では呼ばない形にした。
  - `src/core/folder-tree.ts`: `FolderTree.openFrom` を追加し、既存の競合制御付き `open` 経路へ委譲した。
  - `src/main.ts`: `rememberFile` を Promise チェーンで直列化して失敗を握りつぶし後続を止めないようにし、`guardClose` では `Promise.all([tabMemory.settled(), remembering])` を単一の `raceTimeout(..., 1000)` で待機する形にした。`tauriRecent.onFolder` / `tauriRecent.onMissing` の購読も例外・拒否が漏れないよう保護した。
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` の終了コード 0 を確認）

## T04 設計  (2026-12-31 15:02)
- 変更ファイル: docs/dev/v0.5.0/design/T04.md, tests/outline-core.test.ts, tests/outline.test.ts, tests/outline-workspace.test.ts, tests/outline-static.test.ts, tests/outline-wiring.test.ts
- 判断したこと:
  - 行の文字は `textContent` の空白の続きを 1 つにまとめ、前後の空白も除く（指示書に「前後」の明記は無いが、総合チェックの期待値と見た目から）。空白だけの見出しは「文字の無い見出し」として `alt` か「（文字の無い見出し）」。
  - `onJump` には見出しの上端をそのまま渡す（届く所に収めるのはブラウザの `scrollTop`）。押したときは祖先の閉じた `details` だけを外側まで開いてから測る（閉じた中身は `content-visibility: hidden` で、測った値が当てにならない）。
  - `scrollPreviewTo` は `aim = null` にしてから `scrollTop = top`。図を待っている間に、適用した値と同じ所へ動かしても戻されないことと、その間に別のタブへ移ったときに動かした位置を覚えることをテストにした。
  - 重ねる判定の「一覧の幅」は、`#sidebar` が見えていれば `clampSidebarWidth(sidebarPrefs.width, innerWidth)`、隠れていれば 0。決め直すのは、出すとき・`resize`・一覧の出し入れと幅・`sync()`（モードとタブ）。隠している間は決めなくてよい。
  - 「ツールバーとタブより下」は位置のこととし、重ねるときは `main.ts` が `style.top` をタブの列の高さ（`offsetHeight`、隠れていれば 0）にする。jsdom では高さが 0 なのでテストせず、目視 (3) で見る。z-index は検索欄（10）より小さいことを CSS の文字で確かめる。
  - 「隠している間は見出しを調べない」は、`preview` の `querySelectorAll`・`querySelector`・`getElementsByTagName`・`getElementsByClassName`、`document` の `createTreeWalker`・`createNodeIterator`・`querySelectorAll`、`getBoundingClientRect` の呼び出しの数で確かめる。
  - 作業用の試作（`.agy-out/` の中。コミットしない）で `src/` と `index.html`・`style.css` を差し替え、新しい 5 ファイルと今あるテストファイルの 2121 件が通ることを確かめた（落ちた 1 件は、ファイルの文字を読む H1 のテストで、試作の差し替えがファイルの読み取りに届かないため）。`aim = null` を外す・隠している間も作る、の 2 通りに壊すと、それぞれ 2 件・3 件が落ちることも確かめた。
  - 実装の前は、新しい 5 ファイルの 95 件のうち 92 件が「機能がまだ無い」ために落ちる（`tests/outline-core.test.ts`・`tests/outline.test.ts` はモジュールが無くて読み込めない。ほかは `scrollPreviewTo`・`#toggle-outline`・`#outline`・CSS の規則が無い）。通る 3 件は見張り（前からある要素がそのまま残る、目次が display を決めるなら `[hidden]` で隠れる、z-index が検索欄より小さい。後の 2 件は規則が無い間は空で通る）。`npx tsc --noEmit` の誤りは、まだ無い `src/core/outline`・`src/ui/outline`・`Workspace.scrollPreviewTo` についてのものだけ。
- 外部の事実: `scrollTop` の setter は「scroll an element」で届く範囲に収める、`getBoundingClientRect` は箱の無い要素で 0 の `DOMRect`（<https://drafts.csswg.org/cssom-view/>、2026-12-31）。`details` の `open` は属性を映し、閉じた中身は `content-visibility: hidden`（<https://html.spec.whatwg.org/multipage/interactive-elements.html#the-details-element>、<https://html.spec.whatwg.org/multipage/rendering.html#the-details-and-summary-elements>、2026-12-31）。`localStorage` は `SecurityError`・`QuotaExceededError` を出すことがある（<https://html.spec.whatwg.org/multipage/webstorage.html>、2026-12-31）。`title` はツールチップの補足（<https://html.spec.whatwg.org/multipage/dom.html#the-title-attribute>、2026-12-31）。`text-overflow`（<https://www.w3.org/TR/css-overflow-3/#text-overflow>、2026-12-31）。ほかは §7.1。
- 未解決: なし。
- テストレビューへの対応: 採用 3 件・却下 0 件。行を使い回したときに文字・`data-level`・`title` が新しくなること（`tests/outline.test.ts`）、一覧の幅を引いている途中（`pointermove`）とタブの切り替えで `data-overlay` を決め直すこと（`tests/outline-wiring.test.ts`）のテストを足した。設計メモの「テストレビューへの対応」に詳しく書いた。

## T04 実装  (2026-12-31 15:15)
- 変更ファイル: src/core/outline.ts, src/ui/outline.ts, src/ui/workspace.ts, index.html, src/ui/style.css, src/main.ts
- 判断したこと:
  - `src/core/outline.ts`: `OUTLINE_WIDTH = 220` と `parseOutlinePrefs`・`outlineOverlays` を DOM・Tauri 非依存で実装。`parseOutlinePrefs` はオブジェクトかつ `visible === true` のときのみ `{ visible: true }` とし、余分なプロパティを落として返す形にした。
  - `src/ui/outline.ts`: `setVisible(false)` や初回非表示状態では `refresh()` が見出し探索や計測を一切行わず即復帰するようにした。表示時は `.mermaid` 配下を除く `h1`〜`h6` を抽出し、既存の `button.outline-row` 要素を先頭から使い回して、`textContent`・`title`・`data-level` が変化した箇所のみを更新することでフォーカスや選択を保つようにした。クリック時は `root` への委譲で最新の `headings` 配列を参照し、祖先の閉じた `<details>` を外側まで開いてから `getBoundingClientRect()` で上端を計算し `onJump` に渡す形にした。
  - `src/ui/workspace.ts`: `Workspace.scrollPreviewTo(top)` を追加し、`aim = null` にした上で `scroller.scrollTop = top` を設定することで、Mermaid 図の描画待機中に移動しても描画完了時に前の目標位置へ戻されないようにした。
  - `index.html`・`src/ui/style.css`: `#toggle-outline` と `#outline` を追加し、幅 220px 固定、`data-level` 2〜6 の字下げ、`text-overflow: ellipsis` による 1 行省略、`.workspace` 基準の重ね表示（`z-index: 5` で検索欄 `10` より背面）と変数・`light-dark()` による配色を設定した。
  - `src/main.ts`: `createPreview` の `onRender` から `outline.refresh()` を呼ぶため `sync()` より前に `createOutline` と `applyOutline()` を配置し、`localStorage` の例外を吸収した。`placeOutline()` は `applyOutline()`・`sync()`・`renderSidebar()` の両出口・`pointermove`・`resize`（フォルダ未選択時も実行）のすべてで呼び出し、重ね表示時はタブバーの下（`tabBarEl.offsetHeight`）へ配置する形にした。
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` の終了コード 0 を確認）

## T07 設計  (2026-12-31 18:05)
- 変更ファイル: docs/dev/v0.5.0/design/T07.md, tests/side-static.test.ts（新規）, tests/side-wiring.test.ts（新規）, tests/outline-core.test.ts, tests/outline-static.test.ts, tests/outline-wiring.test.ts, tests/new-save-as-wiring.test.ts
- 判断したこと:
  - 幅は一覧と共通で `markmaid.sidebar` に覚える。フォルダを開いていないとき目次だけで境目を引いても、`visible` は変えずに幅だけを保存する（今の保存は `{ visible, width }` を一緒に書くため）。
  - 境目の `hidden` は「`#sidebar` と `#outline` が両方隠れているとき」。`renderSidebar` のフォルダが無い分岐でも目次が出ていれば残す。`resize` はフォルダが無くても幅を合わせる。前のフォルダの復元が目次より後に終わる順番も確かめた。
  - 二段の高さ・それぞれの中だけのスクロールは、jsdom に大きさが無いので CSS の文字（`.side` の縦の flex、`.sidebar`・`.outline` の最後の `flex: 1 1 0`・`min-height: 0`・`overflow: auto`、`.side` が幅・余白・枠を持たず伸びない）で確かめ、見た目は目視に回した。
  - 段の間の線は、`index.html` を入れた文書で `hidden` を付け外しし、jsdom の `matches` で合う規則に `var(--line)` の上・下の枠があるかで見る（`:not([hidden])`・`+` の書き方を許す。付ける段は任せる）。段の頭の「目次」は `::before` の `content` と、`.folder-name` と同じ `font-weight` で見る。
  - T04 の右端の作りを消したことは、`data-overlay` の規則、目次の規則の `position: absolute|fixed`・`right`・`border-left`、`.workspace` の `position: relative`、`main.ts` の `outlineOverlays`・`overlay`・`.style.top` が無いことで見る。`.find-bar` の基準は `.panes` なので、`.workspace` の `position: relative` を消しても検索欄は変わらない。
  - メニューで一覧を隠すケースは、Ctrl+B の直後だと `createCommandGate`（300 ms）に二重として捨てられるので、別のケースにした。
  - 作業用の試作（`.agy-out/` の中。コミットしない）で `index.html`・`style.css`・`src/core/outline.ts`・`main.ts` を差し替え、T07・T04・一覧・メニューの 10 ファイル 209 件が通ることを確かめた。試作の全件実行で落ちたのは、試作の場所にファイルが無い（Rust・README・platform を読む）テストだけ。
  - 実装の前は、新しい 2 ファイルの 35 件のうち 29 件と、書き換えた 2 件の計 31 件が「機能がまだ無い」ために落ちる。通る 6 件は見張り。今ある、変えていないテストファイルはすべて通る。`npx tsc --noEmit` の誤りは 0。
- 期待値を変えた既存テスト（全件。詳しくは設計メモ T07「期待値を変えた既存テスト」）:
  - `tests/outline-core.test.ts`: `OUTLINE_WIDTH` の 1 件と `outlineOverlays` の 8 件を消し、「export しない」の 1 件に替えた（§5.1）。
  - `tests/outline-static.test.ts`: 置き場所のケースを「`#side` の中で `#sidebar` の後」に書き換え、220px・右端に重ねる・検索欄より後ろの 3 件を消した（§5.5）。
  - `tests/outline-wiring.test.ts`: `data-overlay` の 7 件を消した（§5.5、H13）。
  - `tests/new-save-as-wiring.test.ts`: `afterAll` で本物の `setTimeout` で 200 ms 待つようにした。期待値は変えない（§6 T07「一緒に直すテスト」）。
- 外部の事実: フレックスの子の自動の最小の大きさと `min-height: 0`（<https://drafts.csswg.org/css-flexbox-1/#min-size-auto>、2026-12-31）。`flex: <数>` は `<数> 1 0` で、空きを係数の割合で分ける（<https://drafts.csswg.org/css-flexbox-1/#flex-common>、2026-12-31）。`[hidden]` の `display: none` はブラウザの既定の規則で、作者の `display` で上書きされる（<https://html.spec.whatwg.org/multipage/rendering.html#hidden-elements>、2026-12-31）。`A + B` と `:not([hidden])`（<https://www.w3.org/TR/selectors-4/>、2026-12-31）。
- 未解決: なし。
- テストレビューへの対応: 採用 3 件・却下 0 件。フォルダありで両方出ているときの `resize` で一覧と目次の両方の幅が収め直されること、main.ts を動かした後も `#outline` の子が `button.outline-row` だけであること（`tests/side-wiring.test.ts`）を足した。段の間の線の判定を「合う規則を書いた順に見て、最後に残る宣言で決める」に替え（`tests/side-static.test.ts`。§5.5 は線の消し方を決めていないため、後の規則で打ち消す書き方も通す）、判定の道具を確かめるケースを足した。実装の前は side-static 18 件中 12 件、side-wiring 19 件中 18 件が落ちる。`npx tsc --noEmit` の誤りは 0。設計メモの「テストレビューへの対応」に詳しく書いた。

## T07 実装  (2026-12-31 18:10)
- 変更ファイル: index.html, src/core/outline.ts, src/ui/style.css, src/main.ts
- 判断したこと:
  - `index.html`: `.workspace` 内で `#side.side` の中に `#sidebar`（上の段）と `#outline`（下の段）を配置し、`#side` には `hidden` も `style` も付けない構成とした。
  - `src/core/outline.ts`: `OUTLINE_WIDTH` と `outlineOverlays` を削除し、`OutlinePrefs` と `parseOutlinePrefs` のみを残した。
  - `src/ui/style.css`: `.workspace` から `position: relative` を外し、`.side` を縦の flex コンテナ（`flex: none; display: flex; flex-direction: column; min-height: 0;`）とした。`.sidebar` と `.outline` を `flex: 1 1 0; min-height: 0; overflow: auto;` に統一し、`.outline[data-overlay='true']` と左枠を削除した。段の頭の「目次」は `.outline::before`（`font-weight: 600`）で出し、段の間の線は `.sidebar:not([hidden]) + .outline:not([hidden])` で両方表示時のみ `border-top: 1px solid var(--line)` を引く形にした。
  - `src/main.ts`: `placeOutline` を廃止して `layoutSide` に一本化し、`#sidebar` と `#outline` の両方に同じ `clampSidebarWidth(sidebarPrefs.width, window.innerWidth)` の幅を設定し、`#sidebar-resizer` の `hidden` を `sidebarEl.hidden && outlineEl.hidden` で制御した。`applyOutline`・`renderSidebar`（フォルダ有無の両分岐）・`pointermove`・`resize`（フォルダ有無を問わず実行）から `layoutSide` を呼ぶようにし、`sync` からの位置更新呼び出しを削除した。
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` の終了コード 0 を確認）

## T05 設計  (2026-12-31 18:27)
- 変更ファイル: docs/dev/v0.5.0/design/T05.md, tests/commands.test.ts, tests/outline-current-core.test.ts（新規）, tests/outline-current.test.ts（新規）, tests/scroll-sync-jump.test.ts（新規）, tests/workspace-jump.test.ts（新規）, tests/shortcuts-outline.test.ts（新規）, tests/outline-menu-rust.test.ts（新規）, tests/outline-current-static.test.ts（新規）, tests/outline-toggle-wiring.test.ts（新規）
- 判断したこと:
  - 押した印の基準は、`onJump` を呼んだ後の `scroller.scrollTop`（`onJump` に渡した `top` ではない）。末尾に近い見出しは `top` まで動けないので、`top` と比べると跳ね返りの `scroll` で押した印がすぐ終わる。`|scrollTop − 基準| <= 1` で保ち、`> 1` で終える。`refresh` でも終え、`ResizeObserver` では終えない。
  - 見出しの上端は T04 の押したときと同じ式で測り、大きさ 0 の見出し（閉じた `<details>` の中）は `null`。印は `aria-current="true"`、外すときは `removeAttribute`。
  - `scroll` と `ResizeObserver`（`deps.preview` を観察。あるときだけ）は `requestAnimationFrame` で 1 回にまとめ、`refresh`・`setVisible(true)`・押したときは、その場で付ける。隠している間は、すでに頼んだフレームでも測らない。
  - 目次の中のスクロールは、行と `root` の `getBoundingClientRect()` の差で `root.scrollTop` だけを変える（`scrollIntoView` は外側も動かす。jsdom の `offsetTop` は 0）。テストは「行が見える範囲に入る」「見えていれば動かさない」「表示画面・窓・フォーカスが動かない」だけを見て、どこまで動かすかは決めない。
  - `jump(top, line)` は、表示画面を `top`、編集画面を `moveTo` と同じ `scrollTopFor(topOf(line))` に `put` し、`align('preview')` と同じく 3 フレーム合わせ直す。`scrollPreviewTo` は連動中だけ `sync.jump(top, lineAtTop(previewMap(), top))`、それ以外は T04 のまま。跳ね返りを見張る値は、表示画面だけを動かして合わせたときとずれる「最後の 1 画面」の見出しで選んだ（式は設計メモ）。
  - キーは `keydown` の中で `isFindKey` の後・`isSidebarKey` の前に置き、フォルダの有無とモードにかかわらず `preventDefault` して `gate('toggle-outline', 'key')` を通す。メニューの項目は `enabled: true` で、`FolderMenuItem` に覚えない。`on_menu` は変えない（今でも `markmaid://menu` に流れる）。
  - 印の見た目は「一覧の今の行と同じ」を、`background` と `color` の値が `.folder-row[aria-current='true']` と同じことで確かめる。
  - 作業用の試作（`.agy-out/` の中。コミットしない）で設計メモの「実装の方針」を書き、`tests/` の全件（103 ファイル 2253 件。文字を読む 2 ファイルは試作の `main.rs`・`style.css` に向けて別に実行）と、総合チェックの T04・T05・T07 の検査が通ることを確かめた。
  - 実装の前は、新しい 8 ファイルと書き換えた `tests/commands.test.ts` の 123 件のうち 100 件が「機能がまだ無い」ために落ちる。通る 23 件は見張り。今ある、変えていないテストファイルはすべて通る。`npx tsc --noEmit` の誤りは、まだ無い `currentHeading`・`isOutlineKey`・`ScrollSync.jump`・`Command` の `'toggle-outline'` だけ。
- 期待値を変えた既存テスト（全件。詳しくは設計メモ T05「期待値を変えた既存テスト」）:
  - `tests/commands.test.ts`: `ALL` に `'toggle-outline'` を `'toggle-sidebar'` の次に足して 11 個にし、ケース名を「11 個」にした（§5.4、§6 T05 注意）。
- 外部の事実: `scrollIntoView` は外側のスクロールする箱とビューポートも動かす（<https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollIntoView>、2026-12-31）。`requestAnimationFrame` は 1 回きり（<https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame>、2026-12-31）。`ResizeObserver` は描く前に知らせる（<https://developer.mozilla.org/en-US/docs/Web/API/ResizeObserver>、2026-12-31）。`aria-current="true"`（<https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Attributes/aria-current>、2026-12-31）。jsdom 31.3.0 に `scrollIntoView`・`ResizeObserver` が無いこと（実行して確認、2026-12-31）。
- 未解決: `CmdOrCtrl+Shift+O` の英字 `O` を `muda` 0.22.3 がどう読むかは、ソースを読めず未確認（`CmdOrCtrl+Shift+S` と同じ形なので読めるとみる。読めなくても画面側の `keydown` で動く。朝の目視 (5)）。macOS でキーがメニューと画面の両方に届くかも未確認（v0.4.0 と同じく `createCommandGate` で 1 回にする）。
- テストレビューへの対応: 採用 1 件・却下 0 件。`tests/workspace-jump.test.ts` の跳ね返りのテストが、続くフレームで表示画面に `top` をもう一度入れる作りだけを通していた（設計メモでは任意）。続く跳ね返りを 150 ms より前に送る形にし、150 ms より遅れて 1 回だけ届く場合を別に足した。どちらの作りでも通ることを試作で確かめた（詳しくは設計メモ T05「テストレビューへの対応」）。

## T05 実装  (2026-12-31 18:36)
- 変更ファイル: src/core/outline.ts, src/core/commands.ts, src/core/shortcuts.ts, src/ui/outline.ts, src/ui/scroll-sync.ts, src/ui/workspace.ts, src/main.ts, src/ui/style.css, src-tauri/src/main.rs
- 判断したこと:
  - `src/core/outline.ts`: `currentHeading` を DOM 非依存で実装。`null` を除外しつつ 1 回の走査で見える最初の番号と `y` 以下の最後の番号を保持し、未到達時は最初の見える見出し、全件不可視・0 件時は `-1` を返す形にした。
  - `src/ui/outline.ts`: `setMark` は変更のある行の `aria-current` のみを更新（不要行は `removeAttribute`）し、`root` と行の `getBoundingClientRect()` の差分で `root.scrollTop` だけを調整して `scrollIntoView` やフォーカス移動を使わない形にした。`scroll` と `ResizeObserver`（存在時のみ）は `requestAnimationFrame` で 1 回にまとめ、非表示時・非表示予約済みフレームでは計測を行わない。クリック時は `onJump(top)` 後の実 `scrollTop` を基準に 1 px 以内は押した印を保ち、`> 1` px 移動または `refresh()` で解除する。
  - `src/ui/scroll-sync.ts`・`src/ui/workspace.ts`: `ScrollSync.jump(top, line)` を追加し、`put` による跳ね返り記録と `align('preview')` 同等の 3 フレーム再調整（利用者操作や別の移動・`setEnabled` で中断）を行う。`scrollPreviewTo` は連動中のみ `sync.jump(top, lineAtTop(previewMap(), top))` を呼び、閲覧モードや非連動時は既存の `scrollTop` 設定のみにとどめた。
  - `src/core/commands.ts`・`src/core/shortcuts.ts`・`src/main.ts`・`src-tauri/src/main.rs`・`src/ui/style.css`: `COMMANDS` に `'toggle-outline'` を追加し、`isOutlineKey` と `keydown`（capture、フォルダ有無・モード問わず `preventDefault` + `gate`）で処理。メニューは Windows で `None::<&str>`・`\tCtrl+Shift+O`、macOS で `Some("CmdOrCtrl+Shift+O")` とし、`FolderMenuItem` には登録しない。印の CSS は `.folder-row[aria-current='true']` と同一の変数（`var(--bg)`、`var(--link)`）にした。
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` の終了コード 0 を確認）

## T06 設計  (2026-12-31 18:40)
- 変更ファイル: docs/dev/v0.5.0/design/T06.md（新規）, tests/readme.test.ts, tests/release.test.ts
- 判断したこと:
  - README は v0.3.0・v0.4.0 と同じく「要る語が同じ 1 行にある」ことを見る。できることの説明は「できないこと」の外の、表でない行で探す。前回のタブの復元の説明は、今の「（タブは復元されません）」の行で通らないように、「タブは復元…」「タブは戻…」の打ち消しを含む行を数えない。
  - 「戻さないもの」は H8 の「無題」・編集モード・取り消しの履歴と読み、復元の説明と同じ行で見る。読んでいた位置の復元は H16 として「できないこと」の側で見る。
  - 「できないこと」から外すものは、新しい道具 `nowSupportedAsItem`（`目次、`・`タブの復元はできません`・`最近使ったファイルの一覧はありません` などに当たり、`目次の折りたたみ` のような H16 の細かい機能には当たらない）で確かめ、見本の文で道具そのものも確かめた。H16 の 8 項目（閉じたタブを開き直すキー、`#見出し` へのリンク、「無題」の下書きの復元、読んでいた位置の復元、目次の折りたたみ・並べ替え・書き込み、高さの割合）は、どれも利用者に関係するとした。
  - 版は `package.json` の版が v0.4.0 より新しいことだけを足した（§K3。5 か所がそろうことは今のテスト）。軽さは今の `tests/check-bundle.test.ts`（本物の `dist/` を検査）で足り、新しいテストは足さない。
  - 試作の README（`.agy-out/proto-T06/README.md`。コミットしない）を読む形で `tests/readme.test.ts` の 106 件が通ることを確かめた。実装の前は、`tests/readme.test.ts` の 26 件と `tests/release.test.ts` の 1 件が「まだ書いていない・版が上がっていない」ために落ちる。`npx tsc --noEmit` は誤り無し。
- 期待値を変えた既存テスト（全件。§2「期待値を変えてよい今のテスト」の範囲）:
  - `tests/readme.test.ts`「できないこと」に H14 のうち利用者に関係するもの: `it.each` から `['タブの復元', /復元/]` と `['目次', /目次/]` を消した（この版でできるようになったため）。
  - `tests/readme.test.ts`「できないこと」に、この版の H14 のうち…: 「最近使ったファイルが無いことが書いてある」を消した（同上）。
- 外部の事実: なし。
- 未解決: なし。
- テストレビューへの対応（2026-12-31）: 採用 5 件・却下 0 件。テストの版の文字列をコメント・名前から除いた（2 件）。タブの打ち消しの判定を「タブそのもの」に絞り、肯定の文や「「無題」のタブは戻りません」・「読んでいた位置は復元されません」を通すようにした（2 件）。「できないこと」の外に残った「目次には対応していません」などと、`・`・`や`・`など` の並べ方も見つけるようにした（1 件）。詳しくは設計メモ T06「テストレビューへの対応」。実装の前に落ちるのは README の 27 件と版の 1 件。試作の README を読む形での再実行はしていない（未実行。検索で当たらないことを確かめた）。

## T06 実装  (2026-12-31 18:47)
- 変更ファイル: README.md, package.json, package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock
- 判断したこと:
  - `README.md`: 既存の記載を残したまま「フォルダの一覧」の「（タブは復元されません）」を削除し、「前回のタブの復元」「最近使ったファイル・フォルダ」「目次」の 3 項目を「使い方」に追記、キー一覧表に「目次を出す・隠す（Cmd+Shift+O / Ctrl+Shift+O）」を追加した。「できないこと」からタブの復元・最近使ったファイル・目次そのものを外し、H16 の 8 項目（閉じたタブを開き直すキー、「無題」の下書きと読んでいた位置の復元、目次の折りたたみ・並べ替え・文書への書き込み、`#見出し` へのリンク移動、一覧と目次の高さの割合変更）を追記した。
  - 版上げ: `package.json`、`package-lock.json`（先頭と `packages[""]` の 2 か所）、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`（`markmaid` のみ）を 0.5.0 に更新し、`npm install` や `cargo` は実行せず依存関係を維持した。
  - 軽さの確認: `src/`、`scripts/check-bundle.mjs`、`vite.config.ts`、`tauri.conf.json` は変更していない。`./node_modules/.bin/tsc --noEmit` の終了コード 0 を確認した（`npx tsc --noEmit` はサンドボックス制約で終了コード 255 のため直接実行した）。
- 未解決: なし

## T08 設計  (2027-01-01 06:39)
- タスク ID・工程: T08 設計とテスト
- 変更ファイル: docs/dev/v0.5.0/design/T08.md（新規）, tests/side-layout.test.ts（新規）, tests/side-sections-static.test.ts（新規）, tests/side-sections-wiring.test.ts（新規）, tests/folder-list-name.test.ts（新規）, tests/sidebar-wiring.test.ts, tests/sidebar-static.test.ts, tests/side-wiring.test.ts, tests/side-static.test.ts, tests/outline-static.test.ts, tests/outline-wiring.test.ts, tests/outline-toggle-wiring.test.ts, tests/recent-wiring.test.ts, tests/menu-wiring.test.ts, tests/menu-commands-static.test.ts, tests/menu-commands-platform.test.ts, tests/menu-rust.test.ts, tests/readme.test.ts, tests/history-wiring.test.ts, tests/recent-static.test.ts, tests/dirty-marks-wiring.test.ts, tests/restore-wiring.test.ts, tests/tabs-wiring.test.ts, tests/tasks-wiring.test.ts, tests/new-save-as-wiring.test.ts
- 判断したこと:
  - `markmaid.sidebar` の visible は左側全体、`markmaid.outline` の visible は目次の段の開閉、新しい `markmaid.side` は `{folderOpen, split}` と読んだ。`#side.hidden` を変えるのは左側全体の出し入れだけで、段の開閉は `aria-expanded`・中身の `hidden`・段の `style.flex` で表す。
  - 段の高さの割合は `style.flex` の伸びる割合の比で見る（実装が `s` と `1 − s` でも、比が同じ別の数でも通る）。畳んだ段は `0 0 auto`、開いた段の基準は `0px`。
  - 境目は `#side`・`#side-divider` の `getBoundingClientRect` を差し替え、`split = clampSplit((clientY − ずれ − top) / height, height)` の式で期待値を計算した（設計メモ「仕様の解釈」）。引いている間は覚えず、離す・取り消すときに 1 回だけ覚える。
  - Cmd+Shift+O は「目次が見えていれば畳む。見えていなければ左側を出して目次の段を開く」。フォルダが開けたら（起動の復元を除く）左側を出しフォルダの段を開く。
  - フォルダの名前は見出しに出すので、`folderList.render('', …)` で頭の行を作らないことを `folder-list.ts` の単体テストで見る。
  - 「長い一覧で伸びない」は jsdom に大きさが無いので CSS の静的なテストと目視確認で見る。
  - 指示どおり、編集画面に文字を入れて `main.ts` を動かすテストの `afterAll` で、本物の `setTimeout` で 400 ms 待つ（期待値は変えない）。
  - 試作（コミットしない `.agy-out/proto/`。読み込み先の差し替えで動かし、`src/` は変えていない）で、全 107 ファイル・2377 件と総合チェックの T08 の 4 件が通ることを確かめた。実装の前は 17 ファイル・169 件が「機能がまだ無い」ことで落ち、変えていないテストはすべて通る。`npx tsc --noEmit` の誤りは `../src/core/side-layout` が無い 1 件だけ。
- 期待値を変えた既存テスト: 設計メモ T08「期待値を変えた既存テスト」に全件（§6 T08 で変えてよいと決まったファイルだけ）。
- 外部の事実: jsdom 31.3.0 の `style.flex` の読み分けと `setPointerCapture` の例外（`node_modules/` のソースと試作で確認）。Tauri は新しい API を使わない。
- 未解決: なし。
- テストレビューへの対応（2027-01-01）: 採用 3 件・却下 0 件。フォルダが無いときの開閉で、見出しの `aria-expanded` も確かめるようにした（1 件）。段の部品を見分ける条件に「`core/side-layout` を読み込む」「`aria-expanded` と `pointerdown` を両方扱う」を足し、main.ts から要素を渡す形でも通るようにした。HTML を文字列から作らない確かめは、`preview.ts` のほかの `src/ui/` すべてに広げた（1 件）。左側を隠しフォルダの段を畳んだまま、ツールバー・メニューの「フォルダを開く」を取り消したら何も変わらないことを足した（1 件、`it.each` 2 件）。詳しくは設計メモ T08「テストレビューへの対応」。試作で `side-sections-wiring` は全件通る。`side-sections-static` の段の部品の 1 件は、前と同じく試作では確かめられない（試作の `side.ts` が `side-divider` と `core/side-layout` の両方を含むことを読んで確かめた）。実装の前は 2 ファイルで 55 件が落ちる。`npx tsc --noEmit` の誤りは `../src/core/side-layout` が無い 1 件だけ。全件の再実行はしていない（未実行）。

## T08 実装  (2027-01-01 06:55)
- タスク ID・工程: T08 実装
- 変更ファイル: src/core/side-layout.ts（新規）, src/ui/side.ts（新規）, src/ui/folder-list.ts, src/main.ts, index.html, src/ui/style.css, src/platform/tauri-commands.ts, src-tauri/src/main.rs, README.md
- 判断したこと:
  - `src/core/side-layout.ts` に `SECTION_MIN_HEIGHT`、`parseSidePrefs`、`clampSplit` を実装し、`split` は `0 < split < 1` かつ有限数のときのみ採用し、高さが 160 px 以下または `NaN` のときは `clampSplit` で `0.5` を返すようにした。
  - `src/ui/side.ts` に `createSide` を作り、段の見出しのクリック、境目の上下ドラッグ（左ボタンのみ・ずれ保持・`setPointerCapture` の `try/catch`・離したときと `pointercancel` のみ `done = true`）、`#side` / `#sidebar-resizer` / `#sidebar` / `#folder-empty` / `#side-divider` の `hidden` 制御と `style.flex` 設定をまとめた。`#sidebar` などの属性は変化があるときだけ書き換えるようにした。
  - `#outline.hidden` と見出しの構築は `src/ui/outline.ts` を変更せず、`main.ts` の `layoutSide()` が `sidebarPrefs.visible && outlinePrefs.visible` の変化時のみ `outline.setVisible(...)` を呼ぶことで、左側全体の非表示中や段の折りたたみ中に見出しを調べないようにした。
  - `src/ui/folder-list.ts` は `name === ''` のとき `.folder-name` 要素を作らないようにし、`main.ts` からは空文字で呼び出すようにした。
  - `src-tauri/src/main.rs` と `src/platform/tauri-commands.ts` から `FolderMenuItem`・`remember_folder_item`・`set_folder_menu`・`setFolderMenu` を削除し、Windows / macOS メニューの `toggle-sidebar` を「サイドバーを出す・隠す」（初期有効 `true`）へ変更した。
  - `README.md` に左側の段の見出し開閉・境目ドラッグ・Cmd+B / Ctrl+B と「表示」メニューでの全体出し入れを追記し、「一覧」「目次」ボタンと高さ割合不可の記述を削除し、キー表の項目名に「一覧」を残した。
  - `./node_modules/.bin/tsc --noEmit` で型エラーが無いことを確認した（`npx tsc --noEmit` はサンドボックス制約で終了コード 255 のため直接実行した）。`npm test`・`npm run build`・`cargo check` はスクリプト側で実行するため未実行。
- 未解決: なし


## REPORT 完了報告書  (2027-01-01 06:57)
- 変更ファイル: docs/dev/v0.5.0/COMPLETION_REPORT.md（新規）, docs/dev/v0.5.0/WORKLOG.md
- 判断したこと: 報告書テンプレートおよび夜間実行時に収集された検査結果・実行サマリー・環境情報・各タスクの設計メモ・`WORKLOG.md` から数値・経過・判断事項・目視確認項目を転記して完了報告書を作成した。T02 のリトライ 1 回についても `WORKLOG.md` の記録に基づき原因と対処を記載した。実機での目視確認項目はすべて「未実行（人が確認）」とした。
- 外部の事実: なし
- 未解決: 実機（macOS / Windows）での目視確認は未実行（人が確認）
