# kodomo

コード管理を AI 時代に合わせて再設計するプロジェクトです。

## 目的

人と AI エージェントが同じリポジトリで協働する前提で、コードの変更・レビュー・履歴・権限の扱い方を見直します。

## 現状

- 初期段階です。設計の検討を進めています。
- 検討中の論点と提案は [docs/design.md](docs/design.md) にあります。
- 決まったことは [docs/decisions/](docs/decisions/) に1件ずつ記録します。

## 試作: `bin/kodomo`

コミットに「意図」と「検証結果」を git notes で紐づける、最小限の試作です。違ったら捨てる前提です。

```sh
bin/kodomo record HEAD --intent "ログインを追加" --run "npm test"
bin/kodomo log -n 10
bin/kodomo show HEAD
```

- 記録は `refs/notes/kodomo` に入ります。共有するには `git push origin refs/notes/kodomo` を実行します。
- 動作確認は `bash tests/smoke.sh` で行います。

## 試作: 読み取りビューア `web/kodomo_web.py`

リポジトリ一覧、意図付きの履歴、意図カード付きの差分を見られます。標準ライブラリだけで動きます。

```sh
KODOMO_REPOS=~/kodomo-repos PORT=8000 python3 web/kodomo_web.py
# http://127.0.0.1:8000 を開く
```

- 読み取り専用です。POST は受け付けません。
- 動作確認は `bash tests/web_smoke.sh` で行います。
- 全体の構想と範囲は [docs/vision.md](docs/vision.md) にあります。
