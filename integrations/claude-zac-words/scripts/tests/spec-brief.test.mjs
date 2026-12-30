// spec-brief: the verbatim-spec brief rule (Zac 2026-12-29, Mazer Daily incident). Proves the checker, the CLI, the dispatch hook and the
// drift markers in the agents/skills fire. Run: node --test ~/.claude/scripts/tests/spec-brief.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const CLAUDE = path.join(here, "..", "..");
const CLI = path.join(CLAUDE, "scripts", "spec-brief.mjs");
const L = require(path.join(CLAUDE, "scripts", "lib", "spec-brief-lib.cjs"));
const gate = require(path.join(CLAUDE, "hooks", "spec-brief-gate.cjs"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "spec-brief-"));
const WORDS = "It's not the endless screen, that's just code for the game. Why are you trying to make a new engine and UI for the game, just use the same one and tweak it to fit the daily.";
const src = path.join(tmp, "words.md");
fs.writeFileSync(src, WORDS + "\n");
const fwd = (p) => p.replace(/\\/g, "/");
const brief = (o = {}) => [
  "# lane brief",
  "## Spec (verbatim)",
  `Spec source: ${fwd(o.src ?? src)}`,
  o.quote ?? "> just use the same one and tweak it to fit the daily.",
  "",
  "## Must-be-true (from the spec)",
  ...(o.must ?? ["- [ ] Daily uses the same engine as Endless and only tweaks values to fit the daily"]),
  "",
].join("\n");
const cli = (args, env = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: { ...process.env, SPEC_BRIEF_HOME: tmp, ...env } });
const write = (name, text) => { const f = path.join(tmp, name); fs.writeFileSync(f, text); return f; };

test("a real quote with a source and a derived checklist passes (exit 0)", () => {
  const r = cli(["check", write("ok.md", brief())]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /spec-brief OK/);
});

test("missing block, empty block and missing checklist all exit 1", () => {
  assert.equal(cli(["check", write("none.md", "# just a task\nbuild the thing\n")]).status, 1);
  assert.equal(cli(["check", write("empty.md", "## Spec (verbatim)\n\n## Must-be-true (from the spec)\n- [ ] something testable here\n")]).status, 1);
  const noItems = cli(["check", write("noitems.md", brief({ must: [] }))]);
  assert.equal(noItems.status, 1);
  assert.match(noItems.stdout, /Must-be-true/);
});

test("a paraphrase is not a substring of the source, so it fails", () => {
  const r = cli(["check", write("para.md", brief({ quote: "> reuse the existing engine and only change the daily values." }))]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not a substring/);
});

test("fragments joined with [...] are each checked", () => {
  const ok = cli(["check", write("frag.md", brief({ quote: "> just code for the game [...] tweak it to fit the daily." }))]);
  assert.equal(ok.status, 0, ok.stdout);
  const bad = cli(["check", write("fragbad.md", brief({ quote: "> just code for the game [...] tweak it to suit the weekly." }))]);
  assert.equal(bad.status, 1);
});

test("no spec source fails unless --allow-unsourced", () => {
  const noSrc = brief().replace(/^Spec source:.*\n/m, "");
  const f = write("nosrc.md", noSrc);
  assert.equal(cli(["check", f]).status, 1);
  assert.equal(cli(["check", f, "--allow-unsourced"]).status, 0);
  assert.equal(cli(["check", write("nosrc2.md", noSrc), "--source", src]).status, 0);
});

test("template placeholders and unrelated checklist items fail", () => {
  const tpl = cli(["template"]).stdout;
  assert.equal(cli(["check", write("tpl.md", tpl)]).status, 1);
  const r = cli(["check", write("unrel.md", brief({ must: ["- [ ] The login button turns purple on hover"] }))]);
  assert.equal(r.status, 1);
});

test("NO-SPEC needs a real reason and cannot be combined with a quote", () => {
  const ok = "## Spec (verbatim)\nNO-SPEC: maintenance lane, authority is the Playbook weekly digest item 3\n\n## Must-be-true (from the spec)\n- [ ] the stale generated export is regenerated and tests pass\n";
  const r = checkNo(ok);
  assert.equal(r.ok, true, JSON.stringify(r.problems));
  assert.ok(r.noSpec);
  assert.equal(checkNo("## Spec (verbatim)\nNO-SPEC: because\n\n## Must-be-true (from the spec)\n- [ ] something testable here\n").ok, false);
  assert.equal(checkNo("## Spec (verbatim)\nNO-SPEC: maintenance lane, authority is the Playbook weekly digest item 3\n> just use the same one\n\n## Must-be-true (from the spec)\n- [ ] something testable here\n").ok, false);
});
function checkNo(text) { return L.checkBrief(text, { cwd: tmp }); }

test("save writes a Spec source file under the state dir and prints its path", () => {
  const r = cli(["save", "lane-x", "--text", WORDS, "--unverified", "test fixture words, not typed by Zac in any session"]);
  assert.equal(r.status, 0, r.stderr);
  const p = r.stdout.trim();
  assert.ok(fs.existsSync(p), p);
  assert.equal(fs.readFileSync(p, "utf8").includes("tweak it to fit the daily"), true);
  assert.match(fs.readFileSync(p, "utf8"), /UNVERIFIED-SPEC/, "Zac 2026-12-30: an unverified save is marked, never passed off as his words");
});

test("usage errors exit 2", () => {
  assert.equal(cli([]).status, 2);
  assert.equal(cli(["check"]).status, 2);
});

// ---- dispatch hook ----
const call = (type, prompt, tool = "Agent") => ({ tool_name: tool, cwd: tmp, tool_input: { subagent_type: type, prompt, description: "t" } });

// A fake zac-words home: one transcript whose first line is WORDS typed as a user row, so a source can be SEALED against it (spec-brief.mjs save --where).
const ZSID = "deadbeef-1111-4222-8333-444455556666";
const zwhome = fs.mkdtempSync(path.join(tmp, "zwhome-"));
fs.mkdirSync(path.join(zwhome, "projects", "C--proj"), { recursive: true });
fs.writeFileSync(path.join(zwhome, "projects", "C--proj", ZSID + ".jsonl"), JSON.stringify({ type: "user", timestamp: "2026-12-30T00:00:00Z", message: { role: "user", content: WORDS } }) + "\n");
const zwLib = require(path.join(CLAUDE, "scripts", "zac-words-lib.cjs"));
const sealed = zwLib.sealSpec(WORDS, [`${ZSID.slice(0, 8)}:L1`], zwhome);
const sealedSrc = sealed.ok ? write("sealed.md", sealed.text) : null;
const withZw = (fn) => { const prev = process.env.ZAC_WORDS_HOME; process.env.ZAC_WORDS_HOME = zwhome; try { return fn(); } finally { if (prev === undefined) delete process.env.ZAC_WORDS_HOME; else process.env.ZAC_WORDS_HOME = prev; } };

test("fixture: the fake zac-words home seals WORDS and the sealed source verifies", () => {
  assert.equal(sealed.ok, true, JSON.stringify(sealed));
  assert.equal(withZw(() => zwLib.specStatus(fs.readFileSync(sealedSrc, "utf8"))).state, "verified");
  assert.equal(zwLib.specStatus(fs.readFileSync(src, "utf8")).state, "unreceipted");
});

test("hook: applies only to lane-worker / card-worker / reviewer", () => {
  assert.equal(gate.decide(call("Explore", "no block")).applies, false);
  assert.equal(gate.decide({ tool_name: "Bash", tool_input: { command: "ls" } }).applies, false);
  for (const t of ["lane-worker", "card-worker", "reviewer"]) assert.equal(gate.decide(call(t, "no block")).applies, true, t);
});

test("hook: a brief without the block is not ok, with the block it is ok", () => {
  assert.equal(gate.decide(call("lane-worker", "build the daily screen")).ok, false);
  assert.equal(gate.decide(call("lane-worker", brief())).ok, true);
  assert.equal(gate.decide(call("reviewer", brief({ quote: "> reuse the engine with different values" }), "Task")).ok, false);
});

test("hook: process output is a deny after the rollout date, a warn before, nothing when off", () => {
  const hook = path.join(CLAUDE, "hooks", "spec-brief-gate.cjs");
  const input = JSON.stringify(call("lane-worker", "build the daily screen"));
  const run = (env) => spawnSync(process.execPath, [hook], { input, encoding: "utf8", env: { ...process.env, SPEC_BRIEF_GATE_HOME: tmp, ...env } });
  const deny = JSON.parse(run({ SPEC_BRIEF_GATE: "deny" }).stdout);
  assert.equal(deny.hookSpecificOutput.permissionDecision, "deny");
  assert.match(deny.hookSpecificOutput.permissionDecisionReason, /Spec \(verbatim\)/);
  // The Fix line must name the receipt step: it said `save <lane> --text` with no --where for a day after save started refusing that (2026-12-30).
  assert.match(deny.hookSpecificOutput.permissionDecisionReason, /--where <sid8>:L<line>/);
  assert.match(deny.hookSpecificOutput.permissionDecisionReason, /--require-receipt/);
  const warn = JSON.parse(run({ SPEC_BRIEF_GATE: "warn" }).stdout);
  assert.equal(warn.hookSpecificOutput.permissionDecision, undefined);
  assert.match(warn.hookSpecificOutput.additionalContext, /WARN/);
  assert.equal(run({ SPEC_BRIEF_GATE: "off" }).stdout, "");
  // The quiet path is a SEALED source (zac-words receipt verified against the transcript); an unreceipted one draws a NOTE (next test).
  const passing = spawnSync(process.execPath, [hook], { input: JSON.stringify(call("lane-worker", brief({ src: sealedSrc }))), encoding: "utf8", env: { ...process.env, SPEC_BRIEF_GATE_HOME: tmp, ZAC_WORDS_HOME: zwhome, SPEC_BRIEF_GATE: "deny" } });
  assert.equal(passing.stdout, "");
});

test("hook: a passing brief whose Spec source has no zac-words receipt draws a NOTE, never a block, in every mode but off", () => {
  const hook = path.join(CLAUDE, "hooks", "spec-brief-gate.cjs");
  const run = (prompt, env = {}) => spawnSync(process.execPath, [hook], { input: JSON.stringify(call("lane-worker", prompt)), encoding: "utf8", env: { ...process.env, SPEC_BRIEF_GATE_HOME: tmp, ZAC_WORDS_HOME: zwhome, ...env } });
  const d = withZw(() => gate.decide(call("lane-worker", brief())));
  assert.equal(d.ok, true, "an unreceipted legacy source still passes");
  assert.ok(d.notes.some((n) => /no zac-words receipt/.test(n)), JSON.stringify(d.notes));
  for (const mode of ["deny", "warn"]) {
    const r = run(brief(), { SPEC_BRIEF_GATE: mode });
    const out = JSON.parse(r.stdout);
    assert.equal(out.hookSpecificOutput.permissionDecision, undefined, `${mode}: a note must never carry a decision`);
    assert.match(out.hookSpecificOutput.additionalContext, /NOTE \(spec-brief-gate, never blocks/);
    assert.match(out.hookSpecificOutput.additionalContext, /--where <sid8>:L<line>/);
    assert.match(out.hookSpecificOutput.additionalContext, /UNVERIFIED/);
  }
  assert.equal(run(brief(), { SPEC_BRIEF_GATE: "off" }).stdout, "");
  const quiet = withZw(() => gate.decide(call("lane-worker", brief({ src: sealedSrc }))));
  assert.equal(quiet.ok, true);
  assert.deepEqual(quiet.notes, []);
  // Editing a sealed source after it was verified is a block, not a note (the seal re-reads the transcript and the body hash).
  const tamperedSrc = write("sealed-tampered.md", sealed.text + "Also add a purple button.\n");
  const t = withZw(() => gate.decide(call("lane-worker", brief({ src: tamperedSrc }))));
  assert.equal(t.ok, false);
  assert.match(t.problems.join(" "), /no longer matches Zac's typed words/);
});

test("hook: mode defaults to warn before the deny date and deny on or after it; bad stdin never blocks", () => {
  const prev = process.env.SPEC_BRIEF_GATE; delete process.env.SPEC_BRIEF_GATE;
  const prevHome = process.env.SPEC_BRIEF_GATE_HOME; process.env.SPEC_BRIEF_GATE_HOME = fs.mkdtempSync(path.join(tmp, "empty-"));
  try {
    assert.equal(gate.modeNow(new Date("2026-12-30T00:00:00Z")), "warn");
    assert.equal(gate.modeNow(new Date(gate.DENY_AFTER + "T00:00:00Z")), "deny");
  } finally { if (prev !== undefined) process.env.SPEC_BRIEF_GATE = prev; if (prevHome !== undefined) process.env.SPEC_BRIEF_GATE_HOME = prevHome; else delete process.env.SPEC_BRIEF_GATE_HOME; }
  const r = spawnSync(process.execPath, [path.join(CLAUDE, "hooks", "spec-brief-gate.cjs")], { input: "{not json", encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

test("settings.json wires the hook on Agent|Task", () => {
  const s = JSON.parse(fs.readFileSync(path.join(CLAUDE, "settings.json"), "utf8").replace(/^﻿/, ""));
  const hit = s.hooks.PreToolUse.find((e) => e.matcher === "Agent|Task" && e.hooks.some((h) => /spec-brief-gate\.cjs/.test(h.command)));
  assert.ok(hit, "spec-brief-gate.cjs must be registered under matcher Agent|Task in settings.json");
});

// ---- drift: the rule must stay written where workers and coordinators read it ----
const read = (rel) => fs.readFileSync(path.join(CLAUDE, rel), "utf8");
test("drift: lane-worker, reviewer, project-batch, options-page, self-healing-loop, variant-reuse carry the spec rule", () => {
  const need = (rel, ...res) => { const t = read(rel); for (const re of res) assert.match(t, re, `${rel} lost ${re}`); };
  need("agents/lane-worker.md", /Step 00: spec gate/, /spec-brief\.mjs check/, /blocked: brief has no verbatim spec block/, /variant-reuse/, /preview-check\.mjs run/);
  need("agents/reviewer.md", /Spec gate/, /spec-brief\.mjs check/, /HOLD/, /second copy of core/);
  need("skills/project-batch/SKILL.md", /## Spec \(verbatim\)/, /## Must-be-true \(from the spec\)/, /spec-brief\.mjs/, /variant-reuse/);
  need("skills/options-page/SKILL.md", /## Spec \(verbatim\)/, /spec-brief\.mjs check/, /preview-check\.mjs run/, /0b\. \*\*Spec \+ preview receipt/);
  need("skills/self-healing-loop/SKILL.md", /compare against the spec's own words/);
  need("skills/closeout/SKILL.md", /Variant-reuse and spec proof/);
  need("skills/engineering-workflows/SKILL.md", /`variant-reuse`/);
  need("skills/variant-reuse/SKILL.md", /core-reuse-check/, /coreReuse/, /exit 3|Exit 0 clean.*3 findings/s, /parity-receipt\.v1/, /new mode/);
});

test("drift: the five profiles list variant-reuse as a companion skill and mazer declares the parity gate", () => {
  for (const id of ["mazer", "fitness", "web", "atlas", "playbook"]) {
    const p = JSON.parse(fs.readFileSync(path.join(CLAUDE, "profiles", `${id}.json`), "utf8").replace(/^﻿/, ""));
    assert.ok((p.extra?.companionSkills || []).includes("variant-reuse"), `${id} companionSkills`);
  }
  const m = JSON.parse(fs.readFileSync(path.join(CLAUDE, "profiles", "mazer.json"), "utf8").replace(/^﻿/, ""));
  assert.equal(m.gates.parity, "npm run test:parity");
  assert.deepEqual(m.gates.parityModes, ["daily"]);
  assert.match(m.gates.parityNote, /NOT YET LIVE|LIVE on main/); // the note flipped to LIVE when PR 958 merged (2026-12-29)
});
