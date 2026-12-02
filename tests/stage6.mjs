// GitHub に近づける機能: 行コメント、レビューの取り下げ、ラベル・担当者、#N と closes、トークンのスコープ、スター、リベース、リリース
import { api, check, fs, gitEnv, mkdtemp, path, remoteUrl, sh, startServer, summary } from "./lib.mjs";

const srv = await startServer(18108);
const B = srv.base;
const cookieLogin = async (n) => {
  const r = await fetch(B + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: n, password: `${n}-password-1` }) });
  return (r.headers.get("set-cookie") ?? "").split(";")[0];
};
const page = async (p, cookie) => { const r = await fetch(B + p, { headers: cookie ? { Cookie: cookie } : {}, redirect: "manual" }); return { status: r.status, text: await r.text(), loc: r.headers.get("location") }; };
try {
  const mk = async (n) => {
    await api(B, "POST", "/users", { name: n, password: `${n}-password-1` });
    const a = { user: n, password: `${n}-password-1` };
    return { name: n, tok: (await api(B, "POST", "/tokens", { name: "t", kind: "human" }, a)).json.token, basic: a };
  };
  const alice = await mk("alice"), bob = await mk("bob"), carol = await mk("carol");
  const T = (u) => ({ token: u.tok });
  const home = mkdtemp(), env = gitEnv(home);
  const cred = (u) => ({ user: u.name, secret: u.tok });
  const commit = (w, file, content, msg) => { fs.writeFileSync(path.join(w, file), content); sh(w, ["add", "."], env); sh(w, ["commit", "-qm", msg], env); };

  await api(B, "POST", "/repos", { name: "app", visibility: "public" }, T(alice));
  await api(B, "POST", "/repos", { name: "secret" }, T(alice));
  await api(B, "POST", "/repos/alice/app/collaborators", { user: "bob", role: "write" }, T(alice));
  const wa = path.join(home, "wa");
  sh(home, ["clone", "-q", remoteUrl(B, cred(alice), "alice", "app"), wa], env);
  commit(wa, "a.txt", "one\ntwo\nthree\n", "init"); sh(wa, ["branch", "-M", "main"], env); sh(wa, ["push", "-q", "origin", "main"], env);

  // ---- Issue と PR の番号共有、#N のリンク ----
  const i1 = await api(B, "POST", "/repos/alice/app/issues", { title: "two を直す" }, T(carol));
  check("Issue #1", i1.json.number === 1);
  const wb = path.join(home, "wb");
  sh(home, ["clone", "-q", remoteUrl(B, cred(bob), "alice", "app"), wb], env);
  sh(wb, ["checkout", "-q", "-b", "fix"], env);
  commit(wb, "a.txt", "one\nTWO\nthree\n", "fix two");
  commit(wb, "b.txt", "b\n", "add b");
  sh(wb, ["push", "-q", "origin", "fix"], env);
  const p = await api(B, "POST", "/repos/alice/app/pulls", { intent: "two を大文字にする", head: "fix", body: "Fixes #1\n詳しくは #1 を参照" }, T(bob));
  check("PR は Issue の次の番号(#2)", p.status === 201 && p.json.number === 2);
  const ck = await cookieLogin("alice");
  let pg = await page("/r/alice/app/pulls/2", ck);
  check("本文の #1 が Issue へのリンクになる", pg.text.includes('href="/r/alice/app/issues/1"'));
  check("/issues/2 は PR へ転送", (await page("/r/alice/app/issues/2", ck)).loc?.endsWith("/r/alice/app/pulls/2"));
  check("Issue ページに関連 PR", (await page("/r/alice/app/issues/1", ck)).text.includes("関連する PR"));

  // ---- 行コメント ----
  check("変更されていないファイルには行コメントできない", (await api(B, "POST", "/repos/alice/app/pulls/2/comments", { path: "zzz.txt", line: 1, body: "x" }, T(carol))).status === 400);
  check("行番号が不正なら400", (await api(B, "POST", "/repos/alice/app/pulls/2/comments", { path: "a.txt", line: 0, body: "x" }, T(carol))).status === 400);
  const lc = await api(B, "POST", "/repos/alice/app/pulls/2/comments", { path: "a.txt", line: 2, side: "new", body: "ここは **大文字** でよい?" }, T(carol));
  check("行コメント(読み取り権限で可)", lc.status === 201);
  check("匿名は行コメント不可", (await api(B, "POST", "/repos/alice/app/pulls/2/comments", { path: "a.txt", line: 2, body: "x" })).status === 401);
  let lcs = (await api(B, "GET", "/repos/alice/app/pulls/2/comments")).json;
  check("行コメント一覧", lcs.length === 1 && lcs[0].path === "a.txt" && lcs[0].line === 2 && !lcs[0].outdated);
  pg = await page("/r/alice/app/pulls/2", ck);
  check("差分の該当行の下に表示", pg.text.includes("大文字") && pg.text.includes("diff2"));
  pg = await page("/r/alice/app/pulls/2?path=a.txt&line=3&side=new", ck);
  check("行番号リンクでフォームが開く", pg.text.includes('id="lc-form"') && pg.text.includes("a.txt:3 にコメント"));
  const nb = (await api(B, "GET", "/notifications", undefined, T(bob))).json;
  check("PR 作者に行コメントの通知", nb.some((n) => n.text.includes("a.txt:2")));

  // ---- 変更依頼の取り下げ ----
  await api(B, "POST", "/repos/alice/app/pulls/2/reviews", { state: "changes_requested", body: "直して" }, T(alice));
  let d = (await api(B, "GET", "/repos/alice/app/pulls/2")).json;
  check("変更依頼でマージ不可", d.gates.changes_requested.includes("alice"));
  check("他人(bob)は取り下げられない", (await api(B, "POST", "/repos/alice/app/pulls/2/reviews/dismiss", { user: "alice", reason: "x" }, T(bob))).status === 403);
  check("取り下げるレビューがない人は400", (await api(B, "POST", "/repos/alice/app/pulls/2/reviews/dismiss", { user: "carol" }, T(alice))).status === 400);
  check("本人が取り下げ", (await api(B, "POST", "/repos/alice/app/pulls/2/reviews/dismiss", { user: "alice" }, T(alice))).status === 200);
  d = (await api(B, "GET", "/repos/alice/app/pulls/2")).json;
  check("取り下げで変更依頼が消える", d.gates.changes_requested.length === 0 && d.events.some((e) => e.type === "dismiss"));
  await api(B, "POST", "/repos/alice/app/collaborators", { user: "carol", role: "write" }, T(alice));
  await api(B, "POST", "/repos/alice/app/pulls/2/reviews", { state: "changes_requested", body: "やはり" }, T(carol));
  check("管理者は理由なしで他人のレビューを取り下げられない", (await api(B, "POST", "/repos/alice/app/pulls/2/reviews/dismiss", { user: "carol" }, T(alice))).status === 400);
  check("管理者は理由付きで取り下げられる", (await api(B, "POST", "/repos/alice/app/pulls/2/reviews/dismiss", { user: "carol", reason: "対応済み" }, T(alice))).status === 200);
  const bot = (await api(B, "POST", "/tokens", { name: "bot", kind: "agent" }, alice.basic)).json.token;
  await api(B, "POST", "/repos/alice/app/pulls/2/reviews", { state: "changes_requested", body: "再度" }, T(carol));
  check("AI は取り下げできない", (await api(B, "POST", "/repos/alice/app/pulls/2/reviews/dismiss", { user: "carol", reason: "x" }, { token: bot })).status === 403);
  await api(B, "POST", "/repos/alice/app/pulls/2/reviews/dismiss", { user: "carol" }, T(carol));
  await api(B, "POST", "/repos/alice/app/collaborators", { user: "carol", role: "read" }, T(alice));

  // ---- ラベルと担当者 ----
  const ls = (await api(B, "GET", "/repos/alice/app/labels")).json;
  check("既定のラベル", ls.some((l) => l.name === "bug") && ls.some((l) => l.name === "enhancement"));
  check("読み取りのみはラベル作成不可", (await api(B, "POST", "/repos/alice/app/labels", { name: "x" }, T(carol))).status === 403);
  check("色が不正なら400", (await api(B, "POST", "/repos/alice/app/labels", { name: "ui", color: "red" }, T(bob))).status === 400);
  check("ラベル作成", (await api(B, "POST", "/repos/alice/app/labels", { name: "ui", color: "#123abc" }, T(bob))).status === 201);
  check("重複は409", (await api(B, "POST", "/repos/alice/app/labels", { name: "UI" }, T(bob))).status === 409);
  check("Issue にラベル", (await api(B, "POST", "/repos/alice/app/issues/1/labels", { label: "bug" }, T(bob))).status === 200);
  check("存在しないラベルは404", (await api(B, "POST", "/repos/alice/app/issues/1/labels", { label: "nope" }, T(bob))).status === 404);
  check("PR にラベルをまとめて設定", (await api(B, "POST", "/repos/alice/app/pulls/2/labels", { labels: ["ui", "enhancement"] }, T(bob))).json.length === 2);
  check("種類が違う番号は404(/pulls/1)", (await api(B, "POST", "/repos/alice/app/pulls/1/labels", { label: "bug" }, T(bob))).status === 404);
  check("AI もラベルは付けられる", (await api(B, "POST", "/repos/alice/app/issues/1/labels", { label: "question" }, { token: bot })).status === 200);
  check("ラベルを外す", (await api(B, "DELETE", "/repos/alice/app/issues/1/labels/question", undefined, T(bob))).json.length === 1);
  check("担当者を追加", (await api(B, "POST", "/repos/alice/app/issues/1/assignees", { user: "bob" }, T(alice))).json.includes("bob"));
  check("存在しないユーザーは404", (await api(B, "POST", "/repos/alice/app/issues/1/assignees", { user: "nobody" }, T(alice))).status === 404);
  const dave = await mk("dave");
  check("読めないユーザーは担当者にできない(非公開)", (await api(B, "POST", "/repos/alice/secret/issues", { title: "s" }, T(alice))).status === 201
    && (await api(B, "POST", "/repos/alice/secret/issues/1/assignees", { user: "dave" }, T(alice))).status === 400);
  check("担当者に通知", (await api(B, "GET", "/notifications", undefined, T(bob))).json.some((n) => n.text.includes("担当者")));
  let iss = (await api(B, "GET", "/repos/alice/app/issues?label=bug")).json;
  check("ラベルで絞り込み", iss.length === 1 && iss[0].labels.includes("bug") && iss[0].assignees.includes("bob"));
  check("担当者で絞り込み(該当なし)", (await api(B, "GET", "/repos/alice/app/issues?assignee=carol")).json.length === 0);
  check("PR をラベルで絞り込み", (await api(B, "GET", "/repos/alice/app/pulls?label=ui")).json.length === 1);
  pg = await page("/r/alice/app/issues?label=bug", ck);
  check("一覧画面にラベル", pg.text.includes("two を直す") && pg.text.includes(">bug<"));
  check("ラベル画面", (await page("/r/alice/app/labels", ck)).text.includes("good first issue"));

  // ---- リベースマージと closes #N ----
  await api(B, "POST", "/repos/alice/app/pulls/2/reviews", { state: "approved" }, T(alice));
  const before = sh(wa, ["ls-remote", "origin", "refs/heads/main"], env).out.split("\t")[0];
  const m = await api(B, "POST", "/repos/alice/app/pulls/2/merge", { method: "rebase" }, T(alice));
  check("リベースでマージ", m.status === 200 && m.json.method === "rebase", JSON.stringify(m.json));
  sh(wa, ["pull", "-q", "origin", "main"], env);
  const log = sh(wa, ["log", "--format=%P|%an|%s", "-3"], env).out.trim().split("\n");
  check("コミットが1つずつ積まれ、マージコミットがない", log[0].split("|")[2] === "add b" && log[1].split("|")[2] === "fix two" && log[0].split("|")[0].split(" ").length === 1 && log[2].split("|")[2] === "init");
  check("リベース後の親は元の main", sh(wa, ["rev-parse", "HEAD~2"], env).out.trim() === before);
  check("内容が反映", fs.readFileSync(path.join(wa, "a.txt"), "utf8").includes("TWO"));
  const i1d = (await api(B, "GET", "/repos/alice/app/issues/1")).json;
  check("Fixes #1 で Issue が自動クローズ", i1d.state === "closed" && i1d.comments.some((c) => c.body.includes("PR #2")));
  lcs = (await api(B, "GET", "/repos/alice/app/pulls/2/comments")).json;
  check("マージ後も行コメントは残る", lcs.length === 1);

  // マージコミットを含む PR はリベースできない
  sh(wb, ["checkout", "-q", "main"], env); sh(wb, ["pull", "-q", "origin", "main"], env);
  sh(wb, ["checkout", "-q", "-b", "side"], env); commit(wb, "s.txt", "s\n", "side");
  sh(wb, ["checkout", "-q", "-b", "mix", "main"], env); commit(wb, "m.txt", "m\n", "mix");
  sh(wb, ["merge", "-q", "--no-edit", "side"], env); sh(wb, ["push", "-q", "origin", "mix"], env);
  const p3 = await api(B, "POST", "/repos/alice/app/pulls", { intent: "マージを含む", head: "mix" }, T(bob));
  await api(B, "POST", `/repos/alice/app/pulls/${p3.json.number}/reviews`, { state: "approved" }, T(alice));
  check("マージコミットを含むとリベース不可(409)", (await api(B, "POST", `/repos/alice/app/pulls/${p3.json.number}/merge`, { method: "rebase" }, T(alice))).status === 409);

  // ---- トークンのスコープ ----
  const scoped = (await api(B, "POST", "/tokens", { name: "only-app", kind: "agent", repos: "alice/app" }, alice.basic)).json;
  check("スコープ付きトークン発行", scoped.token && scoped.repos?.[0] === "alice/app");
  check("存在しないリポジトリは指定不可", (await api(B, "POST", "/tokens", { name: "x", repos: ["alice/nope"] }, alice.basic)).status === 400);
  check("他人の非公開リポジトリは指定不可", (await api(B, "POST", "/tokens", { name: "x", repos: ["alice/secret"] }, bob.basic)).status === 400);
  const S = { token: scoped.token };
  check("範囲内は書ける", (await api(B, "POST", "/repos/alice/app/issues", { title: "from scoped" }, S)).status === 201);
  check("範囲外の非公開は見えない(404)", (await api(B, "GET", "/repos/alice/secret", undefined, S)).status === 404);
  check("範囲外は一覧にも出ない", !(await api(B, "GET", "/repos", undefined, S)).json.some((r) => r.name === "secret"));
  const hs = (await api(B, "POST", "/tokens", { name: "h", kind: "human", repos: ["alice/secret"] }, alice.basic)).json.token;
  check("スコープ付きはリポジトリ作成不可", (await api(B, "POST", "/repos", { name: "new1" }, { token: hs })).status === 403);
  check("範囲外の公開リポジトリは読めるが書けない", (await api(B, "GET", "/repos/alice/app", undefined, { token: hs })).status === 200
    && (await api(B, "POST", "/repos/alice/app/labels", { name: "zz" }, { token: hs })).status === 403);
  const wx = path.join(home, "wx");
  check("git でも範囲外の非公開は clone できない", sh(home, ["clone", "-q", remoteUrl(B, { user: "alice", secret: scoped.token }, "alice", "secret"), wx], env).code !== 0);
  check("git で範囲内は push できる", sh(home, ["clone", "-q", remoteUrl(B, { user: "alice", secret: scoped.token }, "alice", "app"), wx], env).code === 0
    && (sh(wx, ["checkout", "-q", "-b", "bot-work"], env), commit(wx, "bot.txt", "x\n", "bot"), sh(wx, ["push", "-q", "origin", "bot-work"], env).code === 0));
  check("設定画面に対象が出る", (await page("/settings", ck)).text.includes("alice/app"));

  // ---- スター ----
  check("匿名はスター不可", (await api(B, "POST", "/repos/alice/app/star", {})).status === 401);
  check("スター", (await api(B, "POST", "/repos/alice/app/star", {}, T(carol))).json.count === 1);
  check("二重スターは数えない", (await api(B, "POST", "/repos/alice/app/star", {}, T(carol))).json.count === 1);
  await api(B, "POST", "/repos/alice/app/star", {}, T(bob));
  check("スターした人", (await api(B, "GET", "/repos/alice/app/stargazers")).json.length === 2);
  check("ユーザーのスター一覧", (await api(B, "GET", "/users/carol/starred")).json.some((r) => r.name === "app"));
  check("非公開リポジトリにはスターできない(読めない)", (await api(B, "POST", "/repos/alice/secret/star", {}, T(carol))).status === 404);
  check("解除", (await api(B, "DELETE", "/repos/alice/app/star", undefined, T(bob))).json.starred === false);
  pg = await page("/r/alice/app", ck);
  check("画面にスター数", pg.text.includes("☆ スター") && pg.text.includes("/stargazers"));
  check("プロフィールにスター", (await page("/u/carol")).text.includes("alice/app"));

  // ---- リリース ----
  check("読み取りのみはリリース不可", (await api(B, "POST", "/repos/alice/app/releases", { tag: "v1" }, T(carol))).status === 403);
  check("タグ名が不正なら400", (await api(B, "POST", "/repos/alice/app/releases", { tag: "-bad" }, T(bob))).status === 400);
  const rel = await api(B, "POST", "/repos/alice/app/releases", { tag: "v1.0.0", title: "最初のリリース", body: "#1 を修正" }, T(bob));
  check("リリース作成(タグも作る)", rel.status === 201 && rel.json.sha && rel.json.tag === "v1.0.0");
  check("タグが git にある", sh(wa, ["ls-remote", "--tags", "origin"], env).out.includes("refs/tags/v1.0.0"));
  check("同じタグは409", (await api(B, "POST", "/repos/alice/app/releases", { tag: "v1.0.0" }, T(bob))).status === 409);
  check("スターした人に通知", (await api(B, "GET", "/notifications", undefined, T(carol))).json.some((n) => n.text.includes("リリース")));
  sh(wa, ["tag", "v0.9", "HEAD~1"], env); sh(wa, ["push", "-q", "origin", "v0.9"], env);
  check("既存タグからも作れる", (await api(B, "POST", "/repos/alice/app/releases", { tag: "v0.9", prerelease: true }, { token: bot })).status === 201);
  check("一覧", (await api(B, "GET", "/repos/alice/app/releases")).json.length === 2);
  pg = await page("/r/alice/app/releases", ck);
  check("リリース画面", pg.text.includes("最初のリリース") && pg.text.includes("プレリリース") && pg.text.includes("archive/v1.0.0"));
  const ar = await fetch(B + "/r/alice/app/archive/v1.0.0?format=tar.gz");
  const buf = Buffer.from(await ar.arrayBuffer());
  check("ソースのアーカイブ(tar.gz)", ar.status === 200 && buf[0] === 0x1f && buf[1] === 0x8b);
  const az = await fetch(B + "/r/alice/app/archive/main?format=zip");
  check("zip", az.status === 200 && Buffer.from(await az.arrayBuffer()).subarray(0, 2).toString() === "PK");
  check("非公開のアーカイブは匿名に404", (await fetch(B + "/r/alice/secret/archive/main")).status === 404);
  check("AI はリリースを削除できない", (await api(B, "DELETE", "/repos/alice/app/releases/v0.9", {}, { token: bot })).status === 403);
  check("人はタグごと削除できる", (await api(B, "DELETE", "/repos/alice/app/releases/v0.9", { delete_tag: true }, T(bob))).status === 200
    && !sh(wa, ["ls-remote", "--tags", "origin"], env).out.includes("v0.9"));
} catch (e) {
  console.log("ERROR", e);
  check("例外なし", false);
} finally {
  srv.stop();
}
process.exit(summary("stage6") ? 0 : 1);
