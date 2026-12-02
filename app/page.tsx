import { listRepos, REPOS_DIR } from "@/lib/git";

export const dynamic = "force-dynamic";

export default function Home() {
  const repos = listRepos();
  return (
    <>
      <h1>リポジトリ</h1>
      <ul>
        {repos.length ? repos.map((n) => <li key={n}><a href={`/r/${n}`}>{n}</a></li>) : <li>リポジトリがありません</li>}
      </ul>
      <p className="muted">置き場: <code>{REPOS_DIR}</code></p>
    </>
  );
}
