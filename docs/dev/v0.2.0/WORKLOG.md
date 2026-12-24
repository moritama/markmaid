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
