// node --test ~/.claude/scripts/tests/picks-publish-gate.test.mjs : the Artifact publish gate denies picks pages without tap answers / DB save.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOK = join(HERE, "..", "..", "hooks", "picks-publish-gate.cjs");
const SNIPPET = readFileSync(join(HERE, "..", "..", "skills", "options-page", "picks-tap-snippet.html"), "utf8");

function gate(toolInput, env = {}) {
  const home = mkdtempSync(join(tmpdir(), "pg-"));
  mkdirSync(join(home, ".claude", "state"), { recursive: true });
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: "Artifact", tool_input: toolInput }), encoding: "utf8", env: { ...process.env, PICKS_GATE_HOME: home, ...env } });
  let out = null; try { out = r.stdout ? JSON.parse(r.stdout) : null; } catch { /* none */ }
  return { status: r.status, out, home, decision: out?.hookSpecificOutput?.permissionDecision || "allow", reason: out?.hookSpecificOutput?.permissionDecisionReason || "" };
}
const tmpFile = (name, body) => { const d = mkdtempSync(join(tmpdir(), "pgf-")); const f = join(d, name); writeFileSync(f, body); return f; };

test("good page (the snippet) with capabilities {db:{}} is allowed", () => {
  const f = tmpFile("picks.html", SNIPPET);
  const g = gate({ file_path: f, capabilities: { db: {} } });
  assert.equal(g.decision, "allow", g.reason);
});

test("BAD FIXTURE: an options page with no tap answers and no db is denied (static options page)", () => {
  const f = tmpFile("mazer-options.html", "<!doctype html><title>x</title><h1>Options</h1><p>Reply in chat with A or B</p>");
  const g = gate({ file_path: f, capabilities: { db: {} } });
  assert.equal(g.decision, "deny");
  assert.match(g.reason, /option-controls|db-capability|tap/i);
});

test("BAD FIXTURE: tap controls exist but the publish declares no db capability -> denied", () => {
  const f = tmpFile("picks.html", SNIPPET);
  const g = gate({ file_path: f, capabilities: {} });
  assert.equal(g.decision, "deny");
  assert.match(g.reason, /db/);
});

test("BAD FIXTURE: tap target under 44px -> denied with the tap-target-44 finding", () => {
  const f = tmpFile("picks.html", SNIPPET.replace(/min-height:\s*4[4-9]px/g, "min-height:30px").replace(/height:\s*4[4-9]px/g, "height:30px"));
  const g = gate({ file_path: f, capabilities: { db: {} } });
  if (SNIPPET === SNIPPET.replace(/min-height:\s*4[4-9]px/g, "min-height:30px").replace(/height:\s*4[4-9]px/g, "height:30px")) return; // snippet sizes by another rule; covered in picks-page-lint tests
  assert.equal(g.decision, "deny");
  assert.match(g.reason, /tap-target-44/);
});

test("first publish without capabilities is denied; an update (url) without capabilities carries forward", () => {
  const f = tmpFile("picks.html", SNIPPET);
  assert.equal(gate({ file_path: f }).decision, "deny");
  assert.equal(gate({ file_path: f, url: "https://claude.ai/artifact/abc" }).decision, "allow");
});

test("preview-only opt-out needs a 20+ char reason; non-picks pages and assets are untouched; off switch works", () => {
  const body = "<!doctype html><title>x</title><p>still</p>";
  const ok = tmpFile("share-chip-options.html", body.replace("<title>", '<meta name="picks-gate" content="preview-only: still image linked from the picks page"><title>'));
  assert.equal(gate({ file_path: ok }).decision, "allow");
  const short = tmpFile("share-chip-options.html", body.replace("<title>", '<meta name="picks-gate" content="preview-only: x"><title>'));
  assert.equal(gate({ file_path: short }).decision, "deny");
  assert.equal(gate({ file_path: tmpFile("dashboard.html", body) }).decision, "allow");
  assert.equal(gate({ file_path: short, asset: true, url: "u" }).decision, "allow");
  assert.equal(gate({ action: "read", url: "u" }).decision, "allow");
  assert.equal(gate({ file_path: short }, { PICKS_GATE: "off" }).decision, "allow");
  const w = gate({ file_path: short }, { PICKS_GATE: "warn" });
  assert.equal(w.decision, "allow"); assert.match(w.out?.hookSpecificOutput?.additionalContext || "", /WARN/);
});

test("a non-Artifact tool or malformed input never blocks (fail-open)", () => {
  const r = spawnSync(process.execPath, [HOOK], { input: "not json", encoding: "utf8" });
  assert.equal(r.status, 0); assert.equal(r.stdout, "");
});

// ---- design rounds (skill design-round, Zac 2026-12-30): the ONE comparison page needs a PASSING structure receipt ------------------------------
function withReceipt(rounds) {
  const home = mkdtempSync(join(tmpdir(), "dr-")); mkdirSync(join(home, ".claude", "state"), { recursive: true });
  writeFileSync(join(home, ".claude", "state", "design-round-receipts.json"), JSON.stringify({ rounds }));
  return home;
}
function gateAt(home, toolInput, env = {}) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: "Artifact", tool_input: toolInput }), encoding: "utf8", env: { ...process.env, PICKS_GATE_HOME: home, ...env } });
  let out = null; try { out = r.stdout ? JSON.parse(r.stdout) : null; } catch { /* none */ }
  return { out, decision: out?.hookSpecificOutput?.permissionDecision || "allow", reason: out?.hookSpecificOutput?.permissionDecisionReason || "", ctx: out?.hookSpecificOutput?.additionalContext || "", home };
}
const roundPage = (id, extra = "") => SNIPPET.replace("<title>", `<meta name="design-round" content="${id}"><title>`) + extra;

test("BAD FIXTURE: a comparison page for a round with NO receipt is denied (red without the structure check)", () => {
  const f = tmpFile("looks-picks.html", roundPage("web-r5"));
  const g = gateAt(withReceipt({}), { file_path: f, capabilities: { db: {} } });
  assert.equal(g.decision, "deny"); assert.match(g.reason, /no structure receipt/); assert.match(g.reason, /design-round-lint\.mjs check/);
});

test("BAD FIXTURE: a round whose structure check FAILED (colour-only options) is denied", () => {
  const f = tmpFile("looks-picks.html", roundPage("web-r5"));
  const g = gateAt(withReceipt({ "web-r5": { roundId: "web-r5", pass: false, fails: 2, unverified: 0, checkedAt: "2026-12-30T00:00:00Z" } }), { file_path: f, capabilities: { db: {} } });
  assert.equal(g.decision, "deny"); assert.match(g.reason, /FAILED the structure check/); assert.match(g.reason, /same but slight diff/);
});

test("GREEN: a round with a PASSING receipt is allowed (same page, same lint)", () => {
  const f = tmpFile("looks-picks.html", roundPage("web-r5"));
  const g = gateAt(withReceipt({ "web-r5": { roundId: "web-r5", pass: true, fails: 0, unverified: 0, checkedAt: "2026-12-30T00:00:00Z" } }), { file_path: f, capabilities: { db: {} } });
  assert.equal(g.decision, "allow", g.reason);
});

test("a design-round file name without the meta is denied; exempt meta (20+ chars) is allowed; a short exempt is denied", () => {
  const none = tmpFile("design-round-compare.html", SNIPPET);
  assert.match(gateAt(withReceipt({}), { file_path: none, capabilities: { db: {} } }).reason, /no <meta name="design-round"/);
  const ok = tmpFile("design-round-compare.html", SNIPPET.replace("<title>", '<meta name="design-round" content="exempt: a how-to page, not a comparison of options"><title>'));
  assert.equal(gateAt(withReceipt({}), { file_path: ok, capabilities: { db: {} } }).decision, "allow");
  const short = tmpFile("looks-picks.html", SNIPPET.replace("<title>", '<meta name="design-round" content="exempt: x"><title>'));
  assert.equal(gateAt(withReceipt({}), { file_path: short, capabilities: { db: {} } }).decision, "deny");
});

test("a round page that is not a picks page is still gated; kill switches DESIGN_ROUND_GATE and PICKS_GATE work and the log line is written", () => {
  const f = tmpFile("summary.html", "<!doctype html><meta name=\"design-round\" content=\"web-r5\"><title>x</title><p>comparison</p>");
  const home = withReceipt({});
  assert.equal(gateAt(home, { file_path: f }).decision, "deny");
  assert.equal(gateAt(home, { file_path: f }, { DESIGN_ROUND_GATE: "off" }).decision, "allow");
  const w = gateAt(home, { file_path: f }, { DESIGN_ROUND_GATE: "warn" });
  assert.equal(w.decision, "allow"); assert.match(w.ctx, /WARN \(DESIGN_ROUND_GATE=warn\)/);
  assert.equal(gateAt(home, { file_path: f }, { PICKS_GATE: "off" }).decision, "allow");
  const log = readFileSync(join(home, ".claude", "state", "picks-gate.jsonl"), "utf8");
  assert.match(log, /no structure receipt/);
});

test("the design-round meta is found whatever the attribute order or quoting (content first, extra attributes, single quotes)", () => {
  const home = withReceipt({});
  for (const tag of ['<meta content="web-r5" name="design-round">', "<meta name='design-round' content='web-r5'>", '<meta data-x="1" name="design-round" id="m" content="web-r5" />']) {
    const f = tmpFile("summary.html", `<!doctype html>${tag}<title>x</title><p>c</p>`);
    assert.equal(gateAt(home, { file_path: f }).decision, "deny", tag);
  }
});
