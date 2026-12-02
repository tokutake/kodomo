#!/usr/bin/env python3
"""kodomo-web: 試作のホスティングとビューア。

- 保存: POST /api/repos でベアリポジトリを作る（name.git）
- 送受信: /git/<name>.git を git http-backend 経由で提供（clone / push）
- 閲覧: 意図と検証結果を差分より先に見せる

標準ライブラリのみ。認証はまだなく、127.0.0.1 にのみ bind する。

環境変数:
  KODOMO_REPOS  リポジトリを置いたディレクトリ（既定: ~/kodomo-repos）
  PORT          待ち受けポート（既定: 8000、127.0.0.1 にのみ bind）
"""
import html
import json
import os
import re
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

REPOS_DIR = os.environ.get("KODOMO_REPOS", os.path.expanduser("~/kodomo-repos"))
NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
SHA_RE = re.compile(r"^[0-9a-f]{7,40}$")
MAX_DIFF_BYTES = 200_000

CSS = """
body{font-family:system-ui,sans-serif;margin:0;color:#1f2328;background:#fff}
header{background:#24292f;padding:12px 24px}
header a{color:#fff;font-weight:700;text-decoration:none}
main{max-width:1000px;margin:24px auto;padding:0 24px}
table{border-collapse:collapse;width:100%}
td,th{border-bottom:1px solid #d0d7de;padding:8px;text-align:left;vertical-align:top}
a{color:#0969da;text-decoration:none}
.card{border:1px solid #d0d7de;border-radius:8px;padding:16px;margin-bottom:20px;background:#f6f8fa}
.intent{font-size:1.2em;font-weight:600}
.muted{color:#656d76}
.badge{padding:2px 8px;border-radius:12px;font-size:.85em;color:#fff}
.ok{background:#1a7f37}.fail{background:#cf222e}.-{background:#8c959f}
pre{background:#f6f8fa;padding:12px;overflow:auto;border-radius:6px;font-size:.85em}
code{font-family:ui-monospace,monospace}
"""


def esc(s):
    return html.escape(str(s), quote=True)


def git(repo, *args):
    r = subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True)
    return r.returncode, r.stdout


def repo_path(name):
    if not NAME_RE.match(name):
        return None
    for candidate in (name + ".git", name):
        p = os.path.join(REPOS_DIR, candidate)
        if os.path.isdir(os.path.join(p, ".git")) or os.path.isfile(os.path.join(p, "HEAD")):
            return p
    return None


def create_repo(name):
    name = name.removesuffix(".git")
    if not NAME_RE.match(name):
        return 400, "名前が不正です（英数字で始まり、英数字 . _ - のみ）"
    target = os.path.join(REPOS_DIR, name + ".git")
    if os.path.exists(target):
        return 409, "同じ名前のリポジトリがあります"
    os.makedirs(REPOS_DIR, exist_ok=True)
    r = subprocess.run(
        ["git", "init", "--bare", "-q", "-b", "main", target], capture_output=True, text=True
    )
    if r.returncode != 0:
        return 500, r.stderr.strip()
    # 認証なしのプッシュを受け付ける（試作のため。127.0.0.1 にのみ bind している前提）
    subprocess.run(["git", "-C", target, "config", "http.receivepack", "true"], check=True)
    return 201, name


def read_body(handler):
    if handler.headers.get("Transfer-Encoding", "").lower() == "chunked":
        data = b""
        while True:
            size = int(handler.rfile.readline().strip(), 16)
            if size == 0:
                handler.rfile.readline()
                break
            data += handler.rfile.read(size)
            handler.rfile.readline()
        return data
    n = int(handler.headers.get("Content-Length") or 0)
    return handler.rfile.read(n) if n else b""


def serve_git(handler, method, subpath, query, body):
    env = {
        "GIT_PROJECT_ROOT": REPOS_DIR,
        "GIT_HTTP_EXPORT_ALL": "1",
        "GIT_HTTP_RECEIVE_PACK": "1",
        "PATH_INFO": "/" + subpath,
        "REQUEST_METHOD": method,
        "QUERY_STRING": query,
        "CONTENT_TYPE": handler.headers.get("Content-Type", ""),
        "CONTENT_LENGTH": str(len(body)),
        "REMOTE_ADDR": "127.0.0.1",
        "PATH": os.environ.get("PATH", ""),
    }
    if handler.headers.get("Content-Encoding"):
        env["HTTP_CONTENT_ENCODING"] = handler.headers["Content-Encoding"]
    if handler.headers.get("Git-Protocol"):
        env["GIT_PROTOCOL"] = handler.headers["Git-Protocol"]
    # 作業ディレクトリを置き場に固定する。別のリポジトリの中で起動されても、そちらを拾わないため
    r = subprocess.run(
        ["git", "http-backend"], input=body, capture_output=True, env=env, cwd=REPOS_DIR
    )
    head, _, payload = r.stdout.partition(b"\r\n\r\n")
    if not _:
        head, _, payload = r.stdout.partition(b"\n\n")
    status = 200
    headers = []
    for line in head.decode(errors="ignore").splitlines():
        if ":" not in line:
            continue
        k, v = line.split(":", 1)
        if k.lower() == "status":
            status = int(v.strip().split()[0])
        else:
            headers.append((k.strip(), v.strip()))
    handler.send_response(status)
    for k, v in headers:
        handler.send_header(k, v)
    handler.send_header("Content-Length", str(len(payload)))
    handler.end_headers()
    if method != "HEAD":
        handler.wfile.write(payload)


def read_note(repo, sha):
    code, out = git(repo, "notes", "--ref=kodomo", "show", sha)
    if code != 0:
        return None
    try:
        return json.loads(out)
    except json.JSONDecodeError:
        return None


def status_of(note):
    checks = note.get("checks", [])
    if not checks:
        return "-"
    return "ok" if all(c["exit"] == 0 for c in checks) else "fail"


def layout(title, body):
    return (
        '<!doctype html><html lang="ja"><meta charset="utf-8">'
        f"<title>{esc(title)}</title><style>{CSS}</style>"
        '<header><a href="/">kodomo</a></header>'
        f"<main>{body}</main></html>"
    )


def page_index():
    if not os.path.isdir(REPOS_DIR):
        return 200, layout("kodomo", f"<p>リポジトリ置き場が見つかりません: {esc(REPOS_DIR)}</p>")
    bases = {e[:-4] if e.endswith(".git") else e for e in os.listdir(REPOS_DIR)}
    names = sorted(n for n in bases if repo_path(n))
    items = "".join(f'<li><a href="/r/{esc(n)}">{esc(n)}</a></li>' for n in names) or "<li>リポジトリがありません</li>"
    return 200, layout("kodomo", f"<h1>リポジトリ</h1><ul>{items}</ul>")


def page_repo(name, path):
    _, branches = git(path, "branch", "--format=%(refname:short)")
    branch_list = " ".join(f"<code>{esc(b)}</code>" for b in branches.split()) or "<span class=muted>なし</span>"
    code, log = git(path, "log", "-n", "50", "--format=%H%x09%h%x09%s%x09%an")
    rows = []
    for line in (log.splitlines() if code == 0 else []):
        full, short, subject, author = line.split("\t", 3)
        note = read_note(path, full)
        if note:
            intent = f'<span class="intent">{esc(note.get("intent", ""))}</span>'
            st = status_of(note)
        else:
            intent = f'<span class="muted">{esc(subject)}</span>'
            st = "-"
        rows.append(
            f'<tr><td><a href="/r/{esc(name)}/c/{full}"><code>{short}</code></a></td>'
            f'<td>{intent}</td><td><span class="badge {st}">{st}</span></td>'
            f"<td>{esc(author)}</td></tr>"
        )
    table = (
        "<table><tr><th>コミット</th><th>意図（無ければ件名）</th><th>検証</th><th>作者</th></tr>"
        + "".join(rows)
        + "</table>"
        if rows
        else "<p class=muted>コミットがありません</p>"
    )
    body = f"<h1>{esc(name)}</h1><p>ブランチ: {branch_list}</p>{table}"
    return 200, layout(name, body)


def page_commit(name, path, sha):
    code, full = git(path, "rev-parse", "--verify", "--quiet", f"{sha}^{{commit}}")
    if code != 0:
        return 404, layout("404", "<p>コミットが見つかりません</p>")
    full = full.strip()
    note = read_note(path, full)
    if note:
        checks = "".join(
            f"<li><span class='badge {'ok' if c['exit'] == 0 else 'fail'}'>exit {c['exit']}</span> "
            f"<code>{esc(c['command'])}</code>"
            + (f"<pre>{esc(c.get('tail', ''))}</pre>" if c.get("tail") else "")
            + "</li>"
            for c in note.get("checks", [])
        ) or "<li class=muted>検証は記録されていません</li>"
        card = (
            '<div class="card">'
            f'<div class="intent">{esc(note.get("intent", ""))}</div>'
            f'<p class=muted>記録日時: {esc(note.get("recorded_at", "-"))}</p>'
            f"<ul>{checks}</ul></div>"
        )
    else:
        card = (
            '<div class="card"><p class=muted>意図の記録はありません。'
            f"<code>bin/kodomo record {full[:7]} --intent \"...\"</code> で追加できます。</p></div>"
        )
    _, meta = git(path, "show", "-s", "--no-color", "--format=%s%n%an <%ae>%n%ad", full)
    subject, author, date = (meta.splitlines() + ["", "", ""])[:3]
    _, diff = git(path, "show", "--no-color", "--format=", "--patch", full)
    if len(diff.encode()) > MAX_DIFF_BYTES:
        diff = diff.encode()[:MAX_DIFF_BYTES].decode(errors="ignore") + "\n... (省略)"
    body = (
        f"<h1>{esc(subject)}</h1>"
        f"<p class=muted><code>{full[:10]}</code> · {esc(author)} · {esc(date)}</p>"
        f"{card}<h2>差分</h2><pre>{esc(diff)}</pre>"
    )
    return 200, layout(subject, body)


def route(parts):
    if not parts:
        return page_index()
    if parts[0] != "r" or len(parts) < 2:
        return 404, layout("404", "<p>見つかりません</p>")
    path = repo_path(parts[1])
    if path is None:
        return 404, layout("404", "<p>リポジトリが見つかりません</p>")
    if len(parts) == 2:
        return page_repo(parts[1], path)
    if len(parts) == 4 and parts[2] == "c" and SHA_RE.match(parts[3]):
        return page_commit(parts[1], path, parts[3])
    return 404, layout("404", "<p>見つかりません</p>")


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_HEAD(self):
        self._dispatch("HEAD")

    def _send(self, status, text, content_type):
        data = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _dispatch(self, method):
        raw_path, _, query = self.path.partition("?")
        parts = [unquote(p) for p in raw_path.split("/") if p]
        try:
            body = read_body(self)
            # Git の送受信（clone / fetch / push）
            if parts[:1] == ["git"] and len(parts) >= 2 and repo_path(parts[1].removesuffix(".git")):
                serve_git(self, method, "/".join(parts[1:]), query, body)
                return
            # リポジトリの作成
            if method == "POST" and parts == ["api", "repos"]:
                try:
                    name = str(json.loads(body or b"{}").get("name", ""))
                except json.JSONDecodeError:
                    self._send(400, "JSON が不正です", "text/plain; charset=utf-8")
                    return
                status, msg = create_repo(name)
                self._send(status, msg, "text/plain; charset=utf-8")
                return
            if method == "POST":
                self._send(405, "許可されていない操作です", "text/plain; charset=utf-8")
                return
            status, page_body = route(parts)
        except Exception as e:  # 試作のため、例外は画面に出す
            status, page_body = 500, layout("error", f"<p>{esc(e)}</p>")
        self._send(status, page_body, "text/html; charset=utf-8")

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.command, self.path))


def main():
    port = int(os.environ.get("PORT", "8000"))
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"kodomo-web: http://127.0.0.1:{port}  (repos: {REPOS_DIR})")
    server.serve_forever()


if __name__ == "__main__":
    main()
