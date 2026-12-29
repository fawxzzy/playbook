// Tests for the anti-stall rule: scripts/open-work-lib.cjs, scripts/open-work.mjs, hooks/open-work-gate.cjs, hooks/open-work-start.cjs.
// Run: node --test ~/.claude/scripts/tests/open-work.test.mjs
// The "replay" tests feed the three real 2026-12-29 stall situations (reconstructed from the forensics: reply text, helper and cron
// state at the Stop; the open-work records are RECONSTRUCTED from each session's Done means, they did not exist then) through the
// old reply gate (stop-wrap judge: PASS) and the new open-work gate (BLOCK).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "..");
const L = require(path.join(root, "scripts", "open-work-lib.cjs"));
const wrap = require(path.join(root, "hooks", "stop-wrap.cjs"));
const gateFile = path.join(root, "hooks", "open-work-gate.cjs");
const startFile = path.join(root, "hooks", "open-work-start.cjs");
const cliFile = path.join(root, "scripts", "open-work.mjs");

const tmpHome = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "open-work-")); process.env.OPEN_WORK_HOME = d; return d; };
const T0 = Date.parse("2026-12-29T09:42:23Z");
const mkRec = (sid, texts, extra = {}) => ({ ...L.newRecord(sid, { project: "playbook", doneMeans: texts.join("; "), items: texts }), ...extra });
const stopInput = (o = {}) => ({ hook_event_name: "Stop", session_id: "ccb117ac-0000", background_tasks: [], session_crons: [], last_assistant_message: "[Playbook] all merged. No action needed.", ...o });
const run = (file, input, env = {}) => spawnSync(process.execPath, [file], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, ...env } });

test("decide: no record, all done, parked for Zac => allow", () => {
  tmpHome();
  assert.equal(L.decide(stopInput(), null, T0).why, "no-record");
  const done = mkRec("a", ["x item"]); done.items[0].state = "done";
  assert.equal(L.decide(stopInput(), done, T0).why, "all-done");
  const park = mkRec("a", ["x item"]); park.items[0].state = "zac";
  assert.equal(L.decide(stopInput(), park, T0).why, "parked-for-zac");
});

test("decide: open item, no helper, no wake => block; capped at 2 per episode; next episode blocks again", () => {
  tmpHome();
  const r = mkRec("a", ["finish the build"]);
  assert.equal(L.decide(stopInput(), r, T0).action, "block");
  assert.equal(L.decide(stopInput(), r, T0 + 60_000).action, "block");
  const third = L.decide(stopInput(), r, T0 + 120_000);
  assert.equal(third.action, "allow"); assert.equal(third.why, "gate-exhausted");
  assert.equal(L.decide(stopInput(), r, T0 + 31 * 60_000).action, "block", "a new stall episode 31 min later blocks again");
  r.items[0].text = "finish the build and the docs"; // progress changes the item set: counter resets
  assert.equal(L.decide(stopInput(), r, T0 + 31 * 60_000 + 1000).action, "block");
});

test("decide: a running subagent allows; stale helpers stop allowing (agent 90 min, shell 30 min)", () => {
  tmpHome();
  const agent = { background_tasks: [{ type: "subagent", status: "running", description: "build the thing" }] };
  const shell = { background_tasks: [{ type: "shell", status: "running", command: "pnpm test" }] };
  const r = mkRec("a", ["wait for tests"]);
  assert.equal(L.decide(stopInput(agent), r, T0).why, "helper");
  assert.equal(L.decide(stopInput(agent), r, T0 + 89 * 60_000).why, "helper");
  assert.equal(L.decide(stopInput(agent), r, T0 + 91 * 60_000).action, "block");
  const r2 = mkRec("b", ["wait for tests"]);
  assert.equal(L.decide(stopInput(shell), r2, T0).why, "helper");
  assert.equal(L.decide(stopInput(shell), r2, T0 + 29 * 60_000).why, "helper");
  assert.equal(L.decide(stopInput(shell), r2, T0 + 31 * 60_000).action, "block");
  const kept = { background_tasks: [{ type: "shell", status: "running", command: "node devserver.mjs ensure" }] };
  assert.equal(L.decide(stopInput(kept), mkRec("c", ["x item"]), T0).action, "block", "a dev server kept on purpose is not work");
  const finished = { background_tasks: [{ type: "subagent", status: "completed", description: "done one" }] };
  assert.equal(L.decide(stopInput(finished), mkRec("d", ["x item"]), T0).action, "block");
});

test("decide: a wake within 30 min allows; the 3-hourly watch cron does not", () => {
  tmpHome();
  const at = new Date(T0); // local time of the stop
  const m = (k) => { const d = new Date(T0 + k * 60000); return `${d.getMinutes()} ${d.getHours()} * * *`; };
  const r = mkRec("a", ["finish it"]);
  assert.equal(L.decide(stopInput({ session_crons: [{ cron: m(12) }] }), r, T0).why, "wake");
  assert.equal(L.decide(stopInput({ session_crons: [{ nextFireAt: new Date(T0 + 20 * 60000).toISOString() }] }), mkRec("b", ["finish it"]), T0).why, "wake");
  assert.equal(L.decide(stopInput({ session_crons: [{ cron: m(45) }] }), mkRec("c", ["finish it"]), T0).action, "block", "45 min away is too far");
  const watch = `${at.getMinutes()} */3 * * *`; // the Playbook 3-hourly watch: fires on the minute, 3 h apart
  assert.equal(L.decide(stopInput({ session_crons: [{ cron: watch }] }), mkRec("d", ["finish it"]), T0).action, "block", "a 3-hourly cron is not a wake for 'work left'");
  assert.equal(L.decide(stopInput({ session_crons: [{ weird: true }, null, "x"] }), mkRec("e", ["finish it"]), T0).action, "block", "unknown cron rows count as no wake");
});

test("minutesToCron handles lists, ranges, steps and day-of-week", () => {
  const base = new Date(2026, 11, 29, 9, 40, 0).getTime(); // Tue 2026-12-29 09:40 local
  assert.equal(L.minutesToCron("45 9 * * *", base), 5);
  assert.equal(L.minutesToCron("*/10 * * * *", base), 10);
  assert.equal(L.minutesToCron("50,55 9 * * 2", base), 10);
  assert.equal(L.minutesToCron("50 9 * * 3", base), null, "wrong weekday");
  assert.equal(L.minutesToCron("0 */3 * * *", base), null);
  assert.equal(L.minutesToCron("nonsense", base), null);
});

test("evidenceError rejects empty proof", () => {
  assert.ok(L.evidenceError("done")); assert.ok(L.evidenceError("")); assert.ok(L.evidenceError("ok."));
  assert.equal(L.evidenceError("PR #250 merged ce3cc08c, CI 8/8 green"), "");
});

test("contract line seeds the record; an unclosed record is kept; a closed one is replaced", () => {
  tmpHome();
  const f = path.join(process.env.OPEN_WORK_HOME, "t.jsonl");
  const line = (text) => JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });
  fs.writeFileSync(f, [line("[Playbook] Understood: fix the stalling | Done means: gate merged; wake mod installed; proof shown"), line("later reply")].join("\n"));
  const input = { session_id: "s1", transcript_path: f, cwd: "C:/x/playbook" };
  const rec = L.ensureRecord(input);
  assert.equal(rec.items.length, 3); assert.equal(rec.project, "playbook"); assert.ok(L.openItems(rec).length === 3);
  assert.equal(L.ensureRecord(input).items.length, 3, "same contract does not reseed");
  fs.appendFileSync(f, "\n" + line("Understood: second task | Done means: part one; part two"));
  assert.equal(L.ensureRecord(input).items.length, 5, "second contract while open adds its items");
  const r = L.load("s1"); r.items.forEach((i) => { i.state = "done"; }); L.save(r);
  fs.appendFileSync(f, "\n" + line("Understood: third task | Done means: only one thing"));
  const again = L.ensureRecord(input);
  assert.equal(again.items.length, 1, "closed record + new contract starts fresh");
});

test("gate hook: blocks a stalled stop, logs it, fails open on garbage, honours the kill switches", () => {
  const home = tmpHome();
  L.save(mkRec("ccb117ac-0000", ["merge the stall fix", "run the Playbook re-pins"]));
  const env = { OPEN_WORK_HOME: home };
  const res = run(gateFile, stopInput(), env);
  const out = JSON.parse(res.stdout);
  assert.equal(out.decision, "block"); assert.match(out.reason, /OPEN WORK/); assert.match(out.reason, /open-work\.mjs done/);
  const rows = fs.readFileSync(path.join(home, "state", "open-work-gate.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(rows.at(-1).decision, "block");
  assert.equal(run(gateFile, "{not json", env).stdout, "", "garbage input: no output, exit 0");
  assert.equal(run(gateFile, stopInput({ hook_event_name: "SubagentStop" }), env).stdout, "", "SubagentStop never blocks");
  assert.equal(run(gateFile, stopInput(), { ...env, OPEN_WORK_GATE: "off" }).stdout, "");
  assert.equal(JSON.parse(run(gateFile, stopInput({ session_id: "ccb117ac-0000" }), { ...env, OPEN_WORK_GATE: "warn" }).stdout || "{}").decision, undefined, "warn mode logs only");
  fs.writeFileSync(path.join(home, "state", "open-work", "_off"), "x");
  assert.equal(run(gateFile, stopInput(), env).stdout, "", "kill-switch file");
});

test("start hook: adopts the record across /clear by CLAUDE_PID and prints the open items", () => {
  const home = tmpHome();
  L.save(mkRec("ccb117ac-0000-old", ["finish step 4", "finish step 5"]));
  fs.mkdirSync(path.join(home, "handoffs"), { recursive: true });
  fs.writeFileSync(path.join(home, "handoffs", "pending-ccb117ac.json"), JSON.stringify({ sid: "ccb117ac", pid: "4242", at: Date.now() }));
  const res = run(startFile, { hook_event_name: "SessionStart", source: "clear", session_id: "newsid-1111" }, { OPEN_WORK_HOME: home, CLAUDE_PID: "4242" });
  const ctx = JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
  assert.match(ctx, /finish step 4/); assert.match(ctx, /adopted from ccb117ac/);
  const adopted = L.load("newsid-1111");
  assert.equal(adopted.adoptedFrom, "ccb117ac-0000-old"); assert.equal(L.openItems(adopted).length, 2);
  const other = run(startFile, { hook_event_name: "SessionStart", source: "clear", session_id: "unrelated-2222" }, { OPEN_WORK_HOME: home, CLAUDE_PID: "9999" });
  assert.equal(other.stdout, "", "a different Claude process does not adopt it");
});

test("handoffSections: Intent is generated from the record so it is never MISSING", () => {
  tmpHome();
  L.save(mkRec("ccb117ac-0000", ["merge the fix", "re-pin Mazer"], { doneMeans: "fix merged and Mazer re-pinned" }));
  const s = L.handoffSections("ccb117ac");
  assert.match(s.intent, /DONE MEANS: fix merged/); assert.match(s.section, /2 open/); assert.equal(s.open, 2);
  assert.equal(L.handoffSections("deadbeef"), null);
});

test("CLI: begin, done needs evidence, park refuses a plan approval, show", () => {
  const home = tmpHome();
  const cli = (...a) => spawnSync(process.execPath, [cliFile, ...a], { encoding: "utf8", env: { ...process.env, OPEN_WORK_HOME: home, CLAUDE_CODE_SESSION_ID: "cli-sess-1" } });
  assert.match(cli("begin", "--done-means", "build it; ship it").stdout, /0\/2 done/);
  assert.equal(cli("done", "i1", "--evidence", "ok").status, 2);
  assert.match(cli("done", "i1", "--evidence", "PR #1 merged, CI 8/8 green").stdout, /1\/2 done/);
  assert.equal(cli("park", "i2", "--need", "approve the queue").status, 2, "plan approval is not a Zac step");
  assert.match(cli("park", "i2", "--need", "type the SMS code Dice sends to his phone").stdout, /parked for Zac/);
  assert.match(cli("show").stdout, /needs Zac/);
  assert.match(cli("off").stdout, /OFF/); assert.match(cli("on").stdout, /ON/);
});

// ---- replay: the three real stalls, old gate vs new gate -------------------------------------------------------------------------------
test("REPLAY Playbook 2026-12-29 09:42:23 UTC: 'all three re-pins merged ... no action needed', 0 helpers, only the 3-hourly watch cron", () => {
  tmpHome();
  const input = stopInput({ last_assistant_message: "[Playbook] All three re-pins merged on green exact heads and the workers are stopped. No action needed.", session_crons: [{ cron: new Date(T0).getMinutes() + " */3 * * *" }] });
  assert.deepEqual(wrap.judge(input).reasons, [], "the old reply gate passed it (stop-wrap.jsonl:2876)");
  const rec = mkRec("ccb117ac", ["step 4 re-pins and join", "step 5 part 2", "Daily-lesson pieces", "Mazer vendor PR", "#113 follow-ups", "Fitness and website deploy decision"]);
  const v = L.decide(input, rec, T0);
  assert.equal(v.action, "block"); assert.match(v.reason, /Fitness and website deploy decision/);
});
test("REPLAY Job 2026-12-29 04:20:31 UTC: 'Needs you: approve the fill queue', 0 helpers", () => {
  tmpHome();
  const input = stopInput({ session_id: "91347494", last_assistant_message: "[Job] Prompt-free work is done.\n\nNeeds you: approve the fill queue (6 forms) before I start." });
  const rec = mkRec("91347494", ["run the fill queue", "log each submit"]);
  assert.equal(L.decide(input, rec, T0).action, "block", "the new gate does not care what the reply says: items are open and nothing runs");
});
test("REPLAY Mazer 2026-12-29 07:35:18 UTC: 'Waiting on: two background shells carried over', shells counted as running", () => {
  tmpHome();
  const shells = { session_id: "c486da7a", last_assistant_message: "[Mazer] Waiting on: two background shells carried over from before the clear.", background_tasks: [{ type: "shell", status: "running", command: "node scripts/a.mjs" }, { type: "shell", status: "running", command: "node scripts/b.mjs" }] };
  const rec = mkRec("c486da7a", ["build the parity script", "land the Daily lane"]);
  assert.equal(L.decide(stopInput(shells), rec, T0).why, "helper", "the gate alone allows the first stop: shells really are running as far as it can tell");
  assert.equal(L.decide(stopInput(shells), rec, T0 + 31 * 60_000).action, "block", "but a shell wait with no item progress stops counting after 30 min; the wake mod resumes an idle session at 25 min");
});

test("handoff.js render: Open work section appears, fills a missing Intent, and the inject never clips it", () => {
  tmpHome();
  L.save(mkRec("ccb117ac-0000", ["merge the fix", "re-pin Mazer"], { doneMeans: "fix merged and Mazer re-pinned" }));
  const h = require(path.join(root, "hooks", "handoff.js"));
  const ow = L.handoffSections("ccb117ac");
  const d = { title: "t", cwd: "C:/x", model: "m", ctx: 1000, sid: "ccb117ac-0000", carried: { "## Intent / decisions / next": ow.intent }, openWork: ow, openAsks: [], running: [], asks: ["a"], lastAssistant: "x", edited: new Map(), prs: new Set(), agents: [] };
  const md = h.render(d, "test");
  assert.match(md, /## Intent \/ decisions \/ next\nFrom the open-work record/); assert.match(md, /## Open work \(record ccb117ac; 2 open/);
  assert.ok(!/MISSING/.test(md), "Intent is not MISSING");
  const inj = h.buildInject(md, { cap: 900 });
  assert.match(String(inj.text || inj), /## Open work/, "the fixed section survives a tight cap");
});
