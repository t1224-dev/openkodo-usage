# OpenKodo 使用量ダッシュボード

OpenKodo の残りクレジット、月間・5時間・7日間の利用枠、リクエスト数を表示するダッシュボードです。

- 公開ページ: https://t1224-dev.github.io/openkodo-usage/
- 公開データ: https://raw.githubusercontent.com/t1224-dev/openkodo-usage/data/usage.json

## しくみ

| 用途 | 動き |
| --- | --- |
| ローカル表示 | `node server.mjs` が `/api/usage` を返し、ページが30秒ごとに取得 |
| 外部公開 | GitHub Actions が5分ごとに OpenKodo API を取得し、`data` ブランチの `usage.json` を更新。GitHub Pages のページが60秒ごとに取得 |

`data` ブランチには、個人情報を除いた使用量データだけを置いています。

### 公開している項目

プラン名、残りクレジット・利用額（USD）、月間の利用割合とリセット日時、5時間／7日間の利用割合・利用額・上限額・リセット日時、リクエスト数、直近のトークン数・キャッシュヒット率・成功／失敗数、モデル別の利用数です。

### 含めていない項目

メールアドレス、API キー、OpenKodo からの応答そのものは含めません。変換は `src/openkodo.mjs` の `sanitizeUsage` で行っています。

## ローカルで動かす

必要環境: Node.js 18 以上。追加の依存関係はありません。

```powershell
node server.mjs
# http://127.0.0.1:18800/
```

API キーは次の順で読み込みます。

1. 環境変数 `OPENKODO_API_KEY`
2. `%APPDATA%\openkodo\config.json` の `api_key`

`HOST` と `PORT` で待ち受け先を変更できます。既定は `127.0.0.1:18800` です。

### テスト

```powershell
node --test
```

### Windows のログオン時に自動起動する

通常の PowerShell で `scripts\install-autostart.ps1` を実行すると、スタートアップにショートカットを作成します。解除は `scripts\uninstall-autostart.ps1` です。DSH のサンドボックス内では常駐プロセスを起動できないため、この設定はサンドボックス外で実行してください。

## 外部公開の構成

公開ページの実体は `docs/` です。`public/` と共通の HTML・CSS・JavaScript をコピーし、HTML の `<head>` にだけ次の設定を加えています。

- `meta[name="usage-api"]`: データ取得先（`data` ブランチの `usage.json`）
- `meta[name="refresh-seconds"]`: 60秒ごとの再取得
- CSP: スクリプト・スタイルは自身のホスト、通信は自身と `raw.githubusercontent.com` のみ許可

`docs/` は次のコマンドで `public/` から再生成します。

```powershell
node scripts/build-pages.mjs
```

リポジトリ名を変えた場合は `GITHUB_REPOSITORY` を指定して実行してください。

```powershell
$env:GITHUB_REPOSITORY = "owner/repo"
node scripts/build-pages.mjs
```

## GitHub Actions の設定

1. リポジトリの Secrets に `OPENKODO_API_KEY` を登録する
2. Settings → Pages の Source を「Deploy from a branch」、Branch を `main`、フォルダを `/docs` にする
3. Actions の `Refresh usage data` を必要に応じて手動実行する（`workflow_dispatch`）

ワークフローは `.github/workflows/refresh-usage.yml` にあります。5分ごとのスケジュール実行のほか、`main` への関連ファイルの push と手動実行で起動します。

### 更新の遅れ

GitHub のスケジュール実行は負荷状況により数分遅れることがあります。また `raw.githubusercontent.com` の応答には最大5分のキャッシュがあります。ページには最終取得時刻を表示し、20分以上更新がない場合は注意を表示します。

### 公開範囲

- リポジトリと公開ページは公開設定です。URL を知っていれば誰でも閲覧できます。
- `noindex` と `robots.txt` で検索エンジンのインデックスを拒否していますが、アクセス制限ではありません。
- 使用量を非公開にしたい場合は、認証付きのホスティングに移すか、リポジトリを非公開にしてください。GitHub Pages は非公開リポジトリでは利用できません。

## ファイル構成

| パス | 内容 |
| --- | --- |
| `server.mjs` | ローカル HTTP サーバー |
| `src/openkodo.mjs` | OpenKodo API の取得、エラー分類、表示用データへの変換 |
| `src/app.mjs` | ルーティング、CSP、キャッシュと古いデータの扱い |
| `public/` | ローカル版の画面 |
| `docs/` | GitHub Pages 用に生成した画面 |
| `scripts/build-pages.mjs` | `public/` から `docs/` を生成 |
| `scripts/refresh-data.mjs` | Actions で使用量データを取得して JSON を書き出す |
| `.github/workflows/refresh-usage.yml` | 5分ごとの取得と `data` ブランチへの反映 |
| `test/` | Node.js のテスト |
| `DESIGN.md` | 画面の設計方針とトークン |

## 画面の検証

`ui-design-quality/scripts/check-ui.mjs` を 1440px と 390px で実行し、次の実測値を確認しています。

- 12px 未満の文字: 0
- WCAG AA 未満のコントラスト: 0
- 横スクロール: 0
- 44px 未満のタップ領域: 0
- 枠の入れ子: 0
- エラー: 0

スクリーンショットは `ui-check/` に保存しています（リポジトリには含めません）。
