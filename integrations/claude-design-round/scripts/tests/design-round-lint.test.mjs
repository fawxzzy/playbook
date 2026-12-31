// Contract test for the ROUND-level design-round gate (skill `design-round`, Zac 2026-12-30: options came back "the same but slight diff" twice;
// "nothing merged before my pick"). Red-without / green-with:
//   RED   a manifest whose options differ only in colour/font/copy FAILS `check`, leaves a failing receipt, and the merge guard blocks every option;
//   GREEN a manifest whose options change layout/menus/HUD/structure PASSES, leaves a passing receipt; `pick` unlocks ONLY the picked option's merge.
// Run: node --test ~/.claude/scripts/tests/design-round-lint.test.mjs   (check spawns real Chromium, ~30 s per round)
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import http from "node:http";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { appHtml } from "./fixtures/design-round-app.mjs";
import { validateManifest, prRef } from "../design-round-lint.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const LINT = join(HERE, "..", "design-round-lint.mjs");
const GUARD = join(HERE, "..", "..", "hooks", "design-round-merge-guard.cjs");
const guard = createRequire(import.meta.url)(GUARD);
const freshHome = () => mkdtempSync(join(tmpdir(), "drl-"));
const receipts = (home) => JSON.parse(readFileSync(join(home, ".claude", "state", "design-round-receipts.json"), "utf8")).rounds;

function run(args, home) {
  return new Promise((done) => {
    const p = spawn(process.execPath, [LINT, ...args], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DESIGN_ROUND_HOME: home } });
    let out = "", err = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { err += d; });
    const kill = setTimeout(() => p.kill(), 200000);
    p.on("close", (code) => { clearTimeout(kill); done({ code, out, err }); });
  });
}
function serve() {
  const server = http.createServer((req, res) => { res.setHeader("content-type", "text/html; charset=utf-8"); res.end(appHtml(new URL(req.url, "http://x").searchParams.get("v") || "base")); });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}
function manifestFile(server, roundId, variants, extra = {}) {
  const base = `http://127.0.0.1:${server.address().port}/`;
  const m = { roundId, comparisonPage: "https://claude.ai/artifact/example", options: variants.map((v, i) => ({ id: "ABCD"[i], url: `${base}?v=${v}`, pr: 100 + i, branch: `claude/${roundId}-${"abcd"[i]}` })), ...extra };
  const f = join(mkdtempSync(join(tmpdir(), "drm-")), "design-round.json"); writeFileSync(f, JSON.stringify(m)); return f;
}

// ---- manifest validation (pure) ----------------------------------------------------------------------------------------------------------------------
test("validateManifest: ONE comparison link, 2+ options with served urls, worded exemption only", () => {
  const ok = { roundId: "web-r5", comparisonPage: "https://claude.ai/artifact/x", options: [{ id: "A", url: "http://127.0.0.1:1/" }, { id: "B", url: "http://127.0.0.1:1/?v=b", pr: "fawxzzy/web#285" }] };
  assert.deepEqual(validateManifest(ok), []);
  assert.match(validateManifest({ ...ok, comparisonPage: ["https://a", "https://b"] }).join(), /exactly ONE/);
  assert.match(validateManifest({ ...ok, options: [ok.options[0]] }).join(), /2 or more/);
  assert.match(validateManifest({ ...ok, options: [{ id: "A", url: "file:///x.html" }, ok.options[1]] }).join(), /served http/);
  assert.match(validateManifest({ ...ok, structureExempt: "colours only" }).join(), /30\+ characters/);
  assert.match(validateManifest({ ...ok, options: [ok.options[0], { id: "A", url: "http://x/" }] }).join(), /duplicate/);
  assert.deepEqual(prRef("fawxzzy/playbook#12"), { repo: "fawxzzy/playbook", n: 12 });
  assert.deepEqual(prRef("https://github.com/Fawxzzy/Web/pull/285"), { repo: "fawxzzy/web", n: 285 });
  assert.equal(prRef("nope"), null);
});

test("check refuses a bad manifest with exit 2 and writes no receipt", async () => {
  const home = freshHome(); const f = join(mkdtempSync(join(tmpdir(), "drm-")), "m.json"); writeFileSync(f, JSON.stringify({ roundId: "x", options: [] }));
  const r = await run(["check", f], home);
  assert.equal(r.code, 2); assert.match(r.out, /FAIL manifest/); assert.equal(existsSync(join(home, ".claude", "state", "design-round-receipts.json")), false);
});

// ---- RED: the colour-only round ---------------------------------------------------------------------------------------------------------------------
test("RED: a colour-only round FAILS check (exit 1), the receipt says pass:false, and the merge guard blocks every option", async () => {
  const home = freshHome(); const server = await serve();
  try {
    const r = await run(["check", manifestFile(server, "color-round", ["base", "recolor", "recolor2"])], home);
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.out, /SAME structure signature/); assert.match(r.out, /not just colour/);
    const rec = receipts(home)["color-round"];
    assert.equal(rec.pass, false); assert.ok(rec.fails >= 1);
    process.env.DESIGN_ROUND_HOME = home;
    const ask = (command) => guard.decide({ tool_name: "Bash", tool_input: { command }, cwd: tmpdir() });
    assert.equal(ask("gh pr merge 100 --repo fawxzzy/web --squash").deny, true);
    assert.equal(ask("git merge claude/color-round-b").deny, true);
  } finally { server.close(); delete process.env.DESIGN_ROUND_HOME; }
});

// ---- GREEN: a structurally different round, then a pick --------------------------------------------------------------------------------------------
test("GREEN: a layout/menu/HUD round PASSES check; before the pick every merge is blocked, after the pick only the picked option may merge", async () => {
  const home = freshHome(); const server = await serve();
  try {
    const r = await run(["check", manifestFile(server, "layout-round", ["base", "layout-rail", "layout-burger"], { viewports: ["phone", "desktop"] })], home);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /@phone/); assert.match(r.out, /@desktop/); assert.match(r.out, /PASS round layout-round/);
    assert.equal(receipts(home)["layout-round"].pass, true);
    process.env.DESIGN_ROUND_HOME = home;
    const ask = (command) => guard.decide({ tool_name: "PowerShell", tool_input: { command }, cwd: tmpdir() });
    assert.match(ask("gh pr merge 101 --squash").reason, /no pick recorded yet/);
    assert.equal(ask("git merge claude/layout-round-c").deny, true);
    const bad = await run(["pick", "layout-round", "--option", "Z", "--words", "x"], home); assert.equal(bad.code, 2);
    const pick = await run(["pick", "layout-round", "--option", "B", "--words", "B, the rail one, ship it"], home); assert.equal(pick.code, 0, pick.err);
    assert.equal(ask("gh pr merge 101 --squash").deny, false, "picked option merges");
    assert.equal(ask("git merge claude/layout-round-b").deny, false);
    assert.equal(ask("gh pr merge 100").deny, true, "unpicked option stays blocked");
    assert.match(ask("gh pr merge 100").reason, /Zac picked B, not A/);
    const st = await run(["status", "layout-round"], home); assert.match(st.out, /picked B/);
  } finally { server.close(); delete process.env.DESIGN_ROUND_HOME; }
});

test("a colour-only round with Zac's worded structureExempt is a WARN, not a FAIL; the receipt keeps the declaration", async () => {
  const home = freshHome(); const server = await serve();
  try {
    const words = "Zac 2026-12-30: this round is only about which colour the fox gets, same screens";
    const r = await run(["check", manifestFile(server, "exempt-round", ["base", "recolor"], { structureExempt: words })], home);
    assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /WARN/);
    assert.equal(receipts(home)["exempt-round"].exempt, words);
  } finally { server.close(); }
});

test("an unreachable option is UNVERIFIED (exit 3, pass:false), never a pass", async () => {
  const home = freshHome();
  const f = join(mkdtempSync(join(tmpdir(), "drm-")), "m.json");
  writeFileSync(f, JSON.stringify({ roundId: "dead-round", comparisonPage: "https://claude.ai/artifact/x", options: [{ id: "A", url: "http://127.0.0.1:9/" }, { id: "B", url: "http://127.0.0.1:9/?b" }] }));
  const r = await run(["check", f], home);
  assert.equal(r.code, 3, r.out + r.err); assert.equal(receipts(home)["dead-round"].pass, false);
});

// ---- merge guard: pure cases, kill switch, fail-open ---------------------------------------------------------------------------------------------
test("merge guard: only merge commands of round options are touched; kill switch and fail-open", () => {
  const home = freshHome(); mkdirSync(join(home, ".claude", "state"), { recursive: true });
  writeFileSync(join(home, ".claude", "state", "design-round-receipts.json"), JSON.stringify({ rounds: { r: { roundId: "r", pass: true, pick: null, options: { A: { pr: { repo: "fawxzzy/web", n: 285 }, branch: "claude/looks-a" }, B: { pr: null, branch: "claude/looks-b" } } } } }));
  const hook = (command, env = {}) => { const p = spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: tmpdir() }), encoding: "utf8", env: { ...process.env, DESIGN_ROUND_HOME: home, ...env } }); let o = null; try { o = p.stdout ? JSON.parse(p.stdout) : null; } catch { /* none */ } return { o, d: o?.hookSpecificOutput?.permissionDecision || "allow", ctx: o?.hookSpecificOutput?.additionalContext || "" }; };
  assert.equal(hook("gh pr merge 285 --repo fawxzzy/web --squash").d, "deny");
  assert.equal(hook("gh pr merge https://github.com/fawxzzy/web/pull/285").d, "deny");
  assert.equal(hook("gh pr merge 285 --repo fawxzzy/mazer").d, "allow", "same number in another repo is not the option");
  assert.equal(hook("git fetch && git merge origin/claude/looks-b").d, "deny");
  assert.equal(hook("git merge claude/other").d, "allow");
  assert.equal(hook("git log --merges -3 && git merge-base a b").d, "allow");
  assert.equal(hook("git commit -m \"merge claude/looks-b\"").d, "allow");
  assert.equal(hook("gh pr merge 285 --repo fawxzzy/web", { DESIGN_ROUND_MERGE_GUARD: "off" }).d, "allow");
  assert.match(hook("gh pr merge 285 --repo fawxzzy/web", { DESIGN_ROUND_MERGE_GUARD: "warn" }).ctx, /WARN/);
  assert.match(readFileSync(join(home, ".claude", "state", "design-round-guard.jsonl"), "utf8"), /no pick recorded yet/);
  const bad = spawnSync(process.execPath, [GUARD], { input: "not json", encoding: "utf8" }); assert.equal(bad.status, 0); assert.equal(bad.stdout, "");
  assert.equal(guard.decide({ tool_name: "Read", tool_input: {} }).deny, false);
});
