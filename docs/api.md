# REST API

ベース: `/api`。認証は `Authorization: Bearer <トークン>`、または Basic（パスワード欄にトークンかパスワード）。ブラウザは Cookie セッション（同一オリジンのみ）。
フォーム（`application/x-www-form-urlencoded`）で送ると、成功時は `303` でリダイレクトし、失敗時は `_back` のページに `?e=メッセージ` を付けて戻ります。JSON で送ると JSON を返します。

| 操作 | エンドポイント |
|---|---|
| 登録 / ログイン / ログアウト / 自分 | `POST /users` `POST /login` `POST /logout` `GET /me` |
| トークン | `POST /tokens {name, kind: human\|agent, repos?: "o/n,o/n" \| [..]}`（発行は人のみ・1度だけ表示。`repos` で対象リポジトリを限定）`GET /tokens` `DELETE /tokens/:id` |
| SSH 鍵 | `GET/POST /ssh-keys` `DELETE /ssh-keys/:id` |
| 組織 | `POST /orgs` `POST /orgs/:org/members {user, role}` `DELETE /orgs/:org/members/:user` |
| リポジトリ | `GET/POST /repos` `GET/PATCH/DELETE /repos/:o/:n` `POST .../rename` `POST .../fork` |
| 権限・保護 | `GET/POST .../collaborators` `DELETE .../collaborators/:user` `GET/POST/DELETE .../protection {pattern}` |
| 閲覧 | `GET .../branches` `.../tree?ref&path` `.../blob?ref&path` `.../readme` `.../commits?ref` `.../compare?base&head` `GET /search?q=` |
| プルリクエスト | `GET/POST .../pulls?state&label&assignee` `GET/PATCH .../pulls/:n` `POST .../pulls/:n/{reviews,comments,context,merge,close,reopen,ci}` |
| 行コメント | `POST .../pulls/:n/comments {path, line, side: new\|old, body}` `GET .../pulls/:n/comments` |
| レビューの取り下げ | `POST .../pulls/:n/reviews/dismiss {user, reason}`（本人か管理者。他人のものは理由が必要。人のみ） |
| マージ方法 | `POST .../pulls/:n/merge {method: merge\|squash\|rebase, delete_branch}` |
| Issue | `GET/POST .../issues?state&label&assignee` `GET .../issues/:n` `POST .../issues/:n/{comments,close,reopen}` |
| ラベル | `GET/POST .../labels {name, color, description}` `DELETE .../labels/:name` |
| ラベル・担当者の付与 | `POST .../{issues,pulls}/:n/labels {label}` または `{labels: [..]}`（置き換え） `DELETE .../{issues,pulls}/:n/labels/:name` `POST .../{issues,pulls}/:n/assignees {user}` `DELETE .../{issues,pulls}/:n/assignees/:user` |
| スター | `GET/POST/DELETE .../star` `GET .../stargazers` `GET /users/:name/starred` |
| リリース | `GET/POST .../releases {tag, target?, title, body, prerelease}` `GET .../releases/:tag` `DELETE .../releases/:tag {delete_tag}`（削除は人のみ） |
| アーカイブ | `GET /r/:owner/:name/archive/:ref?format=tar.gz\|zip`（API ではなく画面側の URL） |
| 通知・監査 | `GET /notifications` `POST /notifications/read` `GET /audit` `GET .../audit`（管理者） |
| CI | `GET .../ci?sha=` `POST .../ci {sha}` |
| Webhook | `GET/POST .../webhooks` `DELETE .../webhooks/:id` `POST .../webhooks/:id/ping` |

`...` は `/repos/:owner/:name` を表します。PR の詳細（`GET .../pulls/:n`）には、検証の状態（自己申告・CI）、マージ条件（承認・変更依頼・無効になった承認・コンフリクト・理由）、タイムラインが含まれます。

Issue と PR は**番号を共有**します（GitHub と同じ）。本文の `#N` はリンクになり、`/r/:o/:n/issues/N` が PR なら PR の画面へ転送します。PR のタイトル・意図・本文に `fixes #N` `closes #N` `resolves #N`（活用形も可）と書くと、既定ブランチへのマージ時にその Issue を閉じます。

Webhook のイベントは `push` `pull_request` `issues` `release` です。
