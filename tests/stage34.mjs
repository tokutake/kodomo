import { api, check, fs, gitEnv, mkdtemp, path, remoteUrl, sh, startServer, summary } from "./lib.mjs";

const srv = await startServer(18103);
const B = srv.base;
try {
  const mk = async (n) => {
    await api(B, "POST", "/users", { name: n, password: `${n}-password-1` });
    const a = { user: n, password: `${n}-password-1` };
    return { name: n, tok: (await api(B, "POST", "/tokens", { name: "t", kind: "human" }, a)).json.token, basic: a };
  };
  const alice = await mk("alice"), bob = await mk("bob"), carol = await mk("carol");
  const bot = (await api(B, "POST", "/tokens", { name: "bot", kind: "agent" }, alice.basic)).json.token;
  const T = (u) => ({ token: u.tok });
  const home = mkdtemp(), env = gitEnv(home);
  const cred = (u) => ({ user: u.name, secret: u.tok });
  const clone = (u, owner, name, dir) => { sh(home, ["clone", "-q", remoteUrl(B, cred(u), owner, name), dir], env); return dir; };
  const commit = (w, file, content, msg) => { fs.writeFileSync(path.join(w, file), content); sh(w, ["add", "."], env); sh(w, ["commit", "-qm", msg], env); };

  await api(B, "POST", "/repos", { name: "app", visibility: "public" }, T(alice));
  const wa = clone(alice, "alice", "app", path.join(home, "wa"));
  commit(wa, "a.txt", "line1\nline2\n", "init"); sh(wa, ["branch", "-M", "main"], env); sh(wa, ["push", "-q", "origin", "main"], env);
  await api(B, "POST", "/repos/alice/app/collaborators", { user: "bob", role: "write" }, T(alice));
  await api(B, "PATCH", "/repos/alice/app", { required_approvals: 1 }, T(alice));

  // --- PR 作成 ---
  const wb = clone(bob, "alice", "app", path.join(home, "wb"));
  sh(wb, ["checkout", "-q", "-b", "feat"], env); commit(wb, "b.txt", "b\n", "add b"); sh(wb, ["push", "-q", "origin", "feat"], env);
  check("意図なしは400", (await api(B, "POST", "/repos/alice/app/pulls", { head: "feat" }, T(bob))).status === 400);
  check("差分なしは400", (await api(B, "POST", "/repos/alice/app/pulls", { intent: "x", head: "main", base: "main" }, T(bob))).status === 400);
  check("存在しないheadは404", (await api(B, "POST", "/repos/alice/app/pulls", { intent: "x", head: "nope" }, T(bob))).status === 404);
  check("匿名は作成不可", (await api(B, "POST", "/repos/alice/app/pulls", { intent: "x", head: "feat" })).status === 401);
  const c1 = await api(B, "POST", "/repos/alice/app/pulls", { intent: "bを追加して挙動を確認する", head: "feat", body: "詳細 @alice" }, T(bob));
  check("PR作成", c1.status === 201 && c1.json.number === 1 && c1.json.title.startsWith("bを追加"));
  check("同じheadの重複は409", (await api(B, "POST", "/repos/alice/app/pulls", { intent: "x", head: "feat" }, T(bob))).status === 409);
  let d = (await api(B, "GET", "/repos/alice/app/pulls/1")).json;
  check("承認不足でマージ不可", d.gates.can_merge === false && d.gates.reasons.some((r) => r.includes("承認が足りません")));

  // --- 承認の規則 ---
  check("自分のPRは承認できない", (await api(B, "POST", "/repos/alice/app/pulls/1/reviews", { state: "approved" }, T(bob))).status === 403);
  check("carol(読み取りのみ)は承認できない", (await api(B, "POST", "/repos/alice/app/pulls/1/reviews", { state: "approved" }, T(carol))).status === 403);
  check("carolはコメントできる", (await api(B, "POST", "/repos/alice/app/pulls/1/comments", { body: "hello" }, T(carol))).status === 200);
  check("agentは承認できない", (await api(B, "POST", "/repos/alice/app/pulls/1/reviews", { state: "approved" }, { token: bot })).status === 403);
  check("agentはコメントできる", (await api(B, "POST", "/repos/alice/app/pulls/1/comments", { body: "bot comment" }, { token: bot })).status === 200);

  // --- agent はマージできず、人に確認を依頼する ---
  const mr = await api(B, "POST", "/repos/alice/app/pulls/1/merge", {}, { token: bot });
  check("agentのマージは202(依頼)", mr.status === 202 && mr.json.requested === true);
  d = (await api(B, "GET", "/repos/alice/app/pulls/1")).json;
  check("PRは未マージのまま・依頼が記録", d.state === "open" && d.merge_requested === true && d.events.some((e) => e.type === "merge_request" && e.actor_kind === "agent"));
  const nts = (await api(B, "GET", "/notifications", undefined, T(alice))).json;
  check("人に通知(マージ依頼)", nts.some((n) => n.text.includes("マージを依頼")));
  check("メンション通知", nts.some((n) => n.text.includes("PR #1 を作成")));

  // --- 意図単位の承認: 意図を変えると承認は無効 ---
  check("aliceが承認", (await api(B, "POST", "/repos/alice/app/pulls/1/reviews", { state: "approved", body: "ok" }, T(alice))).status === 200);
  d = (await api(B, "GET", "/repos/alice/app/pulls/1")).json;
  check("承認で条件を満たす", d.gates.approvals.join() === "alice" && d.gates.can_merge === true, JSON.stringify(d.gates));
  check("他人(carol)は意図を編集できない", (await api(B, "PATCH", "/repos/alice/app/pulls/1", { intent: "hack" }, T(carol))).status === 403);
  check("作者が意図を編集", (await api(B, "PATCH", "/repos/alice/app/pulls/1", { intent: "bを追加する（意図を変更）" }, T(bob))).status === 200);
  d = (await api(B, "GET", "/repos/alice/app/pulls/1")).json;
  check("意図の変更で承認が無効化", d.gates.can_merge === false && d.gates.stale_approvals.includes("alice"));
  await api(B, "POST", "/repos/alice/app/pulls/1/reviews", { state: "approved" }, T(alice));
  d = (await api(B, "GET", "/repos/alice/app/pulls/1")).json;
  check("再承認で復帰", d.gates.can_merge === true);

  // --- push で承認が無効になる ---
  commit(wb, "b2.txt", "b2\n", "more"); sh(wb, ["push", "-q", "origin", "feat"], env);
  d = (await api(B, "GET", "/repos/alice/app/pulls/1")).json;
  check("pushでhead更新・承認無効", d.gates.can_merge === false && d.events.some((e) => e.type === "push"));

  // --- 検証ゲート: 失敗した変更はレビューに回せない ---
  sh(wb, ["notes", "--ref=kodomo", "add", "-f", "-m", JSON.stringify({ intent: "検証", checks: [{ command: "make test", exit: 2 }] }), "HEAD"], env);
  sh(wb, ["push", "-q", "origin", "refs/notes/kodomo"], env);
  d = (await api(B, "GET", "/repos/alice/app/pulls/1")).json;
  check("検証失敗が反映", d.verification.status === "fail" && d.verification.self === "fail");
  const rv = await api(B, "POST", "/repos/alice/app/pulls/1/reviews", { state: "approved" }, T(alice));
  check("検証失敗の変更は承認できない(409)", rv.status === 409 && rv.json.error.includes("検証が失敗"));
  check("検証失敗の変更はマージできない", (await api(B, "POST", "/repos/alice/app/pulls/1/merge", {}, T(alice))).status === 409);
  sh(wb, ["notes", "--ref=kodomo", "add", "-f", "-m", JSON.stringify({ intent: "検証", checks: [{ command: "make test", exit: 0 }] }), "HEAD"], env);
  sh(wb, ["push", "-q", "origin", "refs/notes/kodomo"], env);
  check("検証成功なら承認できる", (await api(B, "POST", "/repos/alice/app/pulls/1/reviews", { state: "approved" }, T(alice))).status === 200);
  await api(B, "PATCH", "/repos/alice/app", { require_checks: true }, T(alice));
  d = (await api(B, "GET", "/repos/alice/app/pulls/1")).json;
  check("require_checks: 自己申告のokでは満たせない", d.gates.can_merge === false && d.gates.reasons.some((r) => r.includes("サーバー CI")));
  await api(B, "PATCH", "/repos/alice/app", { require_checks: false }, T(alice));

  // --- 経緯の記録 ---
  check("作者が指示を記録", (await api(B, "POST", "/repos/alice/app/pulls/1/context", { kind: "instruction", body: "bファイルを足して" }, T(bob))).status === 200);
  check("却下案を記録", (await api(B, "POST", "/repos/alice/app/pulls/1/context", { kind: "rejected", body: "案Aは遅い" }, T(bob))).status === 200);
  check("関係ない人は記録できない", (await api(B, "POST", "/repos/alice/app/pulls/1/context", { kind: "note", body: "x" }, T(carol))).status === 403);
  check("不正な種類は400", (await api(B, "POST", "/repos/alice/app/pulls/1/context", { kind: "zzz", body: "x" }, T(bob))).status === 400);
  d = (await api(B, "GET", "/repos/alice/app/pulls/1")).json;
  check("経緯がPRに残る", d.events.filter((e) => e.type === "context").map((e) => e.state).join() === "instruction,rejected");

  // --- マージ ---
  const mg = await api(B, "POST", "/repos/alice/app/pulls/1/merge", { method: "merge" }, T(alice));
  check("aliceがマージ", mg.status === 200 && mg.json.merged === true, JSON.stringify(mg.json));
  d = (await api(B, "GET", "/repos/alice/app/pulls/1")).json;
  check("PRはmerged", d.state === "merged");
  sh(wa, ["pull", "-q", "origin", "main"], env);
  check("mainにファイルが入った", fs.existsSync(path.join(wa, "b.txt")) && fs.existsSync(path.join(wa, "b2.txt")));
  const log = sh(wa, ["log", "-1", "--format=%an|%B"], env).out;
  check("マージコミットに意図とApproved-by", log.includes("alice|") && log.includes("Intent: bを追加する") && log.includes("Approved-by: alice"), log);
  const cm = (await api(B, "GET", "/repos/alice/app/commits")).json[0];
  const sr = await api(B, "GET", `/search?q=${encodeURIComponent("bを追加する")}`);
  check("マージコミットに意図(note)が付く", sr.json.some((h) => h.kind === "intent" && h.sha === cm.sha));
  check("二重マージは400", (await api(B, "POST", "/repos/alice/app/pulls/1/merge", {}, T(alice))).status === 400);

  // --- コンフリクトと squash ---
  const w3 = clone(bob, "alice", "app", path.join(home, "w3"));
  sh(w3, ["checkout", "-q", "-b", "c1"], env); commit(w3, "a.txt", "changed-by-c1\nline2\n", "c1"); sh(w3, ["push", "-q", "origin", "c1"], env);
  sh(w3, ["checkout", "-q", "-b", "c2", "origin/main"], env); commit(w3, "a.txt", "changed-by-c2\nline2\n", "c2"); sh(w3, ["push", "-q", "origin", "c2"], env);
  await api(B, "POST", "/repos/alice/app/pulls", { intent: "c1の変更", head: "c1" }, T(bob));
  await api(B, "POST", "/repos/alice/app/pulls", { intent: "c2の変更", head: "c2" }, T(bob));
  await api(B, "POST", "/repos/alice/app/pulls/2/reviews", { state: "approved" }, T(alice));
  const sq = await api(B, "POST", "/repos/alice/app/pulls/2/merge", { method: "squash", delete_branch: "1" }, T(alice));
  check("squashマージ", sq.status === 200 && sq.json.method === "squash");
  sh(wa, ["pull", "-q", "origin", "main"], env);
  const parents = sh(wa, ["log", "-1", "--format=%P"], env).out.trim().split(" ").length;
  check("squashは親が1つ", parents === 1);
  check("マージ後にheadブランチ削除", !sh(wa, ["ls-remote", "origin", "refs/heads/c1"], env).out.includes("c1"));
  await api(B, "POST", "/repos/alice/app/pulls/3/reviews", { state: "approved" }, T(alice));
  d = (await api(B, "GET", "/repos/alice/app/pulls/3")).json;
  check("コンフリクトを検出", d.gates.mergeable === false && d.gates.can_merge === false);
  check("コンフリクトはマージ不可", (await api(B, "POST", "/repos/alice/app/pulls/3/merge", {}, T(alice))).status === 409);
  check("変更依頼でも止まる", (await api(B, "POST", "/repos/alice/app/pulls/3/reviews", { state: "changes_requested", body: "直して" }, T(alice))).status === 200);
  check("close", (await api(B, "POST", "/repos/alice/app/pulls/3/close", {}, T(bob))).status === 200);
  check("reopen", (await api(B, "POST", "/repos/alice/app/pulls/3/reopen", {}, T(bob))).status === 200);
  check("carolはcloseできない", (await api(B, "POST", "/repos/alice/app/pulls/3/close", {}, T(carol))).status === 403);

  // --- AI が作った PR ---
  const wbot = path.join(home, "wbot");
  sh(home, ["clone", "-q", remoteUrl(B, { user: "bot", secret: bot }, "alice", "app"), wbot], env);
  sh(wbot, ["checkout", "-q", "-b", "agent/task"], env); commit(wbot, "ai.txt", "ai\n", "ai work"); sh(wbot, ["push", "-q", "origin", "agent/task"], env);
  const ap = await api(B, "POST", "/repos/alice/app/pulls", { intent: "AIが依頼されたタスクを実装", head: "agent/task" }, { token: bot });
  check("AIがPR作成(author_kind=agent)", ap.status === 201 && ap.json.author_kind === "agent");
  await api(B, "POST", `/repos/alice/app/pulls/${ap.json.number}/context`, { kind: "instruction", body: "ユーザー指示: タスクXを実装" }, { token: bot });
  check("AIが作ったPRは持ち主の人(alice)が承認できる", (await api(B, "POST", `/repos/alice/app/pulls/${ap.json.number}/reviews`, { state: "approved" }, T(alice))).status === 200);
  check("人が承認してマージできる", (await api(B, "POST", `/repos/alice/app/pulls/${ap.json.number}/reviews`, { state: "approved" }, T(bob))).status === 200);
  check("agent(=alice)の自己承認ではなくbob承認でaliceがマージ", (await api(B, "POST", `/repos/alice/app/pulls/${ap.json.number}/merge`, {}, T(alice))).status === 200);

  // --- フォーク経由の PR ---
  const fk = await api(B, "POST", "/repos/alice/app/fork", {}, T(carol));
  check("フォーク", fk.status === 201 && fk.json.owner === "carol");
  const wc = clone(carol, "carol", "app", path.join(home, "wc"));
  sh(wc, ["checkout", "-q", "-b", "fix"], env); commit(wc, "carol.txt", "from carol\n", "carol change"); sh(wc, ["push", "-q", "origin", "fix"], env);
  check("フォーク元でない任意リポジトリのheadは拒否", (await api(B, "POST", "/repos/alice/app/pulls", { intent: "x", head: "fix", head_repo: "bob/none" }, T(carol))).status === 404);
  const fp = await api(B, "POST", "/repos/alice/app/pulls", { intent: "carolの修正", head: "fix", head_repo: "carol/app" }, T(carol));
  check("フォークからPR作成", fp.status === 201 && fp.json.head.repo === "carol/app");
  check("承認してマージ(フォーク)", (await api(B, "POST", `/repos/alice/app/pulls/${fp.json.number}/reviews`, { state: "approved" }, T(bob))).status === 200
    && (await api(B, "POST", `/repos/alice/app/pulls/${fp.json.number}/merge`, {}, T(alice))).status === 200);
  sh(wa, ["pull", "-q", "origin", "main"], env);
  check("フォークの変更がmainに入る", fs.existsSync(path.join(wa, "carol.txt")));
  check("フォークでもmainは保護", sh(wc, ["push", "origin", "HEAD:main"], env).code !== 0);

  // --- Issue ---
  const is1 = await api(B, "POST", "/repos/alice/app/issues", { title: "バグ報告", body: "見てください @alice" }, T(carol));
  // Issue と PR は番号を共有する（GitHub と同じ）。PR の次の番号になる
  const IN = is1.json.number;
  const lastPr = (await api(B, "GET", "/repos/alice/app/pulls?state=merged")).json.map((p) => p.number);
  check("Issue作成（PRと番号を共有）", is1.status === 201 && IN > Math.max(...lastPr));
  check("匿名はIssue作成不可", (await api(B, "POST", "/repos/alice/app/issues", { title: "x" })).status === 401);
  check("Issueコメント", (await api(B, "POST", `/repos/alice/app/issues/${IN}/comments`, { body: "確認します" }, T(bob))).status === 200);
  check("書き込み権限のあるbobはIssueを閉じられる", (await api(B, "POST", `/repos/alice/app/issues/${IN}/close`, {}, T(bob)) ).status === 200); // bob は書き込み権限あり
  const dn = (await api(B, "GET", `/repos/alice/app/issues/${IN}`)).json;
  check("Issue詳細にコメントと状態", dn.state === "closed" && dn.comments.length === 1);
  check("読み取りのみのcarolは他人のIssueを再オープンできる(作者)", (await api(B, "POST", `/repos/alice/app/issues/${IN}/reopen`, {}, T(carol))).status === 200);
  check("Issueの一覧(open)", (await api(B, "GET", "/repos/alice/app/issues?state=open")).json.length === 1);

  // --- 通知 ---
  const n2 = (await api(B, "GET", "/notifications", undefined, T(alice))).json;
  check("Issueメンション通知", n2.some((n) => n.text.includes(`Issue #${IN}`)));
  await api(B, "POST", "/notifications/read", {}, T(alice));
  check("既読化", (await api(B, "GET", "/notifications", undefined, T(alice))).json.every((n) => n.read === 1));

  // --- 監査 ---
  const au = (await api(B, "GET", "/repos/alice/app/audit", undefined, T(alice))).json.map((x) => x.action);
  check("監査: マージ・承認・マージ依頼・push", ["pr.merge", "pr.review.approved", "pr.merge_request", "git.push", "pr.context"].every((a) => au.includes(a)), au.join());
  check("監査: agentの操作が区別される", (await api(B, "GET", "/repos/alice/app/audit", undefined, T(alice))).json.some((x) => x.actor_kind === "agent"));
  check("監査は管理者のみ", (await api(B, "GET", "/repos/alice/app/audit", undefined, T(bob))).status === 403);
} catch (e) {
  console.log("ERROR", e); console.log(srv.log().slice(-2000)); process.exitCode = 1;
} finally { srv.stop(); }
if (!summary("stage3+4")) process.exitCode = 1;
