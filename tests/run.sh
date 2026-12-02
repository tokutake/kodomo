#!/usr/bin/env bash
# 全テストを順に実行する。事前に npm run build が必要。
set -u
cd "$(dirname "$0")/.."
[ -d .next ] || npm run build >/dev/null 2>&1
ok=0
for t in smoke.sh stage1.mjs stage2.mjs stage34.mjs stage5.mjs stage6.mjs ui.mjs browser.mjs; do
  echo "== $t"
  if [[ $t == *.sh ]]; then bash "tests/$t" | tail -1; else node "tests/$t" | grep -E "FAIL|ERROR|passed"; fi
  [ "${PIPESTATUS[0]}" = "0" ] || ok=1
done
exit $ok
