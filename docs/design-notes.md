# 設計メモ

## 構成

| 場所 | 役割 |
| --- | --- |
| `src/core/` | 変換・無害化、改行コードと BOM、デバウンス、状態。Tauri に依存せず、画面なしでテストする |
| `src/ports/` | ファイルの読み書きとダイアログの形（interface）だけ |
| `src/platform/` | 上の形を Tauri で実装したもの。Tauri のプラグインを呼ぶのはここだけ |
| `src/main.ts` | 画面と上の部品をつなぐ |
| `tests/` | テスト。夜間キットがこの場所を前提にしているので、ほかの場所に置かない |

- 画面に HTML を入れる道は `renderMarkdown` だけにする。
- CodeMirror と mermaid は、使う所で `import()` する。`src/main.ts` から静的に読み込まない。
- 本文は、アプリの中では常に LF で持つ。元の改行と BOM は `TextFormat` に入れておき、保存のときに戻す。CRLF と LF が同数なら LF にそろえる。CR だけの改行も LF として読み、`mixedEol` とする。NUL（U+0000）を含むものは開かない。

## 決めたことと理由

| 決めたこと | 理由 |
| --- | --- |
| 表示名は `Markmaid`、実行ファイルとパッケージは `markmaid`、識別子は `app.markmaid.desktop` | 識別子は設定の保存先の名前になり、公開後に変えると設定が引き継がれない。個人名を含めない形にした |
| Tauri は 2.x に固定（3.0 は使わない） | 3.0 はまだ alpha。仕様も v2 |
| `style-src` に `'unsafe-inline'` を入れ、`dangerousDisableAssetCspModification` を `["style-src"]` にする | mermaid の SVG と CodeMirror が、実行中に `<style>` を足すため。Tauri が nonce を足すと `'unsafe-inline'` が無効になる。スクリプト側は緩めない |
| `scopeDroppedPaths` を `false` | 既定の `true` だと、ドロップしたフォルダの中身すべてに許可が広がる。副作用として、ドロップしたファイルも読めなくなる。T05 で Rust 側に、対象の拡張子の「ファイル」だけを `allow_file` する処理を足す |
| WebView2 が無いことを画面で知らせる | 起動の前に `tauri::webview_version()` で調べ、無ければ OS のメッセージで理由と入手先を出す |
| exe のマニフェストに `asInvoker` を書く | 管理者権限を求めないことを明記する。既定のマニフェストには実行レベルの指定が無い |
| macOS のビルドは、Intel の実行環境（`macos-26-intel`）で Apple Silicon 向けに行う | Apple Silicon の実行環境（`macos-latest`）は、2026-12-25 に 2 回続けて空き不足で始まらなかった |
| macOS は 13.3 以上 | ビルドの対象を Safari 16.4 にしたため。13.3 が Safari 16.4 の世代 |
| macOS は ad-hoc 署名（`signingIdentity: "-"`） | Apple Silicon では、ダウンロードしたアプリに署名が必須。警告は残る |
| 取り除くタグに `style` と `form` を足す | 文書がアプリの画面の見た目を変えたり、入力欄を偽装したりできないようにする |
| macOS の終了は、窓を閉じる操作に置き換えた | 既定の終了は止められないため、閉じる前の確かめを通るようにした |

## 確かめたこと（2026-12-24）

Linux の WebKitGTK 2.52.6 で、ビルドしたアプリを動かして確かめた。

- サンプルの文書が閲覧画面に出る。
- 外部への `fetch`、インラインのスクリプト、外部の画像は、CSP で止まる。リンクを押しても画面は切り替わらない。
- 試作で、mermaid 13 と CodeMirror 6 が、この CSP の下で違反なく表示できた。どちらも動的 `import()` で別ファイルに分かれる。
- mermaid の `securityLevel: 'strict'` は、図の中の `%%{init}%%` と frontmatter の指定では緩まない。`<img onerror>` は文字として表示され、`javascript:` のリンクは消えた。
- Windows 向けの `cargo check` が通る（`x86_64-pc-windows-gnu`）。GitHub Actions（MSVC）でのビルドも成功した。
- Windows の実機で、Zip から起動してサンプルが表示されることを人が確かめた（2026-12-25）。SmartScreen の警告は出る。macOS の実機では、まだ確かめていない。

## 後のタスクへの申し送り

- **T03**（済み）：`renderMarkdown` で `mermaid` コードブロックを `<div class="mermaid">` に変換（HTML エスケープ済み）し、`createPreview` で `loadMermaid` による遅延読み込み・`initialize`（`startOnLoad: false`、`securityLevel: 'strict'`、OS 外観連動の `theme`）・1 つずつの描画・`.mermaid-error[role="alert"]` への置換・世代管理による古い描画の破棄を実装した。
- **T05**（済み）：`scopeDroppedPaths` を `false` にした分の、Rust 側の許可（`paths::is_openable_file` と `allow_file`）、セッション管理（開く・保存・ドロップ・未保存の確認・直列化）、ダイアログ・窓の実装、macOS メニューの終了置換を実装し、サンプル表示をやめて空の新規文書から開始するようにした。
- **T01**（済み）：`http:`・`https:`・`mailto:` だけを `classifyLink` と `capabilities/default.json` の `opener:allow-open-url` で許可し、OS のブラウザで開くようにした。それ以外は `preventDefault` だけ行う。
- 仕様書の「決めること」のうち、2（`.md` から起動）・3（同じフォルダの画像）・4（外での変更の検知）は、T01〜T06 のどこにも入っていない。段階 2 で指示書を書くときに割り当てる。

## 外部の事実

| 事実 | 出典 | 確認した日 |
| --- | --- | --- |
| CSP は設定したときだけ有効。nonce が付くと `'unsafe-inline'` は無視され、`dangerousDisableAssetCspModification` で外せる | <https://v2.tauri.app/security/csp/>（tauri-docs の `1b89860`） | 2026-12-24 |
| `scopeDroppedPaths` の意味と既定値。ダイアログで選んだファイルは 1 件ずつ許可される | <https://github.com/tauri-apps/plugins-workspace>（`dc658b1` の fs・dialog のソース） | 2026-12-24 |
| Vite 8 と Tauri v2 の組み合わせ方 | <https://v2.tauri.app/start/frontend/vite/>（同上） | 2026-12-24 |
| ad-hoc 署名の書き方と、警告が残ること | <https://v2.tauri.app/distribute/sign/macos/>（同上） | 2026-12-24 |
| WebView2 は Windows 11 に入っている。Windows 10 の一部には無い | <https://learn.microsoft.com/en-gb/microsoft-edge/webview2/concepts/distribution> | 2026-12-24（2026-11-28 の写し） |
| 「このまま開く」の場所と、約 1 時間だけ出ること | <https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac> | 2026-12-24（2026-12-22 の写し） |
| `macos-latest` は Apple Silicon の macOS 26、`windows-latest` は Windows Server 2025 | <https://github.com/actions/runner-images> | 2026-12-24 |
| mermaid 13 の API と警告の種類 | npm の `mermaid@13.0.0` の型定義と、実行した結果 | 2026-12-24 |
