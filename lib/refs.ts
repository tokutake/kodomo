/** "closes #12" "Fixes #3" "resolved #7" など、マージで Issue を閉じる書き方（GitHub と同じキーワード） */
const CLOSE_RE = /\b(?:close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\s*:?\s+#(\d+)\b/gi;
export function closingRefs(text: string): number[] {
  return [...new Set([...text.matchAll(CLOSE_RE)].map((m) => Number(m[1])))];
}
