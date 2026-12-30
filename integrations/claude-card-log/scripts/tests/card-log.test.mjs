// card-log: approval cards must leave a trace; an unanswered card is never silently defaulted. Replays the one real card on record.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const HOOK = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "..", "hooks", "card-log.cjs");
const lib = require(HOOK);

const mkHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "card-log-"));
const run = (home, input, env = {}) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, CARD_LOG_HOME: home, ...env } });
  return { status: r.status, out: r.stdout, err: r.stderr };
};
const rows = (home) => { try { return fs.readFileSync(path.join(home, "state", "cards.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const SID = "705c8d34-aaaa-bbbb-cccc-000000000001";
const CARD = { questions: [{ question: "PR #955 is ready. How should I deploy?", header: "Deploy", options: [{ label: "Ship paused" }, { label: "Restore old Daily first (Recommended)" }, { label: "Hold all deploys" }] }] };
const pre = (extra = {}) => ({ hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", session_id: SID, tool_use_id: "tu1", cwd: "C:/x", tool_input: CARD, ...extra });
const post = (resp, extra = {}) => ({ hook_event_name: "PostToolUse", tool_name: "AskUserQuestion", session_id: SID, tool_use_id: "tu1", cwd: "C:/x", tool_input: CARD, tool_response: resp, ...extra });

test("parseAnswers reads the card result shapes seen in 126 real transcripts, and nothing from an empty result", () => {
  assert.deepEqual(lib.parseAnswers('Your questions have been answered: "How should I deploy?"="Ship paused". You can now continue with these answers in mind.'), [{ question: "How should I deploy?", answer: "Ship paused" }]);
  assert.equal(lib.parseAnswers('The user answered: "A?"="x", "B?"="y". Read the answers carefully').length, 2);
  assert.deepEqual(lib.parseAnswers(""), []);
  assert.deepEqual(lib.parseAnswers("The user declined to answer."), []);
  assert.equal(lib.responseText({ content: [{ type: "text", text: 'a "q"="r"' }] }), 'a "q"="r"');
});

test("open then answer: both logged, answer is a card source, free text is told apart from an offered label", () => {
  const home = mkHome();
  const o = run(home, pre());
  assert.equal(o.status, 0);
  assert.match(o.out, /CARD OPEN/);
  assert.match(o.out, /not his/);
  const a = run(home, post('Your questions have been answered: "PR #955 is ready. How should I deploy?"="Ship paused". You can now continue'));
  assert.equal(a.status, 0);
  assert.equal(a.out, "", "an answered, quick card needs no extra context");
  const r = rows(home);
  assert.deepEqual(r.map((x) => x.kind), ["open", "answer"]);
  assert.equal(r[0].questions[0].options.length, 3);
  assert.equal(r[1].status, "answered");
  assert.equal(r[1].source, "card");
  assert.equal(r[1].answers[0].answer, "Ship paused");
  assert.equal(r[1].answers[0].freeText, false);
  const free = run(home, pre({ tool_use_id: "tu2" }));
  const f = run(home, post('Your questions have been answered: "PR #955 is ready. How should I deploy?"="Wait, do Daily first and tell me why". x', { tool_use_id: "tu2" }));
  assert.equal(rows(home).at(-1).answers[0].freeText, true, "words not on the card are flagged as free text");
  assert.equal(free.status, 0); assert.equal(f.status, 0);
});

test("a card that comes back with no answer is told to re-ask in text and park, never to default", () => {
  const home = mkHome();
  run(home, pre());
  const a = run(home, post("The user did not answer."));
  const ctx = JSON.parse(a.out).hookSpecificOutput;
  assert.equal(ctx.hookEventName, "PostToolUse");
  assert.match(ctx.additionalContext, /GOT NO ANSWER/);
  assert.match(ctx.additionalContext, /Re-ask/);
  assert.match(ctx.additionalContext, /park/);
  assert.equal(rows(home).at(-1).status, "unanswered");
});

test("replay: the 2026-12-29 Mazer card answered after 27 minutes is flagged slow and told to cite it as a card answer", () => {
  const home = mkHome();
  const t0 = Date.parse("2026-12-29T23:21:42Z");
  const prev = process.env.CARD_LOG_HOME; process.env.CARD_LOG_HOME = home;
  try {
    const r1 = lib.handle(pre(), t0);
    fs.mkdirSync(path.join(home, "state", "cards"), { recursive: true });
    fs.writeFileSync(path.join(home, "state", "cards", SID + ".json"), JSON.stringify(r1.state.st));
    const r2 = lib.handle(post('Your questions have been answered: "PR #955 is ready. How should I deploy?"="Ship paused". x'), Date.parse("2026-12-29T23:49:15Z"));
    assert.equal(r2.rows[0].slow, true);
    assert.equal(Math.round(r2.rows[0].elapsedMs / 60000), 28);
    assert.match(JSON.parse(r2.out).hookSpecificOutput.additionalContext, /card answer \(not his typed words\)|zac-words\.mjs cite/);
  } finally { if (prev === undefined) delete process.env.CARD_LOG_HOME; else process.env.CARD_LOG_HOME = prev; }
});

test("a card still open when he next speaks is announced once more, then marked abandoned (no silent default)", () => {
  const home = mkHome();
  run(home, pre());
  const u1 = run(home, { hook_event_name: "UserPromptSubmit", session_id: SID, cwd: "C:/x", prompt: "keep going" });
  const c1 = JSON.parse(u1.out).hookSpecificOutput.additionalContext;
  assert.match(c1, /UNANSWERED CARD/);
  assert.match(c1, /Ship paused \| Restore old Daily first/);
  assert.match(c1, /Never proceed on a default/);
  const u2 = run(home, { hook_event_name: "UserPromptSubmit", session_id: SID, cwd: "C:/x", prompt: "ok" });
  assert.match(u2.out, /UNANSWERED CARD/);
  const u3 = run(home, { hook_event_name: "UserPromptSubmit", session_id: SID, cwd: "C:/x", prompt: "ok" });
  assert.equal(u3.out, "", "after TELL_MAX tells the card is abandoned and stops nagging");
  const kinds = rows(home).map((x) => x.kind + (x.abandoned ? ":abandoned" : ""));
  assert.ok(kinds.includes("stale:abandoned"), kinds.join(","));
});

test("a fresh session in the same folder is told about a card the old session left open (the dead-session case)", () => {
  const home = mkHome();
  run(home, pre());
  const s = run(home, { hook_event_name: "SessionStart", session_id: "ffffffff-0000-0000-0000-000000000002", cwd: "C:/x", source: "resume" });
  assert.match(JSON.parse(s.out).hookSpecificOutput.additionalContext, /UNANSWERED CARD/);
  const other = run(home, { hook_event_name: "SessionStart", session_id: "ffffffff-0000-0000-0000-000000000003", cwd: "C:/elsewhere", source: "resume" });
  assert.equal(other.out, "", "another folder's cards are not announced");
});

test("notifications are logged (permission and idle prompts leave a trace)", () => {
  const home = mkHome();
  run(home, { hook_event_name: "Notification", session_id: SID, notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" });
  const r = rows(home);
  assert.equal(r[0].kind, "notify");
  assert.equal(r[0].type, "permission_prompt");
});

test("kill switches and fail-open", () => {
  const home = mkHome();
  assert.equal(run(home, pre(), { CARD_LOG: "off" }).out, "");
  assert.equal(rows(home).length, 0);
  fs.mkdirSync(path.join(home, "state", "cards"), { recursive: true });
  fs.writeFileSync(path.join(home, "state", "cards", "_off"), "");
  assert.equal(run(home, pre()).out, "");
  fs.rmSync(path.join(home, "state", "cards", "_off"));
  const bad = spawnSync(process.execPath, [HOOK], { input: "not json{", encoding: "utf8", env: { ...process.env, CARD_LOG_HOME: home } });
  assert.equal(bad.status, 0);
  assert.equal(bad.stdout, "");
});

test("other tools are ignored", () => {
  const home = mkHome();
  const r = run(home, { hook_event_name: "PreToolUse", tool_name: "Bash", session_id: SID, tool_input: { command: "ls" } });
  assert.equal(r.out, "");
  assert.equal(rows(home).length, 0);
});

test("settings.json registers the hook on all four events", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".claude", "settings.json"), "utf8").replace(/^\uFEFF/, ""));
  const has = (ev, matcher) => (settings.hooks[ev] || []).some((g) => JSON.stringify(g).includes("card-log.cjs") && (matcher === undefined || (g.matcher || "") === matcher));
  assert.ok(has("PreToolUse", "AskUserQuestion"), "PreToolUse AskUserQuestion");
  assert.ok(has("PostToolUse", "AskUserQuestion"), "PostToolUse AskUserQuestion");
  assert.ok(has("Notification"), "Notification");
  assert.ok(has("UserPromptSubmit"), "UserPromptSubmit");
  assert.ok(has("SessionStart"), "SessionStart");
});

test("CLI: show lists answered, unanswered and stale cards; open lists what is still waiting; off/on switch", () => {
  const home = mkHome();
  const CLI = path.join(path.dirname(HOOK), "..", "scripts", "card-log.mjs");
  const cli = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: "utf8", env: { ...process.env, CARD_LOG_HOME: home } });
  run(home, pre());
  assert.match(cli("open").stdout, /705c8d34 tu1 open .*How should I deploy/);
  run(home, post('Your questions have been answered: "PR #955 is ready. How should I deploy?"="Ship paused". x'));
  assert.match(cli("open").stdout, /no open cards/);
  run(home, pre({ tool_use_id: "tu3" }));
  run(home, post("The user did not answer.", { tool_use_id: "tu3" }));
  const show = cli("show").stdout;
  assert.match(show, /ANSWERED after .* source=card \| PR #955.*-> Ship paused/);
  assert.match(show, /UNANSWERED/);
  assert.match(show, /cards: 2 opened, 2 answered\/closed \(1 with no answer, 0 slow\)/);
  assert.match(cli("off").stdout, /OFF/);
  assert.match(cli("status").stdout, /OFF/);
  assert.equal(run(home, pre({ tool_use_id: "tu9" })).out, "");
  assert.match(cli("on").stdout, /ON/);
  assert.equal(cli("bogus").status, 2);
});

// Table of real and plausible AskUserQuestion result shapes (review F1 P2): an answer with quotes in it must survive whole.
const SHAPES = [
  ["plain", 'User has answered your questions: "Ship?"="Yes". You can now continue.', [["Ship?", "Yes"]]],
  ["embedded quote", 'User has answered your questions: "Ship?"="Yes, but "later" ok". You can now continue.', [["Ship?", 'Yes, but "later" ok']]],
  ["two questions", 'User has answered your questions: "A?"="one", "B?"="two". You can now continue.', [["A?", "one"], ["B?", "two"]]],
  ["two questions, quote in first", 'User has answered your questions: "A?"="say "hi" now", "B?"="two". You can now continue.', [["A?", 'say "hi" now'], ["B?", "two"]]],
  ["decline", "User declined to answer questions", []],
  ["empty", "", []],
];
for (const [name, text, want] of SHAPES) {
  test(`parseAnswers shape: ${name}`, () => {
    assert.deepEqual(lib.parseAnswers(text).map((a) => [a.question, a.answer]), want);
  });
}

test("a response in an unknown shape is 'unparsed' (kept, never a yes), a decline stays 'unanswered', and every answer row keeps raw text (review F1 P2)", () => {
  const h = mkHome();
  run(h, { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", session_id: SID, tool_use_id: "tu1", tool_input: { questions: [{ question: "Q?", options: [{ label: "A" }] }] } });
  run(h, { hook_event_name: "PostToolUse", tool_name: "AskUserQuestion", session_id: SID, tool_use_id: "tu1", tool_response: { answers: { "Q?": "A" } } });
  run(h, { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", session_id: SID, tool_use_id: "tu2", tool_input: { questions: [{ question: "Q?", options: [{ label: "A" }] }] } });
  run(h, { hook_event_name: "PostToolUse", tool_name: "AskUserQuestion", session_id: SID, tool_use_id: "tu2", tool_response: "User declined to answer questions" });
  run(h, { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", session_id: SID, tool_use_id: "tu3", tool_input: { questions: [{ question: "Ship?", options: [{ label: "Yes" }] }] } });
  run(h, { hook_event_name: "PostToolUse", tool_name: "AskUserQuestion", session_id: SID, tool_use_id: "tu3", tool_response: 'User has answered your questions: "Ship?"="Yes, but "later" ok". You can now continue.' });
  const a = rows(h).filter((r) => r.kind === "answer");
  assert.equal(a[0].status, "unparsed");
  assert.match(a[0].shape, /answers/);
  assert.equal(a[1].status, "unanswered");
  assert.equal(a[2].status, "answered");
  assert.equal(a[2].answers[0].answer, 'Yes, but "later" ok');
  assert.match(a[2].raw, /later/);
});
