import crypto from "node:crypto";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { api, check, fs, gitEnv, mkdtemp, path, remoteUrl, ROOT, sh, startServer, summary } from "./lib.mjs";

const waitFor = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 200)); } return null; };
const SECRET = "internal-secret-xyz";
const srv = await startServer(18105, { KODOMO_ALLOW_CI: "1", KODOMO_ALLOW_PRIVATE_WEBHOOKS: "1", KODOMO_INTERNAL_SECRET: SECRET, KODOMO_QUOTA_MB: "50" });
const B = srv.base;
const hooks = [];
const hookSrv = http.createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { hooks.push({ headers: req.headers, body: b }); res.end("ok"); }); });
await new Promise((r) => hookSrv.listen(18199, "127.0.0.1", r));
let srv2;
try {
  const mk = async (n) => {
    await api(B, "POST", "/users", { name: n, password: `${n}-password-1` });
    const basic = { user: n, password: `${n}-password-1` };
    return { name: n, basic, tok: (await api(B, "POST", "/tokens", { name: "t", kind: "human" }, basic)).json.token };
  };
  const alice = await mk("alice"), bob = await mk("bob"), carol = await mk("carol");
  const T = (u) => ({ token: u.tok });
  const home = mkdtemp(), env = gitEnv(home);
  const cred = (u) => ({ user: u.name, secret: u.tok });
  const clone = (u, owner, name, dir) => { sh(home, ["clone", "-q", remoteUrl(B, cred(u), owner, name), dir], env); return dir; };
  const commit = (w, file, content, msg) => { fs.mkdirSync(path.dirname(path.join(w, file)), { recursive: true }); fs.writeFileSync(path.join(w, file), content); sh(w, ["add", "."], env); sh(w, ["commit", "-qm", msg], env); };

  // ===== 組織 =====
  check("組織を作成", (await api(B, "POST", "/orgs", { name: "acme" }, T(alice))).status === 201);
  check("組織名が既存ユーザーと重複すると409", (await api(B, "POST", "/orgs", { name: "bob" }, T(alice))).status === 409);
  check("非オーナーは組織にリポジトリを作れない", (await api(B, "POST", "/repos", { owner: "acme", name: "lib" }, T(bob))).status === 403);
  check("オーナーは組織にリポジトリを作れる", (await api(B, "POST", "/repos", { owner: "acme", name: "lib" }, T(alice))).status === 201);
  check("組織のrepoは非公開: 部外者に404", (await api(B, "GET", "/repos/acme/lib", undefined, T(bob))).status === 404);
  check("非オーナーはメンバー追加不可", (await api(B, "POST", "/orgs/acme/members", { user: "bob" }, T(bob))).status === 403);
  check("メンバー追加", (await api(B, "POST", "/orgs/acme/members", { user: "bob", role: "member" }, T(alice))).status === 200);
  check("メンバーは読める", (await api(B, "GET", "/repos/acme/lib", undefined, T(bob))).status === 200);
  const wl = clone(alice, "acme", "lib", path.join(home, "wl"));
  commit(wl, "x.txt", "x\n", "init"); sh(wl, ["branch", "-M", "main"], env); sh(wl, ["push", "-q", "origin", "main"], env);
  const wbl = clone(bob, "acme", "lib", path.join(home, "wbl"));
  sh(wbl, ["checkout", "-q", "-b", "m"], env); commit(wbl, "m.txt", "m\n", "m");
  check("組織メンバーは書き込める", sh(wbl, ["push", "-q", "origin", "m"], env).code === 0);
  check("メンバーは設定を変更できない", (await api(B, "PATCH", "/repos/acme/lib", { description: "x" }, T(bob))).status === 403);
  check("組織オーナーは設定を変更できる", (await api(B, "PATCH", "/repos/acme/lib", { description: "x" }, T(alice))).status === 200);
  check("メンバーを外す", (await api(B, "DELETE", "/orgs/acme/members/bob", {}, T(alice))).status === 200);
  check("外すと読めない", (await api(B, "GET", "/repos/acme/lib", undefined, T(bob))).status === 404);
  check("最後のオーナーは外せない", (await api(B, "DELETE", "/orgs/acme/members/alice", {}, T(alice))).status === 400);

  // ===== ログイン試行制限 =====
  let last = 0;
  for (let i = 0; i < 7; i++) last = (await api(B, "POST", "/login", { name: "carol", password: "wrong-wrong-1" })).status;
  check("ログイン失敗が続くと429", last === 429);
  check("制限中は正しいパスワードでも拒否", (await api(B, "POST", "/login", { name: "carol", password: "carol-password-1" })).status === 429);

  // ===== CI =====
  await api(B, "POST", "/repos", { name: "ci" }, T(alice));
  await api(B, "POST", "/repos/alice/ci/collaborators", { user: "bob", role: "write" }, T(alice));
  const wc = clone(alice, "alice", "ci", path.join(home, "wc"));
  commit(wc, "a.txt", "a\n", "init"); sh(wc, ["branch", "-M", "main"], env); sh(wc, ["push", "-q", "origin", "main"], env);
  check("CIを有効化", (await api(B, "PATCH", "/repos/alice/ci", { ci_enabled: true, required_approvals: 0, require_checks: true }, T(alice))).status === 200);
  const wbc = clone(bob, "alice", "ci", path.join(home, "wbc"));
  sh(wbc, ["checkout", "-q", "-b", "good"], env);
  commit(wbc, ".kodomo/checks", "# 検証\ntest -f a.txt\ntest -z \"$KODOMO_INTERNAL_SECRET\"\necho ci-ran-ok\n", "add checks");
  sh(wbc, ["push", "-q", "origin", "good"], env);
  const goodSha = sh(wbc, ["rev-parse", "HEAD"], env).out.trim();
  const run = await waitFor(async () => { const r = (await api(B, "GET", `/repos/alice/ci/ci?sha=${goodSha}`, undefined, T(alice))).json; return r[0]?.status && r[0].status !== "running" ? r[0] : null; });
  check("pushでCIが走り成功する", run?.status === "ok", JSON.stringify(run));
  check("CIの出力が残る", run?.output.includes("ci-ran-ok"));
  check("CIにサーバーのシークレットが渡らない", run?.status === "ok");
  const pr1 = await api(B, "POST", "/repos/alice/ci/pulls", { intent: "CIを追加", head: "good" }, T(bob));
  check("PR作成(CI用)", pr1.status === 201, JSON.stringify(pr1.json));
  let d = await waitFor(async () => { const x = (await api(B, "GET", "/repos/alice/ci/pulls/1", undefined, T(alice))).json; return x.verification.ci === "ok" ? x : null; });
  check("PRにCI結果が反映・マージ可能", d?.gates.can_merge === true, JSON.stringify(d?.gates));
  sh(wbc, ["checkout", "-q", "-b", "bad", "good"], env);
  commit(wbc, ".kodomo/checks", "test -f does-not-exist\n", "bad checks"); sh(wbc, ["push", "-q", "origin", "bad"], env);
  const pr2 = await api(B, "POST", "/repos/alice/ci/pulls", { intent: "壊れた変更", head: "bad" }, T(bob));
  d = await waitFor(async () => { const x = (await api(B, "GET", `/repos/alice/ci/pulls/${pr2.json.number}`, undefined, T(alice))).json; return x.verification.ci === "fail" ? x : null; });
  check("CI失敗でマージ不可", d?.gates.can_merge === false && d.verification.status === "fail");
  check("CI失敗のPRは承認できない", (await api(B, "POST", `/repos/alice/ci/pulls/${pr2.json.number}/reviews`, { state: "approved" }, T(alice))).status === 409);
  check("CI成功のPRはマージできる", (await api(B, "POST", "/repos/alice/ci/pulls/1/merge", {}, T(alice))).status === 200);
  const bobNotes = (await api(B, "GET", "/notifications", undefined, T(bob))).json;
  check("失敗の通知が作者に届く(CI完了後にPR作成なら作成時、前なら完了時)", bobNotes.some((n) => n.text.includes("CI が失敗") || n.text.includes("検証が失敗")), JSON.stringify(bobNotes.map((n) => n.text)));
  // フォークのPRでは自動実行しない
  await api(B, "PATCH", "/repos/alice/ci", { visibility: "public" }, T(alice));
  await api(B, "POST", "/repos/alice/ci/fork", {}, T(carol));
  await new Promise((r) => setTimeout(r, 300));
  // carol はログイン制限中のため token を使う
  const wf = clone(carol, "carol", "ci", path.join(home, "wf"));
  sh(wf, ["checkout", "-q", "-b", "fx"], env); commit(wf, ".kodomo/checks", "echo from-fork\n", "fork checks"); sh(wf, ["push", "-q", "origin", "fx"], env);
  const fpr = await api(B, "POST", "/repos/alice/ci/pulls", { intent: "フォークからの変更", head: "fx", head_repo: "carol/ci" }, T(carol));
  const fsha = fpr.json.head.sha;
  await new Promise((r) => setTimeout(r, 1500));
  check("フォークPRではCIが自動実行されない", (await api(B, "GET", `/repos/alice/ci/ci?sha=${fsha}`, undefined, T(alice))).json.length === 0);
  check("書き込み権限のない人はCIを起動できない", (await api(B, "POST", `/repos/alice/ci/pulls/${fpr.json.number}/ci`, {}, T(carol))).status === 403);
  const man = await api(B, "POST", `/repos/alice/ci/pulls/${fpr.json.number}/ci`, {}, T(alice));
  check("人が明示的に起動できる", man.status === 200 && man.json.started === true);
  const mr = await waitFor(async () => { const r = (await api(B, "GET", `/repos/alice/ci/ci?sha=${fsha}`, undefined, T(alice))).json; return r[0]?.status === "ok" ? r[0] : null; });
  check("手動CIが成功", !!mr);
  check("agentはCIを起動できない", (await api(B, "POST", `/repos/alice/ci/pulls/${fpr.json.number}/ci`, {}, { token: (await api(B, "POST", "/tokens", { name: "b", kind: "agent" }, alice.basic)).json.token })).status === 403);

  // ===== Webhook =====
  const hk = await api(B, "POST", "/repos/alice/ci/webhooks", { url: "http://127.0.0.1:18199/hook", secret: "s3cret" }, T(alice));
  check("Webhook作成", hk.status === 201);
  check("secretは一覧に出ない", !JSON.stringify((await api(B, "GET", "/repos/alice/ci/webhooks", undefined, T(alice))).json).includes("s3cret"));
  check("非管理者はWebhookを作れない", (await api(B, "POST", "/repos/alice/ci/webhooks", { url: "http://127.0.0.1:18199/x" }, T(bob))).status === 403);
  check("不正なスキームは拒否", (await api(B, "POST", "/repos/alice/ci/webhooks", { url: "file:///etc/passwd" }, T(alice))).status === 400);
  const ping = await api(B, "POST", `/repos/alice/ci/webhooks/${hk.json.id}/ping`, {}, T(alice));
  check("pingが届く", ping.json.status === 200 && hooks.some((h) => h.headers["x-kodomo-event"] === "ping"));
  sh(wbc, ["checkout", "-q", "-b", "wh", "main"], env); sh(wbc, ["pull", "-q", "origin", "main"], env); commit(wbc, "w.txt", "w\n", "wh"); sh(wbc, ["push", "-q", "origin", "wh"], env);
  const pe = await waitFor(() => hooks.find((h) => h.headers["x-kodomo-event"] === "push"));
  check("pushイベントが届く", !!pe && JSON.parse(pe.body).payload.pusher === "bob");
  const sig = "sha256=" + crypto.createHmac("sha256", "s3cret").update(pe.body).digest("hex");
  check("署名が検証できる", pe.headers["x-kodomo-signature"] === sig);
  await api(B, "POST", "/repos/alice/ci/pulls", { intent: "webhook確認", head: "wh" }, T(bob));
  check("pull_requestイベントが届く", !!(await waitFor(() => hooks.find((h) => h.headers["x-kodomo-event"] === "pull_request"))));
  await api(B, "POST", "/repos/alice/ci/issues", { title: "i" }, T(bob));
  check("issuesイベントが届く", !!(await waitFor(() => hooks.find((h) => h.headers["x-kodomo-event"] === "issues"))));
  check("Webhook削除", (await api(B, "DELETE", `/repos/alice/ci/webhooks/${hk.json.id}`, {}, T(alice))).status === 200);

  // ===== 容量（サイト上限） =====
  check("サイト上限を超える設定は拒否", (await api(B, "PATCH", "/repos/alice/ci", { quota_mb: 100 }, T(alice))).status === 400);
  check("無制限(0)も拒否(上限があるため)", (await api(B, "PATCH", "/repos/alice/ci", { quota_mb: 0 }, T(alice))).status === 400);
  check("上限内は設定できる", (await api(B, "PATCH", "/repos/alice/ci", { quota_mb: 10 }, T(alice))).status === 200);
  const qc = spawnSync("git", ["-C", path.join(srv.tmp, "repos/alice/ci.git"), "config", "kodomo.quotaMb"], { encoding: "utf8" }).stdout.trim();
  check("フックが読む設定に反映", qc === "10", qc);

  // ===== SSH 鍵 =====
  const { publicKey } = crypto.generateKeyPairSync("ed25519");
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");
  const str = (b) => { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); return Buffer.concat([l, b]); };
  const blob = Buffer.concat([str(Buffer.from("ssh-ed25519")), str(raw)]);
  const pub = `ssh-ed25519 ${blob.toString("base64")} bob@laptop`;
  const fp = "SHA256:" + crypto.createHash("sha256").update(blob).digest("base64").replace(/=+$/, "");
  check("トークンでは鍵を登録できない", (await api(B, "POST", "/ssh-keys", { key: pub }, T(bob))).status === 403);
  check("不正な鍵は拒否", (await api(B, "POST", "/ssh-keys", { key: "ssh-ed25519 !!!" }, bob.basic)).status === 400);
  const ak = await api(B, "POST", "/ssh-keys", { title: "laptop", key: pub }, bob.basic);
  check("鍵を登録しフィンガープリントが一致", ak.status === 201 && ak.json.fingerprint === fp, JSON.stringify(ak.json));
  check("同じ鍵の重複は409", (await api(B, "POST", "/ssh-keys", { key: pub }, bob.basic)).status === 409);
  const cfgFile = path.join(home, "shell.json");
  fs.writeFileSync(cfgFile, JSON.stringify({ url: B, secret: SECRET }));
  const akr = await fetch(`${B}/api/internal/authorized_keys?shell=/x/kodomo-shell&config=${encodeURIComponent(cfgFile)}`, { headers: { "x-kodomo-internal": SECRET } });
  const akt = await akr.text();
  check("authorized_keys に forced command 付きで出る", akr.status === 200 && akt.includes(`command="/x/kodomo-shell ${ak.json.id} `) && akt.includes("no-pty") && akt.includes(pub.split(" ")[1]));
  check("内部APIはシークレット必須", (await fetch(`${B}/api/internal/authorized_keys`)).status === 401);
  check("内部ssh/beginもシークレット必須", (await fetch(`${B}/api/internal/ssh/begin`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status === 401);

  const fakeSsh = path.join(home, "fake-ssh.mjs");
  fs.writeFileSync(fakeSsh, `#!/usr/bin/env node
import { spawn } from "node:child_process";
const cmd = process.argv[process.argv.length - 1];
const p = spawn("node", [${JSON.stringify(path.join(ROOT, "bin/kodomo-shell.mjs"))}, process.env.FAKE_KEY_ID, ${JSON.stringify(cfgFile)}], { stdio: "inherit", env: { ...process.env, SSH_ORIGINAL_COMMAND: cmd } });
p.on("close", (c) => process.exit(c ?? 1));
`, { mode: 0o755 });
  const sshEnv = (keyId) => ({ ...env, GIT_SSH_COMMAND: fakeSsh, FAKE_KEY_ID: String(keyId) });
  const sshUrl = "ssh://git@localhost/alice/ci.git";
  const wsh = path.join(home, "wsh");
  const cl = sh(home, ["clone", "-q", sshUrl, wsh], sshEnv(ak.json.id));
  check("SSH経由でclone(書き込み権限のあるbobの鍵)", cl.code === 0, cl.out);
  sh(wsh, ["checkout", "-q", "-b", "viassh"], env); commit(wsh, "ssh.txt", "s\n", "ssh push");
  const ps = sh(wsh, ["push", "-q", "origin", "viassh"], sshEnv(ak.json.id));
  check("SSH経由でfeatureにpush", ps.code === 0, ps.out);
  const pm = sh(wsh, ["push", "origin", "HEAD:main"], sshEnv(ak.json.id));
  check("SSH経由でもmainへの直接pushは拒否(フック)", pm.code !== 0 && pm.out.includes("保護されています"), pm.out);
  const au = (await api(B, "GET", "/repos/alice/ci/audit", undefined, T(alice))).json;
  check("SSH pushが監査ログに残る", au.some((x) => x.action === "git.push" && x.actor_name === "bob" && x.detail.includes("viassh")));
  const prs = await api(B, "POST", "/repos/alice/ci/pulls", { intent: "ssh", head: "viassh" }, T(bob));
  commit(wsh, "ssh2.txt", "s2\n", "ssh push 2"); sh(wsh, ["push", "-q", "origin", "viassh"], sshEnv(ak.json.id));
  const dd = await waitFor(async () => { const x = (await api(B, "GET", `/repos/alice/ci/pulls/${prs.json.number}`, undefined, T(alice))).json; return x.events.some((e) => e.type === "push") ? x : null; });
  check("SSH pushでPRのheadが更新される", !!dd);
  // 権限のない鍵
  const k2 = crypto.generateKeyPairSync("ed25519");
  const raw2 = Buffer.from(k2.publicKey.export({ format: "jwk" }).x, "base64url");
  const pub2 = `ssh-ed25519 ${Buffer.concat([str(Buffer.from("ssh-ed25519")), str(raw2)]).toString("base64")}`;
  await api(B, "POST", "/repos", { name: "secret" }, T(alice));
  const ak2 = await api(B, "POST", "/ssh-keys", { title: "agentkey", key: pub2, kind: "agent" }, bob.basic);
  const denied = sh(home, ["clone", "-q", "ssh://git@localhost/alice/secret.git", path.join(home, "nope")], sshEnv(ak2.json.id));
  check("読めないリポジトリはSSHでもclone不可", denied.code !== 0);
  const wag = path.join(home, "wag");
  sh(home, ["clone", "-q", sshUrl, wag], sshEnv(ak2.json.id));
  const delr = sh(wag, ["push", "origin", ":viassh"], sshEnv(ak2.json.id));
  check("agent種別の鍵はブランチを削除できない", delr.code !== 0 && delr.out.includes("削除できません"), delr.out);
  const r = spawnSync("node", [path.join(ROOT, "bin/kodomo-shell.mjs"), String(ak.json.id), cfgFile], { env: { ...process.env, SSH_ORIGINAL_COMMAND: "cat /etc/passwd" }, encoding: "utf8" });
  check("git以外のコマンドは拒否", r.status !== 0 && r.stderr.includes("許可されていない"));
  const r2 = spawnSync("node", [path.join(ROOT, "bin/kodomo-shell.mjs"), String(ak.json.id), cfgFile], { env: { ...process.env, SSH_ORIGINAL_COMMAND: "git-upload-pack '/alice/ci.git'; id" }, encoding: "utf8" });
  check("コマンド注入は拒否", r2.status !== 0 && r2.stderr.includes("許可されていない"));
  check("鍵の削除", (await api(B, "DELETE", `/ssh-keys/${ak2.json.id}`, {}, bob.basic)).status === 200);
  check("削除した鍵は使えない", sh(home, ["clone", "-q", sshUrl, path.join(home, "gone")], sshEnv(ak2.json.id)).code !== 0);

  // ===== バックアップ・復元 =====
  const arc = path.join(home, "backup.tar.gz");
  const benv = { ...process.env, KODOMO_REPOS: path.join(srv.tmp, "repos"), KODOMO_DATA: path.join(srv.tmp, "data"), NODE_NO_WARNINGS: "1" };
  const bk = spawnSync("node", [path.join(ROOT, "scripts/backup.mjs"), arc], { env: benv, encoding: "utf8" });
  check("バックアップ作成", bk.status === 0 && fs.existsSync(arc), bk.stderr);
  check("バックアップは所有者のみ読める(0600)", (fs.statSync(arc).mode & 0o077) === 0);
  const renv = { ...process.env, KODOMO_REPOS: path.join(home, "r-repos"), KODOMO_DATA: path.join(home, "r-data"), NODE_NO_WARNINGS: "1" };
  const rs = spawnSync("node", [path.join(ROOT, "scripts/restore.mjs"), arc], { env: renv, encoding: "utf8" });
  check("復元", rs.status === 0, rs.stderr);
  const { DatabaseSync } = await import("node:sqlite");
  const rdb = new DatabaseSync(path.join(home, "r-data/kodomo.db"));
  check("復元したDBにアカウントがある", rdb.prepare("select count(*) n from accounts where name in ('alice','bob','carol','acme')").get().n === 4);
  check("復元したリポジトリのgit履歴が読める", spawnSync("git", ["-C", path.join(home, "r-repos/alice/ci.git"), "log", "--oneline", "main"], { encoding: "utf8" }).stdout.includes("init"));
  rdb.close();
  check("既存データへの復元は中止", spawnSync("node", [path.join(ROOT, "scripts/restore.mjs"), arc], { env: renv, encoding: "utf8" }).status === 1);

  // ===== 保護の効いていない設定（CI無効サーバー・private webhook拒否） =====
  srv2 = await startServer(18106, {});
  const B2 = srv2.base;
  await api(B2, "POST", "/users", { name: "zed", password: "zed-password-1" });
  const zt = (await api(B2, "POST", "/tokens", { name: "t", kind: "human" }, { user: "zed", password: "zed-password-1" })).json.token;
  await api(B2, "POST", "/repos", { name: "r" }, { token: zt });
  check("CI未許可のサーバーではCIを有効にできない", (await api(B2, "PATCH", "/repos/zed/r", { ci_enabled: true }, { token: zt })).status === 400);
  for (const u of ["http://[::ffff:7f00:1]/x", "http://[::ffff:127.0.0.1]/x", "http://[64:ff9b::7f00:1]/x", "http://[fe80::1]/x", "http://[fd00::1]/x", "http://0x7f.1/x", "http://2130706433/x", "http://127.0.0.1:9/x", "http://localhost/x", "http://169.254.169.254/latest", "http://10.0.0.5/x", "http://[::1]/x", "http://192.168.1.1/x"])
    check(`Webhookのプライベート宛先を拒否 ${u}`, (await api(B2, "POST", "/repos/zed/r/webhooks", { url: u }, { token: zt })).status === 400);
  check("内部APIはシークレット未設定なら存在しない(404)", (await fetch(`${B2}/api/internal/authorized_keys`)).status === 404);
} catch (e) {
  console.log("ERROR", e); console.log(srv.log().slice(-2500)); process.exitCode = 1;
} finally { srv.stop(); srv2?.stop(); hookSrv.close(); }
if (!summary("stage5")) process.exitCode = 1;
