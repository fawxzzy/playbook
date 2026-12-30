// zac-words (Zac 2026-12-30): any record that says what Zac said, picked, chose or approved must quote his exact typed words and say where.
// Replays the two real 2026-12-29 wrong relays: "Ship paused" (a coordinator-invented card option recorded as his pick) and the #960 "logins
// only" spec (a paraphrase saved as his words). Run: node --test ~/.claude/scripts/tests/zac-words.test.mjs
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
const Z = require(path.join(CLAUDE, "scripts", "zac-words-lib.cjs"));
const gate = require(path.join(CLAUDE, "hooks", "zac-words-gate.cjs"));
const SB = require(path.join(CLAUDE, "scripts", "lib", "spec-brief-lib.cjs"));
const CLI = path.join(CLAUDE, "scripts", "zac-words.mjs");
const SBCLI = path.join(CLAUDE, "scripts", "spec-brief.mjs");
const HOOK = path.join(CLAUDE, "hooks", "zac-words-gate.cjs");

// A fake ~/.claude with one session whose transcript has the real row shapes.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "zac-words-"));
const SID = "aaaa1111-2222-3333-4444-555566667777", S8 = SID.slice(0, 8);
const proj = path.join(home, "projects", "C--proj");
fs.mkdirSync(proj, { recursive: true });
const rows = [
  { type: "user", message: { role: "user", content: "Keep going until everything is live. Do not stop for me." }, timestamp: "2026-12-29T23:12:23.000Z" },
  { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "tu_card", name: "AskUserQuestion", input: { questions: [{ question: "How should I deploy?" }] } }] } },
  { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_card", content: 'User has answered your questions: "How should I deploy?"="Ship paused".' }] }, timestamp: "2026-12-29T23:49:15.000Z" },
  { type: "user", message: { role: "user", content: [{ type: "text", text: "The streak counts logins only, nothing to do with finishing a maze." }] }, timestamp: "2026-12-29T22:50:09.000Z" },
  { type: "user", message: { role: "user", content: "<system-reminder>The streak is finishing a maze</system-reminder>" }, timestamp: "2026-12-29T22:51:00.000Z" },
  { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_bash", content: "output: ship it now please" }] }, timestamp: "2026-12-29T22:52:00.000Z" },
  { type: "queue-operation", operation: "enqueue", content: "#960: yes, apply it (apply.sql and the 3-row repair.sql)", timestamp: "2026-12-30T01:58:00.000Z" },
  { type: "queue-operation", operation: "remove", content: "<task-notification>apply it now</task-notification>", timestamp: "2026-12-30T01:59:00.000Z" },
  { type: "user", isMeta: true, message: { role: "user", content: "meta: Zac said ship everything" }, timestamp: "2026-12-30T02:00:00.000Z" },
  // Mid-turn messages arrive as attachment rows (real shape, af499681:L1553): only origin.kind "human" is his (lines 10-12).
  { type: "attachment", attachment: { type: "queued_command", prompt: "New Fawxzzy Finance icon. Replace the old logo with it everywhere.", origin: { kind: "human" }, commandMode: "prompt", fromConnector: true, humanTurn: true, timestamp: "2026-12-30T10:54:21.115Z" }, timestamp: "2026-12-30T10:54:21.200Z" },
  { type: "attachment", attachment: { type: "queued_command", prompt: '<agent-message from="a1"> [Subagent hand-back] The icon lane approved the pipeline', origin: { kind: "peer" }, commandMode: "prompt" }, timestamp: "2026-12-30T10:55:00.000Z" },
  { type: "attachment", attachment: { type: "queued_command", prompt: "<task-notification> <task-id>x1</task-id> the banner lane is finished", origin: { kind: "task-notification" }, commandMode: "task-notification" }, timestamp: "2026-12-30T10:56:00.000Z" }
];
fs.writeFileSync(path.join(proj, SID + ".jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
const env = { ...process.env, ZAC_WORDS_HOME: home, CLAUDE_CODE_SESSION_ID: SID };
const run = (args, extra = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: { ...env, ...extra } });

test("a quote of his typed words verifies and names the line", () => {
  const v = Z.verify({ quote: "The streak counts logins only", where: S8 }, home);
  assert.equal(v.ok, true, v.error);
  assert.equal(v.source, "typed");
  assert.equal(v.receipt.line, 4);
  assert.match(Z.renderReceipt(v.receipt), /^Zac typed: "The streak counts logins only" \(aaaa1111:L4 2026-12-29T22:50Z\)$/);
  assert.equal(Z.verify({ quote: "the streak counts logins only", where: `${S8}:L4` }, home).ok, true, "case-insensitive, exact line");
  assert.equal(Z.verify({ quote: "The streak counts logins only", where: `${S8}:L1` }, home).ok, false, "wrong line");
});

test("an ellipsis quote checks each part inside one message; curly quotes and whitespace do not matter", () => {
  assert.equal(Z.verify({ quote: "Keep going ... Do not stop for me", where: S8 }, home).ok, true);
  assert.equal(Z.verify({ quote: "Do not stop for me ... Keep going", where: S8 }, home).ok, true, "parts need not be in order but must exist");
  assert.equal(Z.verify({ quote: "Keep  going\n until everything is live", where: S8 }, home).ok, true);
  assert.equal(Z.verify({ quote: "Keep going ... totally invented", where: S8 }, home).ok, false);
});

test("replay #960: a coordinator paraphrase is not his words", () => {
  const v = Z.verify({ quote: "the streak is login-only, finishing a maze never moves it", where: S8 }, home);
  assert.equal(v.ok, false);
  assert.match(v.error, /paraphrase is not a quote/);
  assert.equal(Z.verify({ quote: "ab", where: S8 }, home).ok, false, "too short to prove anything");
});

test("replay Ship paused: a clicked card label is not typed words; cite it as a card answer", () => {
  const typed = Z.verify({ quote: "Ship paused", where: S8 }, home);
  assert.equal(typed.ok, false);
  assert.equal(typed.source, "card");
  assert.match(typed.error, /clicked card answer/);
  const card = Z.verify({ quote: "Ship paused", where: `card:${S8}` }, home);
  assert.equal(card.ok, true);
  assert.equal(card.source, "card");
  assert.match(Z.renderReceipt(card.receipt), /^Card answer \(not his typed words\): "Ship paused" \(card:aaaa1111:L3 /);
});

test("not his words: hook injections, tool output, meta rows and task notices never verify", () => {
  for (const q of ["The streak is finishing a maze", "ship it now please", "Zac said ship everything", "apply it now"]) assert.equal(Z.verify({ quote: q, where: S8 }, home).ok, false, q);
  assert.equal(Z.verify({ quote: "yes, apply it (apply.sql", where: S8 }, home).ok, true, "a typed prompt that was queued mid-turn counts");
});

test("replay af499681:L1553: a message he typed mid-turn (attachment queued_command, origin human) is his words; peer and task rows are not", () => {
  const v = Z.verify({ quote: "New Fawxzzy Finance icon", where: `${S8}:L10` }, home);
  assert.equal(v.ok, true, v.error);
  assert.equal(v.source, "typed");
  assert.equal(v.receipt.line, 10);
  assert.match(Z.renderReceipt(v.receipt), /^Zac typed: "New Fawxzzy Finance icon" \(aaaa1111:L10 2026-12-30T10:54Z\)$/, "the attachment's own timestamp");
  assert.equal(Z.verify({ quote: "Replace the old logo with it everywhere", where: S8 }, home).ok, true, "a whole-session search finds it too");
  assert.equal(Z.verify({ quote: "The icon lane approved the pipeline", where: S8 }, home).ok, false, "a subagent hand-back (origin peer) is never his");
  assert.equal(Z.verify({ quote: "the banner lane is finished", where: S8 }, home).ok, false, "a task notice is never his");
  assert.ok(Z.lastTyped(SID, 20, home).some((r) => r.where === `${S8}:L10`), "last lists it");
  assert.equal(Z.lastTyped(SID, 20, home).some((r) => r.where === `${S8}:L11` || r.where === `${S8}:L12`), false, "peer and task rows are not listed");
});

test("where must name a session that exists", () => {
  assert.match(Z.verify({ quote: "Keep going", where: "deadbeef" }, home).error, /no transcript/);
  assert.match(Z.verify({ quote: "Keep going", where: "somewhere" }, home).error, /where must say which message/);
});

test("claimsZac: attributions need a receipt; plain work text does not", () => {
  for (const t of ["Zac picked Ship paused", "Zac 12-29 pm: logins only", "per Zac, ship it", "Zac's pick: B", 'Zac: "keep going"', "Fawxzzy approved the deploy", "Zac wants the streak to count levels"]) assert.equal(Z.claimsZac(t), true, t);
  for (const t of ["type the SMS code Dice sends to his phone", "Zac types the code", "park for Zac to decide F7", "merge PR 961", "needs Zac"]) assert.equal(Z.claimsZac(t), false, t);
});

test("checkClaimText: a claim passes only with a verified inline receipt, also through shell quote escapes", () => {
  assert.equal(Z.checkClaimText("merge PR 961", home).ok, true);
  const bare = Z.checkClaimText("Zac picked Ship paused", home);
  assert.equal(bare.ok, false);
  assert.match(bare.problems[0], /quotes nothing/);
  const good = 'Zac decided: Zac typed: "yes, apply it (apply.sql" (' + S8 + ":L7 2026-12-30T01:58Z)";
  assert.equal(Z.checkClaimText(good, home).ok, true);
  assert.equal(Z.checkClaimText(good.split('"').join('\\"'), home).ok, true, "escaped quotes as a shell leaves them");
  const wrong = 'Zac picked it. Zac typed: "ship paused please" (' + S8 + ":L1)";
  assert.equal(Z.checkClaimText(wrong, home).ok, false);
  const card = 'Zac picked Ship paused. Card answer (not his typed words): "Ship paused" (card:' + S8 + ":L3)";
  const cr = Z.checkClaimText(card, home);
  assert.equal(cr.ok, true, cr.problems.join(";"));
  assert.equal(cr.receipts[0].source, "card");
});

test("gate decide: writer commands are checked, other commands and read-only subcommands are not", () => {
  const d = (command, tool = "Bash") => gate.decide({ tool_name: tool, tool_input: { command } });
  assert.equal(d('node ~/.claude/scripts/open-work.mjs add "Zac 12-29 pm: ship paused"').ok, false);
  assert.equal(d('node ~/.claude/scripts/open-work.mjs park i7 --need "Zac picked B on the page"', "PowerShell").ok, false);
  assert.equal(d('node ~/.claude/scripts/open-work.mjs done i7 --evidence "PR 961 merged"').applies, false);
  assert.equal(d('git commit -m "Zac said ship it"').applies, false);
  assert.equal(d("node ~/.claude/scripts/ledger.mjs show playbook").applies, false);
  assert.equal(d('node ~/.claude/scripts/ledger.mjs fact playbook "Zac approved the deploy"').applies, true);
  assert.equal(d('node ~/.claude/scripts/spec-brief.mjs save lane-x --text "Zac said ..."').applies, true);
  assert.equal(d('node ~/.claude/scripts/board-sync.mjs event mazer --note "merge PR 5"').claims, false);
});

function hook(input, extra = {}) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: "utf8", env: { ...env, ...extra } });
  return { status: r.status, out: r.stdout ? JSON.parse(r.stdout) : null };
}
test("gate CLI: denies an unproven claim on Bash, lets a receipted one through, warns on Write, and the kill switches work", () => {
  const bad = { tool_name: "Bash", tool_input: { command: 'node ~/.claude/scripts/open-work.mjs add "Zac 12-29 pm: Ship paused"' }, session_id: SID };
  const r = hook(bad);
  assert.equal(r.status, 0);
  assert.equal(r.out.hookSpecificOutput.permissionDecision, "deny");
  assert.match(r.out.hookSpecificOutput.permissionDecisionReason, /zac-words\.mjs cite/);
  const okCmd = 'node ~/.claude/scripts/open-work.mjs add "Zac decided: Zac typed: \\"yes, apply it (apply.sql\\" (' + S8 + ':L7 2026-12-30T01:58Z)"';
  assert.equal(hook({ tool_name: "Bash", tool_input: { command: okCmd }, session_id: SID }).out, null, "verified receipt passes silently");
  const w = hook({ tool_name: "Write", tool_input: { file_path: "C:/Users/zjhre/.claude/state/specs/lane-x.md", content: "Zac picked B" }, session_id: SID });
  assert.equal(w.out.hookSpecificOutput.permissionDecision, undefined, "Write is warn only");
  assert.match(w.out.hookSpecificOutput.additionalContext, /WARN/);
  assert.equal(hook(bad, { ZAC_WORDS_GATE: "off" }).out, null);
  assert.equal(hook(bad, { ZAC_WORDS_GATE: "warn" }).out.hookSpecificOutput.permissionDecision, undefined);
  const logged = fs.readFileSync(path.join(home, "state", "zac-claims.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.ok(logged.some((x) => x.result === "refused") && logged.some((x) => x.result === "receipt-ok") && logged.some((x) => x.result === "warned"));
  fs.mkdirSync(path.join(home, "state", "zac-words"), { recursive: true });
  fs.writeFileSync(path.join(home, "state", "zac-words", "_off"), "x");
  assert.equal(hook(bad).out, null, "_off file");
  fs.unlinkSync(path.join(home, "state", "zac-words", "_off"));
});

test("gate fails open on garbage input", () => {
  const r = spawnSync(process.execPath, [HOOK], { input: "not json", encoding: "utf8", env });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

test("CLI: cite prints the receipt, refuses a paraphrase, find and check work", () => {
  const cite = run(["cite", "--quote", "The streak counts logins only", "--where", `${S8}:L4`]);
  assert.equal(cite.status, 0, cite.stderr);
  assert.match(cite.stdout, /^Zac typed: "The streak counts logins only" \(aaaa1111:L4/);
  const bad = run(["cite", "--quote", "streak is login-only", "--where", S8]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /REFUSED/);
  const find = run(["find", "logins only"]);
  assert.equal(find.status, 0);
  assert.match(find.stdout, /aaaa1111:L4/);
  assert.equal(run(["find", "never typed this"]).status, 1);
  assert.equal(run(["check", "Zac picked B"]).status, 1);
  assert.equal(run(["check", "merge PR 3"]).status, 0);
  assert.equal(run([]).status, 2);
});

test("spec save: sealed with --where, refused for a paraphrase (replay #960), tampering is caught, unverified saves are marked", () => {
  const sealed = Z.sealSpec("The streak counts logins only, nothing to do with finishing a maze.", [S8], home);
  assert.equal(sealed.ok, true, sealed.error);
  assert.match(sealed.text, /^<!-- zac-words: aaaa1111 body=[0-9a-f]{8} -->\nThe streak counts logins only/);
  assert.equal(Z.specStatus(sealed.text, home).state, "verified");
  const tampered = sealed.text.replace("logins only", "level finishes");
  const st = Z.specStatus(tampered, home);
  assert.equal(st.state, "failed");
  assert.match(st.problems.join(";"), /edited after it was verified/);
  const para = Z.sealSpec("The streak counts logins and level finishes.", [S8], home);
  assert.equal(para.ok, false);
  assert.match(para.error, /not in anything Zac typed/);
  assert.equal(Z.specStatus("some words with no header", home).state, "unreceipted");
  assert.equal(Z.specStatus("<!-- UNVERIFIED-SPEC: a long enough reason to mark it so -->\nwords", home).state, "unverified-marked");
  // CLI: the saver refuses a paraphrase and an unmarked save, seals a real quote
  const specHome = fs.mkdtempSync(path.join(os.tmpdir(), "zac-spec-"));
  const sb = (args) => spawnSync(process.execPath, [SBCLI, ...args], { encoding: "utf8", env: { ...env, SPEC_BRIEF_HOME: specHome } });
  assert.equal(sb(["save", "p1", "--text", "login streak only", "--where", S8]).status, 1);
  assert.equal(sb(["save", "p1", "--text", "Zac said login streak only"]).status, 2, "no --where and no --unverified");
  const ok = sb(["save", "p1", "--text", "The streak counts logins only", "--where", S8]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(fs.readFileSync(ok.stdout.trim(), "utf8"), /zac-words: aaaa1111 body=/);
});

test("spec-brief check: sealed source passes, tampered source fails, unreceipted is a note unless --require-receipt", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zac-brief-"));
  const words = "The streak counts logins only, nothing to do with finishing a maze.";
  const sealed = Z.sealSpec(words, [S8], home).text;
  const f = (name, text) => { const p = path.join(dir, name); fs.writeFileSync(p, text); return p.replace(/\\/g, "/"); };
  const brief = (src) => `## Spec (verbatim)\nSpec source: ${src}\n> The streak counts logins only\n\n## Must-be-true (from the spec)\n- [ ] the streak counts logins only\n`;
  const prev = process.env.ZAC_WORDS_HOME; process.env.ZAC_WORDS_HOME = home;
  try {
    const good = SB.checkBrief(brief(f("sealed.md", sealed)), { cwd: dir });
    assert.equal(good.ok, true, good.problems.join(";"));
    const bad = SB.checkBrief(brief(f("tampered.md", sealed.replace("logins only", "logins only, plus level finishes"))), { cwd: dir });
    assert.equal(bad.ok, false);
    assert.match(bad.problems.join(";"), /no longer matches Zac's typed words/);
    const legacy = f("legacy.md", words + "\n");
    const l1 = SB.checkBrief(brief(legacy), { cwd: dir });
    assert.equal(l1.ok, true);
    assert.match(l1.notes.join(";"), /no zac-words receipt/);
    const l2 = SB.checkBrief(brief(legacy), { cwd: dir, requireReceipt: true });
    assert.equal(l2.ok, false);
    const marked = SB.checkBrief(brief(f("marked.md", "<!-- UNVERIFIED-SPEC: coordinator summary of the thread, not a quote -->\n" + words + "\n")), { cwd: dir });
    assert.equal(marked.ok, false);
    assert.match(marked.problems.join(";"), /not Zac's typed words/);
  } finally { if (prev === undefined) delete process.env.ZAC_WORDS_HOME; else process.env.ZAC_WORDS_HOME = prev; }
});

test("settings.json registers the gate on Bash, PowerShell, Write and Edit", () => {
  const s = JSON.parse(fs.readFileSync(path.join(CLAUDE, "settings.json"), "utf8").replace(/^\uFEFF/, ""));
  const g = s.hooks.PreToolUse.find((x) => x.hooks.some((h) => /zac-words-gate\.cjs/.test(h.command)));
  assert.ok(g, "zac-words-gate registered");
  for (const t of ["Bash", "PowerShell", "Write", "Edit"]) assert.match(g.matcher, new RegExp(t));
});

test("briefs and skills carry the rule (drift)", () => {
  const need = (rel, ...res) => { const t = fs.readFileSync(path.join(CLAUDE, rel), "utf8"); for (const re of res) assert.match(t, re, `${rel} ${re}`); };
  need("skills/zac-words/SKILL.md", /zac-words\.mjs cite/, /card answer/i, /Ship paused/, /logins only/);
  need("agents/lane-worker.md", /zac-words/);
  need("agents/reviewer.md", /zac-words/);
  need("skills/project-batch/SKILL.md", /zac-words/);
});

// Live replays against the two real 2026-12-29 transcripts; skipped on a machine that does not have them.
const live = (sid) => { try { return Z.transcriptFor(sid, path.join(os.homedir(), ".claude")); } catch { return null; } };
test("live replay (real transcripts): #960 quote verifies, its paraphrase does not; Ship paused is a card label only", { skip: !live("8d573ac8") || !live("705c8d34") }, () => {
  const h = path.join(os.homedir(), ".claude");
  const real = Z.verify({ quote: "The streak counts logins only, nothing to do with finishing a maze.", where: "8d573ac8:L206" }, h);
  assert.equal(real.ok, true, real.error);
  assert.equal(Z.verify({ quote: "the streak is login-only", where: "8d573ac8" }, h).ok, false);
  const ship = Z.verify({ quote: "Ship paused", where: "705c8d34" }, h);
  assert.equal(ship.ok, false);
  assert.equal(ship.source, "card");
  assert.equal(Z.verify({ quote: "Ship paused", where: "card:705c8d34" }, h).source, "card");
});
