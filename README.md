# kodomo

AI エージェントと人が同じリポジトリで協働する前提で作り直した、セルフホスト型のコードホスティングです（Next.js + SQLite + git）。

GitHub との違いは、**差分より先に「意図」と「検証結果」を見せ、承認を「意図」に対して行う**ことと、**AI エージェントの権限を人と分けている**ことです。

## 起動

```sh
npm install && npm run build
KODOMO_REPOS=~/kodomo-repos KODOMO_DATA=~/kodomo-data PORT=8000 npm run start
# http://127.0.0.1:8000 を開き、「登録」からユーザーを作る
```

要件: Node 22.13 以上（`node:sqlite` を使います。実験的機能の警告が出ます）、git 2.40 以上（`merge-tree --write-tree --merge-base`）。

| 環境変数 | 既定 | 意味 |
|---|---|---|
| `KODOMO_REPOS` | `~/kodomo-repos` | ベアリポジトリの置き場 |
| `KODOMO_DATA` | `~/kodomo-data` | SQLite（`kodomo.db`）の置き場 |
| `PORT` | `8000` | 待ち受けポート（`127.0.0.1` にのみ bind） |
| `KODOMO_QUOTA_MB` | `0`（無制限） | リポジトリ容量のサイト上限 |
| `KODOMO_ALLOW_CI` | 未設定 | `1` で CI を許可（下記の注意を読むこと） |
| `KODOMO_ALLOW_PRIVATE_WEBHOOKS` | 未設定 | `1` で Webhook のプライベート宛先を許可 |
| `KODOMO_INTERNAL_SECRET` | 未設定 | SSH 連携用の内部 API のシークレット。未設定なら内部 API は無効 |
| `KODOMO_SECURE_COOKIE` | 未設定 | `1` でセッション Cookie に `Secure` を付ける（HTTPS の背後で必須） |

**TLS は扱いません。** 外に出すときは、HTTPS を終端するリバースプロキシの背後に置き、`KODOMO_SECURE_COOKIE=1` を設定してください。

## 使い方

```sh
# トークンを発行（設定画面、または API）。git のパスワード欄にトークンを入れる
git clone http://127.0.0.1:8000/git/alice/app.git
git push origin main        # 初回の main 作成だけは直接 push できる。以後 main は保護される
git push origin feature     # ブランチを push → 画面から意図を書いてプルリクエストを作る
```

意図と検証結果をコミットに付ける CLI:

```sh
bin/kodomo record HEAD --intent "ログインを追加" --run "npm test"
git push origin refs/notes/kodomo    # サーバーに送ると画面に出る
```

## 機能

- **アカウントと権限**: ユーザー、組織（owner / member）、共同編集者（read / write / admin）、公開・非公開、アクセストークン（リポジトリ単位に限定可）、SSH 鍵
- **リポジトリ**: 作成・名前変更・削除・フォーク、スター、リリースとソースのアーカイブ、ブランチ保護（glob 可）、容量上限、監査ログ
- **閲覧**: ファイルツリー、ファイル、README、ブランチ・タグ、コミット履歴、比較、検索（コード・コミット・意図）
- **協働**: プルリクエスト（merge / squash / rebase）、レビュー（承認・変更依頼・コメント・行コメント・取り下げ）、Issue、ラベルと担当者、`#N` のリンクと `Fixes #N` での自動クローズ、通知（画面内）
- **AI 向けの仕組み**
  - プルリクエストは**意図が必須**。承認は「意図」と head の sha に対して有効で、どちらかが変わると無効になる
  - **検証が失敗した変更は、承認もマージもできない**。検証は「自己申告（git notes）」と「サーバー CI」を分けて扱い、`require_checks` は CI の成功だけを満たす
  - **AI エージェント用トークン／鍵**は、マージ・承認・管理操作・参照の削除ができない。マージは「依頼」になり、人に通知される
  - 経緯（指示・却下した案・判断）を PR に記録できる
  - すべての操作に、人か AI かを区別した監査ログが残る
- **運用**: CI（`.kodomo/checks`）、Webhook（署名付き）、REST API、バックアップと復元

設計判断は [docs/decisions/](docs/decisions/) に、構想と現状は [docs/vision.md](docs/vision.md) にあります。運用の手順と制限は [docs/operations.md](docs/operations.md)、API は [docs/api.md](docs/api.md) です。

## テスト

```sh
npm run build && npm test
```

`tests/` に、認証・権限・保護ブランチ・閲覧・PR とレビュー（行コメント・取り下げ・リベース）・ラベル・スター・リリース・トークンのスコープ・AI 向けのゲート・CI・Webhook・SSH 転送・バックアップ・画面のフォーム操作の通しテストがあります。サーバーを実際に起動し、本物の `git` で clone / push して確かめます。

`tests/browser.mjs` は Chromium（Playwright）で画面を実際にクリック・入力して確かめます（登録 → リポジトリ作成 → Issue・PR → 行コメント → 変更依頼と取り下げ → ラベル → リベースでマージ → スター → リリースとダウンロード、スマホ幅で横にはみ出さないこと、5xx や JS エラーが出ないこと）。Playwright が無い環境では skip します。スクリーンショットを残すには:

```sh
KODOMO_SHOTS=/tmp/shots node tests/browser.mjs
```
