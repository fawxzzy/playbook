#!/usr/bin/env node
// preview-link: how a build gets in front of Zac. ORDER (Zac 2026-12-29: "a lasting claude.ai page is the default for every preview"):
//   1. ARTIFACT (default): a private, lasting claude.ai page. The agent publishes it with the Artifact tool; this script supplies the
//        gate, the ONE scripted flow and the proof (Zac 2026-12-29: the 72628b76 preview was hand-built, skipped two patches and was called
//        ready after a marker readback alone, which only proves the shim page):
//          node preview-link.mjs artifact --worktree <path> [--marker <m>] [--receipt f | --unchecked "<reason>"]   (marker + scripted flow + recipe)
//          node preview-link.mjs chrome-attest --marker <m> --url <artifact url> --selector-shown yes --daily-no-coins yes --back-x-square yes
//               --observed "<what real Chrome showed on the PUBLISHED page>" --shot <png> [--shot <png>]   (after a real-Chrome look)
//               (a build made with `--scenario <other>` has the "boot" check set: its flag is --shows-intended-screen yes instead of the three Daily ones)
//          node preview-link.mjs check <url> --marker <m> --readback <file>      (an APP preview also needs the verify receipt + the attestation)
//          node preview-link.mjs check <url> --marker <m> --readback <file> --static "<reason, 20+ chars>"   (a stills/options page, no app inside)
//   2. TUNNEL (fallback, only when the thing must be LIVE: a dev server with real interaction): a public https://*.trycloudflare.com URL.
//        node preview-link.mjs tunnel start --port 3217 --worktree <path> [--ttl 60] [--host 127.0.0.1] [--path /] [--cmd "..."]
//        It prints the URL ONLY after the same load check passes (DoH-resolved, HTTP 200, page marker) and kills the tunnel with exit 5
//        when the name does not resolve within ~90 s. Names have never-resolved twice (NXDOMAIN 5+ min): an unchecked tunnel URL is a bug.
//        node preview-link.mjs tunnel list | tunnel stop [--port N | --all]
//   3. NEVER a LAN link as a deliverable:  node preview-link.mjs lan --port N --i-know-its-lan-only   (dev testing on your own Wi-Fi; refuses without the flag)
// `check <url>`: fresh client, DNS through Cloudflare DoH (1.1.1.1), HTTP 200 + marker, retries with backoff; exit 0 ok, 5 failed. Receipts:
//   ~/.claude/state/link-checks.jsonl (the Stop hook blocks a reply that carries a tunnel/LAN link with no passing receipt).
// Why not a Vercel preview: previewDeploymentsDisabled is ON for the team (100 deploys/24h cap, see vercel-pacer); a tunnel costs no slot.
// Safety: a quick tunnel is PUBLIC to anyone holding the URL while it runs. Only expose servers that hold no secrets and no real session
// (Mazer ?previewLevel=N is fine; Fitness cannot sign in locally anyway). Default ttl is 60 min; always stop when done.
// State: ~/.claude/state/preview-tunnels.json. cloudflared must be on PATH (installed: Program Files (x86)\cloudflared).
// Exit codes: 1 usage / nothing listening, 2 no tunnel URL, 4 REFUSED (gate, LAN without the flag, or an app preview without its verify
// receipt / real-Chrome attestation), 5 link check failed. Test: scripts/tests/preview-link-artifact-receipts.test.mjs.
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, openSync, readSync, closeSync, statSync } from "node:fs";
import http from "node:http";
import { networkInterfaces, homedir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { checkLink, titleOf, sleep } from "./lib/link-check.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PC = createRequire(import.meta.url)(join(HERE, "lib", "preview-check-lib.cjs"));
const PP = createRequire(import.meta.url)(join(HERE, "lib", "phone-preview-lib.cjs")); // phone-size + phone-browser receipts (Zac 2026-12-30)
export const RECIPE_FILE = join(homedir(), ".claude", "skills", "options-page", "preview-artifact-recipe.md");
export const ALLOWED_HOSTS = ".trycloudflare.com";
export const DEFAULT_DEV_CMD = "npm run dev -- --host 127.0.0.1 --port {port} --strictPort";
export const DEADLINE_MS = 90000; // a tunnel name that has not resolved by now will not (seen twice: NXDOMAIN 5+ min)

const STATE = () => join(process.env.PREVIEW_LINK_HOME || homedir(), ".claude", "state", "preview-tunnels.json");

export function parseTunnelUrl(text) { const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(String(text)); return m ? m[0] : null; }

export function lanUrls(ifaces, port) {
  const out = [];
  for (const [name, list] of Object.entries(ifaces || {})) for (const i of list || []) {
    if (i.family === "IPv4" && !i.internal && !/^169\.254\./.test(i.address) && !/vethernet|virtualbox|vmware|wsl|docker|loopback/i.test(name)) out.push({ iface: name, url: `http://${i.address}:${port}/` });
  }
  return out;
}

export function pruneState(list, alive, now = Date.now()) { return list.filter((t) => alive(t.pid) && (!t.expiresAt || t.expiresAt > now)); }

const loadState = () => { try { return JSON.parse(readFileSync(STATE(), "utf8")); } catch { return []; } };
const saveState = (l) => { mkdirSync(dirname(STATE()), { recursive: true }); writeFileSync(STATE(), JSON.stringify(l, null, 1)); };
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const kill = (pid) => { try { execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", timeout: 15000 }); } catch { /* gone */ } };
const arg = (argv, k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };

/**
 * Preview gate (Zac 2026-12-29, Mazer Daily incident): no link to a preview leaves this script unless a fresh passing
 * preview-check receipt exists for the previewed worktree head (scripts/preview-check.mjs run). Flags: --worktree <path> (the checkout
 * the server runs from), --receipt <file> (pick one receipt), --unchecked "<reason, 20+ chars>" (bypass; written to work-events as a
 * preview-check bypass row). Returns { ok, why, bypass }. Pure apart from reading receipts and git.
 */
export function previewGate(argv, deps = {}) {
  const gate = deps.gateFor || PC.gateFor;
  const unchecked = arg(argv, "--unchecked", null);
  if (argv.includes("--unchecked")) {
    if (!unchecked || String(unchecked).length < 20 || String(unchecked).startsWith("--")) return { ok: false, why: "--unchecked needs a reason of 20+ characters (it is logged as a bypass)" };
    return { ok: true, bypass: String(unchecked), why: "unchecked (bypass logged)" };
  }
  const wt = arg(argv, "--worktree", null);
  const g = gate({ worktree: wt ? resolve(wt) : null, receiptFile: arg(argv, "--receipt", null) });
  return g.ok ? { ok: true, why: g.why } : { ok: false, why: g.why };
}
function logBypass(argv, reason) {
  try {
    const wt = arg(argv, "--worktree", "");
    execFileSync(process.execPath, [join(HERE, "work-events.mjs"), "add", "--source", "preview-check", "--kind", "bypass", "--repo", "global", "--key", "preview-unchecked", "--ref", `unchecked:${Date.now()}:${arg(argv, "--port", "lan")}`, "--detail", `preview-link --unchecked (${wt || "no worktree"}): ${reason.slice(0, 120)}`], { stdio: "ignore", timeout: 15000 });
  } catch { /* best effort */ }
}
/** Returns 0 when the gate passes (logging a bypass), else prints the refusal and returns 4. */
function gateStep(argv, deps = {}) {
  const g = (deps.gate || previewGate)(argv);
  if (!g.ok) {
    console.error(`preview-link REFUSED: ${g.why}\nNo preview reaches Zac unchecked against the spec's own words. Write the verdict lines, then: node ~/.claude/scripts/preview-check.mjs run --spec <brief-or-spec> --must <verdicts.md> --evidence <captures dir> --worktree <path> [--repo mazer] [--variant <mode>]\nSkill: variant-reuse. Bypass only with --unchecked "<reason, 20+ chars>" (logged).`);
    return 4;
  }
  if (g.bypass) { logBypass(argv, g.bypass); console.error(`preview-link: UNCHECKED bypass logged (${g.bypass.slice(0, 80)})`); }
  else console.error(`preview-link: gate ok (${g.why})`);
  return 0;
}
const refuseUnlessChecked = (argv) => { const c = gateStep(argv); if (c) process.exit(c); };

// ---------- check ----------
const isArtifactUrl = (u) => { try { const x = new URL(u); return /(^|\.)claude\.ai$/i.test(x.hostname) && /\/artifact\//.test(x.pathname); } catch { return false; } };

// ---------- artifact receipts: an APP preview is proven by two receipts, never by a marker readback ----------
export const MARKER_RE = /^preview-\d{12}-[a-z0-9]{3,10}$/;
// The checks `preview-artifact.mjs verify` writes (its receipt `checks`); every one must be true. The test greps preview-artifact.mjs for
// each name, so the two files cannot drift apart. TWO sets, because `build --scenario <id>` can make a preview that does not open on the Daily
// mode selector: the Daily set proves the mode-select facts (selector, Daily without coins, square Back X); the boot set proves only that the
// app boots past the install gate and the browser tutorial and that no response failed, and a person then confirms in real Chrome that the
// INTENDED screen shows (--shows-intended-screen). A receipt names its set in `checkSet`; one without it is the legacy Daily shape.
export const DAILY_SET = "daily-mode-select";
export const BOOT_SET = "boot";
export const DEFAULT_SCENARIO = "mode-select-redo";
export const VERIFY_CHECK_SETS = {
  [DAILY_SET]: ["patchesInBuild", "shimRedirectsToApp", "landsOnHomeMenu", "modeSelectorVisible", "dailyCardActive", "backXSquare", "dailyHasNoCoins", "endlessControlHasCoins", "noBadResponsesOrErrors"],
  [BOOT_SET]: ["patchesInBuild", "shimRedirectsToApp", "bootsPastInstallGate", "noBadResponsesOrErrors"],
};
export const ATTEST_FLAG_SETS = {
  [DAILY_SET]: [["--selector-shown", "selectorShown"], ["--daily-no-coins", "dailyNoCoins"], ["--back-x-square", "backXSquare"]],
  [BOOT_SET]: [["--shows-intended-screen", "showsIntendedScreen"]],
};
export const VERIFY_CHECKS = VERIFY_CHECK_SETS[DAILY_SET];
export const ATTEST_FLAGS = ATTEST_FLAG_SETS[DAILY_SET];
/** Which check set a verify receipt or an attestation belongs to; a record without `checkSet` is the legacy Daily shape. */
export const checkSetOf = (r) => (r && r.checkSet) || DAILY_SET;
// Resolved at call time so a test can point them at a temp dir. The verify dir is the SAME one preview-artifact.mjs writes to.
export const verifyHome = () => process.env.PREVIEW_ARTIFACT_VERIFY_HOME || join(homedir(), ".claude", "state", "preview-artifact-verify");
export const attestHome = () => process.env.PREVIEW_CHROME_ATTEST_HOME || join(homedir(), ".claude", "state", "preview-chrome-attest");
const readJson = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const argAll = (argv, k) => argv.reduce((o, v, i) => (v === k && argv[i + 1] && !String(argv[i + 1]).startsWith("--") ? [...o, argv[i + 1]] : o), []);
const sameUrl = (a, b) => { try { const x = new URL(a); const y = new URL(b); return x.origin === y.origin && x.pathname.replace(/\/+$/, "") === y.pathname.replace(/\/+$/, ""); } catch { return false; } };
/** True when a readback is an app preview shim (it redirects into app/index.html with a test mode), not a static stills page. */
export const looksLikeAppShim = (html) => /app\/index\.html/i.test(html) || /location\.replace\([^)]*(testmode|mock)=/i.test(html);

export function loadVerifyReceipt(marker) {
  if (!MARKER_RE.test(String(marker))) return { ok: false, why: `marker "${marker}" is not preview-<12 digits>-<id>; build with preview-artifact.mjs build ... --marker <the MARKER that "preview-link.mjs artifact" printed>` };
  const f = join(verifyHome(), `${marker}.json`);
  const r = readJson(f);
  if (!r) return { ok: false, why: `no verify receipt for ${marker} (${f}): the app was not built and verified by the script. Run node ~/.claude/scripts/preview-artifact.mjs build <worktree> <head> <workDir> --marker ${marker}, then verify <workDir> (exit 0)` };
  if (r.schema !== "preview-artifact-verify.v1" || r.marker !== marker) return { ok: false, why: `verify receipt ${f} has the wrong schema or marker` };
  if (r.ok !== true) return { ok: false, why: `the verify receipt for ${marker} says the scripted verify FAILED: fix the build, run verify again` };
  if (!/^[0-9a-f]{40}$/.test(String(r.head || ""))) return { ok: false, why: "the verify receipt has no 40-char head" };
  if (!Number.isFinite(Date.parse(r.at))) return { ok: false, why: "the verify receipt has no valid time" };
  const set = checkSetOf(r); const names = Object.hasOwn(VERIFY_CHECK_SETS, set) ? VERIFY_CHECK_SETS[set] : null;
  if (!names) return { ok: false, why: `the verify receipt names an unknown check set "${set}" (known: ${Object.keys(VERIFY_CHECK_SETS).join(", ")})` };
  // The boot set is the weaker one, so it is only valid for a build whose scenario is NOT the Daily mode-select default; a hand-edited receipt cannot switch to it.
  if (set === BOOT_SET && (!r.scenario || r.scenario === DEFAULT_SCENARIO)) return { ok: false, why: `the verify receipt uses the ${BOOT_SET} check set but its scenario is ${r.scenario ? `the Daily default "${r.scenario}"` : "missing"}: a Daily mode-select build must pass the ${DAILY_SET} set (rebuild and run verify)` };
  const miss = names.filter((k) => (r.checks || {})[k] !== true);
  if (miss.length) return { ok: false, why: `verify receipt checks not true or missing (${set} set): ${miss.join(", ")}` };
  return { ok: true, receipt: r, file: f, set };
}

/** A verified build is stale when its worktree has moved to another commit. Unreadable worktree (gone): not checkable, not refused. */
export function staleHead(r, deps = {}) {
  const headOf = deps.headOf || ((wt) => execFileSync("git", ["-C", wt, "rev-parse", "HEAD"], { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "ignore"] }).trim());
  let cur = null; try { if (r.worktree) cur = headOf(r.worktree); } catch { /* worktree gone */ }
  return cur && cur !== r.head ? `the worktree moved on: HEAD is now ${cur.slice(0, 8)} but the verified build is ${r.head.slice(0, 8)}. Rebuild, verify, publish and attest the new head` : null;
}

export function loadAttestation(marker, url, verify) {
  const f = join(attestHome(), `${marker}.json`);
  const a = readJson(f);
  const set = checkSetOf(verify); const flags = ATTEST_FLAG_SETS[set] || ATTEST_FLAGS;
  const look = set === BOOT_SET ? "load it and look at the screen this scenario is meant to show" : "reach the mode selector, slide to Daily, enter a Daily level";
  const how = `Open the PUBLISHED page in real Chrome (claude-in-chrome), ${look}, LOOK at the screenshots, then run: node ~/.claude/scripts/preview-link.mjs chrome-attest --marker ${marker} --url ${url} ${flags.map(([fl]) => `${fl} yes`).join(" ")} --observed "<what you saw>" --shot <png>`;
  if (!a) return { ok: false, why: `no real-Chrome attestation for ${marker}. A marker readback only proves the shim page, not the app. ${how}` };
  if (a.schema !== "preview-chrome-attest.v1" || a.marker !== marker) return { ok: false, why: `attestation ${f} has the wrong schema or marker` };
  if (checkSetOf(a) !== set) return { ok: false, why: `the attestation was made for the ${checkSetOf(a)} check set but the verify receipt is the ${set} set. ${how}` };
  const unanswered = flags.filter(([, key]) => a[key] !== true);
  if (unanswered.length) return { ok: false, why: `the attestation does not confirm: ${unanswered.map(([fl]) => fl).join(", ")}. ${how}` };
  if (!sameUrl(a.url, url)) return { ok: false, why: `the attestation is for ${a.url}, not ${url}. ${how}` };
  if (a.head !== verify.head) return { ok: false, why: "the attestation is for a different head than the verify receipt: build, verify, publish and attest the same build" };
  if (!(Date.parse(a.at) > Date.parse(verify.at))) return { ok: false, why: "the attestation is older than the verify receipt (you rebuilt after looking): publish the new build and attest again" };
  return { ok: true, attestation: a, file: f };
}

/**
 * What an artifact url must prove beyond "the shim page has the marker". An APP preview (the readback redirects into app/index.html) needs
 * the scripted verify receipt AND a real-Chrome attestation of the PUBLISHED page. A static stills/options page opts out with
 * --static "<reason>"; --static on an app shim is refused. Returns { ret: 0, kind, note } or { ret: 4 } after printing the refusal.
 */
export function artifactProof(argv, { url, marker, text }, deps = {}) {
  const shim = looksLikeAppShim(text);
  if (argv.includes("--static")) {
    const why = arg(argv, "--static", null);
    if (!why || String(why).length < 20 || String(why).startsWith("--")) { console.error("check REFUSED: --static needs a reason of 20+ characters (what the page is and why no app runs inside it)."); return { ret: 4 }; }
    if (shim) { console.error(`check REFUSED: --static, but the readback of ${url} redirects into an app (app/index.html or testmode=/mock=). An app preview is proven by the verify receipt plus a real-Chrome attestation, never by --static.`); return { ret: 4 }; }
    return { ret: 0, kind: "artifact-static", note: `static page (${String(why).slice(0, 60)}); ` };
  }
  const v = loadVerifyReceipt(marker);
  if (!v.ok) { console.error(`check REFUSED: ${v.why}.${shim ? "" : ' (A page with NO app inside, such as a stills or options page, passes --static "<reason, 20+ chars>" instead.)'} A marker readback only proves the shim page, and the app inside is what Zac opens (the 72628b76 preview passed the readback and still showed the install gate).`); return { ret: 4 }; }
  const stale = staleHead(v.receipt, deps);
  if (stale) { console.error(`check REFUSED: ${stale}`); return { ret: 4 }; }
  const a = loadAttestation(marker, url, v.receipt);
  if (!a.ok) { console.error(`check REFUSED: ${a.why}`); return { ret: 4 }; }
  return { ret: 0, kind: "artifact-app", verifyAt: v.receipt.at, note: `verify receipt ok (${v.set} set, head ${v.receipt.head.slice(0, 8)}, ${v.receipt.host || "host ?"}); real-Chrome attestation ok; ` };
}

/**
 * Phone gate (Zac 2026-12-30, the Roblox 3D preview stuck loading on his iPhone): no preview link is LINK OK without a phone-preview receipt for
 * this exact link/build (scripts/phone-preview-gate.mjs capture + looked): 4 phone cells (iPhone WebKit + Chromium phone, 390 and 320 wide), each
 * ready inside a bound, no console errors, PNGs Read. A heavy (3D/WebGL) page also needs a Phone Checks row and carries the word EMULATED ONLY.
 * Flags: --phone-receipt <file>, --phone-row <id>, --no-phone "<reason, 20+ chars>" (bypass; logged). --capture [--capture-url <built page>] runs the 4-cell capture when no receipt exists (opt-in; still refused until `looked`). Every ok `check` row in link-checks.jsonl carries phone: receipt:<id>|bypass|off|warn, which the Stop hook reads. Kill switch PHONE_PREVIEW_GATE=off|warn.
 * Returns { ret: 0, note, say } or { ret: 4 } after printing the refusal.
 */
export function phoneGateStep(argv, { url, marker, verifyAt = null }, deps = {}) {
  if (argv.includes("--no-phone")) {
    const why = arg(argv, "--no-phone", null);
    if (!why || String(why).length < 20 || String(why).startsWith("--")) { console.error("check REFUSED: --no-phone needs a reason of 20+ characters (it is logged as a bypass; a link that was never opened at phone size is the Roblox incident)."); return { ret: 4 }; }
    (deps.logBypass || logBypass)(argv, `no-phone: ${why}`);
    return { ret: 0, note: `PHONE CHECK BYPASSED (${String(why).slice(0, 60)}); `, say: "", tag: "bypass" };
  }
  const ask = () => (deps.phoneGate || PP.gateFor)({ url, marker, receiptFile: arg(argv, "--phone-receipt", null), phoneRowId: arg(argv, "--phone-row", null), verifyAt });
  let g = ask();
  // opt-in auto capture (--capture): when NO receipt exists yet, run the 4-cell capture for the page that will open. It still stops at `looked`
  // (somebody must Read the PNGs); a private claude.ai artifact page cannot be loaded by url, so it needs --capture-url <the built page>.
  if (!g.ok && argv.includes("--capture") && /^no phone-size/.test(String(g.why))) {
    const page = arg(argv, "--capture-url", null) || (isArtifactUrl(url) ? null : url);
    if (!page || String(page).startsWith("--")) { console.error(`check REFUSED (phone): --capture cannot open ${url} (a private claude.ai page). Pass --capture-url <the built page that will open>, or run phone-preview-gate.mjs capture yourself.`); return { ret: 4 }; }
    console.error(`check: no phone receipt for ${url}; capturing ${page} in 4 phone cells (bounded wait)...`);
    (deps.capture || realCapture)({ url: page, deliver: url, marker });
    g = ask();
  }
  if (!g.ok) { console.error(`check REFUSED (phone): ${g.why}\nNo preview reaches Zac before it has loaded at phone size in a phone browser (the Roblox 3D preview got stuck loading on his iPhone and nobody had opened it). Bypass only with --no-phone "<reason, 20+ chars>" (logged).`); return { ret: 4 }; }
  if (g.warn) console.error(`check WARNING (phone, PHONE_PREVIEW_GATE=warn): ${g.why}`);
  return { ret: 0, note: g.off ? "phone gate OFF (kill switch); " : g.warn ? "phone gate WARN; " : `phone receipt ok (${g.word}); `, say: g.emulatedOnly ? g.word : "", tag: g.off ? "off" : g.warn ? "warn" : `receipt:${(g.receipt && g.receipt.id) || "?"}` };
}
/** Runs `phone-preview-gate.mjs capture` (its output goes to stderr so stdout stays the verdict). The receipt it writes is found by the gate afterwards. */
function realCapture({ url, deliver, marker }) {
  try { spawnSync(process.execPath, [join(HERE, "phone-preview-gate.mjs"), "capture", "--url", url, "--deliver", deliver, ...(marker ? ["--marker", marker] : [])], { stdio: ["ignore", 2, 2], timeout: 300000 }); } catch { /* the gate re-check reports the missing receipt */ }
}

/** `chrome-attest`: record what real Chrome showed on the PUBLISHED page. Every answer must be an honest `yes`; anything else refuses. */
export function chromeAttestCmd(argv, deps = {}) {
  const marker = arg(argv, "--marker", null); const url = arg(argv, "--url", null);
  const usage = 'usage: preview-link.mjs chrome-attest --marker <m> --url <artifact url> <flags of the build\'s check set> --observed "<what real Chrome showed, 40+ chars>" [--shot <png> ...]\n  daily-mode-select set (the default scenario): --selector-shown yes --daily-no-coins yes --back-x-square yes\n  boot set (build --scenario <other>): --shows-intended-screen yes';
  if (!marker || !url) { console.error(usage); return 1; }
  if (!isArtifactUrl(url)) { console.error(`chrome-attest REFUSED: ${url} is not a claude.ai artifact url. Attest the PUBLISHED page, not a local server.`); return 4; }
  const v = loadVerifyReceipt(marker);
  if (!v.ok) { console.error(`chrome-attest REFUSED: ${v.why}`); return 4; }
  const stale = staleHead(v.receipt, deps);
  if (stale) { console.error(`chrome-attest REFUSED: ${stale}`); return 4; }
  const set = v.set; const flags = ATTEST_FLAG_SETS[set];
  for (const [flag] of flags) {
    if (arg(argv, flag, null) !== "yes") { console.error(`chrome-attest REFUSED: this build's check set is "${set}", so ${flag} must be exactly "yes". Attest only what you SAW on the published page in real Chrome; if it is not true, fix the build, republish and look again.\n${usage}`); return 4; }
  }
  const observed = arg(argv, "--observed", "");
  if (!observed || observed.startsWith("--") || observed.length < 40) { console.error('chrome-attest REFUSED: --observed needs 40+ characters of what the page actually showed (the controls you saw, the level you entered, what Daily looked like).'); return 4; }
  const shots = argAll(argv, "--shot").map((p) => resolve(p));
  for (const s of shots) {
    let st = null; try { st = statSync(s); } catch { /* missing */ }
    if (!st || !st.isFile() || st.size === 0) { console.error(`chrome-attest REFUSED: --shot ${s} is missing or empty`); return 4; }
    if (st.mtimeMs < Date.parse(v.receipt.at)) { console.error(`chrome-attest REFUSED: --shot ${s} is older than the verify receipt (${v.receipt.at}); take it from the published page after the build you verified`); return 4; }
  }
  const answers = Object.fromEntries(flags.map(([, key]) => [key, true]));
  const rec = { schema: "preview-chrome-attest.v1", at: new Date().toISOString(), marker, url, head: v.receipt.head, pubHash: v.receipt.pubHash || null, checkSet: set, ...answers, observed: observed.slice(0, 600), shots };
  const f = join(attestHome(), `${marker}.json`);
  try { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(rec, null, 1)); } catch (e) { console.error(`chrome-attest FAILED to write ${f}: ${e.message}`); return 1; }
  console.log(`ATTESTED ${marker} on ${url} (head ${rec.head.slice(0, 8)}, ${shots.length} shot(s)). Next: node ~/.claude/scripts/preview-link.mjs check ${url} --marker ${marker} --readback <saved readback file>`);
  return 0;
}

/**
 * `check <url>`. A claude.ai artifact page is private: a fresh client only ever sees the public app shell (it answers 200 even for an id
 * that does not exist, verified 2026-12-29), so a marker can never be seen from outside. For those the proof is a READBACK: the agent
 * runs `Artifact action:read` on the url (it saves the page as a local file) and passes `--readback <file>`; the file must contain the
 * marker, AND the shell must load with DNS through DoH. Every other URL needs the marker on the page itself.
 * The readback proves only the shim (Zac 2026-12-29: 72628b76 passed it and still showed the install gate and a tutorial maze). So an APP
 * preview must also have a passing `preview-artifact.mjs verify` receipt for the marker and a `chrome-attest` receipt made after it
 * (refusal exit 4); a stills/options page opts out with --static "<reason>" (refused when the readback is an app shim).
 */
export async function runCheck(argv, deps = {}) {
  const url = argv[1] && !argv[1].startsWith("--") ? argv[1] : null;
  if (!url) { console.error('usage: preview-link.mjs check <url> [--marker <text>] [--readback <file> (claude.ai artifacts)] [--static "<reason>" (artifact page with no app inside)] [--phone-receipt <file>] [--phone-row <id> (heavy 3D page)] [--no-phone "<reason>"] [--capture [--capture-url <built page>]] [--status 200] [--attempts N] [--deadline-sec S] [--no-doh]'); return 1; }
  const marker = arg(argv, "--marker", null);
  const check = deps.checkLink || checkLink;
  const art = isArtifactUrl(url);
  if (!marker && !argv.includes("--any-body")) { console.error("check needs --marker <text the page must contain> (or --any-body to accept any 200 page; weaker)."); return 1; }
  let readbackNote = ""; let kind = "check"; let verifyAt = null;
  if (art) {
    const rb = arg(argv, "--readback", null);
    if (!rb || !marker) { console.error("check FAILED: a claude.ai artifact is private, so a fresh client cannot see its content. Run `Artifact action:read` on the url, then pass --readback <that saved file> --marker <text it must contain>."); return 5; }
    let text = ""; try { text = readFileSync(resolve(rb), "utf8"); } catch (e) { console.error(`check FAILED: cannot read --readback file (${e.message})`); return 5; }
    if (!text.includes(marker)) { console.error(`check FAILED: the readback of ${url} lacks the marker "${marker.slice(0, 60)}" (published page is not the one you built, or the publish did not take)`); return 5; }
    readbackNote = `readback has marker; `;
    const proof = artifactProof(argv, { url, marker, text }, deps);
    if (proof.ret) return proof.ret;
    readbackNote += proof.note; kind = proof.kind; verifyAt = proof.verifyAt || null;
  }
  const ph = phoneGateStep(argv, { url, marker, verifyAt }, deps);
  if (ph.ret) return ph.ret;
  readbackNote += ph.note;
  const attempts = Number(arg(argv, "--attempts", 6)); const deadlineMs = Number(arg(argv, "--deadline-sec", 60)) * 1000;
  const r = await check(url, { marker: art ? null : marker, expectStatus: Number(arg(argv, "--status", 200)), attempts, deadlineMs, doh: !argv.includes("--no-doh"), kind, extra: { phone: ph.tag }, onTry: (i, why) => console.error(`  try ${i}: ${why}`) }); // the row says which phone proof this link relied on (the Stop hook reads it)
  if (r.ok) { console.log(`LINK OK: ${url} (${readbackNote}${r.why}; ${r.attempts} try, ${r.ms} ms)${ph.say ? `\nSAY WITH THE LINK: ${ph.say}` : ""}`); return 0; }
  console.error(`LINK CHECK FAILED: ${url}: ${r.why}. Do NOT send this link.`); return 5;
}

// ---------- artifact (default path) ----------
export function newMarker(now = new Date()) { return `preview-${now.toISOString().replace(/[-:T]/g, "").slice(0, 12)}-${Math.random().toString(36).slice(2, 7)}`; }
/** The one scripted path for a Mazer APP preview. Printed by `artifact` so nobody rebuilds it from memory (the 2026-12-29 hand build missed two patches). */
export function scriptedFlow(marker, worktree) {
  const S = "node ~/.claude/scripts/preview-artifact.mjs"; const P = "node ~/.claude/scripts/preview-link.mjs";
  return [
    `SCRIPTED FLOW for an app preview (marker ${marker}); do not hand-build, the receipts below are what \`check\` demands:`,
    `  1. ${S} build ${worktree} <40-char head of that worktree> <workDir> --marker ${marker}      (five patches; dies if one matches nothing)`,
    `  2. ${S} verify <workDir>      (must exit 0: fresh flows on a non-localhost host, menu, mode selector, Daily without coins, square Back X; writes the verify receipt)`,
    `  3. read the live artifact's file list (Artifact action:list scope:files), save the published paths, then ${S} files <workDir> --existing <that file>      (Artifact \`files\` JSON; stale paths become null)`,
    `  4. Artifact publish: file_path <workDir>/pub/<shim>.html, root <workDir>/pub, files from step 3, the SAME url when updating (omit icon)`,
    `  5. Artifact action:read on the url, saved to a file; then open the PUBLISHED page in real Chrome (claude-in-chrome), reach the mode selector, slide to Daily, enter a Daily level, LOOK (a build with \`--scenario <other>\`: load it and look at the screen that scenario shows)`,
    `  6. ${P} chrome-attest --marker ${marker} --url <artifact url> --selector-shown yes --daily-no-coins yes --back-x-square yes --observed "<what you saw>" [--shot <png>]      (a \`--scenario <other>\` build: --shows-intended-screen yes instead of the three flags)`,
    `  7. ${P} check <artifact url> --marker ${marker} --readback <saved readback file>      (refused without steps 2 and 6)`,
    `  PHONE GATE (before 7, every preview incl. stills): node ~/.claude/scripts/phone-preview-gate.mjs capture --url <the built page that will open> --deliver <artifact url> --marker ${marker}   (4 phone cells, bounded wait; a stuck spinner = FAIL), READ every PNG, then phone-preview-gate.mjs looked --receipt <id> --observed "<what you saw>". A 3D/WebGL page also needs phone-row (a Phone Checks row) and the word EMULATED ONLY.`,
    `A page with NO app inside (stills, options) skips 1-2 and 5-6: use stills-artifact/art-template.html and \`check ... --static "<reason, 20+ chars>"\`.`,
  ].join("\n");
}
export function artifactCmd(argv, deps = {}) {
  const c = gateStep(argv, deps); if (c) return c;
  const given = arg(argv, "--marker", null);
  if (argv.includes("--marker") && !MARKER_RE.test(String(given))) { console.error(`artifact: --marker must look like preview-<12 digits>-<id> (got "${given}"); omit it to get a fresh one`); return 1; }
  const marker = given || (deps.newMarker || newMarker)();
  let recipe = ""; try { recipe = readFileSync(deps.recipeFile || RECIPE_FILE, "utf8"); } catch { recipe = `(recipe file missing: ${deps.recipeFile || RECIPE_FILE}; skill options-page "Preview links: artifact first")`; }
  console.log(`MARKER: ${marker}\nThe build script puts it in the page as <meta name="link-check-marker" content="${marker}"> and as visible text. Send the link only after \`check\` prints LINK OK.\n\n${scriptedFlow(marker, arg(argv, "--worktree", "<worktree>"))}\n\n${recipe}`);
  return 0;
}

// ---------- tunnel (fallback) ----------
/** Vite 403s Host headers it does not know; probe the local server the way the tunnel will present itself. */
export function hostCheck(port, host, path) {
  return new Promise((res) => {
    const req = http.request({ host, port, path, method: "GET", headers: { host: "preview-link-check.trycloudflare.com" }, timeout: 8000 }, (r) => {
      let b = ""; r.setEncoding("utf8"); r.on("data", (c) => { if (b.length < 4e6) b += c; }); r.on("end", () => res({ status: r.statusCode, body: b }));
    });
    req.on("error", (e) => res({ status: 0, body: String(e.message) })); req.on("timeout", () => { req.destroy(); res({ status: 0, body: "timeout" }); }); req.end();
  });
}

function realSpawnTunnel(port, host) {
  mkdirSync(join(homedir(), ".claude", "state"), { recursive: true });
  const logFile = join(homedir(), ".claude", "state", `preview-tunnel-${port}.log`);
  const fd = openSync(logFile, "w"); // a file, not a pipe: an open pipe would keep this process alive and tie cloudflared's lifetime to it
  const child = spawn("cloudflared", ["tunnel", "--no-autoupdate", "--url", `http://${host}:${port}`], { stdio: ["ignore", fd, fd], windowsHide: true, detached: true });
  child.unref();
  return { pid: child.pid, logFile, readUrl: () => parseTunnelUrl(readFileSync(logFile, "utf8")) };
}
function realWatchdog(pid, ttl) { spawn(process.execPath, ["-e", `setTimeout(()=>{try{require('child_process').execFileSync('taskkill',['/PID','${pid}','/T','/F'],{stdio:'ignore'})}catch{}},${ttl * 60000})`], { stdio: "ignore", detached: true, windowsHide: true }).unref(); }
function realFixAllowedHosts(dir, port, cmd) {
  const env = { ...process.env, __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: ALLOWED_HOSTS };
  try {
    execFileSync(process.execPath, [join(HERE, "devserver.mjs"), "stop", String(port)], { stdio: "ignore", timeout: 30000 });
    execFileSync(process.execPath, [join(HERE, "devserver.mjs"), "ensure", "--dir", dir, "--port", String(port), "--cmd", cmd, "--ttl", "90"], { env, stdio: "ignore", timeout: 190000 });
    return true;
  } catch { return false; }
}

/**
 * tunnel start. Returns the process exit code (0 only when the public URL was LOADED from a fresh client). deps (tests): gate, fetchLocal,
 * spawnTunnel, watchdog, kill, check, fixAllowedHosts, hostCheck, nap, load/saveState.
 */
export async function runTunnelStart(argv, deps = {}) {
  const c = gateStep(argv, deps); if (c) return c;
  const port = Number(arg(argv, "--port")); const ttl = Number(arg(argv, "--ttl", 60)); const host = arg(argv, "--host", "127.0.0.1"); const path = arg(argv, "--path", "/");
  if (!(port > 0)) { console.error("--port required"); return 1; }
  const fetchLocal = deps.fetchLocal || (async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(5000) }); return { status: r.status, body: await r.text() }; });
  // refuse to tunnel something that is not answering: the public URL would just show an error page
  let local; try { local = await fetchLocal(`http://${host}:${port}${path}`); } catch (e) { console.error(`nothing answers on http://${host}:${port}${path} (${e.message}); start the dev server first`); return 1; }
  // Vite blocks Host headers it does not know: probe like the tunnel will, and apply the allowedHosts fix automatically (once)
  const hc = await (deps.hostCheck || hostCheck)(port, host, path);
  if (hc.status === 403) {
    const wt = arg(argv, "--worktree", null); const dir = arg(argv, "--dir", wt);
    console.error("preview-link: dev server answered 403 for a tunnel Host header (Vite allowedHosts); restarting it with __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=.trycloudflare.com");
    const fixed = dir ? (deps.fixAllowedHosts || realFixAllowedHosts)(resolve(dir), port, arg(argv, "--cmd", DEFAULT_DEV_CMD)) : false;
    if (!fixed) { console.error(`could not restart the dev server for you. Start it with __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=${ALLOWED_HOSTS} (or server.allowedHosts); Next dev: allowedDevOrigins. Pass --worktree/--dir so this can do it.`); return 1; }
    const hc2 = await (deps.hostCheck || hostCheck)(port, host, path);
    if (hc2.status !== 200) { console.error(`dev server still answers ${hc2.status} for a tunnel Host after the fix`); return 1; }
  }
  const nap = deps.nap || sleep;
  const t = (deps.spawnTunnel || realSpawnTunnel)(port, host);
  const stop = () => (deps.kill || kill)(t.pid);
  let url = null;
  for (let i = 0; i < 60 && !url; i++) { await nap(500); url = t.readUrl(); }
  if (!url) { stop(); console.error(`no tunnel URL within 30 s (cloudflared blocked or offline); see ${t.logFile || "the cloudflared log"}`); return 2; }
  const expiresAt = Date.now() + ttl * 60000;
  const ls = deps.loadState || loadState, ss = deps.saveState || saveState;
  ss([...pruneState(ls(), isAlive), { pid: t.pid, port, url, startedAt: new Date().toISOString(), expiresAt, verified: false }]);
  (deps.watchdog || realWatchdog)(t.pid, ttl); // stops the tunnel at expiry even if this session is gone
  // THE CHECK: the public name must resolve (DoH) and serve the same page from a fresh client, or there is no link to give out
  const marker = titleOf(local.body); const check = deps.check || checkLink;
  console.error(`preview-link: tunnel ${url} up; verifying it loads from outside (up to ${Math.round((deps.deadlineMs || DEADLINE_MS) / 1000)} s; names do not always resolve)`);
  const r = await check(`${url}${path}`, { marker, deadlineMs: deps.deadlineMs || DEADLINE_MS, attempts: 40, backoffMs: 2000, maxBackoffMs: 6000, kind: "tunnel", extra: { phone: "pending" }, onTry: (i, why) => { if (i % 3 === 1) console.error(`  try ${i}: ${why}`); } });
  if (!r.ok) {
    stop(); ss(pruneState(ls().filter((x) => x.pid !== t.pid), isAlive));
    console.error(`TUNNEL LINK DID NOT LOAD: ${url}${path}: ${r.why}. Tunnel stopped (nothing to send). Use a lasting artifact instead: node preview-link.mjs artifact --worktree <path>.`);
    return 5;
  }
  ss(ls().map((x) => (x.pid === t.pid ? { ...x, verified: true } : x)));
  console.log(`${url}\nVERIFIED: ${r.why} (port ${port}, auto-stops in ${ttl} min; PUBLIC while running; stop: node preview-link.mjs tunnel stop --port ${port}). Tell Zac it is temporary and public; a lasting artifact is the default.\nNOT SENDABLE YET (phone gate pending; the link-checks row says phone: pending): node ~/.claude/scripts/phone-preview-gate.mjs capture --url ${url}${path === "/" ? "" : path} (Read the PNGs, then \`looked\`); the Stop hook blocks a tunnel link with no phone receipt.`);
  return 0;
}

// ---------- lan ----------
export function lanRefusal() {
  return "NOT SHAREABLE: a LAN link only works on the same Wi-Fi as this PC (never from Zac's phone off home Wi-Fi, never to a reviewer). Use a lasting claude.ai artifact (node preview-link.mjs artifact ...), or a verified tunnel as fallback. For your OWN dev testing add --i-know-its-lan-only.";
}
export function lanCmd(argv, deps = {}) {
  if (!argv.includes("--i-know-its-lan-only")) { console.error(`preview-link lan REFUSED: ${lanRefusal()}`); return 4; }
  const c = gateStep(argv, deps); if (c) return c;
  const port = Number(arg(argv, "--port")); if (!(port > 0)) { console.error("--port required"); return 1; }
  const u = lanUrls((deps.ifaces || networkInterfaces)(), port);
  console.log(u.length ? u.map((x) => `NOT SHAREABLE (same-Wi-Fi only, dev testing) ${x.url}  (${x.iface})`).join("\n") : "no LAN IPv4 found");
  console.error(`${lanRefusal().split(" For your OWN")[0]}\ndev server must listen on 0.0.0.0 (npm run dev -- --host 0.0.0.0); Windows Firewall may prompt once; plain http means no service worker and no install prompt.`);
  return 0;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === "check") process.exit(await runCheck(argv));
  if (argv[0] === "artifact") process.exit(artifactCmd(argv));
  if (argv[0] === "chrome-attest") process.exit(chromeAttestCmd(argv));
  if (argv[0] === "tunnel" && argv[1] === "start") process.exit(await runTunnelStart(argv));
  if (argv[0] === "tunnel" && argv[1] === "list") { const l = pruneState(loadState(), isAlive); saveState(l); console.log(l.length ? l.map((t) => `${t.url} port=${t.port} pid=${t.pid} verified=${t.verified === true} expires=${new Date(t.expiresAt).toISOString()}`).join("\n") : "no live tunnels"); return; }
  if (argv[0] === "tunnel" && argv[1] === "stop") {
    const port = arg(argv, "--port"); const all = argv.includes("--all"); const l = loadState(); const keep = [];
    for (const t of l) { if (all || String(t.port) === String(port)) { kill(t.pid); console.log(`stopped ${t.url}`); } else keep.push(t); }
    saveState(pruneState(keep, isAlive)); return;
  }
  if (argv[0] === "lan") process.exit(lanCmd(argv));
  console.error("usage (artifact first, then verified tunnel, never LAN):\n  preview-link.mjs artifact --worktree <path> [--marker <preview-yyyymmddhhmm-id>] [--receipt f | --unchecked \"<reason>\"]\n  preview-link.mjs chrome-attest --marker <m> --url <artifact url> --selector-shown yes --daily-no-coins yes --back-x-square yes --observed \"<seen>\" [--shot png]\n  preview-link.mjs check <url> --marker <text> [--readback <file>] [--static \"<reason>\"]\n  preview-link.mjs tunnel start --port N --worktree <path> [--ttl 60] [--path /] | tunnel list | tunnel stop [--port N|--all]\n  preview-link.mjs lan --port N --worktree <path> --i-know-its-lan-only   (dev only, never a deliverable)"); process.exit(1);
}

const isMain = process.argv[1] && process.argv[1].replace(/\\/g, "/").toLowerCase().endsWith("preview-link.mjs");
if (isMain) main();
