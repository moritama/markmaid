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

## T07 設計  (2026-12-28 10:35)
- 変更ファイル: docs/dev/v0.4.0/design/T07.md, tests/preview-theme.test.ts, tests/editor-theme.test.ts, tests/helpers/appearance.ts
- 判断したこと:
  - mermaid 13 の `run` は `data-processed` の付いた要素を描かずに飛ばし、描けないと要素の中身を誤りの絵に変える。だから描き直しは、画面の外（`document.body` の中、`display: none` でない）の新しい要素に `textContent` で元の文字を入れて描き、成功したときだけ `div.mermaid` の中身を入れ替える方針にした。テストの偽の mermaid も `data-processed` の要素を飛ばす
  - 外観は、知らせの `matches` ではなく、その時の `matchMedia(...).matches` で読む。`initialize` は、最後に渡したテーマと違うときだけ呼ぶ（mermaid 13 の `initialize` は設定を丸ごと置き換えるので、`startOnLoad`・`securityLevel` は毎回渡す）
  - 「描けない図の知らせはそのまま」は、知らせの要素も文も変えない（描き直さない）と解釈した。描き直しの失敗では、前の図を残し、知らせも誤りの絵も出さない
  - 「位置は動かない」は jsdom で測れないので、描き直しの間に図の場所が空にならないこと（`MutationObserver`）と、包む要素が同じことで代え、実際の位置は目視確認に回した
  - CodeMirror 自身が `matchMedia('print')` の `addEventListener` か `addListener` を使い、例外を受けない。だから編集画面のテストでは「`matchMedia` が例外を投げる」「どちらも無い」環境を確かめない（表示画面では確かめる）。`addEventListener` が無い環境は、`addListener` だけある形で確かめる
  - 偽の `matchMedia`（tests/helpers/appearance.ts）は、`prefers-color-scheme` の問い合わせにだけ知らせる。CodeMirror の `print` の受け手に知らせると、印刷の扱いになるため
  - テストが正しい実装で通ることを、コミットしない試作（`.agy-out/proto/`。`src/` は変えていない）で確かめた。新しい 34 件、既存の preview・editor・workspace・tasks-wiring のテスト、総合チェックの T07 が、すべて通った（15 ファイル・270 件）。試作の無い今は、新しいテストのうち 21 件が「機能がまだ無い」理由で失敗する（残り 13 件は、知れない環境・変わらない場合など、今のコードでも成り立つもの）
  - 既存のテストは変えていない
- 外部の事実: mermaid 13.0.0 の `run`（`data-processed`・`elementText`・`showError`・`fontConfig`）と `initialize` — `node_modules/mermaid/dist/mermaid.esm.mjs`（package-lock.json の版、2026-12-28）。`Compartment`・`Transaction.addToHistory`・`EditorView.darkTheme` — `node_modules/@codemirror/state`・`@codemirror/view` の型定義と <https://codemirror.net/docs/ref/>（2026-12-28）。CodeMirror の `matchMedia('print')` — `node_modules/@codemirror/view/dist/index.js`（2026-12-28）。`MediaQueryList` の `change` — <https://developer.mozilla.org/en-US/docs/Web/API/MediaQueryList/change_event>（2026-12-28）。Tauri の WebView で外観の変更時に `change` が届くことは未確認（朝の目視）
- 未解決: なし。型検査（`npx tsc --noEmit`）はエラー 0 件（T07 は新しいモジュール・関数を作らないため）
- テストレビューへの対応: 採用 3 件・却下 0 件（mermaid を読み込んだ後の、図が無い文書を経由する場合のテストを足した。DOM の要素の比較を `toEqual` から要素ごとの `toBe` に強めた。詳しくは設計メモ T07 の「テストレビューへの対応」）。直した後も型検査はエラー 0 件、試作に対して 271 件すべて通る

## T07 実装  (2026-12-28 10:42)
- 変更ファイル: src/ui/preview.ts, src/ui/editor.ts
- 判断したこと:
  - `src/ui/preview.ts` では図ごとの `node`・`source`・`state`・`look` と `applied`・`epoch`・`refreshing` をクロージャで保持し、`applyTheme` で現在の外観と異なるときだけ `initialize({ startOnLoad: false, securityLevel: 'strict', theme })` を呼ぶようにした
  - 描き直し（`refresh`）は `document.body` に置いた非 `display: none` の一時 `div.mermaid`（`textContent` で元テキストを設定し、`width` は `fig.node.clientWidth || root.clientWidth` が正のとき設定）で `run` し、現在の文書かつ `epoch` が変わっていない成功時のみ `fig.node.replaceChildren(...tmp.childNodes)` で中身を入れ替えるようにした。失敗時はエラー表示を出さず `fig.look = want` として前の図を残した
  - `src/ui/editor.ts` では `EditorView.darkTheme` を `Compartment` で管理し、`matchMedia('(prefers-color-scheme: dark)')` の `change` と `show()` の最後で `matchLook()`（値が異なるときのみ `Transaction.addToHistory.of(false)` 付きで `reconfigure`）を呼ぶようにした
  - `matchMedia` や `addEventListener` が無い・例外を投げる環境では `try/catch` と型チェックで安全にスキップするようにした
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` で型エラーなし。Vitest / ビルドはスクリプト側で実行）

## T03 設計  (2026-12-28 11:03)
- 変更ファイル: docs/dev/v0.4.0/design/T03.md, tests/scroll-sync.test.ts, tests/workspace-sync.test.ts, tests/editor-scroll.test.ts
- 判断したこと:
  - 跳ね返り止めの「1 px 以内なら無視」は、動かした後の次の 1 回の `scroll` だけに効くとした。150 ms は動かした時刻から測る（無視した `scroll` からではない）。境界は 140 ms・160 ms と、1 px・2 px で確かめる
  - `moveTo`・続くフレームの合わせ直しも、プログラムで動かした分として跳ね返り止めに覚えさせる。`moveTo` と `lineOf` は、切っている間でも働く（閲覧に戻した後の合わせ直しに要る）
  - 閲覧 → 編集では、行は「エディタを読み込んだ後、編集画面を出す前」に求める。編集 → 閲覧では「隠す前」に求め、「隠した後」に合わせる。偽の表示画面の 1 行の高さを、編集画面が出ているかで変え（30 px と 40 px）、順番の誤りをテストで区別する
  - 編集モードで離れたタブは行で覚える（`lineOf('editor')`）。離れている間に表示画面の 1 行の高さを変え、px で覚えた実装と区別する。閲覧モードのタブは今までどおり px
  - `setMode`・`showTab` の Promise が数フレームの合わせ直しを待つかは決めず、テストは時間（500 ms）を進めてから待つ（偽のタイマーでは、進めないとフレームが来ない）
  - `revealCursor` の「見えている先頭の行」は、上端が少し見えている行とその次の行のどちらでもよいとした。履歴に入れないことは、選択の取り消し（Mod+U）で元のカーソルに戻らないことで確かめる
  - 本物の CodeMirror は、描いていない行の位置を見積もりで持ち、行 → 位置と位置 → 行で食い違う（jsdom で確かめた）。だから、エディタの往復のテストは、描いている先頭の 30 行ほどの中で行う。`lineBlockAtHeight` がその場で測り直すので、偽の大きさを入れる前に測り直しを済ませる
  - `main.ts`・`index.html`・`style.css` は変えない（今のつなぎで足りる）
  - テストが正しい実装で通ることを、コミットしない試作（`.agy-out/proto3/`。`src/` は変えていない）で確かめた。新しい 3 ファイルの 71 件、既存の全テスト、総合チェックの T03 が、すべて通った（68 ファイル・1552 件）。試作に対して型検査もエラー 0 件。試作の `revealCursor` から履歴の除外を外す・`scrollIntoView` を付けると、対応するテストが落ちることも確かめた
  - 今のコードでは、新しいテストのうち scroll-sync.test.ts（33 件）はモジュールが無いので読み込めず、ほかは 27 件が「機能がまだ無い」理由で失敗する（11 件は、連動に要るものが無い場合・閲覧モードのタブの px など、今のコードでも成り立つもの）
  - 既存のテストは変えていない
- 外部の事実: CodeMirror（`@codemirror/view` 6.44.4）の `scrollDOM`・`documentTop`・`lineBlockAtHeight`（`readMeasured` で測り直す）・`lineBlockAt`・`BlockInfo` — `node_modules/@codemirror/view/dist/`（package-lock.json の版、2026-12-28）。`historyKeymap` の Mod-u — `node_modules/@codemirror/commands/dist/index.js`（2026-12-28）。Vitest 5.1.2 の偽のタイマーが `requestAnimationFrame`・`performance.now` も進めること、jsdom に `ResizeObserver` が無いこと — 実行した結果（2026-12-28）。`ResizeObserver` のコールバックの形・`requestAnimationFrame` — MDN（2026-12-28）。要素の `scroll` が親へ伝わるか・プログラムでの `scrollTop` の変更で `scroll` が届くかは MDN に無く未確認（受け手は `scroller` そのものに付ける）
- 未解決: なし。型検査（`npx tsc --noEmit`）の残りは、まだ無い `src/ui/scroll-sync` と、`EditorHandle` にまだ無い `scroller`・`lineAt`・`topOf`・`revealCursor`、それに伴う暗黙の `any`（`SyncSide` の型が無いため）だけ（実装の後に消える）
- テストレビューへの対応（採否とロック）: 採用 8 件・却下 0 件
  - 跳ね返り止め・先頭・最後の 1 画面・末尾の境界を両方向に。`moveTo` の後の跳ね返り、読み戻した値で比べること（scrollTop を 10 px ごとに丸める偽の要素）、続く 3 フレームを 1 フレームずつ（`align` を直接呼んだ場合も）、閲覧 → 編集で数フレーム合わせてから `revealCursor`、待つ間に編集モードの別のタブへ移った場合、`forgetTab` で行を捨てることのテストを足した。テストのコメントから版の文字列を含むパスを消した
  - `showTab` では `revealCursor` を呼ばないと決めた（設計メモ 解釈 19）
  - 試作（`.agy-out/proto3/`）で、全テスト 68 ファイル・1573 件が通ることを確かめた。試作をわざと壊す（跳ね返り止めを外す・設定した値を覚える・フレームの数を変える・世代を見ない・`forgetTab` で行を捨てない）と、足したテストがそれぞれ落ちることも確かめた（試作は元に戻した）
  - 今のコードでは、新しいテストは期待どおり失敗する（scroll-sync.test.ts はモジュールが無く読み込めない。workspace-sync.test.ts・editor-scroll.test.ts は 41 件中 30 件が失敗）。`npx tsc --noEmit` の残りは、まだ無い `src/ui/scroll-sync`・`EditorHandle` の項目と、それに伴う暗黙の `any` だけ。試作の scroll-sync を入れると、新しい 2 ファイルは型のエラー 0 件

## T03 実装  (2026-12-28 11:19)
- 変更ファイル: src/ui/scroll-sync.ts, src/ui/editor.ts, src/ui/workspace.ts
- 判断したこと:
  - `src/ui/scroll-sync.ts` では `createScrollSync` を新規作成し、プログラムによる移動（`align`・`moveTo`・`align('preview')` 後の 3 フレーム追従）では常に `put` を通じて読み戻した `scrollTop` と `now()` を記録し、次の `scroll` で 1 px 以内または 150 ms 未満の跳ね返りを無視し、`wheel`・`pointerdown`・`touchmove`・`keydown` で即座に解除するようにした
  - `src/ui/editor.ts` では `scroller`（`view.scrollDOM`）・`lineAt`・`topOf`・`revealCursor` を追加し、`pad` で `view.documentTop` と `scrollDOM` 上端の差を補正した。`revealCursor` は見えている範囲外にある場合のみ `scrollIntoView` を付けず `Transaction.addToHistory.of(false)` で見えている先頭行の行頭へ移動する
  - `src/ui/workspace.ts` では `EditorHandle` に任意項目を追加し、連動条件が揃ったときのみ `ScrollSync` と `ResizeObserver`（存在時のみ）を初期化するようにした。閲覧→編集と編集モードのタブ復帰を共通の 3 フレーム合わせ直し処理にまとめ、`syncGen` により読み込み待ち中の別操作による上書きを防止した。また `forgetTab` で現在タブ `tabId` が一致する場合は `null` に戻し、閉じたタブの行・位置が `showTab` 時に再保存されないようにした
  - `previewMap()` では必要な点のみ `getBoundingClientRect` を遅延計測し、大きさが 0 の要素や計算済みの手前の点より小さい値は手前の点に揃えることで単調非減少性を保つようにした
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` で型エラーなし。Vitest / ビルドはスクリプト側で実行）

## T04 設計  (2026-12-28 11:32)
- 変更ファイル: docs/dev/v0.4.0/design/T04.md, tests/shortcuts-file.test.ts, tests/session-save-as.test.ts, tests/tabs-new-save-as.test.ts, tests/new-save-as-wiring.test.ts
- 判断したこと:
  - 手つかずの「無題」は、今見ているタブに限らず `path === null` かつ `text === ''` のタブとした（打ってから全部消したものも含む。空のファイルは含まない）。すでに編集モードなら閲覧に戻さない
  - 「今と同じファイル」は、Session では同じ文字列のパス。Tabs では、自分のタブのファイルの別の書き方（`fileKey` が同じ）も同じファイルとみなし、いつもの保存と同じにする（外での変更の確かめを飛ばさないため。安全側）。今の `pickSavePath` の包みで、ぶつかりの確かめの後に今のパスへ置き換える方針にした
  - 保存先のすすめは、列で順番が来たときのパス（続けて 2 回頼むと、2 回目は 1 回目で選んだ先）。取り消しでは知らせない
  - `main.ts` の `sync()` は「同じ id・同じ文字」で早く帰るため、起動したままの「無題」が編集モードになるとき・パスだけが変わるときに何も描かれない。`newFile()` で `workspace.setMode('edit')` を呼び、`sync()` で `shownPath` を見てパスが変わったら `tree.refresh()`・`images.clear()`・`preview.update()` を呼ぶ方針にした（`workspace.setText` はエディタの履歴を消すので使わない）
  - `src/ports/`・`SessionDeps`・`TabsDeps`・`src/platform/`・`index.html`・`style.css`・Rust・設定は変えない。`Session`・`Tabs` に足す項目は必須にしたが、テストの中にこの 2 つの偽物は無いので、既存のテストの型検査は落ちない
  - テストが正しい実装で通ることを、コミットしない試作（`.agy-out/proto4/`。`src/` は変えていない）で確かめた。全テスト 73 ファイル・1677 件（既存のテストと総合チェックの T04 を含む）が通った。試作をわざと壊す（同じタブのときに `setMode('edit')` を呼ばない・パスの変化で描き直さない・別の書き方の自分のファイルを置き換えない・`newTab` で無条件に `toggleMode`）と、対応するテストが落ちることも確かめた（試作は元に戻した）
  - 今のコードでは、新しい 4 ファイルの 98 件が「機能がまだ無い」理由で失敗する（`saveAs`・`newTab`・`fileKeyFor` が無い、キーで何も起きない）。`npx tsc --noEmit` の残りは、まだ無い `Session.saveAs`・`Tabs.newTab`・`Tabs.saveAs`・`fileKeyFor` だけ。試作を入れた型検査（`.agy-out/tsc-check4/`）では、新しいテストの型のエラーは 0 件
  - 既存のテストは変えていない
- 外部の事実: dialog プラグインの `save({ defaultPath })` にパス全体を渡すとフォルダと名前が入る — 指示書 §7.1。`dispatchEvent` は取り消せるイベントで passive でない受け手が `preventDefault()` を呼ぶと `false` — <https://dom.spec.whatwg.org/#dom-eventtarget-dispatchevent>（2026-12-28）。jsdom で CodeMirror の `focus()` 後に `document.activeElement` が `#editor` の中になる — 実行した結果（2026-12-28）。WebView で Mod+N などを `preventDefault()` すれば新しい窓が開かないこと — 未確認（朝の目視で確かめる）
- 未解決: なし

## T04 実装  (2026-12-28 11:40)
- 変更ファイル: src/core/shortcuts.ts, src/core/session.ts, src/core/tabs.ts, src/main.ts
- 判断したこと:
  - `src/core/shortcuts.ts` に `fileKeyFor` を追加し、既存の `shortcutFor` 等は変更しなかった
  - `src/core/session.ts` では `doSave` と `doSaveAs` で共通の書き込み・状態更新処理を `writeAndCommit` に抽出し、同じパスが選ばれた場合は `serial` の二重待ちを避けるため `doSave()` を直接呼び出して外部変更の確認を通すようにした
  - `src/core/tabs.ts` の `newTab` では `path === null && text === ''` の手つかずの「無題」を優先して切り替え、無ければ右端に新しいタブを追加して編集モードにした。`pickSavePath` ラッパーでは別タブとの衝突確認後、別表記の同一ファイル（`fileKey` 一致）を現パスへ正規化して `doSave()` 経路へ流すようにした
  - `src/main.ts` では `newFile()` で同一タブの編集モード切り替えも `workspace.setMode('edit')` で補い、`sync()` で `shownPath` の変化を検知して `tree.refresh()` と画像クリア・`preview.update` を実行するようにした（`workspace.setText` を使わずエディタ履歴を維持）
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` で型エラーなし。Vitest / ビルドはスクリプト側で実行）

## T08 設計  (2026-12-28 18:50)
- 変更ファイル: docs/dev/v0.4.0/design/T08.md, tests/editor-colors.test.ts
- 判断したこと:
  - 「既定の色が扱うタグを全部」は、テストの中で `defaultHighlightStyle.specs` から取り出す（手で写さない）。これに、Markdown（`@lezer/markdown` 1.8.3）と HTML で使われるタグ（`processingInstruction`・`heading1`〜`6`・`contentSeparator`・`labelName`・`url`・`tagName`・`attributeValue` など）を足した
  - 「明るい表示は今までと同じ」は、タグごと・本当の文書の文字ごとに、解いた色（RGB）と、色のほかの宣言すべてを、`defaultHighlightStyle` の規則（`module.getRules()`）と比べる。宣言をすべて比べるので、文字の大きさ・行の高さを足すと落ちる
  - 「暗い表示で読める」は、`--bg` と、`--bg` に `#99eeff33` を重ねたカーソルの行の両方で WCAG 2 のコントラスト比 4.5 以上。jsdom は `var()` を解かないので、テストが `style.css` の `:root` の値で `var()` と `light-dark()` を解く
  - 「CSS だけで色も変わる」は、外観を変えても `highlightingFor` のクラスが変わらないことで確かめる（`themeType` で 2 つに分ける実装は不可）
  - コードのブロックの中の `#` は、明るい・暗いの両方で、クラスの無い本文と同じ見た目であることを確かめる
  - テストが正しい実装で通ることを、コミットしない試作（`.agy-out/proto/`。`src/` は変えていない）で確かめた。新しいテスト 19 件と総合チェックの T08 の 3 件が通った
  - 今のコードでは 19 件中 13 件が「既定の色のまま」の理由で失敗する。残りの 6 件（明るい表示の見た目・暗い表示の色のほかの指定・外観の切り替え・コードのブロック）は、今までと変えないことの見張りで、今も通る。`npx tsc --noEmit` は誤り 0 件
  - 既存のテストは変えていない
  - テストレビューへの対応（2026-12-28）: 採用 1 件・却下 0 件。色のほかの宣言の比べ方が、宣言の書き順に頼っていた（overfit）ので、`lookOf` でプロパティ名の順に並べてから比べるようにした。直した後も実装の前は 19 件中 13 件が失敗・6 件が通り、`npx tsc --noEmit` は誤り 0 件。並べ替えた後のテストを試作で流すことは、権限の都合で未実行
- 外部の事実: `defaultHighlightStyle` の中身と `fallback` の扱い、`highlightingFor` — `@codemirror/language` 6.13.1 のソース。カーソルの行 `#99eeff33` — `@codemirror/view` 6.44.4 のソース。コントラスト比の式と 4.5:1 — <https://www.w3.org/TR/WCAG21/>（2026-12-28）。`light-dark()` — <https://developer.mozilla.org/en-US/docs/Web/CSS/color_value/light-dark>（2026-12-28）。WKWebView で `light-dark()` が使える版は未確認（今の `style.css` がすでに使っている）
- 未解決: なし

## T08 実装  (2026-12-28 18:58)
- 変更ファイル: src/ui/style.css, src/ui/editor.ts
- 判断したこと:
  - `src/ui/style.css` の `:root` に、`defaultHighlightStyle` が使う 14 色それぞれに対応する `--cm-*` 変数（`light-dark(既定の明るい値, 暗い表示用の値)`）を追加した。暗い色はすべて背景 `--bg`（`#1e1f22`）およびカーソル行（`#99eeff33` を重ねた色）の両方で WCAG 2 コントラスト比 4.5 以上となる `#rrggbb` 値とした
  - `src/ui/editor.ts` では `@codemirror/language` の `HighlightStyle`・`syntaxHighlighting` と `@lezer/highlight` の `tags` を用い、`defaultHighlightStyle` と同一の順番・タグ・色以外の指定を保ったまま `color` のみ `var(--cm-*)` を参照する `colors` を定義し、`{ fallback: true }` および `themeType` を付けずに `extensions` に追加した
  - T07 の `Compartment` / `matchLook`、取り消し履歴、スクロール連動、`EditorView.theme` には手を加えなかった
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` で型エラーなし。Vitest / ビルドはスクリプト側で実行）

## T05 設計  (2026-12-28 19:15)
- 変更ファイル: docs/dev/v0.4.0/design/T05.md, tests/commands.test.ts, tests/menu-commands-static.test.ts, tests/editor-find-panel.test.ts, tests/menu-wiring.test.ts, tests/menu-rust.test.ts
- 判断したこと:
  - `createCommandGate` は、操作ごとに「最後に通した時刻と道」を覚える。別の道から `経過 < 300` なら `false`（299 は断る、300 は通す）。断ったものは覚え直さない。同じ道からの繰り返しは通し、時刻を覚え直す（続く別の道は、最後に通した時刻から数える）
  - `Workspace.openFind()` は、編集モードでエディタが出ているときだけ `editor.openFind?.()` を呼ぶ。閲覧モードではエディタを読み込まない（H12）。編集から閲覧に戻した後も呼ばない（隠れたエディタにフォーカスが移るため。安全側の解釈）
  - ボタンは gate に通さない（gate の道は `'key' | 'menu'` だけ）。`setFolderMenu(true)` は、メニュー・ボタン・前のフォルダの復元のどれでフォルダが開いても呼ぶ（`renderSidebar` で 1 回だけ、の方針）
  - `src/platform/tauri-commands.ts` は import しない決まりなので、`listen('markmaid://menu'`・`isCommand`・`invoke('set_folder_menu', { open })` をソースの文字で確かめる。`main.ts` の動きは、`tauri-commands` を偽物にして確かめる
  - Rust はソースの文字で確かめる。`MenuItem::with_id` の引数を読み、Windows は id・`\t` の後ろのキーの文字・accelerator が `None`、macOS は accelerator の値を見る。文言の一字一句は見ない。「一覧を出す・隠す」の項目を覚える所は、メニューの関数の中に直接か、`FolderMenuItem` を使う別の関数を呼ぶ形のどちらでもよいとした
  - Windows の「バージョン情報」は `AboutMetadata` を `Some` で渡さないと何も出ない（muda 0.22.3 のソース）。編集の項目の既定の文字は英語なので、`Some("<日本語>")` を渡す。`set_folder_menu` は安全側で `async fn` をすすめた
  - 時間は、`main.ts` を読み込む前に `performance.now`・`Date.now` を手で進める時計に差し替えて決める（実際の時間は待たない）。`vi.waitFor` はこの 2 つを使わないことを確かめた
  - テストが正しい実装で通ることを、コミットしない試作（`.agy-out/proto-T05/`。`src/` は変えていない。vitest の設定の alias で、テストの import を試作に向けた）で確かめた。新しい JS のテスト 3 ファイル 60 件が通り、試作の `main.ts` で既存のテストを含む全 75 ファイル（静的な 2 ファイルを除く）が通った。静的な 2 ファイル 50 件は、試作の `main.rs`・`tauri-commands.ts` を置いた場所を作業場所にして通した。試作をわざと壊す（gate を外す・`setFolderMenu` を呼ばない・`.catch` を外す）と、対応するテストがそれぞれ 10 件・5 件・2 件落ちることも確かめた
  - 今のコードでは、新しい 5 ファイルのテストは「機能がまだ無い」理由で失敗する（`src/core/commands` が無い、`openFind` が無い、`onMenuCommand` が呼ばれない、`tauri-commands.ts` が無い、`main.rs` にメニューが無い）。今のままでも通るのは、変えないことの見張り（`tauri-menu.ts` などに足さない、`macos_menu` と `RunEvent::Opened` の `#[cfg]` を残す、権限を変えない、`onMenuCommand` が失敗しても動く）だけ。`npx tsc --noEmit` の残りは、まだ無い `src/core/commands` と `openFind` だけ
  - 既存のテストは変えていない
- 外部の事実: §7.1。`MenuItem::with_id`・`set_enabled`・`PredefinedMenuItem::about`・`AboutMetadata`・`Builder::build` でメニューの関数を呼ぶ時期・`package_info()` — `Cargo.lock` の版の `tauri` 2.13.1・`tauri-utils` 2.11.1 のソース（2026-12-28）。Windows の `about` と既定の文字 — `muda` 0.22.3 のソース（2026-12-28）。`listen`・`invoke` が async — `@tauri-apps/api` 2.13.0 のソース（2026-12-28）。同期のコマンドの中で `set_enabled` を呼んで止まらないか、macOS で本当に 2 回届くか — 未確認（安全側にし、朝の目視で確かめる）
- 未解決: なし
- テストレビューへの対応: 採用 4 件・却下 0 件（設計メモ T05「テストレビューへの対応」）
  - 追加: main.ts に知らない名前が届いても何も起きないこと、編集モードの Ctrl+F を CodeMirror に任せること（`tests/menu-wiring.test.ts`）。`src/platform/tauri-commands.ts` を偽物の Tauri で動かすテスト（`tests/menu-commands-platform.test.ts`。新しいファイル）
  - 緩めた（仕様に書き方の決まりが無いため）: `about` の `AboutMetadata` の書き方（`tests/menu-rust.test.ts`）、`listen`・`invoke` の名前と引数の文字の直書き（`tests/menu-commands-static.test.ts`。動きは新しいテストで見る）
  - 試作（`.agy-out/proto-T05/`）で、変更した 4 ファイル 94 件が通ることを確かめた。`npx tsc --noEmit` の残りは、まだ無いモジュールと `openFind` だけ

## T05 実装  (2026-12-28 19:40)
- 変更ファイル: src/core/commands.ts, src/platform/tauri-commands.ts, src/ui/editor.ts, src/ui/workspace.ts, src/main.ts, src-tauri/src/main.rs
- 判断したこと:
  - `src/core/commands.ts` に `COMMANDS`・`isCommand`・`createCommandGate` を実装し、`isCommand` は `Set` 判定によりプロトタイプ名等を除外、`createCommandGate` は 300 ms 未満の別経路重複を抑止し拒否時は記録を更新しない形とした
  - `src/platform/tauri-commands.ts` を新設し、`markmaid://menu` を `listen` して `isCommand` で検証する `onMenuCommand` と、`set_folder_menu` を `{ open }` で呼ぶ `setFolderMenu` を実装した（既存の `tauri-menu.ts`・`tauri-launch.ts`・`tauri-window.ts` には追加していない）
  - `src/ui/editor.ts` に `@codemirror/search` の `openSearchPanel` を呼ぶ `openFind` を追加し、`src/ui/workspace.ts` の `Workspace.openFind()` は `wanted === 'edit' && editor !== null && !editorPane.hidden` のときのみ `editor.openFind?.()` を呼ぶようにした（閲覧時はエディタを読み込まない）
  - `src/main.ts` では `createCommandGate(() => performance.now())` を 1 つだけ作成し、キーとメニューを `runCommand` に統合した（編集モードの Mod+F とボタン操作は従来どおりゲートを通さず、`onMenuCommand`・`setFolderMenu` の失敗は `.catch(() => {})` で受けた）。また `renderSidebar()` でフォルダが開かれた際に 1 回だけ `setFolderMenu(true)` を呼ぶようにした
  - `src-tauri/src/main.rs` では `FolderMenuItem` 状態と `async fn set_folder_menu` コマンドを追加し、`QUIT_ID`・`CLOSE_TAB_ID`・`CLOSE_TAB_EVENT`・`request_quit` の macOS 専用 `#[cfg]` を外して共通 `on_menu` で振り分け、`windows_menu`（`#[cfg_attr(not(windows), allow(dead_code))]`・accelerator すべて `None::<&str>`・`AboutMetadata` 付き `about`）と `macos_menu`（`#[cfg(target_os = "macos")]` 維持）を実装した
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` で型エラーなし。Vitest / ビルド / cargo check はスクリプト側で実行）

## T06 設計  (2026-12-28 19:41)
- 変更ファイル: docs/dev/v0.4.0/design/T06.md, tests/readme.test.ts, tests/release.test.ts
- 判断したこと:
  - README の確かめは `tests/readme.test.ts` に足した（§6 T06 の指定）。今までと同じく、要る語が同じ 1 行にあることを見る。「できないこと」の中の行（「フォルダ一覧からの新規作成…」）で、できることの説明が通らないよう、「できないこと」を除いた行を取る道具 `outsideCannotOf` を足し、見本の文で道具そのものも確かめた
  - 足した項目: 一覧の未保存の印（一覧・未保存・●／太字）、スクロールの連動（編集・連動、両方向）、切り替えても同じ所、新規作成、名前を付けて保存、キーの表の 2 行（Cmd+N / Ctrl+N、Cmd+Shift+S / Ctrl+Shift+S）、Windows と macOS のメニュー（ファイル・編集・表示）、「できないこと」に H14 の残り（連動を切る設定、カーソルの行の強調、最近使ったファイル、メニューの項目の入れ替え）
  - うまくいかない場合: 2 行の macOS の列に Ctrl・Windows の列に Cmd を書かない、保存の行を残す、「できないこと」の新規作成は一覧からだけ、名前を付けて保存と連動そのものを「できないこと」に挙げない
  - H14 の 9 項目は、どれも利用者が「あるかもしれない」と思う機能なので、すべて利用者に関係するものとした
  - 版は、テストに今回の版を書かず（§K3）、`package.json` の版が v0.3.0（`[0, 3, 0]`）より新しいことを `tests/release.test.ts` に足した。5 か所がそろうことは今のテストが見ている
  - 起動時の JS の検査は、今の `tests/check-bundle.test.ts`「今のビルド（dist/）で合格する」と、`npm run build` の最後の検査で足りるので、テストを足さない。設計の時点の `dist/`（T05 のビルド）では通っている
  - 今の README では、新しいケース 16 件（README）と 1 件（版）が「まだ書いていない・版が上がっていない」理由で失敗することを確かめた。試作の README（`.agy-out/proto-T06/README.md`。コミットしない）で `tests/readme.test.ts` の 77 件が通ることも確かめた
  - `npx tsc --noEmit` は誤り無し。既存のテストの期待値は変えていない
- 外部の事実: なし
- 未解決: なし
- テストレビューへの対応（工程3）: 採用 3 件（うち 1 件は一部採用）・却下 0 件
  - 1: `tests/release.test.ts` のコメントから今回の版の文字列を除いた（§K3）
  - 2: 名前を付けて保存・新規作成の説明は、キーの表の行を除いた行で見る（`proseOutsideCannot`）
  - 3: メニューの名前は、メニューと同じ 1 行でなく、メニューの説明のかたまり（下の箇条書き・表、見出しの節）で見る（`menuBlocksOf`。道具のケースも足した）。名前を書かない README まで通す緩め方は採らなかった
  - 実装の前なので 17 件が失敗することと、`npx tsc --noEmit` の誤りが無いことを確かめた。試作の README で `tests/readme.test.ts` の 78 件が通る

## T06 実装  (2026-12-28 19:49)
- 変更ファイル: README.md, package.json, package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock
- 判断したこと:
  - `package.json`・`package-lock.json`（先頭と `packages[""]` の 2 か所）・`src-tauri/Cargo.toml`（`[package]`）・`src-tauri/Cargo.lock`（`markmaid`）の版のみを `0.4.0` に更新し、`npm install` や `cargo update` は実行せず依存・`tauri.conf.json`・`src/`・`scripts/check-bundle.mjs` には触れなかった
  - `README.md` は既存の記述・「保存」行・「開発」・「配布物の開き方」・「.md を Markmaid で開く設定」を保ったまま、使い方（新規作成・名前を付けて保存、閲覧と編集の切り替え時の位置維持、スクロールの連動、フォルダ一覧の未保存の印、Windows/macOS のメニュー）、キーの表の 2 行（新規作成・名前を付けて保存）、および「できないこと」（連動を切る設定、カーソルの行の強調、最近使ったファイルの一覧、メニューの項目の入れ替え）を追記した
  - 既存の `dist/` に対して `node scripts/check-bundle.mjs` を実行し、起動時の JS が 159,841 バイト（上限 307,200 バイト以下）で CodeMirror と mermaid を含まないことを確認した（T06 は `src/` を変更しない）
- 未解決: なし（`./node_modules/.bin/tsc --noEmit` で型エラーなし。Vitest / ビルド / cargo check はスクリプト側で実行）

## REPORT 完了報告書  (2026-12-28 19:52)
- 変更ファイル: docs/dev/v0.4.0/COMPLETION_REPORT.md, docs/dev/v0.4.0/WORKLOG.md
- 判断したこと:
  - `docs/dev/v0.4.0/REPORT_TEMPLATE.md` をもとに `REPORT_DATA.json`・`check-result.json`・`WORKLOG.md`・`design/*.md`・`.agy-out/kit-summary.json`・`git-log.txt`・`diffstat.txt`・`env.txt` の数値を転記して `COMPLETION_REPORT.md` を作成し、`TODO(報告書)` とテンプレートの案内段落をすべて除去した
  - 実機目視確認・Windows 実機確認・外部事実の未確認項目は「未実行（人が確認）」として漏れなく列挙した
- 外部の事実: なし
- 未解決: なし（C09 の再チェックはスクリプト側で実行）
