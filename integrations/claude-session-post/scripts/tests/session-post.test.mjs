// Tests for "sessions post to the owner": scripts/session-post-lib.cjs, scripts/session-post.mjs, hooks/session-post-gate.cjs.
// Run: node --test ~/.claude/scripts/tests/session-post.test.mjs
// Replays the 2026-12-29 silences: Job finished at 4:33 PM ET and Finance went live ~11 PM with no word to the owner. In both the
// open-work record ended with every item done (and, for need-him, items parked) and the transcript held no PushNotification call.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "..");
const W = require(path.join(root, "scripts", "open-work-lib.cjs"));
const P = require(path.join(root, "scripts", "session-post-lib.cjs"));
const gateFile = path.join(root, "hooks", "session-post-gate.cjs");
const cliFile = path.join(root, "scripts", "session-post.mjs");

const tmpHome = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "session-post-")); process.env.OPEN_WORK_HOME = d; return d; };
const NOW = Date.now();
const mkRec = (sid, texts, project = "finance") => W.newRecord(sid, { project, doneMeans: texts.join("; "), items: texts });
const finish = (rec, ago = 60_000) => { rec.items.forEach((i) => { i.state = "done"; i.evidence = "PR 21 merged, deployed ccc23ca"; i.doneAt = new Date(NOW - ago).toISOString(); }); return rec; };
const park = (rec, idx, needText) => { rec.items[idx].state = "zac"; rec.items[idx].need = needText; return rec; };
const user = (text) => ({ type: "user", message: { role: "user", content: text }, timestamp: new Date(NOW - 5000).toISOString() });
const toolResult = () => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } });
const asst = (...blocks) => ({ type: "assistant", message: { role: "assistant", content: blocks }, timestamp: new Date(NOW - 1000).toISOString() });
const push = () => asst({ type: "tool_use", id: "p", name: "PushNotification", input: { message: "x" } });
const say = (t) => asst({ type: "text", text: t });
const transcript = (...rows) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sp-tr-")), "t.jsonl"); fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join("\n") + "\n"); return f; };
const stopIn = (sid, tp, o = {}) => ({ hook_event_name: "Stop", session_id: sid, transcript_path: tp, ...o });
const runGate = (input, env = {}) => spawnSync(process.execPath, [gateFile], { input: typeof input === "string" ? input : JSON.stringify(input), encoding: "utf8", env: { ...process.env, ...env } });

test("eventsDue: nothing for no record / empty / open items; finish when all done; need when parked", () => {
  tmpHome();
  assert.deepEqual(P.eventsDue(null), []);
  assert.deepEqual(P.eventsDue(mkRec("a", ["x"])), []); // open item: not finished, not parked
  const f = P.eventsDue(finish(mkRec("a", ["x", "y"])));
  assert.equal(f.length, 1); assert.equal(f[0].event, "finish"); assert.match(f[0].text, /^\[finance\] done, 2 items/); assert.ok(f[0].text.length <= 200);
  const n = P.eventsDue(park(mkRec("a", ["x", "y"]), 0, "type the SMS code Dice sends to your phone"));
  assert.equal(n.length, 1); assert.equal(n[0].event, "need"); assert.match(n[0].text, /needs you: type the SMS code/);
});

test("eventsDue: a finish older than 3 h is history; need key changes when the parked set changes", () => {
  tmpHome();
  assert.deepEqual(P.eventsDue(finish(mkRec("a", ["x"]), 4 * 3600_000)), []);
  const r = park(mkRec("a", ["x", "y"]), 0, "sign in");
  const k1 = P.eventsDue(r)[0].key;
  park(r, 1, "enter the code");
  assert.notEqual(P.eventsDue(r)[0].key, k1);
});

test("replay: Finance went live, all items done, no push in the turn => BLOCK with the PushNotification instruction", () => {
  tmpHome();
  const rec = finish(mkRec("fin", ["install + account screens live", "Web fcc44c3 live"]));
  const tp = transcript(user("go"), asst({ type: "tool_use", name: "Bash", input: { command: "node x" } }), toolResult(), say("[Finance] live."));
  const v = P.decide(stopIn("fin", tp), rec, P.empty("fin"));
  assert.equal(v.action, "block"); assert.equal(v.why, "finish");
  assert.match(v.reason, /PushNotification/); assert.match(v.reason, /select:PushNotification/);
});

test("replay: Job finished, owner must act (parked forms) => BLOCK with the need line", () => {
  tmpHome();
  const rec = park(finish(mkRec("job", ["batch rows", "forms", "tracker"], "job")), 1, "submit the four parked forms");
  rec.items[1].state = "zac";
  const v = P.decide(stopIn("job", transcript(user("go"), say("done"))), rec, P.empty("job"));
  assert.equal(v.action, "block"); assert.equal(v.why, "need"); assert.match(v.reason, /needs you: submit the four parked forms/);
});

test("decide: PushNotification in the current turn => allow and report the keys as satisfied; an earlier turn does not count", () => {
  tmpHome();
  const rec = finish(mkRec("fin", ["a"]));
  const inTurn = transcript(user("go"), push(), toolResult(), say("[Finance] done"));
  const v = P.decide(stopIn("fin", inTurn), rec, P.empty("fin"));
  assert.equal(v.action, "allow"); assert.equal(v.why, "posted-in-turn"); assert.equal(v.satisfied.length, 1);
  const oldTurn = transcript(user("a"), push(), say("x"), user("go"), say("[Finance] done"));
  assert.equal(P.decide(stopIn("fin", oldTurn), rec, P.empty("fin")).action, "block");
});

test("decide: system-reminder, task-notification and tool_result user rows are not a new turn", () => {
  tmpHome();
  const rec = finish(mkRec("fin", ["a"]));
  const tp = transcript(user("go"), push(), user("<system-reminder>background</system-reminder>"), toolResult(), user("<task-notification>x</task-notification>"), say("done"));
  assert.equal(P.decide(stopIn("fin", tp), rec, P.empty("fin")).why, "posted-in-turn");
});

test("decide: blocks once per event key; allowed afterwards (already-asked); a posted key never blocks again", () => {
  tmpHome();
  const rec = finish(mkRec("fin", ["a"]));
  const tp = transcript(user("go"), say("done"));
  const st = P.empty("fin");
  const v1 = P.decide(stopIn("fin", tp), rec, st);
  assert.equal(v1.action, "block");
  st.blocked[v1.keys[0]] = NOW;
  assert.equal(P.decide(stopIn("fin", tp), rec, st).why, "already-asked");
  st.posted.push({ key: v1.keys[0], event: "finish", at: new Date().toISOString(), via: "cli" });
  assert.equal(P.decide(stopIn("fin", tp), rec, st).why, "already-posted");
  const later = P.decide(stopIn("fin", tp), rec, { ...P.empty("fin"), blocked: { [v1.keys[0]]: NOW - 7 * 3600_000 } });
  assert.equal(later.action, "block"); // the one-block memory expires after 6 h
});

test("decide: missing or unreadable transcript still blocks once (cannot prove a post); torn tail line is skipped", () => {
  tmpHome();
  const rec = finish(mkRec("fin", ["a"]));
  assert.equal(P.decide(stopIn("fin", undefined), rec, P.empty("fin")).action, "block");
  assert.equal(P.decide(stopIn("fin", "C:/nope/none.jsonl"), rec, P.empty("fin")).action, "block");
  const f = transcript(user("go"), push());
  fs.appendFileSync(f, '{"type":"assistant","mess');
  assert.equal(P.decide(stopIn("fin", f), rec, P.empty("fin")).why, "posted-in-turn");
});

test("quietDue: only with unfinished work, idle at least 1 h, no post since going idle, one prompt per idle episode", () => {
  tmpHome();
  const open = mkRec("a", ["x"]);
  const idle = NOW - 61 * 60_000;
  assert.equal(P.quietDue({ rec: open, st: P.empty("a"), idleSince: idle, nowMs: NOW }).quiet, true);
  assert.equal(P.quietDue({ rec: open, st: P.empty("a"), idleSince: NOW - 30 * 60_000, nowMs: NOW }).reason, "not-quiet-yet");
  assert.equal(P.quietDue({ rec: finish(mkRec("a", ["x"])), st: P.empty("a"), idleSince: idle, nowMs: NOW }).reason, "nothing-unfinished");
  assert.equal(P.quietDue({ rec: null, st: P.empty("a"), idleSince: idle, nowMs: NOW }).reason, "no-record");
  assert.equal(P.quietDue({ rec: open, st: P.empty("a"), idleSince: idle, nowMs: NOW, promptedFor: idle + 1000 }).reason, "already-prompted");
  const st = P.empty("a"); st.posted.push({ key: "k", event: "quiet", at: new Date(NOW - 10 * 60_000).toISOString(), via: "x" });
  assert.equal(P.quietDue({ rec: open, st, idleSince: idle, nowMs: NOW }).reason, "posted-since-idle");
  const park1 = park(mkRec("a", ["x"]), 0, "type the code");
  assert.equal(P.quietDue({ rec: park1, st: P.empty("a"), idleSince: idle, nowMs: NOW }).quiet, true); // parked-for-him but silent for an hour
  assert.match(P.quietPrompt(park1, 61), /quiet 61 min.*parked for Zac.*PushNotification.*session-post\.mjs mark --event quiet/s);
});

test("hook end to end: block once with JSON, then mark as posted when the turn holds a push", () => {
  const h = tmpHome();
  const sid = "e2e00000-1111";
  W.save(finish(mkRec(sid, ["a", "b"])));
  const tp = transcript(user("go"), say("[Finance] done"));
  const r1 = runGate(stopIn(sid, tp));
  assert.equal(r1.status, 0);
  const o = JSON.parse(r1.stdout); assert.equal(o.decision, "block"); assert.match(o.reason, /PushNotification/);
  assert.equal(runGate(stopIn(sid, tp)).stdout, "", "second stop in the same state is allowed (one block per event)");
  const sid2 = "e2e00000-2222";
  W.save(finish(mkRec(sid2, ["a"])));
  const tp2 = transcript(user("go"), push(), say("[Finance] done"));
  assert.equal(runGate(stopIn(sid2, tp2)).stdout, "");
  assert.equal(P.load(sid2).posted.length, 1, "the push in the turn is recorded so later turns stay quiet");
  const rows = fs.readFileSync(path.join(h, "state", "session-post.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => r.decision), ["block", "allow", "posted"]);
});

test("hook: fail open on garbage, no record, no session id, SubagentStop, kill switches, warn mode", () => {
  tmpHome();
  assert.equal(runGate("not json{{").stdout, "");
  assert.equal(runGate(stopIn("nope0000-1", undefined)).stdout, "");
  assert.equal(runGate({ hook_event_name: "Stop" }).stdout, "");
  W.save(finish(mkRec("sw000000-1", ["a"])));
  assert.equal(runGate({ ...stopIn("sw000000-1", undefined), hook_event_name: "SubagentStop" }).stdout, "");
  assert.equal(runGate(stopIn("sw000000-1", undefined), { SESSION_POST: "off" }).stdout, "");
  assert.equal(runGate(stopIn("sw000000-1", undefined), { SESSION_POST: "warn" }).stdout, "");
  fs.mkdirSync(P.dirOf(), { recursive: true }); fs.writeFileSync(path.join(P.dirOf(), "_off"), "x");
  assert.equal(runGate(stopIn("sw000000-1", undefined)).stdout, "");
  fs.unlinkSync(path.join(P.dirOf(), "_off"));
  assert.notEqual(runGate(stopIn("sw000000-1", undefined)).stdout, "", "switch off again => it blocks");
});

test("CLI: show lists what is due, mark records the post and the gate then allows", () => {
  tmpHome();
  const sid = "cli00000-1";
  W.save(finish(mkRec(sid, ["a"])));
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: sid };
  const show1 = spawnSync(process.execPath, [cliFile, "show"], { encoding: "utf8", env });
  assert.match(show1.stdout, /\[DUE\]\s+finish/);
  const m = spawnSync(process.execPath, [cliFile, "mark", "--event", "finish", "--via", "phone call"], { encoding: "utf8", env });
  assert.equal(m.status, 0);
  assert.match(spawnSync(process.execPath, [cliFile, "show"], { encoding: "utf8", env }).stdout, /\[posted\]\s+finish/);
  assert.equal(runGate(stopIn(sid, transcript(user("go"), say("x")))).stdout, "");
  assert.equal(spawnSync(process.execPath, [cliFile, "mark", "--event", "bogus"], { encoding: "utf8", env }).status, 2);
});

test("drift: the wake mod's quiet threshold equals the lib's QUIET_MS (one number, two files)", () => {
  const reg = fs.readFileSync(path.join(root, "skills", "open-work-wake", "hooks", "register.ts"), "utf8");
  const m = reg.match(/export const QUIET_MS = (\d+) \* 60_000/);
  assert.ok(m, "register.ts must export QUIET_MS = <minutes> * 60_000");
  assert.equal(Number(m[1]) * 60_000, P.QUIET_MS);
  assert.match(reg, /SESSION_POST_QUIET_MIN/, "the test-only override stays documented in register.ts");
  assert.match(reg, /_off/, "the file kill switch is honored by the mod as well as by the gate");
});

test("settings.json registers the gate beside open-work-gate (a built hook that is not registered never fires)", { skip: !fs.existsSync(path.join(root, "settings.json")) }, () => {
  const s = JSON.parse(fs.readFileSync(path.join(root, "settings.json"), "utf8").replace(/^﻿/, ""));
  const cmds = (s.hooks?.Stop ?? []).flatMap((g) => (g.hooks ?? []).map((h) => h.command));
  assert.ok(cmds.some((c) => /open-work-gate\.cjs/.test(c)), "open-work-gate present");
  assert.ok(cmds.some((c) => /session-post-gate\.cjs/.test(c)), "session-post-gate registered in settings.json Stop");
});
