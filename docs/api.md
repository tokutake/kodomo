# REST API

ベース: `/api`。認証は `Authorization: Bearer <トークン>`、または Basic（パスワード欄にトークンかパスワード）。ブラウザは Cookie セッション（同一オリジンのみ）。
フォーム（`application/x-www-form-urlencoded`）で送ると、成功時は `303` でリダイレクトし、失敗時は `_back` のページに `?e=メッセージ` を付けて戻ります。JSON で送ると JSON を返します。

| 操作 | エンドポイント |
|---|---|
| 登録 / ログイン / ログアウト / 自分 | `POST /users` `POST /login` `POST /logout` `GET /me` |
| トークン | `POST /tokens {name, kind: human\|agent}`（発行は人のみ・1度だけ表示）`GET /tokens` `DELETE /tokens/:id` |
| SSH 鍵 | `GET/POST /ssh-keys` `DELETE /ssh-keys/:id` |
| 組織 | `POST /orgs` `POST /orgs/:org/members {user, role}` `DELETE /orgs/:org/members/:user` |
| リポジトリ | `GET/POST /repos` `GET/PATCH/DELETE /repos/:o/:n` `POST .../rename` `POST .../fork` |
| 権限・保護 | `GET/POST .../collaborators` `DELETE .../collaborators/:user` `GET/POST/DELETE .../protection {pattern}` |
| 閲覧 | `GET .../branches` `.../tree?ref&path` `.../blob?ref&path` `.../readme` `.../commits?ref` `.../compare?base&head` `GET /search?q=` |
| プルリクエスト | `GET/POST .../pulls` `GET/PATCH .../pulls/:n` `POST .../pulls/:n/{reviews,comments,context,merge,close,reopen,ci}` |
| Issue | `GET/POST .../issues` `GET .../issues/:n` `POST .../issues/:n/{comments,close,reopen}` |
| 通知・監査 | `GET /notifications` `POST /notifications/read` `GET /audit` `GET .../audit`（管理者） |
| CI | `GET .../ci?sha=` `POST .../ci {sha}` |
| Webhook | `GET/POST .../webhooks` `DELETE .../webhooks/:id` `POST .../webhooks/:id/ping` |

`...` は `/repos/:owner/:name` を表します。PR の詳細（`GET .../pulls/:n`）には、検証の状態（自己申告・CI）、マージ条件（承認・変更依頼・無効になった承認・コンフリクト・理由）、タイムラインが含まれます。
