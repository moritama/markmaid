# Markmaid

Markdown と Mermaid の図を見る・編集する、軽いデスクトップアプリ（macOS / Windows 10・11）。開発の途中で、今はサンプルの文書を表示するだけです。

## 開発

Node.js 22.22.2 以上と Rust（stable）が必要です。

```sh
npm ci
npm run tauri dev
```

| コマンド | 内容 |
| --- | --- |
| `npm test` | 型検査とテストを全件実行 |
| `npm run build` | 画面側のビルド |
| `cargo check --manifest-path src-tauri/Cargo.toml` | Rust の型検査（先に `npm run build`） |
| `npm run tauri build -- --bundles app` | macOS の `.app` を作る |

## 配布物の開き方

署名をしていないので、初めて開くときに OS が警告を出します。自分でビルドしたもの、または信頼できる入手元のものだけを開いてください。

**Windows**：Zip を展開し、`.exe` をダブルクリックします。「Windows によって PC が保護されました」と出たら、「詳細情報」→「実行」を押します。管理者権限は要りません。

**macOS（Apple Silicon、13.3 以上）**：Zip を展開し、`.app` を開きます。警告が出たら閉じ、「システム設定」→「プライバシーとセキュリティ」の下の方にある「このまま開く」を押します（開こうとしてから約 1 時間だけ表示されます）。

**「WebView2 ランタイムが見つからない」と出たとき（Windows）**：[Microsoft のページ](https://developer.microsoft.com/microsoft-edge/webview2/consumer/)から WebView2 ランタイムを入れて、もう一度起動します。
