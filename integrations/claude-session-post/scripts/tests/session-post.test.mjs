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
const push = (id = "p") => asst({ type: "tool_use", id, name: "PushNotification", input: { message: "x" } });
const res = (id, text, isError) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text, ...(isError ? { is_error: true } : {}) }] } });
// The success text is an assumption (no success has ever been seen on this machine); the FAILURE text below is the real 2026-12-30 result, copied from three transcripts.
const pushOk = (id = "p") => res(id, "Notification sent to your phone.");
const PUSH_DISABLED = "Push not sent \u2014 mobile push is disabled in /config.";
const markCall = (id, cmd = "node ~/.claude/scripts/session-post.mjs mark --event finish --via x") => asst({ type: "tool_use", id, name: "Bash", input: { command: cmd } });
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
  const inTurn = transcript(user("go"), push(), pushOk(), say("[Finance] done"));
  const v = P.decide(stopIn("fin", inTurn), rec, P.empty("fin"));
  assert.equal(v.action, "allow"); assert.equal(v.why, "posted-in-turn"); assert.equal(v.satisfied.length, 1);
  const oldTurn = transcript(user("a"), push(), say("x"), user("go"), say("[Finance] done"));
  assert.equal(P.decide(stopIn("fin", oldTurn), rec, P.empty("fin")).action, "block");
});

test("decide: system-reminder, task-notification and tool_result user rows are not a new turn", () => {
  tmpHome();
  const rec = finish(mkRec("fin", ["a"]));
  const tp = transcript(user("go"), push(), user("<system-reminder>background</system-reminder>"), pushOk(), user("<task-notification>x</task-notification>"), say("done"));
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

test("decide: missing or unreadable transcript FAILS OPEN (no guess, no re-block every 6 h); torn tail line is skipped", () => {
  tmpHome();
  const rec = finish(mkRec("fin", ["a"]));
  for (const tp of [undefined, "C:/nope/none.jsonl"]) { const v = P.decide(stopIn("fin", tp), rec, P.empty("fin")); assert.equal(v.action, "allow"); assert.equal(v.why, "no-transcript"); }
  const f = transcript(user("go"), push(), pushOk());
  fs.appendFileSync(f, '{"type":"assistant","mess');
  assert.equal(P.decide(stopIn("fin", f), rec, P.empty("fin")).why, "posted-in-turn");
});

test("the quiet rule has ONE copy (the wake mod's quietDecide); the lib no longer carries a second one", () => {
  assert.equal(P.quietDue, undefined);
  assert.equal(P.quietPrompt, undefined);
});

test("REAL 2026-12-30 shape: a PushNotification whose result says it was not sent (mobile push disabled) is NOT a post: block, name the failure, point to the ledger fallback", () => {
  tmpHome();
  const rec = finish(mkRec("fin", ["a"]));
  const tp = transcript(user("go"), push(), res("p", PUSH_DISABLED), say("[Finance] done"));
  const v = P.decide(stopIn("fin", tp), rec, P.empty("fin"));
  assert.equal(v.action, "block");
  assert.match(v.undelivered, /not sent/);
  assert.match(v.reason, /did NOT go out/); assert.match(v.reason, /ledger\.mjs add needs/); assert.match(v.reason, /--via ledger-only/); assert.match(v.reason, /mobile push/);
  const st = P.empty("fin"); st.blocked[v.keys[0]] = NOW;
  const again = P.decide(stopIn("fin", tp), rec, st);
  assert.equal(again.action, "block"); assert.equal(again.retry, true); assert.match(again.reason, /did NOT go out/); // the push failed AFTER the first block: exactly one retry block
  st.retried = { [v.keys[0]]: NOW };
  const third = P.decide(stopIn("fin", tp), rec, st);
  assert.equal(third.why, "already-asked"); assert.match(third.undelivered, /disabled/); // never a third block; the failure stays in the log
  const okTurn = transcript(user("go"), push(), pushOk(), say("done"));
  assert.equal(P.decide(stopIn("fin", okTurn), rec, st).why, "posted-in-turn", "a push that then went out needs no retry");
  const noPush = transcript(user("go"), say("done"));
  assert.equal(P.decide(stopIn("fin", noPush), rec, { ...P.empty("fin"), blocked: { [v.keys[0]]: NOW } }).why, "already-asked", "no push at all after the first block: no retry (only a FAILED push earns one)");
});

test("a post counts only on success: is_error, a push with no result, and a mark (of any exit) do not satisfy a due key by themselves", () => {
  tmpHome();
  const rec = finish(mkRec("fin", ["a"]));
  const dec = (...rows) => P.decide(stopIn("fin", transcript(user("go"), ...rows, say("done"))), rec, P.empty("fin"));
  assert.equal(dec(push(), res("p", "something broke", true)).action, "block", "is_error");
  assert.equal(dec(push()).action, "block", "no result in the tail");
  assert.equal(dec(markCall("m"), res("m", "Exit code 2\nusage: session-post mark --event")).action, "block", "mark exited 2");
  assert.equal(dec(markCall("m"), res("m", "marked finish")).action, "block", "a mark that exited 0 is not a push: its own state row is what counts (next test), the transcript line never satisfies a due key");
  assert.equal(dec(push("a"), res("a", PUSH_DISABLED), push("b"), pushOk("b")).why, "posted-in-turn", "a later successful push wins");
  assert.equal(dec(push("a"), pushOk("a"), push("b"), res("b", PUSH_DISABLED)).why, "posted-in-turn", "an earlier success still counts");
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
  const tp2 = transcript(user("go"), push(), pushOk(), say("[Finance] done"));
  assert.equal(runGate(stopIn(sid2, tp2)).stdout, "");
  assert.equal(P.load(sid2).posted.length, 1, "the push in the turn is recorded so later turns stay quiet");
  const rows = fs.readFileSync(path.join(h, "state", "session-post.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => r.decision), ["block", "allow", "posted"]);
});

test("hook: fail open on garbage, no record, no session id, no transcript, SubagentStop, kill switches, warn mode", () => {
  tmpHome();
  const none = transcript(user("go"), say("done")); // a real transcript with no post in the turn
  assert.equal(runGate("not json{{").stdout, "");
  assert.equal(runGate(stopIn("nope0000-1", none)).stdout, "");
  assert.equal(runGate({ hook_event_name: "Stop" }).stdout, "");
  W.save(finish(mkRec("sw000000-1", ["a"])));
  assert.equal(runGate(stopIn("sw000000-1", undefined)).stdout, "", "no transcript path: fail open");
  assert.equal(runGate({ ...stopIn("sw000000-1", none), hook_event_name: "SubagentStop" }).stdout, "");
  assert.equal(runGate(stopIn("sw000000-1", none), { SESSION_POST: "off" }).stdout, "");
  assert.equal(runGate(stopIn("sw000000-1", none), { SESSION_POST: "warn" }).stdout, "");
  fs.mkdirSync(P.dirOf(), { recursive: true }); fs.writeFileSync(path.join(P.dirOf(), "_off"), "x");
  assert.equal(runGate(stopIn("sw000000-1", none)).stdout, "");
  fs.unlinkSync(path.join(P.dirOf(), "_off"));
  assert.notEqual(runGate(stopIn("sw000000-1", none)).stdout, "", "switch off again => it blocks");
});

test("hook end to end with the REAL failing result: block once naming the failure, log it as undelivered, never loop", () => {
  const h = tmpHome();
  const sid = "e2e00000-3333";
  W.save(finish(mkRec(sid, ["a"])));
  const tp = transcript(user("go"), push(), res("p", PUSH_DISABLED), say("[Finance] done"));
  const o = JSON.parse(runGate(stopIn(sid, tp)).stdout);
  assert.equal(o.decision, "block"); assert.match(o.reason, /did NOT go out/);
  const o2 = JSON.parse(runGate(stopIn(sid, tp)).stdout);
  assert.equal(o2.decision, "block"); assert.match(o2.reason, /ledger-only/, "the failed push after the first block earns ONE retry block");
  assert.equal(runGate(stopIn(sid, tp)).stdout, "", "then never a third");
  const rows = fs.readFileSync(path.join(h, "state", "session-post.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => r.decision), ["block", "block", "allow"]);
  assert.match(rows[0].undelivered, /not sent/); assert.match(rows[1].undelivered, /not sent/); assert.match(rows[2].undelivered, /not sent/);
  assert.equal(P.load(sid).posted.length, 0, "an undelivered push is never recorded as posted");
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

test("delivered flag: a ledger-only or failed-push mark is recorded delivered:false, a PushNotification mark delivered:true (the quiet clock still counts both)", () => {
  tmpHome();
  const sid = "dlv00000-1";
  W.save(finish(mkRec(sid, ["a"])));
  P.markPosted(sid, ["k1"], "quiet", "ledger-only");
  P.markPosted(sid, ["k2"], "quiet", "PushNotification not sent (mobile push disabled)");
  P.markPosted(sid, ["k3"], "quiet", "PushNotification");
  P.markPosted(sid, ["k4"], "finish", "cli");
  const by = Object.fromEntries(P.load(sid).posted.map((p) => [p.key, p.delivered]));
  assert.deepEqual(by, { k1: false, k2: false, k3: true, k4: true });
});

test("a mark for ONE event never satisfies another due event (review #120 P2): a ledger-only quiet mark leaves the parked need still due", () => {
  tmpHome();
  const rec = park(finish(mkRec("mk", ["a", "b"])), 1, "answer me");
  assert.ok(P.eventsDue(rec).some((d) => d.event === "need"), "setup: a need is due");
  P.markPosted("mk", ["quiet:x"], "quiet", "ledger-only");   // what `mark --event quiet --via ledger-only` writes
  const t = transcript(user("go"), markCall("m", "node ~/.claude/scripts/session-post.mjs mark --event quiet --via ledger-only"), res("m", "marked quiet"), say("done"));
  const v = P.decide(stopIn("mk", t), rec, P.load("mk") || P.empty("mk"));
  assert.notEqual(v.why, "posted-in-turn");
  assert.equal(v.action, "block", "the need is still unposted, so the gate asks for its push");
  assert.ok(!v.satisfied, "no key is marked posted from a mark");
});
