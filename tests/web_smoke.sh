#!/usr/bin/env bash
# kodomo-web の動作確認。一時リポジトリを作り、ページの内容と不正なアクセスを確かめる。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KODOMO="$ROOT/bin/kodomo"
TMP="$(mktemp -d)"
PORT=18080
SERVER_PID=""
trap '[ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true; rm -rf "$TMP"' EXIT

mkdir -p "$TMP/repos/demo"
cd "$TMP/repos/demo"
git init -q -b main
git config user.name test
git config user.email test@example.com
echo one > a.txt && git add a.txt && git commit -q -m "first commit"
echo two > b.txt && git add b.txt && git commit -q -m "second commit"
SHA="$(git rev-parse HEAD)"
"$KODOMO" record HEAD --intent "2つ目のファイルを追加" --run "test -f b.txt"

[ -d "$ROOT/.next" ] || (cd "$ROOT" && npm run build >/dev/null 2>&1)
(cd "$ROOT" && KODOMO_REPOS="$TMP/repos" PORT=$PORT exec node node_modules/next/dist/bin/next start -H 127.0.0.1 -p $PORT >"$TMP/server.log" 2>&1) &
SERVER_PID=$!
for _ in $(seq 1 100); do
  curl -fs "http://127.0.0.1:$PORT/" >/dev/null 2>&1 && break
  sleep 0.1
done

fetch() { curl -fs "http://127.0.0.1:$PORT$1"; }

fetch "/" | grep -q "demo"
fetch "/r/demo" | grep -q "2つ目のファイルを追加"
fetch "/r/demo" | grep -q "first commit"
fetch "/r/demo/c/$SHA" | grep -q "2つ目のファイルを追加"
fetch "/r/demo/c/$SHA" | grep -q "test -f b.txt"
fetch "/r/demo/c/$SHA" | grep -q "b.txt"

# 作成 → クローン → プッシュ → 閲覧 の一連の流れ
[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
    -d '{"name":"pushed"}' "http://127.0.0.1:$PORT/api/repos")" = "201" ]
[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
    -d '{"name":"pushed"}' "http://127.0.0.1:$PORT/api/repos")" = "409" ]

git clone -q "http://127.0.0.1:$PORT/git/pushed.git" "$TMP/clone" || { cat "$TMP/server.log" >&2; exit 1; }
cd "$TMP/clone"
git config user.name test
git config user.email test@example.com
echo hello > hello.txt && git add hello.txt && git commit -q -m "pushed commit"
git push -q origin HEAD:main
cd "$TMP/repos/demo"

fetch "/r/pushed" | grep -q "pushed commit"
fetch "/" | grep -q "pushed"

# 不正な入力は通さない
code_of() { curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT$1"; }
[ "$(code_of '/r/..%2F..%2Fetc')" = "404" ]
[ "$(code_of '/r/demo/c/zzzz')" = "404" ]
[ "$(code_of '/r/nope')" = "404" ]

echo "web smoke: OK"
