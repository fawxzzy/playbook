// helper-checkpoint: a dead or silent helper leaves a trail its parent can resume from (Zac 2026-12-30). Replays the three reported deaths.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "..");
const HOOK = path.join(ROOT, "hooks", "helper-checkpoint.cjs");
const CLI = path.join(ROOT, "scripts", "helper-checkpoint.mjs");
const H = require(HOOK);

const mkHome = () => { const h = fs.mkdtempSync(path.join(os.tmpdir(), "helper-cp-")); process.env.HELPER_CHECKPOINT_HOME = h; delete process.env.HELPER_CHECKPOINT; delete process.env.HELPER_SILENT_MIN; return h; };
const env = (h, extra = {}) => ({ ...process.env, HELPER_CHECKPOINT_HOME: h, ...extra });
const runHook = (h, input, extra = {}) => { const r = spawnSync(process.execPath, [HOOK], { input: typeof input === "string" ? input : JSON.stringify(input), encoding: "utf8", env: env(h, extra) }); return { status: r.status, out: r.stdout, err: r.stderr }; };
const runCli = (h, ...a) => { const r = spawnSync(process.execPath, [CLI, ...a], { encoding: "utf8", env: env(h) }); return { status: r.status, out: r.stdout, err: r.stderr }; };
const rows = (h) => { try { return fs.readFileSync(path.join(h, "state", "helper-checkpoints.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const SID = "b7bc89bb-14a5-4f14-ae77-8799f64da736", AG = "ab6e640af5d6e5396", NOW = Date.parse("2026-12-30T12:00:00Z"), MIN = 60_000;
const noGit = () => null;
const tool = (name, input, extra = {}) => ({ hook_event_name: "PostToolUse", session_id: SID, agent_id: AG, agent_type: "lane-worker", cwd: "C:/ATLAS/tmp/worktrees/mazer-logo", tool_name: name, tool_input: input, tool_response: "ok", ...extra });
const bash = (command, resp = "done", extra = {}) => tool("Bash", { command }, { tool_response: resp, ...extra });

test("the record exists from the FIRST tool call; the main thread (no agent_id) writes nothing", () => {
  const h = mkHome();
  assert.equal(runHook(h, { ...bash("ls"), agent_id: undefined }).status, 0);
  assert.deepEqual(H.listAll(), [], "main-thread call leaves no record");
  runHook(h, bash("ls"));
  const st = H.load(AG);
  assert.equal(st.tools, 1); assert.equal(st.sid, SID); assert.equal(st.type, "lane-worker"); assert.equal(st.cwd, "C:/ATLAS/tmp/worktrees/mazer-logo");
  assert.equal(rows(h)[0].kind, "first-call");
});

test("SubagentStart creates the record and puts the checkpoint rule into the helper's own context", () => {
  const h = mkHome();
  const r = runHook(h, { hook_event_name: "SubagentStart", session_id: SID, agent_id: AG, agent_type: "lane-worker" });
  const o = JSON.parse(r.out);
  assert.equal(o.hookSpecificOutput.hookEventName, "SubagentStart");
  assert.match(o.hookSpecificOutput.additionalContext, /helper-checkpoint\.mjs note --step/);
  assert.match(o.hookSpecificOutput.additionalContext, /first 5 tool calls/);
  assert.equal(H.load(AG).type, "lane-worker"); assert.equal(H.load(AG).tools, 0);
});

test("files, commits, pushes and PR numbers are tracked; a failed command is kept as FAIL; caps hold", () => {
  const h = mkHome();
  for (let i = 0; i < 40; i++) runHook(h, tool("Edit", { file_path: `C:/x/f${i}.ts` }));
  runHook(h, tool("Write", { file_path: "C:/x/f39.ts" }));
  runHook(h, bash("git commit -m x", "[branch abc] x"));
  runHook(h, bash("git -C C:/x push origin br", "To github.com"));
  runHook(h, bash("gh pr create --title t", "https://github.com/fawxzzy/mazer/pull/962"));
  runHook(h, bash("gh pr view 999", "https://github.com/fawxzzy/mazer/pull/999"));
  runHook(h, { ...bash("pnpm test"), hook_event_name: "PostToolUseFailure", tool_response: undefined, error: "Exit code 1\nfailed" });
  const st = H.load(AG);
  assert.equal(st.files.length, H.MAX.files); assert.equal(st.files[st.files.length - 1], "C:/x/f39.ts"); assert.equal(new Set(st.files).size, st.files.length);
  assert.equal(st.commits, 1); assert.equal(st.pushes, 1); assert.deepEqual(st.prs, [962], "only a PR the helper created/merged counts, not one it merely viewed");
  assert.equal(st.cmds.length, 5); assert.equal(st.cmds[st.cmds.length - 1].ok, false); assert.equal(st.cmds[st.cmds.length - 1].cmd, "pnpm test");
});

test("a failed commit or push is not counted", () => {
  const h = mkHome();
  runHook(h, { ...bash("git commit -m x"), hook_event_name: "PostToolUseFailure", tool_response: undefined, error: "nothing to commit" });
  runHook(h, { ...bash("git push"), hook_event_name: "PostToolUseFailure", tool_response: undefined, error: "rejected" });
  assert.equal(H.load(AG).commits, 0); assert.equal(H.load(AG).pushes, 0);
});

test("a note is read from the helper's own command (it never needs to know its id); bad or failed notes are ignored", () => {
  const h = mkHome();
  runHook(h, bash('node ~/.claude/scripts/helper-checkpoint.mjs note --step "worktree ready, tests green" --next "open the PR" --evidence "sha abc1234"', "noted"));
  runHook(h, bash("node C:/Users/zjhre/.claude/scripts/helper-checkpoint.mjs note --step 'pushed branch' --next 'wait for CI'", "noted"));
  runHook(h, bash('node x/helper-checkpoint.mjs note --step "short"', "x")); // < 8 chars
  runHook(h, { ...bash('node x/helper-checkpoint.mjs note --step "this one failed to run"'), hook_event_name: "PostToolUseFailure", tool_response: undefined, error: "Exit code 2" });
  const st = H.load(AG);
  assert.equal(st.notes.length, 2);
  assert.deepEqual([st.notes[0].step, st.notes[0].next, st.notes[0].evidence], ["worktree ready, tests green", "open the PR", "sha abc1234"]);
  assert.equal(st.notes[1].step, "pushed branch");
  assert.ok(rows(h).some((r) => r.kind === "note" && r.step === "pushed branch"));
});

test("parseNote and tokenize: quotes, escapes, other commands", () => {
  assert.equal(H.parseNote("ls -la"), null);
  assert.equal(H.parseNote("node helper-checkpoint.mjs list"), null);
  assert.equal(H.parseNote('node helper-checkpoint.mjs note --next "only next"'), null);
  assert.equal(H.parseNote('node helper-checkpoint.mjs note --step "say \\"hi\\" to all"').step, 'say "hi" to all');
  assert.deepEqual(H.tokenize(`a "b c" 'd e' f`), ["a", "b c", "d e", "f"]);
});

test("git where-abouts are probed once per cwd (and a git failure never breaks the record)", () => {
  const calls = [];
  const probe = (cwd) => { calls.push(cwd); return { top: "C:/wt", branch: "claude/x", head: "abc1234" }; };
  let st = H.blank(AG, tool("Bash", {}), NOW);
  for (let i = 0; i < 3; i++) st = H.recordTool(st, tool("Bash", { command: "ls" }), true, NOW + i, probe).st;
  assert.equal(calls.length, 1); assert.equal(st.git.branch, "claude/x");
  st = H.recordTool(st, tool("Bash", { command: "ls" }, { cwd: "C:/other" }), true, NOW + 9, probe).st;
  assert.equal(calls.length, 2);
  const bad = H.recordTool(H.blank(AG, tool("Bash", {}), NOW), tool("Bash", { command: "ls" }, { cwd: "C:/does/not/exist" }), true, NOW, noGit).st;
  assert.equal(bad.git, null); assert.equal(bad.tools, 1);
});

test("SubagentStop marks it done; an empty last message is 'ended with no report'", () => {
  const h = mkHome();
  runHook(h, bash("ls"));
  runHook(h, { hook_event_name: "SubagentStop", session_id: SID, agent_id: AG, agent_type: "lane-worker", last_assistant_message: "", agent_transcript_path: "C:/t/agent.jsonl" });
  let st = H.load(AG);
  assert.ok(st.stopped > 0); assert.equal(st.endedEmpty, true); assert.equal(st.transcript, "C:/t/agent.jsonl");
  runHook(h, { hook_event_name: "SubagentStop", session_id: SID, agent_id: AG, last_assistant_message: "[Mazer] PR 962 open, CI green." });
  st = H.load(AG);
  assert.equal(st.endedEmpty, false); assert.match(st.stopMsg, /PR 962 open/);
});

test("REPLAY live probe 2026-12-30: a helper that reported through SubagentHandback is NOT 'ended with no report' even though last_assistant_message is empty", () => {
  const h = mkHome();
  runHook(h, { hook_event_name: "SubagentStart", session_id: SID, agent_id: AG, agent_type: "general-purpose" });
  runHook(h, bash("ls"));
  runHook(h, { ...tool("SubagentHandback", { message: "done (step 3 failed as allowed)" }), hook_event_name: "PostToolUse" });
  runHook(h, { hook_event_name: "SubagentStop", session_id: SID, agent_id: AG, agent_type: "general-purpose", last_assistant_message: "" });
  const st = H.load(AG);
  assert.equal(st.handedBack, true); assert.equal(st.endedEmpty, false); assert.match(st.stopMsg, /step 3 failed as allowed/);
  assert.equal(H.onEvent({ hook_event_name: "UserPromptSubmit", session_id: SID, cwd: "C:/x" }, Date.now() + MIN).out, "", "a helper that handed back is never reported at the next prompt");
  // and one that stops with neither a message nor a handback is still flagged
  runHook(h, { hook_event_name: "SubagentStop", session_id: SID, agent_id: "dead000001", last_assistant_message: "" });
  assert.equal(H.load("dead000001").endedEmpty, true);
});

test("stale: silent helpers only; stopped ones, recent ones and other sessions are not listed", () => {
  const h = mkHome();
  const mk = (agent, sid, last, stopped = 0) => { const s = H.blank(agent, { session_id: sid, agent_type: "lane-worker" }, last); s.last = last; s.stopped = stopped; H.save(s); };
  mk("silent1111", SID, NOW - 90 * MIN); mk("recent2222", SID, NOW - 5 * MIN); mk("done333333", SID, NOW - 90 * MIN, NOW - 80 * MIN); mk("other44444", "zzzz-other", NOW - 100 * MIN);
  assert.deepEqual(H.stale(NOW).map((s) => s.agent), ["other44444", "silent1111"], "oldest silence first");
  assert.deepEqual(H.stale(NOW, { sid: SID }).map((s) => s.agent), ["silent1111"]);
  assert.deepEqual(H.stale(NOW, { minutes: 120 }), []);
  assert.deepEqual(H.stale(NOW, { minutes: 3 }).map((s) => s.agent).sort(), ["other44444", "recent2222", "silent1111"]);
});

// ---- replays of the three reported deaths ----
test("REPLAY Mazer server helper, 90 min no progress: the parent's next prompt names it, its last command and the resume command, then stops nagging after 2", () => {
  const h = mkHome();
  const st = H.blank("a6server901", { session_id: SID, agent_type: "lane-worker" }, NOW - 95 * MIN);
  st.cwd = "C:/ATLAS/repos/mazer"; st.git = { top: "C:/wt/mazer-server", branch: "claude/server-lane", head: "d00d123" };
  st.cmds = [{ t: NOW - 95 * MIN, cmd: "node scripts/devserver.mjs ensure --port 4173", ok: true }]; st.tools = 14; st.last = NOW - 90 * MIN; H.save(st);
  const prompt = { hook_event_name: "UserPromptSubmit", session_id: SID, cwd: "C:/x" };
  const first = H.onEvent(prompt, NOW);
  const o = JSON.parse(first.out).hookSpecificOutput;
  assert.equal(o.hookEventName, "UserPromptSubmit");
  assert.match(o.additionalContext, /HELPER SILENT: lane-worker a6server901 has made no tool call for 1\.5 h \(14 calls/);
  assert.match(o.additionalContext, /claude\/server-lane @ d00d123/); assert.match(o.additionalContext, /devserver\.mjs ensure/);
  assert.match(o.additionalContext, /helper-checkpoint\.mjs resume a6server901/); assert.match(o.additionalContext, /It left no note/);
  assert.equal(first.rows[0].kind, "silent");
  assert.ok(H.onEvent(prompt, NOW + MIN).out); // told twice
  assert.equal(H.onEvent(prompt, NOW + 2 * MIN).out, "", "third time: quiet (TELL_MAX)");
});

test("REPLAY Finance card helper that died after pushing: resume brief carries branch, notes, files, PR and the last failing command", () => {
  const h = mkHome();
  const probe = () => ({ top: "C:/wt/finance-card", branch: "claude/finance-card", head: "beef001" });
  let st = H.blank("afcard00001", { session_id: SID, agent_type: "lane-worker" }, NOW - 50 * MIN);
  const feed = (i, ok = true) => { st = H.recordTool(st, i, ok, i.__t, probe).st; };
  feed({ ...tool("Edit", { file_path: "C:/wt/finance-card/src/Card.tsx" }), cwd: "C:/wt/finance-card", __t: NOW - 45 * MIN });
  feed({ ...bash("git push -u origin claude/finance-card", "ok"), cwd: "C:/wt/finance-card", __t: NOW - 40 * MIN });
  feed({ ...bash("gh pr create -f", "https://github.com/fawxzzy/finance/pull/22"), cwd: "C:/wt/finance-card", __t: NOW - 39 * MIN });
  feed({ ...bash('node ~/.claude/scripts/helper-checkpoint.mjs note --step "PR 22 open, local tests green" --next "wait for CI on the exact head" --evidence "PR 22"'), cwd: "C:/wt/finance-card", __t: NOW - 38 * MIN });
  feed({ ...bash("pnpm test"), error: "Exit code 1 2 failing", cwd: "C:/wt/finance-card", __t: NOW - 36 * MIN }, false);
  H.save(st);
  const b = H.resumeBrief(st, { description: "Finance card helper", model: "opus" }, NOW);
  assert.match(b, /RESUME BRIEF for helper afcard00001 \(lane-worker, opus\): Finance card helper/);
  assert.match(b, /branch claude\/finance-card, head beef001/); assert.match(b, /DONE: PR 22 open, local tests green \[PR 22\] \| NEXT: wait for CI on the exact head/);
  assert.match(b, /Card\.tsx/); assert.match(b, /1 push\(es\), PR #22/); assert.match(b, /FAIL pnpm test/);
  assert.match(b, /do NOT redo a finished step/); assert.match(b, /silent/);
});

test("REPLAY Mazer logo worker that ran out of context with no note: the brief says it left none and infers from facts; stopped-empty is reported once at next prompt", () => {
  const h = mkHome();
  let st = H.blank("alogo000001", { session_id: SID, agent_type: "lane-worker" }, NOW - 70 * MIN);
  for (let i = 0; i < 12; i++) st = H.recordTool(st, tool("Edit", { file_path: `C:/wt/logo/f${i}.svg` }), true, NOW - 60 * MIN + i, noGit).st;
  st.stopped = NOW - 20 * MIN; st.endedEmpty = true; H.save(st);
  const b = H.resumeBrief(st, null, NOW);
  assert.match(b, /ended with NO report/); assert.match(b, /left NO notes in 12 tool calls/); assert.match(b, /f11\.svg/);
  const r = H.onEvent({ hook_event_name: "UserPromptSubmit", session_id: SID, cwd: "C:/x" }, NOW);
  assert.match(JSON.parse(r.out).hookSpecificOutput.additionalContext, /HELPER ENDED WITH NO REPORT: lane-worker alogo000001 stopped 20 min ago/);
  assert.equal(r.rows[0].kind, "ended-empty");
});

test("another session's helpers are never reported to this one; a clean stop with a report is never reported", () => {
  const h = mkHome();
  const mk = (agent, sid, last, stopped = 0, empty = false) => { const s = H.blank(agent, { session_id: sid }, last); s.last = last; s.stopped = stopped; s.endedEmpty = empty; H.save(s); };
  mk("mine000001", "other-sid", NOW - 90 * MIN); mk("fine000002", SID, NOW - 90 * MIN, NOW - 80 * MIN, false);
  assert.equal(H.onEvent({ hook_event_name: "UserPromptSubmit", session_id: SID, cwd: "C:/x" }, NOW).out, "");
});

test("SessionStart after /clear adopts unstopped helpers of the same cwd (they survive /clear), not other cwds, not stopped ones", () => {
  const h = mkHome();
  const mk = (agent, cwd, stopped = 0) => { const s = H.blank(agent, { session_id: "old-session" }, NOW - 60 * MIN); s.cwd = cwd; s.stopped = stopped; s.last = NOW - 60 * MIN; H.save(s); };
  mk("same000001", "C:/ATLAS/tmp/worktrees/pb"); mk("diff000002", "C:/elsewhere"); mk("stop000003", "C:/ATLAS/tmp/worktrees/pb", NOW - 50 * MIN);
  const r = H.onEvent({ hook_event_name: "SessionStart", session_id: "new-session", cwd: "C:/ATLAS/tmp/worktrees/pb" }, NOW);
  const t = JSON.parse(r.out).hookSpecificOutput.additionalContext;
  assert.match(t, /same000001/); assert.doesNotMatch(t, /diff000002/); assert.doesNotMatch(t, /stop000003/);
});

test("records older than 7 days are cleaned at the next prompt", () => {
  const h = mkHome();
  const s = H.blank("old0000001", { session_id: SID }, NOW - 8 * 24 * 60 * MIN); s.last = NOW - 8 * 24 * 60 * MIN; H.save(s);
  H.onEvent({ hook_event_name: "UserPromptSubmit", session_id: SID, cwd: "C:/x" }, NOW);
  assert.equal(H.load("old0000001"), null);
});

test("fail open and switches: garbage input, kill switch env and file, HELPER_SILENT_MIN", () => {
  const h = mkHome();
  assert.equal(runHook(h, "not json{{").status, 0); assert.equal(runHook(h, "").status, 0); assert.equal(runHook(h, "{}").out, "");
  assert.equal(runHook(h, bash("ls"), { HELPER_CHECKPOINT: "off" }).status, 0); assert.equal(H.load(AG), null);
  fs.mkdirSync(path.join(h, "state", "helper-checkpoints"), { recursive: true }); fs.writeFileSync(path.join(h, "state", "helper-checkpoints", "_off"), "x");
  runHook(h, bash("ls")); assert.equal(H.load(AG), null);
  fs.unlinkSync(path.join(h, "state", "helper-checkpoints", "_off"));
  runHook(h, bash("ls")); assert.equal(H.load(AG).tools, 1);
  const s = H.blank("min0000001", { session_id: SID }, NOW - 12 * MIN); s.last = NOW - 12 * MIN; H.save(s);
  assert.equal(H.onEvent({ hook_event_name: "UserPromptSubmit", session_id: SID, cwd: "C:/x" }, NOW).out, "", "12 min < 30 min default");
  process.env.HELPER_SILENT_MIN = "10";
  assert.match(H.onEvent({ hook_event_name: "UserPromptSubmit", session_id: SID, cwd: "C:/x" }, NOW).out, /min0000001/);
  delete process.env.HELPER_SILENT_MIN;
});

test("CLI: note validates, list/show/stale/resume work, prefixes resolve, unknown id fails, off/on switch", () => {
  const h = mkHome();
  runHook(h, bash('node helper-checkpoint.mjs note --step "worktree is ready" --next "write the test"', "noted"));
  assert.equal(runCli(h, "note", "--step", "tiny").status, 2);
  const n = runCli(h, "note", "--step", "worktree is ready", "--next", "write the test");
  assert.equal(n.status, 0); assert.match(n.out, /noted/);
  assert.equal(runCli(h, "note", "--step", "direct note by id", "--agent", AG).status, 0);
  assert.equal(H.load(AG).notes.length, 2);
  assert.match(runCli(h, "list").out, /running\s+ab6e640af5d6/);
  assert.match(runCli(h, "show", "ab6e64").out, /"notes"/);
  assert.match(runCli(h, "resume", "ab6e64").out, /RESUME BRIEF for helper ab6e640af5d6e5396/);
  assert.equal(JSON.parse(runCli(h, "resume", "ab6e64", "--json").out).record.agent, AG);
  assert.equal(runCli(h, "resume", "nope000000").status, 1); assert.equal(runCli(h, "resume", "ab").status, 1);
  assert.equal(runCli(h, "stale", "--min", "0").out.trim(), "none"); // brand new: not silent at the default 30
  const s = H.load(AG); s.last = Date.now() - 45 * MIN; H.save(s);
  const st = runCli(h, "stale"); assert.equal(st.status, 1); assert.match(st.out, /ab6e640af5d6e5396 lane-worker idle 45 min/);
  assert.match(runCli(h, "off").out, /OFF/); assert.equal(runCli(h, "status").out.trim(), "OFF");
  assert.match(runCli(h, "on").out, /ON/); assert.equal(runCli(h, "status").out.trim(), "ON");
});

test("END TO END through the real hook process: spawn, three calls, a note, a stop, then the parent's prompt", () => {
  const h = mkHome();
  runHook(h, { hook_event_name: "SubagentStart", session_id: SID, agent_id: "e2e0000001", agent_type: "reviewer" });
  runHook(h, { ...bash("git status"), agent_id: "e2e0000001", agent_type: "reviewer" });
  runHook(h, { ...bash('node x/helper-checkpoint.mjs note --step "read the diff, 3 findings" --next "write the verdict"', "noted"), agent_id: "e2e0000001" });
  const st = H.load("e2e0000001");
  assert.equal(st.tools, 2); assert.equal(st.notes.length, 1);
  assert.deepEqual(rows(h).map((r) => r.kind), ["start", "first-call", "note"]);
  st.last = Date.now() - 40 * MIN; H.save(st);
  const p = runHook(h, { hook_event_name: "UserPromptSubmit", session_id: SID, cwd: "C:/x" });
  assert.match(JSON.parse(p.out).hookSpecificOutput.additionalContext, /HELPER SILENT: reviewer e2e0000001/);
  assert.match(JSON.parse(p.out).hookSpecificOutput.additionalContext, /Last note: read the diff, 3 findings \/ next: write the verdict/);
});

test("registration: settings.json wires every event the hook needs, the brief files carry the rule, and the skill exists", () => {
  const home = process.env.HELPER_CHECKPOINT_TEST_HOME || path.join(os.homedir(), ".claude");
  const sf = path.join(home, "settings.json");
  if (!fs.existsSync(sf) || path.resolve(home) !== path.resolve(ROOT)) return; // only meaningful on the installed side
  const hooks = JSON.parse(fs.readFileSync(sf, "utf8")).hooks || {};
  for (const ev of ["SubagentStart", "SubagentStop", "PostToolUse", "PostToolUseFailure", "UserPromptSubmit", "SessionStart"]) {
    assert.ok(JSON.stringify(hooks[ev] || []).includes("helper-checkpoint.cjs"), `${ev} must run helper-checkpoint.cjs`);
  }
  for (const f of ["agents/lane-worker.md", "agents/reviewer.md", "skills/project-batch/SKILL.md"]) assert.match(fs.readFileSync(path.join(ROOT, f), "utf8"), /helper-checkpoint\.mjs note/, `${f} carries the checkpoint line`);
  assert.ok(fs.existsSync(path.join(ROOT, "skills", "helper-checkpoint", "SKILL.md")));
});

test("git head is a real short sha, not the branch name (review F4 P2): probe an unmocked temp repo", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "helper-cp-git-"));
  const git = (...a) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8" });
  git("init", "-q", "-b", "claude/probe-branch");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "x");
  const want = git("rev-parse", "--short", "HEAD").stdout.trim();
  const g = H.probeGit(repo);
  assert.ok(g, "probe returned a record");
  assert.equal(g.branch, "claude/probe-branch");
  assert.equal(g.head, want, "head is the sha");
  assert.notEqual(g.head, g.branch);
  assert.match(g.head, /^[0-9a-f]{4,12}$/);
  assert.equal(H.probeGit(path.join(repo, "no-such-dir")), null, "a non-repo never throws");
});

const J = (...p) => p.join("");   // fixtures are assembled at runtime so secret scanners never see a key=value literal in this file
test("secrets are redacted before they reach the record, the resume brief and the injected context (review F4 P2)", () => {
  const h = mkHome();
  const SK = J("sk", "-ABCDEF123456"), GH = J("ghp", "_abcdef123456"), AK = J("AKIA", "ABCDEFGH1234"), BR = "abc.def.ghi-jkl-mno", PW = "hunter2pass";
  const SECRETS = [SK, GH, PW, BR, AK];
  runHook(h, bash(`node ~/.claude/scripts/helper-checkpoint.mjs note --step "deployed the thing ok" --next "then call with ${J("Bear", "er ")}${BR}" --evidence "${J("tok", "en=")}${SK} ${J("pass", "word=")}${PW} ${GH} ${AK}"`));
  runHook(h, bash(`curl -H "${J("Authoriz", "ation: Bearer ")}${BR}" -d ${J("ke", "y=")}${SK} https://x`));
  const st = H.load(AG);
  const stored = JSON.stringify(st);
  for (const s of SECRETS) assert.ok(!stored.includes(s), `record must not contain ${s}`);
  const brief = H.resumeBrief(st);
  for (const s of SECRETS) assert.ok(!brief.includes(s), `resume brief must not contain ${s}`);
  assert.match(stored, /\[redacted\]/);
});

// Table of secret forms (review F4 re-review P1/P2): prefixed names, JSON keys, CLI flags, quoted values with spaces, auth schemes, URL credentials.
const REDACT_CASES = [
  [["GITHUB_TOKEN", "=", "abc123xyz789"], "abc123xyz789"],
  [["DB_PASSWORD", "=", "hunter2hunter2"], "hunter2hunter2"],
  [["AWS_SECRET_ACCESS_KEY", "=", "wJalrXUtnFEMIK7MDENG"], "wJalrXUtnFEMIK7MDENG"],
  [["client_secret", "=", "zzz999qqq"], "zzz999qqq"],
  [['{"password"', ':', '"hunter2pw"}'], "hunter2pw"],
  [['{"token"', ': ', '"abc123tokval"}'], "abc123tokval"],
  [["deploy --token", " ", "abc123secret99"], "abc123secret99"],
  [["deploy --api-key", "=", "abc123secret99"], "abc123secret99"],
  [["password", "=", '"my secret pass"'], "secret pass"],
  [["curl -H 'Authorization:", " token ", "ghabc123456xyz'"], "ghabc123456xyz"],
  [['curl -H "Authorization:', " Basic ", 'dXNlcjpwYXNz"'], "dXNlcjpwYXNz"],
  [["git clone https://user", ":", "p4ssw0rdZ@github.com/x/y"], "p4ssw0rdZ"],
  [["PASSWORD", "=", "UPPERcase99"], "UPPERcase99"],
  [["a=1 token", "=", "aaaaaa11 key", "=", "bbbbbb22 password", "=", "cccccc33"], "bbbbbb22"],
];
for (const [parts, secret] of REDACT_CASES) {
  const text = J(...parts);
  test(`redact: ${parts[0].slice(0, 40)}`, () => {
    const out = H.redact(text);
    assert.ok(!out.includes(secret), `leaked ${secret} in: ${out}`);
    assert.match(out, /\[redacted\]/);
  });
}
test("redact leaves ordinary text alone", () => {
  assert.equal(H.redact("git push origin claude/branch && pnpm test"), "git push origin claude/branch && pnpm test");
});
