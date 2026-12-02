import { spawn, spawnSync } from "node:child_process";

const MAX = 256 * 1024 * 1024;

export function git(dir: string, args: string[], opts: { input?: string | Buffer; env?: Record<string, string> } = {}) {
  const r = spawnSync("git", ["-C", dir, ...args], {
    encoding: "utf8", maxBuffer: MAX, input: opts.input,
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "/tmp", GIT_TERMINAL_PROMPT: "0", ...opts.env } as unknown as NodeJS.ProcessEnv,
  });
  return { code: r.status ?? 1, out: r.stdout ?? "", err: r.stderr ?? "" };
}
export function gitBuf(dir: string, args: string[]) {
  const r = spawnSync("git", ["-C", dir, ...args], { maxBuffer: MAX, env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "/tmp" } as unknown as NodeJS.ProcessEnv });
  return { code: r.status ?? 1, out: r.stdout ?? Buffer.alloc(0) };
}
export function gitAsync(dir: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((res) => {
    const p = spawn("git", ["-C", dir, ...args], { env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "/tmp" } as unknown as NodeJS.ProcessEnv });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => res({ code: code ?? 1, out, err }));
    p.on("error", () => res({ code: 1, out, err }));
  });
}

/** 安全に git に渡せる ref 名か（先頭 - やパス脱出を拒否） */
export const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._\/@+-]{0,200}$/;
export function validRef(s: string): boolean {
  return REF_RE.test(s) && !s.includes("..") && !s.endsWith("/") && !s.endsWith(".lock") && !s.includes("//");
}
export const SHA_RE = /^[0-9a-f]{7,40}$/;
export const FULL_SHA_RE = /^[0-9a-f]{40}$/;
/** リポジトリ内のパス（.. や絶対パスを拒否） */
export function validPath(p: string): boolean {
  return !p.includes("\0") && !p.startsWith("/") && !p.split("/").some((s) => s === ".." || s === ".git");
}
