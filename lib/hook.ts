/** 各リポジトリの hooks/pre-receive に置くスクリプト。保護ブランチ・参照の種類・削除・容量を検査する */
export const PRE_RECEIVE = `#!/bin/sh
zero=0000000000000000000000000000000000000000
protected=$(git config --get-all kodomo.protected)
fail=0
while read old new ref; do
  case "$ref" in
    refs/heads/*|refs/tags/*|refs/notes/*) ;;
    *) echo "kodomo: '$ref' への push は許可されていません" >&2; fail=1; continue ;;
  esac
  if [ "$KODOMO_ACTOR_KIND" = "agent" ] && [ "$new" = "$zero" ]; then
    echo "kodomo: AI エージェントは参照を削除できません ($ref)" >&2; fail=1
  fi
  case "$ref" in
    refs/heads/*)
      branch=\${ref#refs/heads/}
      if [ "$old" != "$zero" ] || [ "$new" = "$zero" ]; then
        for p in $protected; do
          case "$branch" in
            $p) echo "kodomo: ブランチ '$branch' は保護されています。プルリクエスト経由で変更してください" >&2; fail=1 ;;
          esac
        done
      fi ;;
  esac
done
[ "$fail" = "0" ] || exit 1
quota=$(git config --get kodomo.quotaMb)
if [ -n "$quota" ] && [ "$quota" -gt 0 ] 2>/dev/null; then
  used=$(du -sk "$(git rev-parse --git-dir)" | awk '{print $1}')
  if [ "$used" -gt $((quota * 1024)) ]; then
    echo "kodomo: 容量の上限 \${quota}MB を超えます" >&2; exit 1
  fi
fi
exit 0
`;
