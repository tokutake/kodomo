import { api, check, fs, gitEnv, mkdtemp, path, remoteUrl, sh, startServer, summary } from "./lib.mjs";

const srv = await startServer(18107, { KODOMO_ALLOW_CI: "1" });
const B = srv.base;
const form = async (p, data, { cookie, origin = B, extra = {} } = {}) => {
  const headers = { "Content-Type": "application/x-www-form-urlencoded", ...extra };
  if (cookie) headers.Cookie = cookie;
  if (origin) headers.Origin = origin;
  const r = await fetch(B + p, { method: "POST", headers, body: new URLSearchParams(data), redirect: "manual" });
  return { status: r.status, loc: r.headers.get("location"), cookie: (r.headers.get("set-cookie") ?? "").split(";")[0], text: await r.text() };
};
const page = async (p, cookie) => { const r = await fetch(B + p, { headers: cookie ? { Cookie: cookie } : {}, redirect: "manual" }); return { status: r.status, text: await r.text() }; };
try {
  // --- 登録・ログイン（フォーム） ---
  let r = await form("/api/users", { name: "alice", password: "alice-pass-1", _back: "/signup" });
  check("登録フォーム → / にリダイレクトしCookie発行", r.status === 303 && r.loc === "/" && r.cookie.startsWith("kodomo_session="));
  const ck = r.cookie;
  r = await form("/api/users", { name: "alice", password: "alice-pass-1", _back: "/signup" });
  check("重複登録は元のページへ ?e= 付きで戻る", r.status === 303 && r.loc.startsWith("/signup?e="));
  check("エラーがページに表示される", (await page(decodeURI(r.loc))).text.includes("その名前は使われています"));
  r = await form("/api/login", { name: "alice", password: "bad-password", _back: "/login" });
  check("ログイン失敗は /login?e=", r.status === 303 && r.loc.startsWith("/login?e="));
  check("ヘッダにログイン状態が出る", (await page("/", ck)).text.includes("ログアウト"));
  check("未ログインではヘッダにログイン導線", (await page("/")).text.includes("/login"));

  // --- CSRF ---
  check("OriginなしのCookie付きPOSTは拒否", (await form("/api/repos", { name: "x" }, { cookie: ck, origin: null })).status === 403);
  check("別OriginのCookie付きPOSTは拒否", (await form("/api/repos", { name: "x" }, { cookie: ck, origin: "http://evil.example" })).status === 403);
  check("Sec-Fetch-Site: same-origin なら許可", (await form("/api/repos", { name: "viafetch", _back: "/new" }, { cookie: ck, origin: null, extra: { "Sec-Fetch-Site": "same-origin" } })).status === 303);
  check("Sec-Fetch-Site: cross-site は拒否", (await form("/api/repos", { name: "x2" }, { cookie: ck, origin: null, extra: { "Sec-Fetch-Site": "cross-site" } })).status === 403);

  // --- リポジトリ作成 ---
  r = await form("/api/repos", { name: "app", description: "デモ", visibility: "public", _back: "/new" }, { cookie: ck });
  check("リポジトリ作成 → リポジトリページへ", r.status === 303 && r.loc === "/r/alice/app");
  r = await form("/api/repos", { name: "../bad", _back: "/new" }, { cookie: ck });
  check("不正な名前は /new?e=", r.loc.startsWith("/new?e="));
  check("空リポジトリのページにpush手順", (await page("/r/alice/app", ck)).text.includes("git push origin main"));
  check("/new /settings /notifications が表示される", (await page("/new", ck)).status === 200 && (await page("/settings", ck)).status === 200 && (await page("/notifications", ck)).status === 200);

  // --- 内容を push ---
  const tok = (await api(B, "POST", "/tokens", { name: "t", kind: "human" }, { user: "alice", password: "alice-pass-1" })).json.token;
  const home = mkdtemp(), env = gitEnv(home), w = path.join(home, "w");
  const A = { user: "alice", secret: tok };
  sh(home, ["clone", "-q", remoteUrl(B, A, "alice", "app"), w], env);
  fs.writeFileSync(path.join(w, "README.md"), "# app\nhello\n"); sh(w, ["add", "."], env); sh(w, ["commit", "-qm", "init"], env); sh(w, ["branch", "-M", "main"], env); sh(w, ["push", "-q", "origin", "main"], env);
  sh(w, ["checkout", "-q", "-b", "feat"], env); fs.writeFileSync(path.join(w, "f.txt"), "f\n"); sh(w, ["add", "."], env); sh(w, ["commit", "-qm", "feat"], env); sh(w, ["push", "-q", "origin", "feat"], env);

  // --- PR をフォームで作成し、画面を確認 ---
  const np = await page("/r/alice/app/pulls/new?head=feat", ck);
  check("PR作成画面に意図の入力欄", np.status === 200 && np.text.includes("意図（必須）"));
  r = await form("/api/repos/alice/app/pulls", { head: "feat", intent: "ボタンを追加して画面で確認したい", _back: "/r/alice/app/pulls/new" }, { cookie: ck });
  check("PR作成 → PRページへ", r.status === 303 && r.loc === "/r/alice/app/pulls/1");
  r = await form("/api/repos/alice/app/pulls", { head: "feat", intent: "", _back: "/r/alice/app/pulls/new" }, { cookie: ck });
  check("意図が空だと画面にエラー", r.loc.startsWith("/r/alice/app/pulls/new?e=") && (await page(decodeURI(r.loc), ck)).text.includes("意図"));
  let pg = await page("/r/alice/app/pulls/1", ck);
  check("PRページ: 意図が先頭に出る", pg.text.includes("ボタンを追加して画面で確認したい") && pg.text.indexOf("ボタンを追加して") < pg.text.indexOf("差分"));
  check("PRページ: マージ不可の理由(承認不足)", pg.text.includes("承認が足りません") && pg.text.includes("マージ不可"));
  check("PRページ: 自分は承認できない旨(承認オプションあり・自己承認はAPIが拒否)", pg.text.includes("この意図を承認"));
  r = await form("/api/repos/alice/app/pulls/1/reviews", { state: "approved", _back: "/r/alice/app/pulls/1" }, { cookie: ck });
  check("自己承認はフォームでもエラー表示", r.loc.includes("e=") && decodeURIComponent(r.loc.replace(/\+/g, " ")).includes("自分の PR は承認できません"));
  r = await form("/api/repos/alice/app/pulls/1/context", { kind: "instruction", body: "画面でボタンを確認する指示", _back: "/r/alice/app/pulls/1" }, { cookie: ck });
  check("経緯をフォームで記録", r.status === 303);
  pg = await page("/r/alice/app/pulls/1", ck);
  check("PRページに経緯が出る", pg.text.includes("画面でボタンを確認する指示") && pg.text.includes("指示"));
  check("pulls一覧に意図が出る", (await page("/r/alice/app/pulls", ck)).text.includes("ボタンを追加して画面で確認したい"));
  check("pulls/new に既存ブランチ候補", (await page("/r/alice/app/pulls/new", ck)).text.includes("feat"));
  await form("/api/repos/alice/app/pulls/1/context", { kind: "note", body: "<script>alert(1)</script>", _back: "/x" }, { cookie: ck });
  check("経緯の本文はエスケープされる", !(await page("/r/alice/app/pulls/1", ck)).text.includes("<script>alert(1)</script>"));

  // --- Issue ---
  r = await form("/api/repos/alice/app/issues", { title: "表示が崩れる", body: "本文", _back: "/r/alice/app/issues/new" }, { cookie: ck });
  const ip = /^\/r\/alice\/app\/issues\/(\d+)$/.exec(r.loc ?? "");
  check("Issue作成 → Issueページ", !!ip);
  const IU = ip ? ip[0] : "/r/alice/app/issues/0";
  check("Issueページ・一覧", (await page(IU, ck)).text.includes("表示が崩れる") && (await page("/r/alice/app/issues", ck)).text.includes("表示が崩れる"));
  r = await form(`/api${IU.replace("/r/", "/repos/")}/comments`, { body: "コメント", _back: IU }, { cookie: ck });
  check("コメント投稿", r.status === 303 && (await page(IU, ck)).text.includes("コメント"));

  // --- 設定画面・各ページ ---
  const st = await page("/r/alice/app/settings", ck);
  check("設定画面（保護・ポリシー・監査）", st.status === 200 && st.text.includes("ブランチ保護") && st.text.includes("マージのポリシー") && st.text.includes("監査ログ") && st.text.includes("repo.create"));
  r = await form("/api/repos/alice/app", { _method: "PATCH", required_approvals: "0", require_checks: "0", description: "更新", _back: "/r/alice/app/settings" }, { cookie: ck });
  check("設定の保存（フォームの_method=PATCH）", r.status === 303 && (await page("/r/alice/app", ck)).text.includes("更新"));
  r = await form("/api/repos/alice/app/protection", { pattern: "zzprot", _back: "/r/alice/app/settings" }, { cookie: ck });
  check("保護パターン追加", (await page("/r/alice/app/settings", ck)).text.includes("<code>zzprot</code>"));
  r = await form("/api/repos/alice/app/protection", { _method: "DELETE", pattern: "zzprot", _back: "/r/alice/app/settings" }, { cookie: ck });
  check("保護パターン解除", !(await page("/r/alice/app/settings", ck)).text.includes("<code>zzprot</code>"));
  check("CI未許可でなく許可済みのサーバーではCI設定が有効", !(await page("/r/alice/app/settings", ck)).text.includes("このサーバーでは無効"));
  // マージ（承認不要になったのでフォームから実行）
  r = await form("/api/repos/alice/app/pulls/1/merge", { method: "squash", _back: "/r/alice/app/pulls/1" }, { cookie: ck });
  check("画面からスカッシュマージ", r.status === 303 && (await page("/r/alice/app/pulls/1", ck)).text.includes("merged"));
  check("マージ後のコミット一覧に意図が出る", (await page("/r/alice/app/commits", ck)).text.includes("ボタンを追加して画面で確認したい"));
  check("ファイルページ", (await page("/r/alice/app/blob?path=f.txt", ck)).text.includes("f"));
  check("READMEが表示される", (await page("/r/alice/app", ck)).text.includes("hello"));

  // --- 組織・プロフィール・検索・ログアウト ---
  r = await form("/api/orgs", { name: "team", _back: "/new" }, { cookie: ck });
  check("組織作成 → 組織ページ", r.loc === "/u/team" && (await page("/u/team", ck)).text.includes("メンバー"));
  check("プロフィールページ", (await page("/u/alice", ck)).text.includes("app"));
  check("検索画面", (await page("/search?q=hello", ck)).text.includes("README.md"));
  check("存在しないユーザーは404", (await page("/u/nobody")).status === 404);
  r = await form("/api/tokens", { name: "ui", kind: "agent", _back: "/settings" }, { cookie: ck });
  check("トークン発行画面は1度だけ表示(text)", r.status === 201 && r.text.includes("kdm_"));
  check("設定にトークン一覧", (await page("/settings", ck)).text.includes("ui"));
  r = await form("/api/logout", { _back: "/" }, { cookie: ck });
  check("ログアウト", r.status === 303 && (await page("/settings", ck)).text.includes("ログインが必要"));
  const out = (await page("/r/alice/app/settings"));
  check("未ログインで設定ページは404", out.status === 404);
} catch (e) {
  console.log("ERROR", e); console.log(srv.log().slice(-2000)); process.exitCode = 1;
} finally { srv.stop(); }
if (!summary("ui")) process.exitCode = 1;
