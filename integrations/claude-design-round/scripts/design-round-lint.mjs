#!/usr/bin/env node
// design-round-lint: the round-level gate of the `design-round` skill (Zac 2026-12-30: design rounds came back "the same but slight diff" twice).
//   node design-round-lint.mjs check  <design-round.json> [--json] [--repo-node <dir with node_modules>]
//   node design-round-lint.mjs pick   <roundId> --option <id> --words "<Zac's words>"
//   node design-round-lint.mjs status [<roundId>] [--json]
// A round manifest (design-round.json):
//   { "roundId": "web-looks-r5", "comparisonPage": "https://claude.ai/artifact/...",     // exactly ONE comparison link
//     "options": [ { "id": "A", "url": "http://127.0.0.1:4101/", "pr": 285, "branch": "claude/looks-a" }, ... ],   // 2+ options, each a served page
//     "viewports": ["phone"] | ["phone","desktop"],  "fullPage": false,
//     "structureExempt": "<Zac's words, 30+ chars>",  // only for a round that is genuinely colour-only
//     "structureMinAxes": 1 }
// `check` captures every option (layout, menus, HUD, screen structure; picture for canvas apps: lib/structure-signature.mjs), FAILS a pair with
// the same structure, and writes a receipt to <home>/.claude/state/design-round-receipts.json (pass true only with 0 FAIL and 0 UNVERIFIED).
// The picks-publish-gate hook needs that receipt to publish a comparison page; the design-round-merge-guard hook blocks merging any option's
// pr/branch until `pick` records Zac's choice (and then only the picked option merges). Home override for tests: DESIGN_ROUND_HOME.
// Exit: 0 pass, 1 FAIL, 2 usage/manifest error, 3 UNVERIFIED only. Skill: ~/.claude/skills/design-round/SKILL.md
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { loadPlaywright, launch } from "./lib/pw.mjs";
import { captureSignature, pairFindings } from "./lib/structure-signature.mjs";

const VIEWPORTS = { phone: { width: 390, height: 844, mobile: true }, desktop: { width: 1280, height: 800, mobile: false } };
export const receiptFile = () => join(process.env.DESIGN_ROUND_HOME || homedir(), ".claude", "state", "design-round-receipts.json");
export function readReceipts() { try { return JSON.parse(readFileSync(receiptFile(), "utf8")); } catch { return { rounds: {} }; } }
function writeReceipts(r) { mkdirSync(dirname(receiptFile()), { recursive: true }); writeFileSync(receiptFile(), JSON.stringify(r, null, 1) + "\n"); }

/** Normalise a PR reference: 285, "#285", "fawxzzy/playbook#285" or a PR URL -> { repo|null, n }. */
export function prRef(v) {
  const s = String(v ?? "").trim();
  let m = /github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/.exec(s); if (m) return { repo: m[1].toLowerCase(), n: Number(m[2]) };
  m = /^([^/\s#]+\/[^/\s#]+)#(\d+)$/.exec(s); if (m) return { repo: m[1].toLowerCase(), n: Number(m[2]) };
  m = /^#?(\d+)$/.exec(s); if (m) return { repo: null, n: Number(m[1]) };
  return null;
}

/** Pure: manifest problems (strings). Empty = valid. */
export function validateManifest(m) {
  const p = [];
  if (!m || typeof m !== "object") return ["manifest is not an object"];
  if (typeof m.roundId !== "string" || !/^[a-z0-9][a-z0-9._-]{2,63}$/i.test(m.roundId)) p.push("roundId must be 3-64 chars of letters, digits, . _ -");
  if (typeof m.comparisonPage !== "string" || !/^(https?:\/\/|file:|[A-Za-z]:[\\/]|\/|\.)/.test(m.comparisonPage.trim())) p.push("comparisonPage must be exactly ONE link (a string): Zac gets one comparison link per round, not one per option");
  if (!Array.isArray(m.options) || m.options.length < 2) p.push("options needs 2 or more entries");
  else {
    const ids = new Set();
    for (const o of m.options) {
      if (!o || typeof o.id !== "string" || !o.id) { p.push("every option needs an id"); continue; }
      if (ids.has(o.id)) p.push(`duplicate option id ${o.id}`); ids.add(o.id);
      if (typeof o.url !== "string" || !/^https?:\/\//.test(o.url)) p.push(`option ${o.id}: url must be a served http(s) page of the real app`);
      if (o.pr !== undefined && !prRef(o.pr)) p.push(`option ${o.id}: pr "${o.pr}" is not a number, owner/repo#n or a PR URL`);
      if (o.branch !== undefined && (typeof o.branch !== "string" || !o.branch.trim())) p.push(`option ${o.id}: branch must be a non-empty string`);
    }
  }
  if (m.viewports !== undefined && (!Array.isArray(m.viewports) || !m.viewports.length || m.viewports.some((v) => !VIEWPORTS[v]))) p.push(`viewports must be a list of: ${Object.keys(VIEWPORTS).join(", ")}`);
  if (m.structureExempt !== undefined && (typeof m.structureExempt !== "string" || m.structureExempt.trim().length < 30)) p.push("structureExempt must be Zac's own words, 30+ characters (a token like \"colours only\" does not count)");
  if (m.structureMinAxes !== undefined && !(Number.isInteger(m.structureMinAxes) && m.structureMinAxes > 0)) p.push("structureMinAxes must be a positive integer");
  return p;
}

async function capture(manifest, opts) {
  const pw = loadPlaywright({ repo: opts.repoNode });
  const browser = await launch(pw.chromium, true);
  const rows = [];
  try {
    for (const vname of manifest.viewports || ["phone"]) {
      const v = VIEWPORTS[vname];
      const ctx = await browser.newContext({ viewport: { width: v.width, height: v.height }, deviceScaleFactor: 1, isMobile: v.mobile, hasTouch: v.mobile, reducedMotion: "reduce" });
      const page = await ctx.newPage(); const helper = await ctx.newPage();
      const entries = []; let broke = false;
      for (const o of manifest.options) {
        try {
          const resp = await page.goto(o.url, { waitUntil: "load", timeout: 45000 });
          if (resp && resp.status() >= 400) { rows.push({ status: "FAIL", check: "structure-differ", detail: `${vname} option ${o.id}: ${o.url} answered HTTP ${resp.status()}` }); broke = true; break; }
          try { await page.waitForFunction(() => document.body && (document.body.dataset.ready === "1" || document.readyState === "complete"), null, { timeout: 15000 }); } catch { /* captured anyway */ }
          await page.waitForTimeout(1500);
          entries.push({ id: o.id, sig: await captureSignature({ frame: page.mainFrame(), shot: () => page.screenshot(), helper, fullPage: !!manifest.fullPage, settleMs: 250 }) });
        } catch (e) { rows.push({ status: "UNVERIFIED", check: "structure-differ", detail: `${vname} option ${o.id}: could not capture ${o.url} (${String(e.message).split("\n")[0]})` }); broke = true; break; }
      }
      if (!broke) rows.push(...pairFindings(entries, { check: "structure-differ", label: `round ${manifest.roundId} @${vname}`, exempt: manifest.structureExempt || null, minAxes: manifest.structureMinAxes || 1 }));
      await ctx.close();
    }
  } finally { await browser.close(); }
  return rows;
}

function cmdCheck(argv) {
  const file = argv[1]; const json = argv.includes("--json"); const rn = argv.indexOf("--repo-node");
  if (!file) { console.error("usage: design-round-lint.mjs check <design-round.json> [--json] [--repo-node <dir>]"); return Promise.resolve(2); }
  let raw, manifest; try { raw = readFileSync(resolve(file), "utf8"); manifest = JSON.parse(raw.replace(/^﻿/, "")); } catch (e) { console.error(`cannot read manifest: ${e.message}`); return Promise.resolve(2); }
  const problems = validateManifest(manifest);
  if (problems.length) { for (const x of problems) console.log(`FAIL manifest: ${x}`); return Promise.resolve(2); }
  return capture(manifest, { repoNode: rn > 0 ? argv[rn + 1] : null }).then((rows) => {
    const fails = rows.filter((r) => r.status === "FAIL").length, unver = rows.filter((r) => r.status === "UNVERIFIED").length;
    const pass = fails === 0 && unver === 0;
    const all = readReceipts(); all.rounds = all.rounds || {};
    const prev = all.rounds[manifest.roundId];
    const options = Object.fromEntries(manifest.options.map((o) => [o.id, { pr: o.pr !== undefined ? prRef(o.pr) : null, branch: o.branch || null, url: o.url }]));
    all.rounds[manifest.roundId] = {
      roundId: manifest.roundId, checkedAt: new Date().toISOString(), pass, fails, unverified: unver, manifestSha256: createHash("sha256").update(raw).digest("hex"),
      comparisonPage: manifest.comparisonPage.trim(), exempt: manifest.structureExempt ? manifest.structureExempt.trim() : null, options,
      pick: prev && prev.pick && prev.manifestSha256 === createHash("sha256").update(raw).digest("hex") ? prev.pick : null,
    };
    writeReceipts(all);
    if (json) console.log(JSON.stringify({ roundId: manifest.roundId, pass, results: rows }, null, 1));
    else { for (const r of rows) console.log(`${r.status.padEnd(10)} ${r.check}: ${r.detail}`); console.log(`${pass ? "PASS" : fails ? "FAIL" : "UNVERIFIED"} round ${manifest.roundId}: receipt written (${receiptFile()})`); }
    return fails ? 1 : unver ? 3 : 0;
  });
}

function cmdPick(argv) {
  const id = argv[1]; const get = (k) => { const i = argv.indexOf(k); return i > 0 ? argv[i + 1] : null; };
  const option = get("--option"), words = get("--words");
  if (!id || !option || !words) { console.error('usage: design-round-lint.mjs pick <roundId> --option <id> --words "<Zac\'s words>"'); return 2; }
  const all = readReceipts(); const r = all.rounds && all.rounds[id];
  if (!r) { console.error(`no receipt for round ${id}: run \`check\` first`); return 2; }
  if (!r.options[option]) { console.error(`round ${id} has no option ${option} (options: ${Object.keys(r.options).join(", ")})`); return 2; }
  if (words.trim().length < 3) { console.error("--words must quote Zac's pick"); return 2; }
  r.pick = { option, words: words.trim(), at: new Date().toISOString() };
  writeReceipts(all); console.log(`recorded: round ${id} picked option ${option}. Only that option's pr/branch may be merged now.`); return 0;
}

function cmdStatus(argv) {
  const all = readReceipts().rounds || {}; const id = argv[1] && !argv[1].startsWith("--") ? argv[1] : null; const json = argv.includes("--json");
  const rounds = Object.values(all).filter((r) => !id || r.roundId === id);
  if (json) { console.log(JSON.stringify(rounds, null, 1)); return 0; }
  if (!rounds.length) { console.log(id ? `no receipt for ${id}` : "no design rounds recorded"); return id ? 2 : 0; }
  for (const r of rounds) console.log(`${r.roundId}: structure ${r.pass ? "PASS" : "NOT PASSED (" + r.fails + " fail, " + r.unverified + " unverified)"}; ${r.pick ? `picked ${r.pick.option} (${r.pick.words})` : "OPEN, no pick: no option may merge"}; options ${Object.keys(r.options).join(",")}; link ${r.comparisonPage}`);
  return 0;
}

async function main(argv) {
  const cmd = argv[0];
  if (cmd === "check") return cmdCheck(argv);
  if (cmd === "pick") return cmdPick(argv);
  if (cmd === "status") return cmdStatus(argv);
  console.error("usage: design-round-lint.mjs check <design-round.json> | pick <roundId> --option X --words \"...\" | status [roundId]"); return 2;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(e.stack || e.message); process.exitCode = 2; });
