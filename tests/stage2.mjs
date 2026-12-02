import { api, check, cookieOf, fs, gitEnv, mkdtemp, path, remoteUrl, sh, startServer, summary } from "./lib.mjs";

const srv = await startServer(18102);
const B = srv.base;
try {
  await api(B, "POST", "/users", { name: "alice", password: "alice-pass-1" });
  const login = await api(B, "POST", "/login", { name: "alice", password: "alice-pass-1" });
  const cookie = cookieOf(login);
  const alice = { user: "alice", password: "alice-pass-1" };
  const tok = (await api(B, "POST", "/tokens", { name: "t", kind: "human" }, alice)).json.token;
  await api(B, "POST", "/repos", { name: "site", visibility: "public", description: "demo" }, { token: tok });

  const home = mkdtemp(), env = gitEnv(home), w = path.join(home, "w");
  const A = { user: "alice", secret: tok };
  sh(home, ["clone", "-q", remoteUrl(B, A, "alice", "site"), w], env);
  fs.mkdirSync(path.join(w, "src/deep"), { recursive: true });
  fs.writeFileSync(path.join(w, "README.md"), "# Title\n\nHello **world** and `code`.\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1)) [ok](https://example.com)\n\n- one\n- two\n");
  fs.writeFileSync(path.join(w, "src/main.txt"), "needle-in-code\nsecond line\n");
  fs.writeFileSync(path.join(w, "src/deep/x.txt"), "x\n");
  fs.writeFileSync(path.join(w, "bin.dat"), Buffer.from([0, 1, 2, 3, 0, 255]));
  sh(w, ["add", "."], env); sh(w, ["commit", "-qm", "initial haystack"], env); sh(w, ["branch", "-M", "main"], env);
  sh(w, ["push", "-q", "origin", "main"], env);
  sh(w, ["tag", "v1"], env); sh(w, ["push", "-q", "origin", "v1"], env);
  sh(w, ["checkout", "-q", "-b", "feat"], env);
  fs.writeFileSync(path.join(w, "src/new.txt"), "n\n"); sh(w, ["add", "."], env); sh(w, ["commit", "-qm", "add new"], env);
  sh(w, ["push", "-q", "origin", "feat"], env);
  // 意図の記録を notes として push
  sh(w, ["notes", "--ref=kodomo", "add", "-m", JSON.stringify({ intent: "searchable-intent-phrase", checks: [{ command: "true", exit: 0 }] }), "main"], env);
  check("notesをpush", sh(w, ["push", "-q", "origin", "refs/notes/kodomo"], env).code === 0);

  const J = (p) => api(B, "GET", `/repos/alice/site${p}`);
  const br = await J("/branches");
  check("ブランチ一覧", br.json.branches.map((b) => b.name).sort().join() === "feat,main");
  check("タグ一覧", br.json.tags.map((t) => t.name).join() === "v1");
  const tr = await J("/tree");
  check("ルートのツリー(ディレクトリが先)", tr.json.entries[0].name === "src" && tr.json.entries.some((e) => e.name === "README.md"));
  check("サブディレクトリ", (await J("/tree?path=src")).json.entries.some((e) => e.name === "deep"));
  check("別ブランチのツリー", (await J("/tree?ref=feat&path=src")).json.entries.some((e) => e.name === "new.txt"));
  check("タグ指定", (await J("/tree?ref=v1")).status === 200);
  check("パス脱出は拒否", (await J("/tree?path=..%2F..")).status === 404 && (await J("/blob?path=..%2Fx")).status === 404);
  check("ref先頭ハイフンは拒否", (await J("/tree?ref=--output%3D%2Ftmp%2Fx")).status === 404);
  check("blob(text)", (await J("/blob?path=src/main.txt")).json.text.includes("needle-in-code"));
  check("blob(binary)", (await J("/blob?path=bin.dat")).json.binary === true);
  check("README取得", (await J("/readme")).json.name === "README.md");
  check("コミット一覧", (await J("/commits")).json[0].subject === "initial haystack");
  const cmp = await J("/compare?base=main&head=feat");
  check("比較: 1コミット先行", cmp.json.ahead === 1 && cmp.json.behind === 0 && cmp.json.commits[0].subject === "add new");
  const s = await api(B, "GET", "/search?q=needle-in-code");
  check("コード検索", s.json.some((h) => h.kind === "code" && h.path === "src/main.txt"));
  check("コミット検索", (await api(B, "GET", "/search?q=haystack")).json.some((h) => h.kind === "commit"));
  check("意図の検索", (await api(B, "GET", "/search?q=searchable-intent")).json.some((h) => h.kind === "intent"));
  check("検索語がオプション注入にならない", (await api(B, "GET", "/search?q=--help")).status === 200);

  const page = async (p, ck) => { const r = await fetch(B + p, { headers: ck ? { Cookie: ck } : {} }); return { status: r.status, text: await r.text() }; };
  const home1 = await page("/r/alice/site");
  check("コードページ", home1.status === 200 && home1.text.includes("README.md") && home1.text.includes("searchable-intent-phrase"));
  check("READMEのscriptは実行可能な形で出ない", !home1.text.includes("<script>alert(1)</script>"));
  check("javascript: リンクは出ない", !home1.text.includes('href="javascript:'));
  check("httpsリンクは出る", home1.text.includes('href="https://example.com"'));
  check("treeページ", (await page("/r/alice/site/tree?path=src")).text.includes("main.txt"));
  check("blobページ", (await page("/r/alice/site/blob?path=src/main.txt")).text.includes("needle-in-code"));
  check("commitsページは意図を優先表示", (await page("/r/alice/site/commits")).text.includes("searchable-intent-phrase"));
  check("branchesページ", (await page("/r/alice/site/branches")).text.includes("feat"));
  check("compareページ", (await page("/r/alice/site/compare?base=main&head=feat")).text.includes("add new"));
  const sha = (await J("/commits")).json[0].sha;
  const cp = await page(`/r/alice/site/c/${sha}`);
  check("コミット詳細に意図カード", cp.status === 200 && cp.text.includes("searchable-intent-phrase") && cp.text.includes("自己申告"));
  check("不正なsha", (await page("/r/alice/site/c/zzzz")).status === 404);
  check("検索ページ", (await page("/search?q=needle-in-code")).text.includes("src/main.txt"));
  check("存在しないリポジトリ", (await page("/r/alice/none")).status === 404);
  await api(B, "PATCH", "/repos/alice/site", { visibility: "private" }, { token: tok });
  check("非公開ページは匿名に404", (await page("/r/alice/site")).status === 404);
  check("非公開ページは本人に表示", (await page("/r/alice/site", cookie)).status === 200);
  check("非公開はAPI検索に出ない", !(await api(B, "GET", "/search?q=needle-in-code")).json.some((h) => h.repo === "alice/site"));
} catch (e) {
  console.log("ERROR", e); console.log(srv.log().slice(-1500)); process.exitCode = 1;
} finally { srv.stop(); }
if (!summary("stage2")) process.exitCode = 1;
