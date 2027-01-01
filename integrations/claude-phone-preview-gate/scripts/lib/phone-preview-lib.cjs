// phone-preview-lib: receipts that prove a preview LOADED on a phone-size screen in phone browsers BEFORE Zac gets the link
// (Zac 2026-12-30: the Roblox 3D preview got stuck loading on his iPhone and nobody had looked at it in a phone browser first).
// Used by scripts/phone-preview-gate.mjs (capture / looked / phone-row), scripts/preview-link.mjs (`check` refuses without a passing receipt)
// and hooks/stop-wrap.cjs (a tunnel link in a reply needs one too). Receipt = ~/.claude/state/phone-previews/<id>.json, schema phone-preview.v1:
//   { schema, id, at, url (what was loaded), deliver (the link Zac gets), marker, heavy, glSeen, boundMs, status: pass|fail,
//     cells[{id, engine, width, height, dpr, ok, why, readyBy, readyMs, consoleErrors[], gl, shot, shotSha, markerSeen}],
//     looked: { at, observed, shots[sha...] } | null, phoneRow: { id } | null }
// A passing receipt needs: all four cells (webkit and chromium, 390 wide and 320 wide), each ready inside the bound (a spinner or a
// still-loading page at the bound = FAIL, never networkidle), zero console/page errors, a screenshot on disk whose hash is unchanged, and a
// `looked` attestation (somebody Read the PNGs and said what they showed). A heavy page (3D / WebGL / canvas) gets the word "emulated only"
// and ALSO needs a Phone Checks row for this build; emulation is not an iPhone. Nothing here can prove the person really looked.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const SCHEMA = "phone-preview.v1";
const MATRIX = [
  { id: "webkit-390", engine: "webkit", width: 390, height: 844, dpr: 3 },
  { id: "webkit-320", engine: "webkit", width: 320, height: 568, dpr: 2 },
  { id: "chromium-390", engine: "chromium", width: 390, height: 844, dpr: 3 },
  { id: "chromium-320", engine: "chromium", width: 320, height: 568, dpr: 2 },
];
const DEFAULT_BOUND_MS = 20000;
const MAX_BOUND_MS = 60000;
const MAX_AGE_H = () => Number(process.env.PHONE_PREVIEW_MAX_AGE_H) || 24;
const home = () => process.env.PHONE_PREVIEW_HOME || os.homedir();
const receiptDir = () => path.join(home(), ".claude", "state", "phone-previews");
const phoneChecksFile = () => path.join(process.env.PHONE_CHECKS_HOME || path.join(os.homedir(), ".claude"), "state", "phone-checks.json"); // same meaning as phone-checks.mjs: the .claude dir
const sha256File = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const mode = () => { const m = String(process.env.PHONE_PREVIEW_GATE || "on").toLowerCase(); return m === "off" || m === "warn" ? m : "on"; };

function sameUrl(a, b) {
  try { const x = new URL(a); const y = new URL(b); return x.origin === y.origin && x.pathname.replace(/\/+$/, "") === y.pathname.replace(/\/+$/, ""); } catch { return false; }
}
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ""; } };

function loadReceipts(dir = receiptDir()) {
  let names = []; try { names = fs.readdirSync(dir).filter((n) => n.endsWith(".json")); } catch { return []; }
  const out = [];
  for (const n of names) { try { const r = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")); if (r && r.schema === SCHEMA) out.push({ r, file: path.join(dir, n) }); } catch { /* skip */ } }
  return out.sort((a, b) => Date.parse(b.r.at) - Date.parse(a.r.at));
}

/** Phone Checks row lookup in the local mirror (state/phone-checks.json). */
function phoneRowFor(id) {
  if (!id) return null;
  try { const j = JSON.parse(fs.readFileSync(phoneChecksFile(), "utf8")); return (j.items || []).find((i) => i.id === id) || null; } catch { return null; }
}

/**
 * Judge one receipt for a link. Pure apart from reading the screenshot files and the phone-checks mirror.
 * Returns { ok, why[], word, emulatedOnly, phone }. `word` is the sentence that must travel with the link.
 */
function evaluate(r, { url, marker, now = Date.now(), phoneRowId = null, verifyAt = null } = {}) {
  const why = [];
  if (!r || r.schema !== SCHEMA) return { ok: false, why: ["not a phone-preview receipt"], word: "", emulatedOnly: false };
  if (r.status !== "pass") why.push(`the capture itself FAILED (${(r.cells || []).filter((c) => !c.ok).map((c) => `${c.id}: ${c.why}`).join("; ") || "see receipt"}); fix the page and capture again`);
  const age = now - Date.parse(r.at);
  if (!Number.isFinite(age)) why.push("the receipt has no valid time");
  else if (age > MAX_AGE_H() * 3600 * 1000) why.push(`the receipt is ${Math.round(age / 3600000)} h old (limit ${MAX_AGE_H()} h); capture the page again`);
  if (verifyAt && Date.parse(r.at) < Date.parse(verifyAt)) why.push("the build was rebuilt and verified AFTER this phone capture; capture the new build");
  if (marker && r.marker !== marker) why.push(`the receipt is for marker ${r.marker || "(none)"}, not ${marker}`);
  const bound = Number(r.boundMs);
  if (!(bound > 0) || bound > MAX_BOUND_MS) why.push(`the ready bound must be 1..${MAX_BOUND_MS} ms (receipt says ${r.boundMs})`);
  const byId = Object.fromEntries((r.cells || []).map((c) => [c.id, c]));
  for (const m of MATRIX) {
    const c = byId[m.id];
    if (!c) { why.push(`missing ${m.engine} cell at ${m.width}px wide (${m.id})`); continue; }
    if (c.width !== m.width || c.dpr !== m.dpr || c.engine !== m.engine) why.push(`${m.id}: wrong size/engine (${c.engine} ${c.width}@${c.dpr}); the phone sizes are ${m.width}@${m.dpr}`);
    if (c.ok !== true) why.push(`${m.id}: ${c.why || "not ok"}`);
    if (c.ok === true && !(c.readyMs >= 0 && c.readyMs <= bound)) why.push(`${m.id}: ready at ${c.readyMs} ms, outside the ${bound} ms bound`);
    if (c.ok === true && (c.consoleErrors || []).length) why.push(`${m.id}: console/page errors ${JSON.stringify(c.consoleErrors).slice(0, 160)}`);
    if (marker && r.marker && c.ok === true && c.markerSeen !== true) why.push(`${m.id}: the loaded page does not contain marker ${marker} (not this build)`);
    let sha = null; try { sha = c.shot ? sha256File(c.shot) : null; } catch { /* missing */ }
    if (!sha) why.push(`${m.id}: screenshot ${c.shot || "(none)"} is missing`);
    else if (sha !== c.shotSha) why.push(`${m.id}: screenshot changed after the capture (hash differs)`);
  }
  const l = r.looked;
  if (!l) why.push("nobody has looked: Read every PNG, then run phone-preview-gate.mjs looked --receipt <id> --observed \"<what the phone-size pages showed>\"");
  else {
    if (!(Date.parse(l.at) >= Date.parse(r.at))) why.push("the look attestation is older than the capture");
    if (!l.observed || String(l.observed).length < 40) why.push("the look attestation has no real description (40+ characters)");
    const shots = new Set(l.shots || []);
    const missing = (r.cells || []).filter((c) => !shots.has(c.shotSha));
    if (missing.length) why.push(`the look attestation does not cover ${missing.map((c) => c.id).join(", ")}`);
  }
  let word = "emulation-checked (headless iPhone WebKit + Chromium phone at 390 and 320 wide; NOT a real iPhone)";
  let emulatedOnly = false; let phone = null;
  if (r.heavy) {
    emulatedOnly = true;
    const id = phoneRowId || (r.phoneRow && r.phoneRow.id) || null;
    const row = phoneRowFor(id);
    const row_for_build = row && ((row.build && marker && String(row.build).includes(marker)) || (row.build && r.marker && String(row.build).includes(r.marker)) || (row.url && sameUrl(row.url, r.deliver || r.url)));
    if (!id) why.push("this is a heavy page (3D / WebGL / canvas): emulation cannot prove it on an iPhone. Add a Phone Checks row for this build (phone-preview-gate.mjs phone-row --receipt <id> --id <row-id>) and pass --phone-row <row-id>");
    else if (!row) why.push(`Phone Checks row "${id}" does not exist in state/phone-checks.json: add it (phone-preview-gate.mjs phone-row ...)`);
    else if (!row_for_build) why.push(`Phone Checks row "${id}" is not for this build/link (its build/url do not name ${marker || r.marker || r.deliver || r.url}); add a row for this one`);
    else if (row.status === "ok" && Date.parse(row.checkedAt) >= Date.parse(r.at)) { phone = row; emulatedOnly = false; word = `checked on a real phone by Zac (Phone Checks row ${id} ok ${row.checkedAt}) after emulation`; }
    else { phone = row; word = `EMULATED ONLY: a heavy page (3D / WebGL) that loaded in headless iPhone WebKit and Chromium phone emulation, NOT a real iPhone. Say so in the message with the link; Phone Checks row ${id} is pending, it is not verified until Zac's phone confirms`; }
  }
  return { ok: why.length === 0, why, word, emulatedOnly, phone };
}

/**
 * Gate for `preview-link.mjs check`. Finds the newest receipt for this link (marker first, then url/deliver) and judges it.
 * deps/opts: { url, marker, receiptFile, phoneRowId, verifyAt, now }. PHONE_PREVIEW_GATE=off|warn is the kill switch (logged by the caller).
 */
function gateFor({ url, marker = null, receiptFile = null, phoneRowId = null, verifyAt = null, now = Date.now() } = {}) {
  const m = mode();
  if (m === "off") return { ok: true, off: true, why: "PHONE_PREVIEW_GATE=off (kill switch)", word: "", emulatedOnly: false };
  let found = null;
  if (receiptFile) { try { found = { r: JSON.parse(fs.readFileSync(receiptFile, "utf8")), file: receiptFile }; } catch (e) { found = null; } }
  else found = loadReceipts().find(({ r }) => (marker && r.marker === marker) || (!marker && (sameUrl(r.deliver || r.url, url) || sameUrl(r.url, url)))) || null;
  const how = `Run: node ~/.claude/scripts/phone-preview-gate.mjs capture --url <the page that will open> --deliver ${url}${marker ? ` --marker ${marker}` : ""}   (4 phone cells, bounded wait), Read every PNG, then: node ~/.claude/scripts/phone-preview-gate.mjs looked --receipt <id> --observed "<what you saw>"`;
  if (!found) {
    const why = [`no phone-size/phone-browser receipt for ${marker ? `marker ${marker}` : url}. ${how}`];
    return m === "warn" ? { ok: true, warn: true, why: why[0], word: "", emulatedOnly: false } : { ok: false, why: why[0], word: "", emulatedOnly: false };
  }
  const e = evaluate(found.r, { url, marker, now, phoneRowId, verifyAt });
  const why = e.ok ? `phone receipt ${found.r.id}` : `phone receipt ${found.r.id} refused: ${e.why.join("; ")}. ${how}`;
  if (!e.ok && m === "warn") return { ...e, ok: true, warn: true, why, receipt: found.r };
  return { ...e, why, receipt: found.r, file: found.file };
}

/**
 * Stop hook helper: for each tunnel host in a reply, is there a PASSING phone receipt (looked, in age, heavy page has its row)? A page that is
 * "emulated only" (heavy, row pending) may be sent only when the reply says so. Returns [{ host, why }] for the hosts that may NOT be sent.
 */
function tunnelPhoneIssues(hosts, msg, now = Date.now()) {
  if (mode() !== "on") return []; // off = silent, warn = `check` prints the warning; the hook never blocks in either
  const recs = loadReceipts(); const out = [];
  for (const h of hosts) {
    const good = recs.map(({ r }) => ({ r, e: hostOf(r.deliver || r.url) === h ? evaluate(r, { url: r.deliver || r.url, marker: null, now }) : null })).filter((x) => x.e && x.e.ok);
    if (!good.length) { out.push({ host: h, why: "no passing phone-size/phone-browser receipt (phone-preview-gate.mjs capture, Read the PNGs, looked)" }); continue; }
    if (good.every((x) => x.e.emulatedOnly) && !/emulated only/i.test(String(msg))) out.push({ host: h, why: "a heavy (3D/WebGL) page checked only in emulation: the reply must say EMULATED ONLY (not verified on a real phone)" });
  }
  return out;
}

/**
 * Which url shapes are previews of Zac's work (F2, 2026-12-31). One rule for the Stop hook and the link scripts; everything else is NOT a preview
 * and is never blocked (github, docs, localhost and LAN ips, claude.ai chat/settings/the artifacts gallery, vercel.com dashboards, lookalike hosts).
 *   tunnel    https://<one label>.trycloudflare.com
 *   artifact  https://claude.ai/artifact/<id> or https://claude.ai/code/artifact/<id>  (a page Zac opens; NOT /code/artifacts, the gallery)
 *   deployed  https://<anything>.vercel.app, or https://fawxzzy.com and its subdomains (www., account., ...); https only, suffix match on a dot boundary
 */
function previewKind(u) {
  let x; try { x = new URL(String(u)); } catch { return null; }
  if (x.protocol !== "https:") return null;
  const h = x.hostname.toLowerCase();
  if (/^[a-z0-9-]+\.trycloudflare\.com$/.test(h)) return "tunnel";
  if (h === "claude.ai" && /^\/(?:code\/)?artifact\/[A-Za-z0-9_-]{8,}/.test(x.pathname)) return "artifact";
  if (/(^|\.)vercel\.app$/.test(h) || /(^|\.)fawxzzy\.com$/.test(h)) return "deployed";
  return null;
}

const URL_RE = /https?:\/\/[^\s<>"'`)\]}]+/gi;
const LINK_DECLARED_MS = 24 * 3600 * 1000;
/** [{ url, line }] for every distinct url in a reply, trailing punctuation trimmed. */
function urlsIn(msg) {
  const seen = new Set(); const out = [];
  for (const line of String(msg).split(/\r?\n/)) for (const m of line.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;:!?*_]+$/, ""); if (seen.has(url)) continue; seen.add(url); out.push({ url, line });
  }
  return out;
}

/**
 * Stop hook helper for artifact and deployed links (tunnels have tunnelPhoneIssues). A preview-shaped url in a reply is a PREVIEW when
 * (1) `preview-link.mjs check` / options-link recorded an ok row for it in the last 24 h (rows = state/link-checks.jsonl), or (2) a phone receipt
 * exists for it, or (3) the same line says "preview". A preview needs a passing, looked phone receipt (the one the newest row names, else any
 * receipt for that url); a heavy page that is emulated only must say EMULATED ONLY. A row with phone: bypass|off is the logged waiver.
 * An artifact or deployed link that is none of those (a report, the Phone Checks page, "live at https://fawxzzy.com") is not touched.
 * Returns [{ url, kind, why }]. PHONE_PREVIEW_GATE=off|warn returns [].
 */
function previewLinkIssues(msg, { rows = [], now = Date.now() } = {}) {
  if (mode() !== "on") return [];
  const recs = loadReceipts(); const out = [];
  for (const { url, line } of urlsIn(msg)) {
    const kind = previewKind(url);
    if (kind !== "artifact" && kind !== "deployed") continue;
    const mine = rows.filter((r) => r && r.ok === true && r.url && sameUrl(r.url, url) && now - Date.parse(r.t) < LINK_DECLARED_MS).sort((a, b) => Date.parse(b.t) - Date.parse(a.t));
    const byUrl = recs.filter(({ r }) => sameUrl(r.deliver || r.url, url) || sameUrl(r.url, url)).map(({ r }) => r);
    if (!mine.length && !byUrl.length && !/\bpreview/i.test(line)) continue; // not declared a preview: not ours to block
    const tag = mine.length ? String(mine[0].phone || "") : "";
    if (tag === "bypass" || tag === "off") continue; // logged waiver
    const named = tag.startsWith("receipt:") ? recs.find(({ r }) => r.id === tag.slice(8)) : null;
    const cands = [...(named ? [named.r] : []), ...byUrl];
    const good = cands.map((r) => ({ r, e: evaluate(r, { url: r.deliver || r.url, marker: null, now }) })).filter((x) => x.e.ok);
    if (!good.length) { out.push({ url, kind, why: "no passing phone-size/phone-browser receipt for this link (phone-preview-gate.mjs capture --url <page that opens> --deliver <this link>, Read the PNGs, looked)" }); continue; }
    if (good.every((x) => x.e.emulatedOnly) && !/emulated only/i.test(String(msg))) out.push({ url, kind, why: "a heavy (3D/WebGL) page checked only in emulation: the reply must say EMULATED ONLY (not verified on a real phone)" });
  }
  return out;
}

module.exports = { previewKind, urlsIn, previewLinkIssues, SCHEMA, MATRIX, DEFAULT_BOUND_MS, MAX_BOUND_MS, receiptDir, phoneChecksFile, sameUrl, hostOf, loadReceipts, phoneRowFor, evaluate, gateFor, tunnelPhoneIssues, sha256File, mode };
