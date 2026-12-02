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
