import { api, check, cookieOf, fs, gitEnv, mkdtemp, path, remoteUrl, sh, startServer, summary } from "./lib.mjs";

const PORT = 18101;
const srv = await startServer(PORT);
const B = srv.base;
try {
  // --- アカウント ---
  check("登録 alice", (await api(B, "POST", "/users", { name: "alice", password: "alice-pass-1" })).status === 201);
  check("登録 bob", (await api(B, "POST", "/users", { name: "bob", password: "bob-pass-123" })).status === 201);
  check("重複登録は409", (await api(B, "POST", "/users", { name: "Alice", password: "xxxxxxxx" })).status === 409);
  check("予約語は不可", (await api(B, "POST", "/users", { name: "api", password: "xxxxxxxx" })).status === 400);
  check("短いパスワードは不可", (await api(B, "POST", "/users", { name: "carol", password: "short" })).status === 400);
  const login = await api(B, "POST", "/login", { name: "alice", password: "alice-pass-1" });
  check("ログイン成功でCookie", login.status === 200 && cookieOf(login).startsWith("kodomo_session="));
  const aliceCookie = cookieOf(login);
  check("誤パスワードは401", (await api(B, "POST", "/login", { name: "alice", password: "wrong-wrong" })).status === 401);
  check("Cookieで /me", (await api(B, "GET", "/me", undefined, { cookie: aliceCookie })).json.name === "alice");
  check("CSRF: Originが違うと403", (await (async () => {
    const r = await fetch(B + "/api/repos", { method: "POST", headers: { "Content-Type": "application/json", Cookie: aliceCookie, Origin: "http://evil.example" }, body: JSON.stringify({ name: "x" }) });
    return r.status;
  })()) === 403);

  const alice = { user: "alice", password: "alice-pass-1" };
  const tok = (await api(B, "POST", "/tokens", { name: "laptop", kind: "human" }, alice)).json.token;
  const agentTok = (await api(B, "POST", "/tokens", { name: "bot", kind: "agent" }, alice)).json.token;
  const bobTok = (await api(B, "POST", "/tokens", { name: "b", kind: "human" }, { user: "bob", password: "bob-pass-123" })).json.token;
  check("トークン発行", tok?.startsWith("kdm_") && agentTok?.startsWith("kdm_"));
  check("トークンでトークンは発行不可", (await api(B, "POST", "/tokens", { name: "z" }, { token: tok })).status === 403);
  check("agentはトークン発行不可", (await api(B, "POST", "/tokens", { name: "z" }, { token: agentTok })).status === 403);

  // --- リポジトリ ---
  check("未ログインでは作成不可", (await api(B, "POST", "/repos", { name: "proj" })).status === 401);
  check("agentはリポジトリ作成不可", (await api(B, "POST", "/repos", { name: "bot-repo" }, { token: agentTok })).status === 403);
  check("リポジトリ作成", (await api(B, "POST", "/repos", { name: "proj", description: "d" }, { token: tok })).status === 201);
  check("不正な名前は400", (await api(B, "POST", "/repos", { name: "../x" }, { token: tok })).status === 400);
  check("非公開は匿名に404", (await api(B, "GET", "/repos/alice/proj")).status === 404);
  check("非公開はbobに404", (await api(B, "GET", "/repos/alice/proj", undefined, { token: bobTok })).status === 404);
  check("本人は読める", (await api(B, "GET", "/repos/alice/proj", undefined, { token: tok })).status === 200);

  // --- git ---
  const home = mkdtemp(), env = gitEnv(home);
  const url = (cred) => remoteUrl(B, cred, "alice", "proj");
  const A = { user: "alice", secret: tok };
  check("匿名cloneは拒否", sh(home, ["clone", url(null), "x"], env).code !== 0);
  const w = path.join(home, "w");
  check("空リポジトリをclone", sh(home, ["clone", "-q", url(A), w], env).code === 0);
  fs.writeFileSync(path.join(w, "a.txt"), "one\n");
  sh(w, ["add", "."], env); sh(w, ["commit", "-qm", "first"], env); sh(w, ["branch", "-M", "main"], env);
  check("初回のmain作成pushは許可", sh(w, ["push", "-q", "origin", "main"], env).code === 0);
  fs.writeFileSync(path.join(w, "a.txt"), "two\n"); sh(w, ["commit", "-qam", "second"], env);
  const p2 = sh(w, ["push", "origin", "main"], env);
  check("保護されたmainへの直接pushは拒否", p2.code !== 0 && p2.out.includes("保護されています"), p2.out);
  sh(w, ["checkout", "-q", "-b", "feature"], env);
  check("featureブランチのpushは許可", sh(w, ["push", "-q", "origin", "feature"], env).code === 0);
  sh(w, ["reset", "-q", "--hard", "HEAD~1"], env); fs.writeFileSync(path.join(w, "b.txt"), "x\n"); sh(w, ["add", "."], env); sh(w, ["commit", "-qm", "diverge"], env);
  const ff = sh(w, ["push", "-f", "origin", "feature"], env);
  check("force pushは拒否", ff.code !== 0, ff.out);

  // --- agent ---
  const AG = { user: "bot", secret: agentTok };
  const w2 = path.join(home, "w2");
  check("agentがclone", sh(home, ["clone", "-q", url(AG), w2], env).code === 0);
  sh(w2, ["checkout", "-q", "-b", "agent/work"], env); fs.writeFileSync(path.join(w2, "c.txt"), "c\n"); sh(w2, ["add", "."], env); sh(w2, ["commit", "-qm", "agent"], env);
  check("agentは作業ブランチにpushできる", sh(w2, ["push", "-q", "origin", "agent/work"], env).code === 0);
  const del = sh(w2, ["push", "origin", ":agent/work"], env);
  check("agentはブランチを削除できない", del.code !== 0 && del.out.includes("削除できません"), del.out);
  check("agentはmainに直接pushできない", sh(w2, ["push", "origin", "HEAD:main"], env).code !== 0);

  // --- 共同編集者 ---
  const B1 = { user: "bob", secret: bobTok };
  check("collaborator前のbobはclone不可", sh(home, ["clone", "-q", url(B1), path.join(home, "wb0")], env).code !== 0);
  check("bobをread追加", (await api(B, "POST", "/repos/alice/proj/collaborators", { user: "bob", role: "read" }, { token: tok })).status === 200);
  const wb = path.join(home, "wb");
  check("readでclone可", sh(home, ["clone", "-q", url(B1), wb], env).code === 0);
  sh(wb, ["checkout", "-q", "-b", "bobs"], env); fs.writeFileSync(path.join(wb, "d.txt"), "d\n"); sh(wb, ["add", "."], env); sh(wb, ["commit", "-qm", "bob"], env);
  check("readではpush不可", sh(wb, ["push", "origin", "bobs"], env).code !== 0);
  await api(B, "POST", "/repos/alice/proj/collaborators", { user: "bob", role: "write" }, { token: tok });
  check("writeならpush可", sh(wb, ["push", "-q", "origin", "bobs"], env).code === 0);
  check("bobは設定変更不可", (await api(B, "PATCH", "/repos/alice/proj", { description: "x" }, { token: bobTok })).status === 403);
  check("agentは設定変更不可", (await api(B, "PATCH", "/repos/alice/proj", { description: "x" }, { token: agentTok })).status === 403);

  // --- 公開範囲 ---
  check("公開に変更", (await api(B, "PATCH", "/repos/alice/proj", { visibility: "public" }, { token: tok })).status === 200);
  check("公開なら匿名clone可", sh(home, ["clone", "-q", url(null), path.join(home, "anon")], env).code === 0);
  check("公開でも匿名pushは不可", sh(path.join(home, "anon"), ["push", "origin", "HEAD:refs/heads/anon"], env).code !== 0);
  check("公開なら匿名API可", (await api(B, "GET", "/repos/alice/proj")).status === 200);

  // --- 保護の解除と再設定 ---
  await api(B, "DELETE", "/repos/alice/proj/protection", { pattern: "main" }, { token: tok });
  sh(w, ["checkout", "-q", "main"], env);
  check("保護を外すとmainにpush可", sh(w, ["push", "-q", "origin", "main"], env).code === 0);
  await api(B, "POST", "/repos/alice/proj/protection", { pattern: "release/*" }, { token: tok });
  sh(w, ["push", "-q", "origin", "main:refs/heads/release/1"], env);
  fs.writeFileSync(path.join(w, "z.txt"), "z\n"); sh(w, ["add", "."], env); sh(w, ["commit", "-qm", "z"], env);
  check("globパターンで保護(release/*)", sh(w, ["push", "origin", "HEAD:refs/heads/release/1"], env).code !== 0);

  // --- 容量 ---
  await api(B, "PATCH", "/repos/alice/proj", { quota_mb: 1 }, { token: tok });
  const big = path.join(w, "big.bin");
  fs.writeFileSync(big, Buffer.from(Array.from({ length: 3 * 1024 * 1024 }, () => Math.floor(Math.random() * 256))));
  sh(w, ["checkout", "-q", "-b", "bigbranch"], env); sh(w, ["add", "."], env); sh(w, ["commit", "-qm", "big"], env);
  const bp = sh(w, ["push", "origin", "bigbranch"], env);
  check("容量超過のpushは拒否", bp.code !== 0 && bp.out.includes("容量"), bp.out);

  // --- 名前変更・削除 ---
  await api(B, "PATCH", "/repos/alice/proj", { quota_mb: 0 }, { token: tok });
  check("名前変更", (await api(B, "POST", "/repos/alice/proj/rename", { name: "proj2" }, { token: tok })).status === 200);
  check("旧名は404", (await api(B, "GET", "/repos/alice/proj")).status === 404);
  check("新名でclone可", sh(home, ["clone", "-q", remoteUrl(B, A, "alice", "proj2"), path.join(home, "renamed")], env).code === 0);
  check("確認文字列が違うと削除不可", (await api(B, "DELETE", "/repos/alice/proj2", { confirm: "nope" }, { token: tok })).status === 400);
  check("bobは削除不可", (await api(B, "DELETE", "/repos/alice/proj2", { confirm: "alice/proj2" }, { token: bobTok })).status === 403);
  check("削除", (await api(B, "DELETE", "/repos/alice/proj2", { confirm: "alice/proj2" }, { token: tok })).status === 200);
  check("ディスクからも消える", !fs.existsSync(path.join(srv.tmp, "repos/alice/proj2.git")));

  // --- 監査 ---
  await api(B, "POST", "/repos", { name: "audited" }, { token: tok });
  const au = await api(B, "GET", "/repos/alice/audited/audit", undefined, { token: tok });
  check("監査ログに作成が残る", Array.isArray(au.json) && au.json.some((x) => x.action === "repo.create"));
} catch (e) {
  console.log("ERROR", e);
  console.log(srv.log().slice(-1500));
  process.exitCode = 1;
} finally {
  srv.stop();
}
if (!summary("stage1")) process.exitCode = 1;
