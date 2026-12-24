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
