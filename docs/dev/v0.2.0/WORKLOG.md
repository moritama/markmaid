# v0.2.0 作業記録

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

## T01 設計  (2026-12-25 05:30)
- 変更ファイル: docs/dev/v0.2.0/design/T01.md, tests/links.test.ts, tests/markdown-safety.test.ts, tests/capabilities.test.ts
- 判断したこと:
  - `id`・`name` の無害化は「ぶつかる値が残らない」ことだけを確かめ、`user-content-` の前置きの有無には頼らない。アプリの要素の id は `preview`・`editor`・`toggle-mode`・`open`（§4.2・§4.4）とした。
  - リンクの判定は、書かれたままの `href`（`getAttribute`）で行う。解決済みの `a.href` だと、相対パスが `http(s)` になり外で開いてしまうため。テストの `a.md`・`/a.md`・`#x`・空で捕まえる。
  - `root` の中のリンクは、attach の後に入れ替えた中身も含む（描き直しがあるため。イベントの委譲）。リンクでない所と `root` の外のクリックは止めない。修飾キー付きのクリックも止めて 1 回だけ開く。
  - `auxclick` は中ボタン（button 1）だけで開き、右クリックでは開かない。`click` は `button` を問わず扱う。
  - `opener.open` はイベントの処理の中でその場で呼び、拒否とその場の例外の両方を受ける。失敗は `console.error` だけとし、画面の知らせは足さない（`LinkOpener` に知らせる手段が無く、§3.2 は「例外を出さない」だけを求めているため）。
  - 権限は `tests/capabilities.test.ts` で、opener の範囲が 3 つだけで、§3.4 の表の外の権限が無いことを確かめる（T05・T06 の行は許す）。
  - 既存のテストは変えていない。
- 外部の事実:
  - DOMPurify 3.5.2 の `SANITIZE_NAMED_PROPS`・`FORBID_ATTR`・`SANITIZE_DOM` の動き — `node_modules/dompurify/dist/purify.es.mjs`（2026-12-25）
  - marked 18.4.4 は表の寄せを `align` 属性で書く — 実行した結果（2026-12-25）
  - `openUrl(url, openWith?)` — `@tauri-apps/plugin-opener` 2.7.3 の `dist-js/index.d.ts`（2026-12-25）
  - opener の範囲の書き方と照合 — https://v2.tauri.app/plugin/opener/ 、https://github.com/tauri-apps/plugins-workspace/blob/v2/plugins/opener/src/scope.rs （v2 ブランチ。2.7.3 のタグとの一致は未確認）（2026-12-25）
  - `click`・`auxclick`・`contextmenu` のボタンの扱い — https://w3c.github.io/pointerevents/ （一部未確認。安全側で扱う）（2026-12-25）
- 未解決:
  - リンクを開けなかったとき、利用者に画面で知らせない（`console.error` だけ）。知らせるなら、T05 の `Prompts.notify` ができた後に人が判断する。
  - opener の glob（`https://*` など）が `/`・`?`・`#` をまたいで当たることは、`glob` crate のソースで確かめていない。朝の目視確認（「リンクの見本」）で開けることを見る。
- テストレビューへの対応: 採用 0 件・却下 1 件。
  - 却下: 「`href` の無い `a` で `preventDefault` を求めるのは overfit」。§3.2 は対象を「リンク（`a`・`area`）」と要素名で決めており、`href` の無い場合を除く根拠が仕様に無いため。テストは変えていない（理由は設計メモの「テストレビューへの対応」）。

## T01 実装  (2026-12-25 05:40)
- 変更ファイル: src/core/links.ts, src/ports/link-opener.ts, src/ui/links.ts, src/platform/tauri-link-opener.ts, src/core/markdown.ts, src/main.ts, src-tauri/capabilities/default.json, docs/design-notes.md
- 判断したこと:
  - 設計メモ `docs/dev/v0.2.0/design/T01.md` の実装方針に従い、`classifyLink` は第 2 引数なしで `new URL(href)` を呼び、`http:`・`https:`・`mailto:` だけを `external` にした。
  - `attachLinkHandler` は `root` に `click` と `auxclick`（`button === 1` のみ）のリスナーを 1 回ずつ登録し、`link.getAttribute('href') ?? ''` で判定して必ず `preventDefault` するようにした。`opener.open` はその場で呼び、同期例外と Promise 拒否の両方を捕捉して `console.error` のみ出力するようにした。
  - `renderMarkdown` に `FORBID_ATTR: ['style']` と `SANITIZE_NAMED_PROPS: true` を追加し、`capabilities/default.json` に `opener:allow-open-url`（`http://*`・`https://*`・`mailto:*`）を追加した。
  - `docs/design-notes.md` の T01 申し送り行を済みの表現に更新した。
  - 型検査は `./node_modules/.bin/tsc --noEmit` を実行し、エラー 0 件を確認した。
- 未解決: なし（`npm test`・`npm run build`・`cargo check` および目視確認はスクリプト・人の確認待ち）。

## T02 設計  (2026-12-25 05:41)
- 変更ファイル: docs/dev/v0.2.0/design/T02.md, tests/text-file-detect.test.ts
- 判断したこと:
  - 改行の数え方を式で決めた: CRLF の数・CRLF の一部でない LF の数・直後が LF でない CR の数。`eol` は CRLF > LF なら `crlf`（CR は数えない。同数は `lf`）、`mixedEol` は CR が 1 つ以上か、CRLF と LF が両方あるとき。CR をどちらかに数える誤りを捕まえる境界のケース（CRLF 1・LF 0・CR 2 → crlf、CRLF 1・LF 1・CR 1 → lf）を入れた。
  - `\n\r` は LF の後の CR だけの改行、`\r\r\n` は CR だけの改行と CRLF として読む。
  - NUL は場所（先頭・途中・末尾・BOM の直後）を問わず `{ ok: false, reason: 'not-utf8' }`。NUL 以外の制御文字は仕様に無いので確かめない。
  - 知らせる文は、文言に頼らず `UTF-8`・`CRLF`・単独の `LF`（`/(^|[^R])LF/`）の語と `null` かどうかだけを確かめる。`mixedEolNotice` は `bom` を見ない。
  - 既存の `tests/text-file.test.ts` は変えず、新しいファイルに分けた。既存のテストは変えていない。
  - 実装の前の実行で、新しいテストの 38 件が機能が無いことで失敗し、ほかのテストファイル 7 件は通ることを確かめた。`npx tsc --noEmit` の誤りは、まだ無い 2 つの関数だけ。
- 外部の事実:
  - `TextDecoder` の `fatal: true` は読めないバイト列で `TypeError`、`ignoreBOM: true` は BOM を結果に残す — https://encoding.spec.whatwg.org/ §7.1・§7.2（2026-12-25）
  - バイト `00` は UTF-8 として正しく U+0000 になる — https://encoding.spec.whatwg.org/#utf-8-decoder §8.1.1（原文は読めず要約で確認）と、実行した結果（2026-12-25）
- 未解決: なし

## T02 実装  (2026-12-25 05:45)
- 変更ファイル: src/core/text-file.ts, docs/design-notes.md
- 判断したこと:
  - 設計メモ `docs/dev/v0.2.0/design/T02.md` に従い、`decodeTextFile` で UTF-8 復号後に U+0000（`\0`）が含まれていれば `{ ok: false, reason: 'not-utf8' }` を返すようにした。
  - 改行コードの判定では `\r\n`（CRLF）、直後が `\n` でない `\r`（CR）、`\r\n` の一部でない `\n`（LF）をそれぞれ数え、`eol` は `crlf > lf` のときのみ `'crlf'`（CR は数えない）、`mixedEol` は `cr > 0 || (crlf > 0 && lf > 0)` とした。本文の置換は `raw.replace(/\r\n?/g, '\n')` で `\r\n` を先に 1 つの `\n` として扱うようにした。
  - `openFailureMessage('not-utf8')` は `'UTF-8 のテキストではないため、開けません。'` とし、`mixedEolNotice(format)` は `format.mixedEol` が `false` のとき `null`、`true` のときは `format.eol` に応じて `'CRLF'` または `'LF'` を含む日本語の案内文を返すようにした（`format.bom` は参照しない）。
  - `docs/design-notes.md` の改行の扱いに関する記述へ、CR だけの改行と NUL を含むファイルの扱いを追記した。
  - 型検査は `./node_modules/.bin/tsc --noEmit` を実行し、エラー 0 件を確認した（`npx tsc --noEmit` はサンドボックス内で失敗したためローカルバイナリを使用）。
- 未解決: なし（`npm test`・`npm run build` はスクリプトの確認待ち）

## T03 設計  (2026-12-25 06:42)
- 変更ファイル: docs/dev/v0.2.0/design/T03.md, tests/markdown-mermaid.test.ts, tests/preview.test.ts, tests/preview-mermaid-real.test.ts
- 判断したこと:
  - 言語の指定の「最初の語」は、前後の空白を除いて最初の空白までとした（marked の既定の `code` と同じ取り出し方）。`~~~` の囲みも図にする。大文字の `Mermaid` は仕様に無いのでテストしない。
  - 読み込みに失敗したときは、図ごとにその場所をエラーの表示にする（§3.3 の「描けなかった図は、その場所を…置き換え」と同じ扱い）。失敗の後は読み込みの Promise を捨て、次の図のある `update` で試し直す。
  - 古い結果は、終わる順番を入れ替えて確かめる（図の描画・図のエラー・読み込みの成功・読み込みの失敗・3 件の update）。待ちは手で解決する Promise で作り、時間の長さには頼らない。
  - テーマは `matchMedia('(prefers-color-scheme: dark)').matches` で決め、`matchMedia` が無い環境でも失敗せず `default` とした（`update` は失敗しない、から導いた）。
  - 「図は 1 つずつ描く」は、偽の mermaid が最初の誤りで残りを描かないことで確かめ、`run` の呼ばれた回数には頼らない。
  - 「本文は図を描き終わる前に画面にある」を、§3.3 の順番（結果を入れてから描く）から確かめる。
  - 既存のテストは変えていない。実装の前の実行で、新しい 3 ファイルが「機能がまだ無い」ことで失敗し（`div.mermaid` が 0 個、`src/ui/preview.ts` が無い）、既存の 8 ファイルは通ることを確かめた。`npx tsc --noEmit` の誤りは、まだ無い `../src/ui/preview` の 2 件だけ。
  - 設計の確かめとして、コミットしない場所（`.agy-out/`）に見本の実装を置き、3 ファイル・既存のテスト・総合チェックの T03 が通ること、壊した見本で落ちること、型検査が通ることを確かめた。
- 外部の事実:
  - mermaid 13.0.0 の `run`・`RunOptions`・`initialize` の型、`run` の要素ごとの描き方、`INTEGRATOR_ONLY_KEYS`、既定の `secure` — `node_modules/@mermaid-js/mermaid-base/dist/dom.{d.ts,js}`、`@mermaid-js/core/dist/config/`（2026-12-25）
  - marked 18.4.4 の `renderer.code` と、`false` を返すと既定に戻ること — `node_modules/marked/lib/marked.d.ts`・`marked.esm.js`（2026-12-25）
  - `matchMedia` と `prefers-color-scheme` — https://developer.mozilla.org/en-US/docs/Web/API/Window/matchMedia 、https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-color-scheme （2026-12-25）
- 未解決:
  - mermaid 13 では `securityLevel` を文書から変えられず、`strict` と `loose` で出力も同じだったため、本物の mermaid のテストは `strict` と `loose` を見分けられない（危ない形が出ないことの回帰の確認にとどまる）。アプリ側の設定は偽物のテストで `initialize` の値として確かめる。設計メモの「仕様の解釈」に書いた。
  - テーマは起動中の OS の切り替えには追従しない（`initialize` は 1 回。§6 の目視も「開き直すと」）。
- テストレビューへの対応: 採用 2 件・却下 0 件。
  - 採用: 「`図の描画が待たされる（%s）` のケース名と解決の順番が逆」。名前と順番の対応を直した（確かめる中身は同じ）。
  - 採用: 「`エラーの表示は、図のあった場所に出る` がエラーの表示の中の `<p>` も拾う（overfit）」。中の書き方は §2 で実装に任されているため、エラーの表示の子孫を除いて並べるようにした。場所を確かめることは残した。

## T03 実装  (2026-12-25 06:49)
- 変更ファイル: src/core/markdown.ts, src/ui/preview.ts, src/main.ts, src/sample.md, src/ui/style.css, docs/design-notes.md
- 判断したこと:
  - 設計メモ `docs/dev/v0.2.0/design/T03.md` の実装方針に従い、`renderMarkdown` の `Marked` に `renderer.code` を追加した。info string の最初の語が `mermaid` の場合のみ `&` を先頭に HTML エスケープして `<div class="mermaid">…</div>` を返し、それ以外は `false` を返して既定描画に戻した。DOMPurify の設定は変更していない。
  - `src/ui/preview.ts` を新規作成し、`createPreview` に `generation` カウンタと `loading` Promise による状態管理を実装した。`loadMermaid` または `initialize` が失敗した場合は `loading = null` に戻して例外を再送出し、次の図のある `update` で再試行できるようにした。古い描画は `gen !== generation` で破棄し、画面を更新しない。
  - `initialize` の設定は `startOnLoad: false`、`securityLevel: 'strict'`、および `window.matchMedia('(prefers-color-scheme: dark)').matches` に応じた `theme`（`dark` / `default`）とし、`matchMedia` が無い・例外を投げる環境では `default` にフォールバックするようにした。
  - `api.run({ nodes: [node] })` で図を 1 つずつ描画し、失敗時は `node.replaceWith` で `.mermaid-error[role="alert"]` 要素へ置換し、エラー理由を `textContent` のみで設定した（mermaid が挿入した `svg.mermaid-error` ごと除去）。
  - `src/main.ts` で `createPreview` を使い、`loadMermaid` に `async () => (await import('mermaid')).default` を渡した（`src/` からの静的 import なし）。`src/sample.md` 末尾に `## 図` 節を追加し、`src/ui/style.css` に `--danger` 変数と `.mermaid` / `.mermaid-error` スタイルを追加した。`docs/design-notes.md` の T03 申し送り行を済みの表現に更新した。
  - 型検査は `./node_modules/.bin/tsc --noEmit` を実行し、エラー 0 件を確認した（`npx tsc --noEmit` はサンドボックス内で失敗したためローカルバイナリを使用）。
- 未解決: なし（`npm test`・`npm run build` および目視確認はスクリプト・人の確認待ち）

## T04 設計  (2026-12-25 06:58)
- 変更ファイル: docs/dev/v0.2.0/design/T04.md, tests/shortcuts.test.ts, tests/workspace.test.ts, tests/editor.test.ts
- 判断したこと:
  - `shortcutFor` の Mod は、macOS は Cmd だけ、ほかは Ctrl だけとした（macOS でない OS の Meta は Mod ではない）。Cmd と Ctrl の同時押しは仕様に無いのでテストしない。
  - `createWorkspace` の読み込みの途中の順番は、最後に頼まれたモードと最後の文書が勝つとした（読み込み中の `setText` はできたエディタに出る。読み込み中に閲覧へ戻されたら閲覧のまま。`loadEditor` は 1 回）。AGENTS.md の非同期の規約と §4.2 から。
  - 読み込みに失敗したときは `editorPane.hidden` を `true` のままにする（エディタの無い空の場所を見せない。安全側）。
  - デバウンスは偽のタイマーで、最後の入力から 399 ms と 400 ms の境界を、入力 0・1・2・3 回と、`setText`・閲覧へ戻すとの順番の入れ替えで確かめる。式は設計メモの「境界の値」。
  - `createEditor` は本物の CodeMirror で確かめる。取り消し・検索はキー（Mod+Z・Mod+F）を送って確かめ、`@codemirror/…`（`package.json` に無い間接の依存）をテストから import しない。jsdom の `Range.getClientRects` が無いため CodeMirror の測る処理が処理されない例外になるので、`tests/editor.test.ts` の中だけで補った。
  - `src/` から `@codemirror/state` などを import しないよう、`setText` は view を作り直す形を勧めた（`codemirror` と `@codemirror/lang-markdown` だけで書ける）。
  - §4.3 の「CodeMirror を import するのは editor.ts だけ、import() で読む」を、`src/` の文字を読むテストで確かめる。
  - 既存のテストは変えていない。実装の前の実行で、新しい 3 ファイルは、まだ無いモジュールのために失敗し、既存の 11 ファイル（182 件）は通る。`npx tsc --noEmit` の誤りは、まだ無いモジュール 3 件と、それに伴う暗黙の `any` 4 件だけ。
  - 設計の確かめとして、コミットしない場所（`.agy-out/`）に見本の実装を置き、3 ファイル（63 件）・`tests/preview*.test.ts`・`tests/debounce.test.ts`・総合チェックの `T04.check.ts` が通ること、`tests/` を含む型検査が通ること、壊した見本 2 通りでそれぞれ 31 件・15 件が落ちることを確かめた。
- 外部の事実:
  - CodeMirror（`codemirror` 6.0.2、`@codemirror/view` 6.44.4、`@codemirror/commands` 6.11.2、`@codemirror/search` 6.7.3、`@codemirror/lang-markdown` 6.5.3）の API・キー・`Mod` の決め方 — `node_modules/` の型定義とソース、https://codemirror.net/docs/ref/ （2026-12-25）
  - 変換中の `keydown` は `isComposing || keyCode === 229` で見分ける — https://developer.mozilla.org/en-US/docs/Web/API/Element/keydown_event （2026-12-25）
  - jsdom 31.3.0 で CodeMirror が動くこと、`Range.getClientRects` が無いこと — 実行した結果（2026-12-25）
- 未解決:
  - 画面（`index.html`・`style.css`・`main.ts` のつなぎ、Cmd+E の `preventDefault`、最小の幅での見た目、暗い画面のエディタの色）はテストで確かめられない。設計メモの「目視確認」に書いた。
  - 暗い画面では、CodeMirror の既定の色付け（`defaultHighlightStyle`）の一部の色が背景に対して薄く見えるかもしれない（依存を足さずに直す方法は色の指定を増やすことになるので、今回は背景・文字・行番号の欄だけを変数にした）。
- テストレビューへの対応: 採用 1 件・却下 0 件。§4.3 の「やり直し」のテストが無いという指摘を採用し、`tests/editor.test.ts` に 2 件（やり直しで戻る・取り消していなければ変わらない）を足した。見本の実装で 18 件が通り、`npx tsc --noEmit` の誤りは、まだ無いモジュールとそれに伴う暗黙の `any` だけのまま。

## T04 実装  (2026-12-25 07:04)
- 変更ファイル: src/core/shortcuts.ts, src/ui/workspace.ts, src/ui/editor.ts, index.html, src/ui/style.css, src/main.ts
- 判断したこと:
  - 設計メモ `docs/dev/v0.2.0/design/T04.md` の実装方針に従い、`src/core/shortcuts.ts` を DOM 型に依存せずに実装した。`isComposing`・`shiftKey`・`altKey` が真のとき、および macOS の Ctrl や非 macOS の Meta、対象外キーは `null` を返すようにした。
  - `src/ui/workspace.ts` では `./editor` を（型含め）一切 import せず、`CreateEditor` 型を自身で定義した。初期状態で `editorPane.hidden = true` とし、400 ms のデバウンスは既存の `debounce`（`setTimeout`）を使用した。`loadEditor` 失敗時は `loading = null` に戻して `editorPane.hidden` を `true` のままにし、読み込み中の `setText` や `setMode('view')` に対して完了時点の最新状態が反映されるようにした。
  - `src/ui/editor.ts` では `codemirror` と `@codemirror/lang-markdown` のみを import し、`basicSetup`・`markdown()`・`EditorView.lineWrapping`・`EditorView.darkTheme`・`EditorView.theme`（CSS 変数参照）・`EditorView.updateListener` を組み込んだ。`setText` では取り消し履歴を残さず `onChange` を呼ばないよう `EditorView` を破棄・再生成し、フォーカス状態のみ引き継いだ。
  - `index.html`・`src/ui/style.css`・`src/main.ts` を更新し、ツールバー（`#toggle-mode`、`.status`）と左右 2 ペイン（`#editor[hidden]` と `.preview-pane`）を追加し、`main.ts` から `import('./ui/editor')` による遅延読み込みと窓全体の `keydown`（`capture: true`、`isComposing || keyCode === 229` 判定）を接続した。
  - 型検査は `./node_modules/.bin/tsc --noEmit` を実行し、エラー 0 件を確認した（`npx tsc --noEmit` はサンドボックス内で失敗したためローカルバイナリを使用）。
- 未解決: なし（`npm test`・`npm run build` および画面の目視確認はスクリプト・人の確認待ち）

## T05 設計  (2026-12-25 10:25)
- 変更ファイル: docs/dev/v0.2.0/design/T05.md, tests/session.test.ts, tests/app-shell.test.ts
- 判断したこと:
  - 前回の途中の変更は作業ツリーに無かった（未追跡の `docs/dev/v0.2.0/check-result.json` はスクリプトのものなので触っていない）。設計は最初から行った。
  - 対象外の拡張子は、未保存の変更があっても確かめずに知らせる（拡張子の判定を確かめより先にする）。開けないファイルのために保存を聞かないため。§5.2 の書き順にも合う。
  - `confirmUnsaved` に渡すのはファイル名（フォルダを除く。`/` と `\` の両方で区切る）。新規なら `null`。
  - 保存の失敗の理由は、`Error` でも文字列でも文に入れる（Tauri の `invoke` の reject の形が未確認のため、両方を確かめる）。
  - 開く・保存・閉じるの確かめは 1 つずつ順に行う形を勧め、保存を続けて 2 回・開くを続けて 2 回を、終わる順番を入れ替えて確かめる（AGENTS.md の非同期の規約）。テストは、直列にした実装も、古い方を捨てる実装も通る形にした。
  - 「保存しない」を選んだ後に読めなかったときも、未保存の変更を持った今の文書を残す（内容を失わない）。
  - 窓の部品は `src/ports/app-window.ts`（`setTitle`・`onDrop`・`guardClose`）と `src/platform/tauri-window.ts` に分ける形を勧めた。`main.ts` は、編集のたびにエディタを差し替えず、開く操作で別の文書になったときだけ `workspace.setText` する。
  - macOS のメニューは、tauri の `Menu::default` と同じ項目で、終了だけを `MenuItem`（`CmdOrCtrl+Q`）にして、押されたら main の窓の `close()`（`CloseRequested` を通る）を呼ぶ形にした。`#[cfg(target_os = "macos")]` を付ける。
  - Rust・画面のうち、文字を読んで確かめられる部分（権限の 3 つ、`scopeDroppedPaths: false`、`paths.rs` の形と標準ライブラリだけ、`mod paths`・`is_openable_file`・`allow_file` の使用と `allow_directory` の不使用、`#open`、`sample.md` を参照しない）を `tests/app-shell.test.ts` で確かめる。`is_openable_file` の動きは総合チェック R05 に任せる。
  - 既存のテストは変えていない。実装の前の実行で、`tests/session.test.ts` はまだ無いモジュールのために失敗し、`tests/app-shell.test.ts` は 6 件中 5 件が機能が無いために失敗する。既存の 14 ファイルは通る。`npx tsc --noEmit` の誤りは、まだ無いモジュール 2 件（`../src/core/session`・`../src/ports/prompts`）だけ。
  - 設計の確かめとして、`.agy-out/` に見本の実装を置き、`tests/session.test.ts` と総合チェックの `T05.check.ts`（計 81 件）が通ること、`tests/` を含む型検査が通ること、壊した見本（直列にしない／保存の失敗でも進む・文字列の理由を出さない）でそれぞれ 2 件・7 件が落ちることを確かめた。
- 外部の事実:
  - `@tauri-apps/plugin-dialog` 2.9.0 の `message` と `buttons`・戻り値、`@tauri-apps/api` 2.13.0 の `getCurrentWindow`・`setTitle`・`destroy`・`onCloseRequested`（中で `preventDefault` が無ければ `destroy`）・`onDragDropEvent`・`DragDropEvent` — `node_modules/` の型定義とソース（2026-12-25）
  - `tauri` 2.13.1 の `CloseRequested` の扱い・`close()` と `destroy()`・最後の窓で終わること・ドロップのイベントの順番・`WindowEvent`/`DragDropEvent` の再 export・メニューの API と `Menu::default` の項目、`tauri-plugin-fs` 2.8.0 の `FsExt`・`scope_dropped_paths`、`tauri::fs::Scope::allow_file` — https://github.com/tauri-apps/tauri （tag `tauri-v2.13.1`）、https://github.com/tauri-apps/plugins-workspace （tag `fs-v2.8.0`）のソース（2026-12-25）
- 未解決:
  - macOS の Dock の「終了」・ログアウト・再起動では、確かめを通らずに終わる見込み（`tao` が `applicationShouldTerminate` を扱わない。§7.1）。指示書の対象（閉じるボタン・Cmd+Q・メニューの「終了」）の外なので、このタスクでは扱わない。
  - `MenuId` と `&str` の比較の書き方（`event.id() == …`）は未確認。`cargo check` で落ちたら `.0` で比べる（設計メモに書いた）。
  - ドロップで、Rust の `allow_file` が JS の読み込みより先に済むことは、ソースからの推論（同じメインスレッドの呼び出しの中で済む）。間に合わなければ読み込みの失敗として知らせ、今の文書が残る（安全側）。目視確認（2）で確かめる。
  - 開く操作の読み込みの最中（確かめの後）に編集されると、読み終わった文書で置き換わる。ダイアログとドロップの読み込みは短いので、このタスクでは扱わない。

## T05 実装  (2026-12-25 10:33)
- 変更ファイル: src/ports/prompts.ts, src/ports/app-window.ts, src/core/session.ts, src/platform/tauri-prompts.ts, src/platform/tauri-window.ts, src/main.ts, index.html, src-tauri/capabilities/default.json, src-tauri/src/paths.rs, src-tauri/src/main.rs, docs/design-notes.md
- 削除依頼: src/sample.md（`.agy-out/result.json` の `delete` に指定）
- 判断したこと:
  - 設計メモ `docs/dev/v0.2.0/design/T05.md` の実装方針に従い、`src/ports/prompts.ts`・`src/ports/app-window.ts`・`src/core/session.ts`・`src/platform/tauri-prompts.ts`・`src/platform/tauri-window.ts`・`src-tauri/src/paths.rs` を作成した。
  - `createSession` では `serial` キューで `openWithDialog`・`openPath`・`openDropped`・`save`・`confirmClose` を直列化し、内部補助（`doOpen`・`doSave`・`canLeave`）は直列化せず再入によるデッドロックを防いだ。
  - `doOpen` は拡張子判定（`.md`・`.markdown`・`.txt`、大小文字不問）を未保存確認より先に行い、対象外なら読まず・確かめずに `notify` で知らせるようにした。`doSave` は書き込み開始前に取得した `text` を `savedFile` に渡し、書き込み中の編集が未保存として残るようにした。
  - `openDropped` は先頭の対象ファイル 1 件のみを開き、対象外または開かなかった残余ファイルがあればファイル名を含めて `notify` で知らせるようにした。
  - `src/main.ts` は `src/sample.md` の読み込みを廃止して空の新規文書から開始し、編集のたびに `workspace.setText` を呼ばず開く操作で文書が切り替わったときのみ差し替えるようにした。
  - `src-tauri/src/main.rs` ではドロップ時に `paths::is_openable_file` が真のファイルのみ `allow_file` し、macOS 用メニューでは `#[cfg(target_os = "macos")]` 付きで終了項目を `window.close()` 経由の `request_quit` に置き換えた。
  - 型検査は `./node_modules/.bin/tsc --noEmit` を実行し、エラー 0 件を確認した（`npx tsc --noEmit` はサンドボックス内で失敗したためローカルバイナリを使用）。
- 未解決: なし（`npm test`・`npm run build`・`cargo check --locked` および目視確認はスクリプト・人の確認待ち）

## T06 設計  (2026-12-25 10:50)
- 変更ファイル: docs/dev/v0.2.0/design/T06.md（新規）, tests/external-changes.test.ts（新規）, tests/images.test.ts（新規）, tests/preview-images.test.ts（新規）, tests/paths-rust.test.ts（新規）, tests/launch-config.test.ts（新規）, docs/dev/v0.2.0/WORKLOG.md
- 判断したこと:
  - 外での変更は `createSession` の中で「開いた・保存した時点の印」と「断った変更の印」を覚える形を勧めた。印は開くときは読む前、保存のときは書いた後に取る。`checkExternalChange` は T05 の直列のキューに入れ、`save` の最初でも同じ確かめをする（読み直したら `false`、断ったら上書き）。
  - 仕様に無い場合を、AGENTS.md の「内容を失わない」「失敗したら知らせて今の内容を残す」から決めた: `stamp` の失敗は `null` と同じ（何もしない。開く・保存は T05 と同じにできる）。読み直しで読めない・UTF-8 でないときは知らせて今の内容を残し、同じ変更では 2 回目から知らせない。閲覧モードで黙って読み直すかは、印と読み込みを待った後の状態で決める（その間に編集が始まったら黙って置き換えない）。
  - `localImagePath` の `\`・`:`・`..` は、`%XX` を戻す前と後の両方で確かめる。`img/../a.png` も、§5.5 の「`..` を含む」のとおり `null`。
  - プレビューは `<template>` の中で `src`・`srcset` を外してから画面に入れる形を勧めた。テストは、jsdom が画像を読み込まないので、`MutationObserver` で「読み込みが始まる `src`・`srcset` を持つ `img` が画面に入ったことが無い」を確かめる。`loadImage` が無いとき（前のタスクの形）は、同じフォルダの画像も代わりの文字にする（H8 の安全側）。
  - `resolve_image` の動き（フォルダの外を指す symlink など）は、`tests/paths-rust.test.ts` が `paths.rs` を一時フォルダで `rustc` により単独にコンパイルして確かめる。`rustc` が無い環境と Windows では飛ばす。
  - 起動の引数と macOS の `Opened` は、Rust で許可して貯め（`PendingFiles`）、画面は `listen` の後に `take_opened_files` で取りに行く形にした（画面の準備の前に届いた分を落とさない）。画像は `read_image`（`async`、`is_allowed` と `resolve_image` で確かめ、20 MB = 20,971,520 バイトまで）が `ipc::Response` で返し、画面で data: の URL にする（CSP を変えない）。
  - 設定・Rust・画面のつなぎのうち文字で確かめられる部分（`fileAssociations` の `md`・`markdown`／`Editor`／`Alternate`、`fs:allow-stat`、`resolve_image` の形、`is_allowed`・`Opened`・`env::args` の使用、`watch` の不使用、`main.ts` のつなぎ）を `tests/launch-config.test.ts` で確かめる。
  - 既存のテストは変えていない。実装の前の実行で、新しい 5 ファイルは機能が無いために失敗する（`checkExternalChange is not a function`・まだ無いモジュール・`resolve_image` が無くてコンパイルできない・設定が無い）。今の状態でも成り立つ確かめ（`watch` を使わない、CSP、`stamp` の失敗でも開ける等）だけが通る。`npx tsc --noEmit` の誤りは、まだ無いモジュール（`../src/ports/external-changes`・`../src/core/images`）と `checkExternalChange` だけ。
  - 設計の確かめとして、`.agy-out/` に見本の実装を置き、このタスクのテストと既存の preview・session・workspace のテスト、総合チェックの `T03`・`T05`・`T06`（計 281 件）が通ることを確かめた。壊した見本（画面に入れてから `src` を外す／断った印を覚えない／保存の後に印を取らない／読んでいる間の編集を見ない／symlink の先を確かめない）で、このタスクのテストがそれぞれ 15・3・2・2・2 件落ちることを確かめた。
- 外部の事実:
  - `@tauri-apps/plugin-fs` 2.8.0 の `stat`・`FileInfo`、`@tauri-apps/plugin-dialog` 2.9.0 の `message` の `buttons: { ok, cancel }` と戻り値、`@tauri-apps/api` 2.13.0 の `invoke`・`listen`、`@tauri-apps/cli` 2.13.1 の `fileAssociations` の形 — `node_modules/` の型定義とスキーマ（2026-12-25）
  - `tauri` 2.13.1 の `RunEvent::Opened`・`Builder::build`/`App::run`・`Emitter`・`ipc::Response`・`fs::Scope::is_allowed`/`allow_file`、`tauri-plugin-fs` 2.8.0 の `FsExt`・`fs:allow-stat`、`tauri-plugin-dialog` 2.9.0 がダイアログで選ばれたファイルを fs の範囲に許可すること、`url` 2.5.9 の `to_file_path` — `Cargo.lock` の版のソース（2026-12-25）
  - 未確認: Raw の応答が JS に `ArrayBuffer` で届くこと（3 つの形を受ける形にした）、`canonicalize` の Windows の形、WebView の `focus`・`visibilityState` の届き方、`CFBundleTypeExtensions` だけで「このアプリケーションで開く」に出ること（目視確認で見る）
- 未解決:
  - macOS の「このアプリケーションで開く」に出なければ、`fileAssociations` に `contentTypes: ["net.daringfireball.markdown"]` を足すかを人が判断する（指示書は `md`・`markdown`・`Editor`・`Alternate` だけを指定）。
  - 文書は同じでも画像のファイルだけが外で変わったときは、画像を覚えている（キャッシュ）ので、別の文書を開くか読み直すまで古い画像のまま。指示書の対象（外で変わった文書）の外なので、このタスクでは扱わない。
- テストレビューへの対応（2026-12-25）: 採用 2 件・却下 0 件。
  - 指摘 1（保存の前の確かめで「読み直す」と答えて読み直しに失敗すると上書きする）を採用。読み直しに失敗したら保存しない（`false`）。失敗した印は断った印と分け、2 秒ごとの確かめでは知らせ直さないが、保存のときはまた聞く。`tests/external-changes.test.ts` に 4 件。
  - 指摘 2（`.//etc/a.png` が `./` を除いた後に絶対パスになる）を採用。`./` を除いた後にも `/` で始まるものを `null` にする。`tests/images.test.ts` に 4 件。
  - 見本の実装を直して、見本の設定の 277 件が通ることを確かめた。`npx tsc --noEmit` の誤りは、まだ無いモジュールと `checkExternalChange` だけ。

## T06 実装  (2026-12-25 10:57)
- 変更ファイル: src/ports/external-changes.ts, src/core/session.ts, src/core/images.ts, src/ui/preview.ts, src/ui/style.css, src/platform/tauri-external-changes.ts, src/platform/tauri-images.ts, src/platform/tauri-launch.ts, src/main.ts, src-tauri/src/paths.rs, src-tauri/src/main.rs, src-tauri/tauri.conf.json, src-tauri/capabilities/default.json
- 判断したこと:
  - 設計メモ `docs/dev/v0.2.0/design/T06.md` の実装方針に従い、`SessionDeps.external` と `PreviewDeps.loadImage` はどちらも任意（`?`）で追加し、既存のテスト偽物との互換性を保った。
  - `createSession` に `known`・`declined`・`failed` の 3 つの印を持たせ、`checkExternalChange` は `serial` キューに入れ、`doSave` 内からは `handleExternal(true)` を直接呼んでデッドロックを防いだ。閲覧モードの黙った読み直しは `stamp` と `read` の待機後の状態でも編集・未保存になっていないか再判定し、変わっていれば `confirmReload` で確かめるようにした。読み直し失敗時は `failed` を記録し、`doSave` は上書きせず `false` を返す。
  - `localImagePath` は `%XX` 復号の前後の両方で `\`・`:`・`..`・先頭 `/` を拒否し、`./` 除去後も先頭 `/` を拒否した。`createPreview` は `<template>` 内で `src`・`srcset` を外してから `root.replaceChildren` で画面へ挿入し、`data:image/` 以外の `loadImage` 結果や失敗は `.image-blocked`（`alt` は `textContent`）に置き換えた。
  - `src-tauri/src/paths.rs` に標準ライブラリのみで `resolve_image` を追加し、`src-tauri/src/main.rs` に `PendingFiles`・`take_opened_files`・`read_image`（`is_allowed` 確認と `20 * 1024 * 1024` バイト上限）、起動引数と `#[cfg(target_os = "macos")]` 付き `RunEvent::Opened` の処理を実装した。
  - `src-tauri/tauri.conf.json` に `bundle.fileAssociations`（`md`・`markdown`、`Editor`、`Alternate`）、`src-tauri/capabilities/default.json` に `fs:allow-stat` を追加した。
  - 型検査は `./node_modules/.bin/tsc --noEmit` を実行し、エラー 0 件を確認した（`npx tsc --noEmit` はサンドボックス内で失敗したためローカルバイナリを使用）。
- 未解決: なし（`npm test`・`npm run build`・`cargo check --locked` および目視確認はスクリプト・人の確認待ち）

## T08 設計  (2026-12-25 11:10)
- 変更ファイル: docs/dev/v0.2.0/design/T08.md（新規）, tests/find-matches.test.ts（新規）, tests/finder.test.ts（新規）, tests/find-bar.test.ts（新規）, tests/preview-find.test.ts（新規）, tests/shortcuts-find.test.ts（新規）, tests/find-wiring.test.ts（新規）, tests/helpers/css-rules.ts（新規。`*.test.ts` ではない読み取りの関数）, docs/dev/v0.2.0/WORKLOG.md
- 判断したこと:
  - `isFindKey` は、同じファイルの `shortcutFor` と同じく、Shift・Alt・変換中を `false` にした。`Shortcut` 型と `shortcutFor` は変えない（Mod+F は `shortcutFor` で `null` のまま、をテストする）。
  - `findMatches` は元の `text` を直接探す形を勧めた（`toLowerCase()` した文字の位置は `İ` でずれる）。語の前後の空白と、語の中の続く空白の扱いは仕様に無いのでテストしない。
  - `createFinder` は、インラインの要素はまたぎ、ほかの要素と `<br>` で区切る形にした。テストは段落・見出し・セル・行・項目・中のリスト・`<br>`・引用で区切ること、`a`・`strong`・`em`・`code` をまたぐことを確かめる。文書に初めから書かれた `mark` の中の文字は探し、要素は残す。テストでは文書の mark に `data-doc` を付けて数えるときに見分ける（実装は見てはいけない）。
  - `FindBar.refresh` は閉じているとき・語が空のときに何もしない、とした（§4.5「欄が開いていれば」と、閉じた後の描き直しで色が付かないため）。`main.ts` は `onRender: () => findBar.refresh()` でよい。
  - 変換中（`isComposing` か `keyCode === 229`）は Enter と Esc の両方で何もしない。
  - `onRender` は任意（`?`）で、`root.replaceChildren` の直後、画像と図を始める前に呼ぶ。続けて `update` したとき・前の文書の図が後から終わったときの順番も確かめる。
  - 画面（`index.html`・`main.ts`・`style.css`）は、文字を読んで確かめられる部分だけをテストした。CSS は `.find-hit` と `.find-current` が違う変数の `background` で、変数が明るい画面と暗い画面の値を持つこと、`.find-bar` が `display` を決めるなら `[hidden]` で隠れることを見る。CSS の読み取りは `tests/helpers/css-rules.ts` に分け、合う CSS と合わない CSS の見本で判定そのものも確かめた。
  - 既存のテストは変えていない。実装の前の実行で、新しい 6 ファイルは機能が無いために失敗する（まだ無いモジュール `../src/ui/find`・`../src/core/find`、`isFindKey is not a function`、`index.html`・`main.ts`・`style.css` のつなぎが無い）。今の状態でも成り立つ確かめ（Mod+F は `shortcutFor` で `null`、文書の id が `#find-bar` にならない、CSS の判定そのもの）だけが通る。既存の 21 ファイルはすべて通る。
  - `npx tsc --noEmit` の誤りは、まだ無いモジュール・`isFindKey`・`onRender` だけ。見本のモジュールを置いた型検査（`.agy-out/` の別の tsconfig）でも、残るのは `isFindKey` と `onRender` だけであることを確かめた（まだ無いモジュールの陰に、テストの型の誤りが隠れていない）。
  - 設計の確かめとして、`.agy-out/` に見本の実装を置き、このタスクのテストと既存の preview・links・shortcuts・workspace のテスト、総合チェックの `T03`・`T08`（計 302 件）を実行した。通らないのは、見本では作っていない画面のつなぎ（`find-wiring` の 4 件と T08-8）だけ。見本で `u` フラグの `\-` が SyntaxError になる誤りが見つかり、設計メモの注意に書いた。
- 外部の事実:
  - `scrollIntoView` の `block: 'center'`、`keydown` の `isComposing` と `keyCode` 229、`hidden` の属性と作者の `display`、`Text.splitText`、`Node.normalize`、`u` フラグの逃がし — MDN（2026-12-25）。`u` フラグの `\-` は実行して確かめた。
  - jsdom 31.3.0 に `scrollIntoView` が無いこと、`KeyboardEvent` の `keyCode` を初期値で決められること、`'İ'.toLowerCase()` の長さ — 実行した結果（2026-12-25）
  - 未確認: Windows の WebView2 が Ctrl+F で自分の検索を出すこと（§4.5 の記述のまま。目視確認で見る）
- 未解決:
  - 見本の実装を壊してテストが落ちることを確かめる手順（`.agy-out/t08/mutate.mjs`）は、`node` でスクリプトを実行する許可が無く、実行していない。各テストが、どの仕様のどの壊し方で落ちるかは、設計メモの「テスト一覧」で対応を確かめた。
  - ちょうど 1,000 件のときも `1000+` と出るか（`total` が 1,000 で止まるので、1,000 件と 1,001 件以上を見分けられない）は、`total` が 1,000 なら `+` を付ける形を勧めたが、テストはしていない。
- テストレビューへの対応: 採用 3 件・却下 0 件
  - 採用: finder の「次の search」でも文字のかたまり（shape）まで元に戻ることを確かめるテストを足した（§4.5）
  - 採用: `main.ts` は `getElementById('find-bar')` で取り出してもよい、にした（§2「中の書き方は任せる」）
  - 採用: `.find-bar` の CSS は親のセレクタ付き（`.panes .find-bar` など）でもよい、にした（同上）。規則の強さと順番は見ないので、設計メモに注意と目視確認を足した
  - 直した後、`find-wiring` の判定のテストは通り、`finder` は見本の実装で 39 件すべて通る。`npx tsc --noEmit` の誤りは、まだ無いモジュール・`isFindKey`・`onRender`（と、まだ無いモジュールの関数の引数が any になる 1 件）だけ

## T08 実装  (2026-12-25 11:25)
- 変更ファイル: src/core/find.ts, src/ui/find.ts, src/core/shortcuts.ts, src/ui/preview.ts, src/ui/style.css, src/main.ts, index.html
- 判断したこと:
  - 設計メモ `docs/dev/v0.2.0/design/T08.md` の実装方針に従い、`src/core/find.ts`（`findMatches`）・`src/ui/find.ts`（`createFinder`・`createFindBar`）を新規作成し、`src/core/shortcuts.ts`（`isFindKey`）・`src/ui/preview.ts`（`PreviewDeps.onRender`）を拡張した。`Shortcut` 型と `shortcutFor` は変更せず、`onRender` は任意（`?`）として既存テストの互換性を保った。
  - `findMatches` は `u` フラグでの構文エラーを防ぐため `-` を除く正規表現メタ文字をエスケープし、元の `text` に対して `matchAll` を実行して正確な位置を返すようにした。
  - `createFinder` はインライン要素のみを連結し、ブロック区切り・`<br>`・`.mermaid`・`svg` でセグメントを分割した。追加した `<mark class="find-hit">` を `Set` で管理して `clear` や次の `search` 時にのみ除去し、`normalize()` で元のテキスト構造を復元することで、文書元来の `<mark>` を破壊しないようにした。`scrollIntoView` は `?.({ block: 'center' })` で安全に呼び、`refresh` 時は呼ばないようにした。
  - `createFindBar` は `isComposing || keyCode === 229` の変換中キー操作で Enter・Esc が発火しないよう制御し、件数は `textContent` で設定した。閉じた状態の `refresh()` は何もしないようにした。
  - `index.html`・`src/ui/style.css`・`src/main.ts` を更新し、`.find-bar[hidden] { display: none; }`、ライト／ダーク両対応の色変数（`light-dark()`）、閲覧モード限定の `Mod+F` 開閉、編集モード切り替え時の `findBar.close()` を実装した。
  - 型検査は `./node_modules/.bin/tsc --noEmit` を実行し、エラー 0 件を確認した（`npx tsc --noEmit` はサンドボックス内で失敗したためローカルバイナリを使用）。
- 未解決: なし（`npm test`・`npm run build` および目視確認はスクリプト・人の確認待ち）

## T07 設計  (2026-12-25 12:47)
- 変更ファイル: docs/dev/v0.2.0/design/T07.md（新規）, tests/check-bundle.test.ts（新規）, tests/large-md.test.ts（新規）, tests/release.test.ts（新規）, tests/readme.test.ts（新規）, docs/dev/v0.2.0/WORKLOG.md
- 判断したこと:
  - 前回の途中の変更は作業ツリーに無かった（`git status` は、キットの `check-result.json` が未追跡なだけ）。設計は最初から行った。
  - `checkBundle` のテストの見本は、`node_modules` の本物の CodeMirror（`codemirror` と `@codemirror/*` の `dist/index.js`）と mermaid（`mermaid.min.js`）から作り、目印を決めない。合格の見本の入口には、今の入口の JS と同じく `div.mermaid`・`mermaid-error` の語と、Vite の `` import(`…`) ``・`__vite__mapDeps` の形を入れた（「mermaid」という語で判定すると落ちる）。
  - 静的な import の形（8 種）・`import()` の形（4 種）・modulepreload・2 つ目の script・2 段先・同じファイルの重なりを分けて確かめる。大きさは 307,200／307,201 バイトの境界を、1 つのファイル・2 つのファイルの合計・3 バイトの文字（バイト数で数えること）で確かめる。式は設計メモ「大きさの境界」。
  - 調べられないとき（index.html・入口・指す先のファイルが無い）は合格にしない、と解釈した（安全側）。`problems` に出すか例外のどちらでもよい。
  - コマンドは `node scripts/check-bundle.mjs [dist]`（省略で `dist`）とした。総合チェックは `node -e` から import して `checkBundle` を呼ぶので、`process.argv[1]` での判定では import しただけで検査が走る。`import.meta.main`（Node 22.18.0 から。`engines` は 22.22.2 以上）を使う方針にし、同じ呼び方のテストを書いた。
  - 「今のビルドで合格する」は、`dist/index.html` があるときだけ確かめる（CI は `npm test` が `npm run build` より先で `dist/` が無い）。
  - `make-large-md.mjs` の「約 1 MB」は 900,000 < バイト数 < 1,300,000 とした。種類は `marked` の `lexer` のトークンで確かめる。場所を指定しないと終了コードが 0 でない、とした。
  - 版のテストは、版を書かずに 5 か所がそろうこと・土台の 0.1.0 より新しいこと・`package-lock.json` の依存の一覧が変わらないことを見る。`build` は `tsc --noEmit && vite build && node scripts/check-bundle.mjs` の文字どおり。2 つのスクリプトが `node:` と依存だけを import すること（`scripts/dev/` はコミットされない）も確かめる。
  - README は言い回しを決めず、キーの表（`Cmd+キー` と `Ctrl+キー`）・OS の画面の文字・残す節の文を見る。「測っていない数字を書かない」はテストできないので、差分のレビューで見る。
  - 既存のテストは変えていない。実装の前の実行で、新しい 4 ファイルは機能が無いために失敗する（`scripts/check-bundle.mjs`・`scripts/make-large-md.mjs` が無い、版が 0.1.0、`build` に検査が無い、README が古い）。今の状態でも成り立つ確かめ（版がそろう、tauri.conf.json、ほかの scripts、ワークフロー、配布物の開き方）だけが通る。既存の 27 ファイルはすべて通る。`npx tsc --noEmit` は誤り 0（`.mjs` は `await import(pathToFileURL(…).href)` で読むので、まだ無くても型の誤りにならない）。
  - 設計の確かめとして、`.agy-out/t07/` に見本の 2 つのスクリプトと README を置き、テストの写し（パスだけ変えたもの）を実行した: check-bundle・large-md・readme の 58 件すべて通る（今の `dist/` での確かめも含む）。release は、見本で変えていない版と `build` の 2 件だけが落ちる。見本を `process.argv[1]` の判定に変えると「import しただけでは…」の 1 件だけが、大きさを文字の数で数えると「バイト数で数える」の 1 件だけが落ちることも確かめた。
- 外部の事実:
  - `import.meta.main` — Node.js v22 の文書 esm.html（Added in v22.18.0）と `@types/node` の `@since v22.18.0`（2026-12-25）。`node -e` から import したときの動きは実行して確かめた。
  - macOS の「情報を見る」→「このアプリケーションで開く」→「すべてを変更」— Apple のサポート mh35597（2026-12-25）。Windows の「設定」→「アプリ」→「既定のアプリ」— Microsoft のサポート「Windows で既定のアプリを変更する」（2026-12-25）。
  - Vite 8 の出力の形と、目印（`cm-gutterElement`・`aria-roledescription`）がどこにあるか — 今の `dist/` と `node_modules` を読んだ結果（2026-12-25）。
  - 未確認: Windows の右クリックの「プログラムから開く」の流れの画面の文字（Microsoft のページに無い）。README に書かない方針にした。
- 未解決:
  - `.mjs` の中身は型検査されない（tsconfig の対象外）。テストは動きだけを見る。
  - 「2 回目の起動から 1 秒以内」「1 MB の文書で固まったままにならない」は目視確認（設計メモ「目視確認」）。
- テストレビューへの対応（工程 3）: 採用 3 件・却下 0 件。
  - 指摘 1（release の import の数え方が注釈・文字列で誤検出）: 注釈・文字列・テンプレート・正規表現リテラルの中を数えない形に直し、`require()` も数えるようにした。道具そのもののテスト 16 件を足した。
  - 指摘 2（引数なしの実行のテストが無い）: 今いるフォルダの `dist/` を調べる 4 件を足した。
  - 指摘 3（README の検索の両モードの確かめが緩い）: 同じ行に検索と閲覧・編集があることを求めるように直した。
  - 詳細は設計メモ「テストレビューへの対応」。`npx tsc --noEmit` は誤り 0。見本の実装でテストの写しが通ることを確かめた。

## T07 実装  (2026-12-25 12:57)
- 変更ファイル: scripts/check-bundle.mjs（新規）, scripts/make-large-md.mjs（新規）, package.json, package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock, README.md
- 判断したこと:
  - `scripts/check-bundle.mjs` は `node:fs` と `node:path` のみを使い、`index.html` の `<script src>` と `<link rel="modulepreload" href>` を入口として静的な `import` / `export … from` を再帰的にたどり、ファイルごとの `Buffer` バイト数の合計が 307,200 バイト以下であること、および CodeMirror（`cm-gutterElement`）と mermaid（`aria-roledescription`）が含まれないことを検査する実装にした。CLI 判定は `import.meta.main` とし、引数省略時は `process.cwd()` の `dist` を調べる。
  - `scripts/make-large-md.mjs` は `node:fs` と `node:path` のみを使い、出力先引数が無い場合は終了コード 1 で終了し、引数がある場合は見出し・段落・表・コードブロックの節を繰り返して約 1 MB（1,048,576 バイト以上）の UTF-8（LF・BOM なし）ファイルを生成する実装にした。
  - `package.json`・`package-lock.json`（2 か所）・`src-tauri/Cargo.toml`・`src-tauri/Cargo.lock`（`markmaid` パッケージ）の版を `0.2.0` に揃え、`package.json` の `scripts.build` を `tsc --noEmit && vite build && node scripts/check-bundle.mjs` に更新した。依存関係や他スクリプト、ワークフローは変更していない。
  - `README.md` は、土台時のサンプル表示の説明を削除し、使い方（開く・保存・切り替え・検索・ドラッグ＆ドロップ、macOS/Windows のキー表）、できること・できないこと（Web の画像非対応、UTF-8 限定）、`.md` の既定アプリ設定（macOS・Windows）、開発コマンド表を更新した。「配布物の開き方」はそのまま残し、未計測の数値は記載していない。
  - 型検査は `./node_modules/.bin/tsc --noEmit` を実行し、エラー 0 件を確認した（`npx tsc --noEmit` はサンドボックス内で失敗したためローカルバイナリを使用）。また `node --check` による両スクリプトの構文確認、および既存 `dist/` に対する `node scripts/check-bundle.mjs` 実行（134,785 バイト・問題 0 件）と `node -e` からの import 呼び出しを確認した。
- 未解決: なし（`npm test`・`npm run build`・`cargo check` および目視確認はスクリプト・人の確認待ち）
