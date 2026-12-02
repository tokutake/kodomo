#!/usr/bin/env node
// sshd_config: AuthorizedKeysCommand /path/bin/kodomo-authorized-keys.mjs /etc/kodomo/shell.json
//              AuthorizedKeysCommandUser <kodomo を動かすユーザー>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cfgPath = process.argv[2] || "/etc/kodomo/shell.json";
const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
const shell = path.join(path.dirname(fileURLToPath(import.meta.url)), "kodomo-shell.mjs");
const u = new URL(cfg.url + "/api/internal/authorized_keys");
u.searchParams.set("shell", shell);
u.searchParams.set("config", cfgPath);
const r = await fetch(u, { headers: { "x-kodomo-internal": cfg.secret } });
if (!r.ok) process.exit(1);
process.stdout.write(await r.text());
