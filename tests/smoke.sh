#!/usr/bin/env bash
# kodomo の動作確認。一時リポジトリで record / log / show を通す。
set -euo pipefail

KODOMO="$(cd "$(dirname "$0")/.." && pwd)/bin/kodomo"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cd "$TMP"
git init -q -b main
git config user.name test
git config user.email test@example.com

echo one > a.txt && git add a.txt && git commit -q -m "first"
echo two > b.txt && git add b.txt && git commit -q -m "second"

"$KODOMO" record HEAD~1 --intent "最初のファイルを追加" --run "test -f a.txt"
"$KODOMO" record HEAD --intent "2つ目を追加（わざと失敗する検証）" --run "false"

"$KODOMO" log -n 5 | tee log.out
grep -q "最初のファイルを追加" log.out
grep -q "\[fail\]" log.out
grep -q "\[ok\]" log.out

"$KODOMO" show HEAD~1 | tee show.out
grep -q "status: ok" show.out

echo "smoke: OK"
