#!/usr/bin/env node
// options-link: ONE command to (re)make the public TUNNEL link for an options page (skill `options-page`). No deps, Windows.
// FALLBACK ONLY (Zac 2026-12-29): the default for every preview is a lasting claude.ai artifact (`preview-link.mjs artifact`, skill options-page
// "Preview links: artifact first"). Use this when the page must run against a LIVE dev server. It prints a link only after the public url
// loaded from a fresh client (DNS via Cloudflare DoH, HTTP 200, the expiry stamp); otherwise it stops the tunnel and exits 1.
//   node options-link.mjs remake --dir <worktree> --page <file.html> --port N [--ttl 180] [--cmd "npm run dev -- --host 127.0.0.1 --port {port} --strictPort"] [--no-stamp] [--force] [--receipt <file> | --unchecked "<reason>"]
//        Gate (2026-12-29): refuses (exit 4) without a passing preview-check receipt for the worktree head (scripts/preview-check.mjs); --unchecked is a logged bypass.
//        1 read the clock; 2 stop any old tunnel on that port; 3 `devserver ensure` with __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=.trycloudflare.com
//        (lease = ttl + 30 min); 4 host-check the page with a tunnel Host header (restarts the dev server once if Vite answers 403);
//        5 start the tunnel (preview-link.mjs); 6 stamp `expiresAt` into the page (ISO with the machine's local offset; the page's banner reads it);
//        7 probe the PUBLIC url (retries; DNS takes ~10 s) and check the served page carries the stamp.
//        8 phone gate (F2, 2026-12-31): the public url needs a passing, looked phone-size/phone-browser receipt (phone-preview-gate.mjs capture --url <url>),
//        or --phone-receipt <file> / --phone-row <id> / --capture / a logged --no-phone "<20+ chars>"; PHONE_PREVIEW_GATE=off|warn is the kill switch.
//        Without it: prints `NOT SENDABLE YET (phone gate pending): <url>` and exits 6 with the tunnel left up so the page can be captured.
//        Prints ONE line on stdout:  <url>/<page>  (works until <clock time>, <ttl> min)      progress goes to stderr.
//   (--force passes through to devserver ensure when free RAM is low)
//   node options-link.mjs stop --port N [--keep-server]    stop the tunnel (and the dev server unless --keep-server)
//   node options-link.mjs status                           live tunnels + dev servers
// The link needs NO #hash: the page opens on the recommended pick (standard 2026-12-09). The tunnel is PUBLIC while it runs; stop after the pick.
// The preview-only page lives on the lab layer: stamping edits that one line in the worktree file (never commit it into a clean build).
// Mazer tunnel traps (see skill options-page): the DEV-only install-gate exception must be on the lab layer; shell cwd drifts: pass absolute --dir.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { previewGate, phoneGateStep } from "./preview-link.mjs";
import { checkLink } from "./lib/link-check.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const NODE = process.execPath;
const ALLOWED_HOSTS = ".trycloudflare.com";
export const DEFAULT_TTL = 180;
export const DEFAULT_CMD = "npm run dev -- --host 127.0.0.1 --port {port} --strictPort";

const log = (m) => console.error(`options-link: ${m}`);
const arg = (argv, k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** ISO-8601 with the machine's local offset, e.g. 2026-12-09T04:00:00-05:00 (the page parses it with new Date()). */
export function localIso(d) {
  const p = (n, w = 2) => String(Math.abs(n)).padStart(w, "0");
  const off = -d.getTimezoneOffset(); const sign = off >= 0 ? "+" : "-";
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sign}${p(Math.trunc(off / 60))}:${p(off % 60)}`;
}
export const clockLabel = (d) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZoneName: "short" });

const EXPIRES_RE = /(expiresAt\s*:\s*)(null|'[^']*'|"[^"]*")/;
/** Replace the first `expiresAt: <null|'..'|"..">` in the page; null when the page has none. */
export function stampExpiresAt(html, iso) { return EXPIRES_RE.test(html) ? html.replace(EXPIRES_RE, `$1'${iso}'`) : null; }
export const urlPath = (page) => String(page).replace(/\\/g, "/").replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/");

function run(script, args, { env, timeout = 60000 } = {}) {
  try { return { ok: true, out: execFileSync(NODE, [join(HERE, script), ...args], { encoding: "utf8", env: env || process.env, timeout, stdio: ["ignore", "pipe", "pipe"] }) }; }
  catch (e) { return { ok: false, out: `${e.stdout || ""}${e.stderr || ""}`.trim() || String(e.message) }; }
}

/** GET with an optional Host header (fetch cannot override Host). Resolves {status, body}. */
function get(port, path, host) {
  return new Promise((res) => {
    const req = http.request({ host: "127.0.0.1", port, path, method: "GET", headers: host ? { host } : {}, timeout: 8000 }, (r) => {
      let b = ""; r.setEncoding("utf8"); r.on("data", (c) => { if (b.length < 4e6) b += c; }); r.on("end", () => res({ status: r.statusCode, body: b }));
    });
    req.on("error", (e) => res({ status: 0, body: String(e.message) })); req.on("timeout", () => { req.destroy(); res({ status: 0, body: "timeout" }); }); req.end();
  });
}

async function remake(argv) {
  const dir = arg(argv, "--dir"), page = arg(argv, "--page"), port = Number(arg(argv, "--port"));
  const ttl = Number(arg(argv, "--ttl", DEFAULT_TTL)); const cmd = arg(argv, "--cmd", DEFAULT_CMD); const noStamp = argv.includes("--no-stamp");
  if (!dir || !page || !(port > 0) || !(ttl > 0)) { console.error("usage: options-link.mjs remake --dir <worktree> --page <file.html> --port N [--ttl 180] [--cmd \"...\"] [--no-stamp]"); return 2; }
  const root = resolve(dir); const file = resolve(root, page); const rel = urlPath(page);
  if (!existsSync(join(root, "package.json"))) { log(`no package.json in ${root} (pass the worktree root as --dir)`); return 2; }
  if (!existsSync(file)) { log(`page not found: ${file}`); return 2; }
  if (!noStamp && stampExpiresAt(readFileSync(file, "utf8"), "x") === null) { log(`${page} has no \`expiresAt:\` in its CONFIG (use the options-page shell, or --no-stamp)`); return 2; }

  // preview gate (Zac 2026-12-29): the page is judged by Zac through this link, so the receipt must exist BEFORE the server and tunnel start
  const pg = previewGate(argv.includes("--worktree") ? argv : [...argv, "--worktree", root]);
  if (!pg.ok) { log(`REFUSED: ${pg.why}
    run node ~/.claude/scripts/preview-check.mjs run --spec <brief> --must <verdicts.md> --evidence <captures> --worktree ${root} [--repo mazer] [--variant <mode>] first (skill variant-reuse), or pass --unchecked "<reason, 20+ chars>" (logged)`); return 4; }

  const now = new Date(); log(`1/7 clock ${localIso(now)} (${clockLabel(now)})`);
  log(`2/7 stop old tunnel on :${port}`); run("preview-link.mjs", ["tunnel", "stop", "--port", String(port)]);

  const env = { ...process.env, __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: ALLOWED_HOSTS };
  const ensure = () => run("devserver.mjs", ["ensure", "--dir", root, "--port", String(port), "--cmd", cmd, "--ttl", String(ttl + 30), ...(argv.includes("--force") ? ["--force"] : [])], { env, timeout: 190000 });
  log(`3/7 dev server on 127.0.0.1:${port} (lease ${ttl + 30} min)`);
  let r = ensure(); if (!r.ok) { log(`devserver ensure failed: ${r.out}`); return 1; }
  log(`    ${r.out.trim().split(/\r?\n/).pop()}`);

  log("4/7 host check (Vite 403s unknown tunnel hosts)");
  let hc = await get(port, "/" + rel, "options-link-check.trycloudflare.com");
  if (hc.status === 403 || hc.status === 0) {
    log(`    got ${hc.status}: restarting the dev server with the allowed-hosts env once`);
    run("devserver.mjs", ["stop", String(port)]); await sleep(1500);
    r = ensure(); if (!r.ok) { log(`devserver ensure failed: ${r.out}`); return 1; }
    hc = await get(port, "/" + rel, "options-link-check.trycloudflare.com");
  }
  if (hc.status !== 200) { log(`host check failed: HTTP ${hc.status} for /${rel} with a tunnel Host header (${hc.body.slice(0, 160).replace(/\s+/g, " ")})`); return 1; }

  log(`5/7 tunnel (ttl ${ttl} min)`);
  const t = run("preview-link.mjs", ["tunnel", "start", "--port", String(port), "--ttl", String(ttl), "--host", "127.0.0.1", "--worktree", root, ...(arg(argv, "--receipt") ? ["--receipt", arg(argv, "--receipt")] : []), ...(argv.includes("--unchecked") ? ["--unchecked", arg(argv, "--unchecked", "")] : []), "--path", "/" + rel], { timeout: 200000 }); // tunnel start itself now runs the public load check (<= ~90 s) and kills the tunnel (exit 5) when the name never resolves
  const url = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(t.out || "")?.[0];
  if (!t.ok || !url) { log(`tunnel did not start: ${t.out}`); return 1; }
  const stopTunnel = () => run("preview-link.mjs", ["tunnel", "stop", "--port", String(port)]);

  // expire 1 minute BEFORE the tunnel does: the banner must never promise more than the tunnel gives
  const end = new Date(Date.now() + ttl * 60000 - 60000); const iso = localIso(end);
  if (!noStamp) { writeFileSync(file, stampExpiresAt(readFileSync(file, "utf8"), iso)); log(`6/7 stamped expiresAt ${iso} into ${page}`); }
  else log("6/7 stamp skipped (--no-stamp)");

  log("7/7 probe the public url from a fresh client (DNS via Cloudflare DoH 1.1.1.1; 200 + the stamp)");
  const pr = await checkLink(`${url}/${rel}`, { marker: noStamp ? null : iso, attempts: 30, backoffMs: 3000, maxBackoffMs: 5000, deadlineMs: 90000, kind: "options-link", extra: { phone: "pending" }, onTry: (i, why) => { if (i % 3 === 1) log(`    try ${i}: ${why}`); } });
  if (!pr.ok) { stopTunnel(); log(`public probe failed (${pr.why}); tunnel stopped, dev server left running (devserver.mjs stop ${port}). Publish a lasting artifact instead (skill options-page "Preview links: artifact first").`); return 1; }

  // phone gate (F2, 2026-12-31): an options link is judged on Zac's phone, so it is not sendable before it loaded at phone size in a phone browser
  const ph = optionsPhoneGate(argv, { url: `${url}/${rel}` });
  if (ph.ret) {
    console.log(`NOT SENDABLE YET (phone gate pending): ${url}/${rel}`);
    log(`8/8 phone gate: the tunnel is up and stays up (ttl ${ttl} min) so the page can be captured. node ~/.claude/scripts/phone-preview-gate.mjs capture --url ${url}/${rel} (or re-run with --capture), Read every PNG, \`looked\`, then send the link. Bypass: --no-phone "<reason, 20+ chars>" (logged).`);
    return 6;
  }
  console.log(`${url}/${rel}  (works until ${clockLabel(end)}, ${ttl} min; PUBLIC; stop: node options-link.mjs stop --port ${port})${ph.say ? `\nSAY WITH THE LINK: ${ph.say}` : ""}`);
  return 0;
}

/**
 * The phone step of `remake` (same rule as `preview-link.mjs check`): a passing, looked phone-size/phone-browser receipt for the public url, or a
 * logged --no-phone bypass, or the PHONE_PREVIEW_GATE=off|warn kill switch. Flags: --phone-receipt, --phone-row, --no-phone, --capture. Returns { ret, note, say }.
 */
export function optionsPhoneGate(argv, { url }, deps = {}) { return phoneGateStep(argv, { url, marker: null }, deps); }

function stop(argv) {
  const port = Number(arg(argv, "--port")); if (!(port > 0)) { console.error("usage: options-link.mjs stop --port N [--keep-server]"); return 2; }
  console.log(run("preview-link.mjs", ["tunnel", "stop", "--port", String(port)]).out.trim() || "no tunnel on that port");
  if (!argv.includes("--keep-server")) console.log(run("devserver.mjs", ["stop", String(port)]).out.trim());
  return 0;
}

function status() {
  console.log(run("preview-link.mjs", ["tunnel", "list"]).out.trim());
  console.log(run("devserver.mjs", ["list"]).out.trim());
  return 0;
}

async function main(argv) {
  const c = argv[0];
  if (c === "remake") return remake(argv);
  if (c === "stop") return stop(argv);
  if (c === "status") return status();
  console.error("usage: options-link.mjs remake --dir <worktree> --page <file.html> --port N [--ttl 180] | stop --port N [--keep-server] | status"); return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()) process.exit(await main(process.argv.slice(2)));
