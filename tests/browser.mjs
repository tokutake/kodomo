// ブラウザ（Chromium）で画面を実際に操作する通しテスト。Playwright が無い環境では skip する。
// スクリーンショットを残すには KODOMO_SHOTS=<ディレクトリ> を付けて実行する。
import { createRequire } from "node:module";
import { check, fs, gitEnv, mkdtemp, path, remoteUrl, sh, startServer, summary } from "./lib.mjs";

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
  try { ({ chromium } = createRequire(path.join(process.env.NODE_PATH ?? "/opt/node-tools/node_modules", "x"))("playwright")); } catch {}
}
if (!chromium) { console.log("browser: skipped (playwright がありません), 0 passed, 0 failed"); process.exit(0); }

const SHOTS = process.env.KODOMO_SHOTS;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const srv = await startServer(18109);
const B = srv.base;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const errors = [];

/** 人ごとに別のブラウザ（Cookie を分ける）。5xx とページ内の JS エラーを集める */
async function person(name) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on("response", (r) => { if (r.status() >= 500) errors.push(`${name}: ${r.status()} ${r.url()}`); });
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(B + "/signup");
  await page.fill('input[name="name"]', name);
  await page.fill('input[name="password"]', `${name}-password-1`);
  await page.click('button:has-text("登録")');
  await page.waitForURL(B + "/");
  return { ctx, page };
}
const shot = async (page, n) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: true }); };
const text = (page, sel) => page.locator(sel).first().innerText();
/** フォームの送信ボタン（_back などの hidden を含む form の中の button） */
const submitIn = (page, action, label) => page.locator(`form[action$="${action}"] button`, { hasText: label }).first().click();

try {
  const alice = await person("alice"), bob = await person("bob");
  const A = alice.page, Bp = bob.page;
  check("登録するとログイン状態になる", (await A.locator("header").innerText()).includes("alice"));

  // ---- リポジトリ作成と共同編集者 ----
  await A.click('a:has-text("＋ 新規")');
  await A.fill('input[name="name"]', "app");
  await A.check('input[name="visibility"][value="public"]');
  await A.click('form[action="/api/repos"] button');
  await A.waitForURL(B + "/r/alice/app");
  check("新規作成でリポジトリ画面へ", (await A.locator("h1").innerText()).includes("app"));
  await A.click('nav.tabs a:has-text("設定")');
  await A.fill('form[action$="/collaborators"] input[name="user"]', "bob");
  await A.selectOption('form[action$="/collaborators"] select[name="role"]', "write");
  await submitIn(A, "/collaborators", "追加・更新");
  check("共同編集者を画面から追加", (await A.content()).includes("<td>bob</td><td>write</td>"));

  // ---- トークン（スコープ付き）を画面で発行し、git で使う ----
  const token = async (page, name, repos = "") => {
    await page.goto(B + "/settings");
    await page.fill('form[action="/api/tokens"] input[name="name"]', name);
    if (repos) await page.fill('form[action="/api/tokens"] input[name="repos"]', repos);
    await page.click('form[action="/api/tokens"] button');
    const t = /kdm_[A-Za-z0-9_-]+/.exec(await page.locator("body").innerText());
    return t?.[0];
  };
  const at = await token(A, "git"), bt = await token(Bp, "git-app", "alice/app");
  check("画面でトークン発行（1度だけ表示）", !!at && !!bt);
  await Bp.goto(B + "/settings");
  check("設定画面にトークンの対象が出る", (await Bp.locator("table").first().innerText()).includes("alice/app"));

  const home = mkdtemp(), env = gitEnv(home);
  const wa = path.join(home, "wa"), wb = path.join(home, "wb");
  const commit = (w, f, c, m) => { fs.writeFileSync(path.join(w, f), c); sh(w, ["add", "."], env); sh(w, ["commit", "-qm", m], env); };
  sh(home, ["clone", "-q", remoteUrl(B, { user: "alice", secret: at }, "alice", "app"), wa], env);
  commit(wa, "README.md", "# app\n\nサンプル\n", "init");
  commit(wa, "a.txt", "one\ntwo\nthree\n", "a"); sh(wa, ["branch", "-M", "main"], env);
  check("alice が main を push", sh(wa, ["push", "-q", "origin", "main"], env).code === 0);
  sh(home, ["clone", "-q", remoteUrl(B, { user: "bob", secret: bt }, "alice", "app"), wb], env);
  sh(wb, ["checkout", "-q", "-b", "fix"], env);
  commit(wb, "a.txt", "one\nTWO\nthree\n", "fix two"); commit(wb, "b.txt", "b\n", "add b");
  check("bob がスコープ付きトークンで push", sh(wb, ["push", "-q", "origin", "fix"], env).code === 0);

  await A.goto(B + "/r/alice/app");
  check("README が表示される", (await A.locator(".md").first().innerText()).includes("サンプル"));
  await shot(A, "01-repo");

  // ---- Issue（画面から作成） ----
  await Bp.goto(B + "/r/alice/app/issues");
  await Bp.click('a:has-text("新しい Issue")');
  await Bp.fill('input[name="title"]', "two が小文字");
  await Bp.fill('textarea[name="body"]', "@alice 見てください");
  await Bp.click('form[action$="/issues"] button');
  await Bp.waitForURL(/\/issues\/1$/);
  check("Issue 作成で #1 の画面へ", (await text(Bp, "h2")).includes("#1"));
  check("本文の @alice がリンク", (await Bp.locator('.md a[href="/u/alice"]').count()) === 1);

  // ---- PR（画面から作成） ----
  await Bp.goto(B + "/r/alice/app/pulls/new");
  await Bp.fill('input[name="head"]', "fix");
  await Bp.fill('textarea[name="intent"]', "two を大文字にする");
  await Bp.fill('textarea[name="body"]', "Fixes #1");
  await Bp.click('form[action$="/pulls"] button');
  await Bp.waitForURL(/\/pulls\/2$/);
  check("PR は #2（Issue と番号を共有）", (await text(Bp, "h2")).includes("#2"));
  await Bp.click('.md a:has-text("#1")');
  await Bp.waitForURL(/\/issues\/1$/);
  check("#1 のリンクで Issue へ移動", (await text(Bp, "h2")).includes("two が小文字"));
  check("Issue に関連 PR が出る", (await Bp.locator("body").innerText()).includes("関連する PR"));

  // ---- 行コメント（行番号をクリック → フォーム → 送信） ----
  await A.goto(B + "/r/alice/app/pulls/2");
  const row = A.locator("table.diff2 tr.add", { hasText: "TWO" });
  await row.locator("td.ln a").click();
  await A.waitForSelector("#lc-form textarea");
  check("行番号クリックで行のコメント欄が開く", (await A.locator("#lc-form").innerText()).includes("a.txt:2 にコメント"));
  await A.fill("#lc-form textarea", "ここは **大文字** で正しい?");
  await A.click('#lc-form button:has-text("行にコメント")');
  await A.waitForSelector(".lc");
  const lcRow = A.locator("table.diff2 tr.add", { hasText: "TWO" }).locator("xpath=following-sibling::tr[1]");
  check("コメントが該当行のすぐ下に出る", (await lcRow.innerText()).includes("大文字"));
  check("Markdown が効く", (await A.locator(".lc strong").first().innerText()) === "大文字");
  const diffRows = await A.locator("table.diff2 tr").evaluateAll((rs) => rs.map((r) => r.innerText.replace(/\s+/g, " ").trim()));
  check("差分に余計な行がない（末尾の空行・diff --git）", !diffRows.some((t) => /^\d+ \d+$/.test(t) || t.startsWith("diff --git")) && diffRows.includes("1 +b"), JSON.stringify(diffRows));
  await shot(A, "02-line-comment");

  // ---- 変更依頼 → 取り下げ ----
  await A.fill('form[action$="/reviews"] textarea[name="body"]', "直してください");
  await A.selectOption('form[action$="/reviews"] select[name="state"]', "changes_requested");
  await A.click('form[action$="/reviews"] button');
  check("変更依頼でマージ不可の理由が出る", (await A.locator(".card").first().innerText()).includes("変更依頼が残っています"));
  await A.click('form[action$="/reviews/dismiss"] button');
  check("取り下げで理由が消える", !(await A.locator(".card").first().innerText()).includes("変更依頼が残っています"));
  check("タイムラインに取り下げ", (await A.locator("body").innerText()).includes("レビューの取り下げ"));

  // ---- ラベルと担当者（サイドの欄） ----
  await A.selectOption('.side form[action$="/labels"] select[name="label"]', "enhancement");
  await A.click('.side form[action$="/labels"] button');
  await A.fill('.side form[action$="/assignees"] input[name="user"]', "bob");
  await A.click('.side form[action$="/assignees"] button');
  const side = await A.locator(".side").innerText();
  check("ラベルと担当者が付く", side.includes("enhancement") && side.includes("bob"));
  await A.click('.side a.label:has-text("enhancement")');
  await A.waitForURL(/pulls\?label=enhancement/);
  check("ラベルのクリックで絞り込み一覧", (await A.locator("table").innerText()).includes("two を大文字にする") && (await A.locator("body").innerText()).includes("絞り込み"));
  await A.goto(B + "/r/alice/app/labels");
  await A.fill('form[action$="/labels"] input[name="name"]', "ui");
  await A.fill('form[action$="/labels"] input[name="color"]', "1f6feb");
  await A.click('form[action$="/labels"] button:has-text("作成")');
  check("ラベル画面で作成", (await A.locator("table").innerText()).includes("ui"));
  const bg = await A.locator("span.label", { hasText: /^ui$/ }).evaluate((e) => getComputedStyle(e).backgroundColor);
  check("ラベルに色が付く", bg === "rgb(31, 111, 235)", bg);

  // ---- 承認してリベースでマージ ----
  await A.goto(B + "/r/alice/app/pulls/2");
  await A.selectOption('form[action$="/reviews"] select[name="state"]', "approved");
  await A.click('form[action$="/reviews"] button');
  check("承認でマージ可能", (await A.locator(".card").first().innerText()).includes("マージ可能"));
  await A.selectOption('form[action$="/merge"] select[name="method"]', "rebase");
  await A.click('form[action$="/merge"] button');
  await A.waitForSelector("h2 .badge.merged");
  check("リベースでマージ済み", (await A.locator("body").innerText()).includes("リベースしました"));
  await A.goto(B + "/r/alice/app/issues/1");
  check("Fixes #1 で Issue がクローズ", (await text(A, "h2")).includes("closed") && (await A.locator("body").innerText()).includes("PR #2 のマージによりクローズ"));
  await shot(A, "03-issue-closed");

  // ---- スター ----
  await Bp.goto(B + "/r/alice/app");
  await Bp.click('h1 button:has-text("スター")');
  check("スターでボタンと数が変わる", (await Bp.locator("h1 .star").innerText()).includes("★ スター済み") && (await Bp.locator("h1 .star a").innerText()) === "1");
  await Bp.click('h1 .star a');
  check("スターした人の一覧", (await Bp.locator("main ul").innerText()).includes("bob"));
  await Bp.goto(B + "/u/bob");
  check("プロフィールにスターしたリポジトリ", (await Bp.locator("body").innerText()).includes("alice/app"));

  // ---- リリースとアーカイブ ----
  await A.goto(B + "/r/alice/app");
  await A.click('nav.tabs a:has-text("リリース")');
  await A.fill('input[name="tag"]', "v1.0.0");
  await A.fill('input[name="title"]', "最初のリリース");
  await A.fill('textarea[name="body"]', "- #1 を修正");
  await A.click('form[action$="/releases"] button:has-text("公開")');
  check("リリースが一覧に出る", (await A.locator(".card").first().innerText()).includes("最初のリリース"));
  check("最新のバッジ", (await A.locator(".card .badge.ok").count()) === 1);
  const [dl] = await Promise.all([A.waitForEvent("download"), A.click('a:has-text("tar.gz")')]);
  const file = await dl.path();
  const head = fs.readFileSync(file).subarray(0, 2);
  check("アーカイブをダウンロード", dl.suggestedFilename() === "app-v1.0.0.tar.gz" && head[0] === 0x1f && head[1] === 0x8b);
  await shot(A, "04-releases");
  await Bp.goto(B + "/notifications");
  check("スターした bob にリリースの通知", (await Bp.locator("body").innerText()).includes("リリース"));

  // ---- エラー表示（フォームの失敗は元の画面にメッセージ） ----
  await A.goto(B + "/r/alice/app/labels");
  await A.fill('form[action$="/labels"] input[name="name"]', "bad");
  await A.fill('form[action$="/labels"] input[name="color"]', "red");
  await A.click('form[action$="/labels"] button:has-text("作成")');
  check("不正な入力はフラッシュで表示", (await A.locator(".flash").innerText()).includes("16進数"));

  // ---- スマホ幅で横にはみ出さない ----
  const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, storageState: await alice.ctx.storageState() });
  const P = await phone.newPage();
  const wide = [];
  for (const u of ["/r/alice/app", "/r/alice/app/pulls/2", "/r/alice/app/issues/1", "/r/alice/app/releases"]) {
    await P.goto(B + u);
    const [sw, iw] = await P.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    if (sw > iw + 1) {
      const who = await P.evaluate((w) => [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > w + 1)
        .slice(-3).map((e) => `${e.tagName.toLowerCase()}${e.className ? "." + e.className : ""}`).join(" "), iw);
      wide.push(`${u} ${sw}>${iw} (${who})`);
    }
  }
  await P.goto(B + "/r/alice/app/pulls/2"); await shot(P, "05-phone-pr");
  check("スマホ幅で横スクロールが出ない", wide.length === 0, wide.join(", "));
  await phone.close();

  check("5xx・JS エラーなし", errors.length === 0, errors.join("\n"));
} catch (e) {
  console.log("ERROR", e);
  check("例外なし", false);
} finally {
  await browser.close();
  srv.stop();
}
process.exit(summary("browser") ? 0 : 1);
