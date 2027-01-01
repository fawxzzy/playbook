// Gap tests for the phone-preview gate (F2, 2026-12-31). PR 169 made `preview-link.mjs check` and the Stop hook (tunnel links) demand a passing
// phone-size/phone-browser receipt. Four kinds of link slipped past it; each test below was RED on that code:
//   (a) options-link.mjs remake called checkLink directly and printed its url with no phone step
//   (b) claude.ai artifact links in a reply were enforced only by `check`, never by the Stop hook
//   (c) deployed urls (*.vercel.app, fawxzzy.com family) likewise
//   (d) `tunnel start` wrote an ok link-checks row with no phone info (and `check` rows carried none either)
// Run: node --test ~/.claude/scripts/tests/phone-preview-gaps.test.mjs   (no browser needed: receipts are written by hand into a scratch home)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = join(HERE, "..");
const home = mkdtempSync(join(tmpdir(), "phone-gaps-"));
process.env.PHONE_PREVIEW_HOME = join(home, "receipts");
process.env.PHONE_CHECKS_HOME = join(home, "pc");
process.env.LINK_CHECK_HOME = join(home, "lc");
delete process.env.PHONE_PREVIEW_GATE;
mkdirSync(join(home, "pc", "state"), { recursive: true });
mkdirSync(join(home, "shots"), { recursive: true });

const require = createRequire(import.meta.url);
const L = require(join(SCRIPTS, "lib", "phone-preview-lib.cjs"));
const hook = require(join(SCRIPTS, "..", "hooks", "stop-wrap.cjs"));
const PL = await import("../preview-link.mjs");
const OL = await import("../options-link.mjs");
const LC = await import("../lib/link-check.mjs");

const ART = "https://claude.ai/artifact/11111111-2222-3333-4444-555555555555";
const ART2 = "https://claude.ai/code/artifact/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const DEP = "https://mazer-abc123-fawxzzy.vercel.app/";
const ART3 = "https://claude.ai/artifact/kill3witch-aaaa-bbbb";
const ART4 = "https://claude.ai/artifact/refusal4text-aaaa-bbbb";
const DEP3 = "https://mazer-kill3witch-fawxzzy.vercel.app/";

/** A passing, looked receipt written straight into the scratch receipt dir (what capture + looked would leave). */
function mkReceipt({ id, deliver, url = deliver, marker = null, heavy = false, looked = true, status = "pass" }) {
  const at = new Date(Date.now() - 2000).toISOString();
  const cells = L.MATRIX.map((m) => {
    const shot = join(home, "shots", `${id}-${m.id}.png`); writeFileSync(shot, id + m.id);
    return { id: m.id, engine: m.engine, width: m.width, height: m.height, dpr: m.dpr, ok: status === "pass", why: "", readyBy: "declared", readyMs: 100, consoleErrors: [], gl: null, shot, shotSha: L.sha256File(shot), markerSeen: true };
  });
  const r = { schema: L.SCHEMA, id, at, url, deliver, marker, heavy, glSeen: false, boundMs: 20000, status, cells,
    looked: looked ? { at: new Date().toISOString(), observed: "Home screen centered, title and card fully visible at 390 and 320 wide, nothing cut off.", shots: cells.map((c) => c.shotSha) } : null, phoneRow: null };
  mkdirSync(L.receiptDir(), { recursive: true });
  writeFileSync(join(L.receiptDir(), `${id}.json`), JSON.stringify(r));
  return r;
}
const rowsOf = (...rows) => rows.map((r) => ({ t: new Date().toISOString(), ok: true, kind: "artifact-static", ...r }));
const hookHome = () => { const d = mkdtempSync(join(tmpdir(), "stop-wrap-gaps-")); mkdirSync(join(d, "state"), { recursive: true }); return d; };
const withHome = (d, fn) => { const old = process.env.STOP_WRAP_HOME; process.env.STOP_WRAP_HOME = d; try { return fn(); } finally { if (old === undefined) delete process.env.STOP_WRAP_HOME; else process.env.STOP_WRAP_HOME = old; } };
const writeRows = (d, rows) => writeFileSync(join(d, "state", "link-checks.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
const quiet = async (fn) => { const e = console.error, l = console.log; const out = { err: [], log: [] }; console.error = (...a) => out.err.push(a.join(" ")); console.log = (...a) => out.log.push(a.join(" ")); try { out.ret = await fn(); } finally { console.error = e; console.log = l; } return out; };

// ---------- which url shapes count as a preview ----------
test("previewKind: precisely the shapes that are previews of Zac's work; everything else is not (false-positive edge)", () => {
  const yes = { tunnel: ["https://quiet-river-1.trycloudflare.com/a.html"], artifact: [ART, ART2, "https://claude.ai/artifact/abcdef12-aaaa/"], deployed: [DEP, "https://fawxzzy.com/", "https://www.fawxzzy.com/apps", "https://account.fawxzzy.com/login", "https://mazer-git-main-fawxzzy.vercel.app/x?y=1"] };
  for (const [kind, list] of Object.entries(yes)) for (const u of list) assert.equal(L.previewKind(u), kind, u);
  const no = ["https://github.com/fawxzzy/playbook/pull/170", "https://docs.anthropic.com/en/docs", "http://localhost:3000/", "http://127.0.0.1:5173/preview", "http://192.168.1.20:3000/", "https://claude.ai/code/artifacts", "https://claude.ai/artifacts", "https://claude.ai/chat/11111111-2222", "https://claude.ai/settings", "https://vercel.com/fawxzzy/mazer", "https://notvercel.app/", "https://fawxzzy.com.evil.io/", "https://evil-fawxzzy.com/", "https://vercel.app.evil.io/", "http://fawxzzy.com/", "ftp://x.vercel.app/", "not a url", "", null, undefined];
  for (const u of no) assert.equal(L.previewKind(u), null, String(u));
});

// ---------- (b) artifact links in a reply ----------
test("(b) Stop hook: a claude.ai artifact preview link with no phone receipt is blocked; with a looked receipt it passes", () => {
  const d = hookHome();
  const msg = `[Mazer] Preview: ${ART} (lasting, private).`;
  withHome(d, () => {
    const v = hook.judge({ last_assistant_message: msg });
    assert.ok(v.reasons.includes("phone"), "the word 'preview' next to an artifact link declares it a preview");
    assert.equal(v.phoneIssues[0].url, ART);
    mkReceipt({ id: "gap-art-1", deliver: ART, url: "http://127.0.0.1:9/built.html" });
    assert.ok(!hook.judge({ last_assistant_message: msg }).reasons.includes("phone"), "a passing looked receipt whose deliver is the artifact url passes");
  });
});

test("(b) Stop hook: an artifact that is NOT a preview (a report, the Phone Checks page, the gallery) is never blocked", () => {
  const d = hookHome();
  withHome(d, () => {
    for (const m of [`[Job] Phone Checks page: ${ART2}`, `[Web] Report: ${ART}`, "[Web] Gallery: https://claude.ai/code/artifacts", `[Web] Closeout ${ART} written.`])
      assert.ok(!hook.judge({ last_assistant_message: m }).reasons.includes("phone"), m);
  });
});

test("(b) Stop hook: an artifact that `check` was run on counts as a preview even when the reply never says the word; a logged --no-phone bypass row waives it", () => {
  const d = hookHome(); const u = "https://claude.ai/artifact/99999999-2222-3333-4444-555555555555";
  const msg = `[Web] Options: ${u}`;
  withHome(d, () => {
    writeRows(d, rowsOf({ url: u }));
    assert.ok(hook.judge({ last_assistant_message: msg }).reasons.includes("phone"), "declared by its link-checks row");
    writeRows(d, rowsOf({ url: u, phone: "bypass" }));
    assert.ok(!hook.judge({ last_assistant_message: msg }).reasons.includes("phone"), "logged bypass row waives");
    writeRows(d, rowsOf({ url: u, phone: "pending" }));
    assert.ok(hook.judge({ last_assistant_message: msg }).reasons.includes("phone"), "pending is not a waiver");
    mkReceipt({ id: "gap-art-row", deliver: u });
    writeRows(d, rowsOf({ url: u, phone: "receipt:gap-art-row" }));
    assert.ok(!hook.judge({ last_assistant_message: msg }).reasons.includes("phone"), "row names a passing receipt");
    mkReceipt({ id: "gap-art-unlooked", deliver: "https://claude.ai/artifact/77777777-2222-3333-4444-555555555555", looked: false });
    writeRows(d, rowsOf({ url: "https://claude.ai/artifact/77777777-2222-3333-4444-555555555555", phone: "receipt:gap-art-unlooked" }));
    assert.ok(hook.judge({ last_assistant_message: "[Web] x https://claude.ai/artifact/77777777-2222-3333-4444-555555555555" }).reasons.includes("phone"), "row names a receipt nobody looked at");
  });
});

test("(b) a heavy (3D) artifact page checked only in emulation must say EMULATED ONLY", () => {
  const d = hookHome(); const u = "https://claude.ai/artifact/66666666-2222-3333-4444-555555555555";
  withHome(d, () => {
    const r = mkReceipt({ id: "gap-art-3d", deliver: u, heavy: true });
    writeFileSync(join(home, "pc", "state", "phone-checks.json"), JSON.stringify({ items: [{ id: "pp-gap-3d", status: "pending", url: u }] }));
    const f = join(L.receiptDir(), r.id + ".json"); const j = JSON.parse(readFileSync(f, "utf8")); j.phoneRow = { id: "pp-gap-3d" }; writeFileSync(f, JSON.stringify(j));
    const msg = `[Mazer] Preview: ${u}`;
    const v = hook.judge({ last_assistant_message: msg });
    assert.ok(v.reasons.includes("phone")); assert.match(v.phoneIssues[0].why, /EMULATED ONLY/);
    assert.ok(!hook.judge({ last_assistant_message: msg + " EMULATED ONLY: not checked on a real iPhone." }).reasons.includes("phone"));
  });
});

// ---------- (c) deployed urls ----------
test("(c) Stop hook: a deployed preview url (vercel.app, fawxzzy.com family) needs a phone receipt too; plain deploy mentions and non-Zac hosts pass", () => {
  const d = hookHome();
  withHome(d, () => {
    for (const u of [DEP, "https://fawxzzy.com/apps", "https://account.fawxzzy.com/"]) {
      assert.ok(hook.judge({ last_assistant_message: `[Web] Preview: ${u}` }).reasons.includes("phone"), u);
    }
    mkReceipt({ id: "gap-dep-1", deliver: DEP });
    assert.ok(!hook.judge({ last_assistant_message: `[Web] Preview: ${DEP}` }).reasons.includes("phone"), "receipt for that exact url");
    assert.ok(hook.judge({ last_assistant_message: "[Web] Preview: https://mazer-other-fawxzzy.vercel.app/" }).reasons.includes("phone"), "another deployment is another link");
    // not previews: a deploy report / rollback line, a bare host word, github, docs, localhost, a non-Zac app
    for (const m of ["[Web] Live at https://fawxzzy.com, rollback: vercel rollback dpl_123", "[Web] aliases moved: fawxzzy.com, www.fawxzzy.com", "[Web] Preview: https://github.com/fawxzzy/playbook/pull/170", "[Web] Preview: https://docs.anthropic.com/en/docs/claude-code", "[Web] Preview: http://localhost:5173/ (dev)", "[Web] Preview: https://example.vercel.com/x", "[Web] Preview of https://somebody-else.netlify.app/"])
      assert.ok(!hook.judge({ last_assistant_message: m }).reasons.includes("phone"), m);
  });
});

test("(b)(c) kill switch and warn mode: PHONE_PREVIEW_GATE=off|warn never block in the Stop hook (off = silent, warn = the check prints the warning)", () => {
  const d = hookHome(); const msg = `[Mazer] Preview: ${ART3} and ${DEP3}`;
  withHome(d, () => {
    assert.ok(hook.judge({ last_assistant_message: msg }).reasons.includes("phone"));
    for (const m of ["off", "warn"]) {
      process.env.PHONE_PREVIEW_GATE = m;
      try { assert.ok(!hook.judge({ last_assistant_message: msg }).reasons.includes("phone"), m); } finally { delete process.env.PHONE_PREVIEW_GATE; }
    }
  });
});

test("(b)(c) the refusal text names the url and the exact next command", () => {
  const d = hookHome();
  withHome(d, () => {
    const v = hook.judge({ last_assistant_message: `[Mazer] Preview: ${ART4}` });
    const t = hook.reasonText(v);
    assert.ok(t.includes(ART4)); assert.match(t, /phone-preview-gate\.mjs capture/); assert.match(t, /--deliver/);
  });
});

// ---------- (d) rows carry phone info ----------
test("(d) checkLink writes `extra` fields into the link-checks row", async () => {
  await LC.checkLink("http://127.0.0.1:1/", { attempts: 1, doh: false, load: async () => ({ status: 200, body: "m" }), kind: "t", extra: { phone: "pending" } });
  const last = readFileSync(LC.RECEIPTS(), "utf8").trim().split("\n").pop();
  assert.equal(JSON.parse(last).phone, "pending");
});

const fakeTunnel = () => {
  const calls = { check: [] }; let state = [];
  return { calls, deps: {
    gate: () => ({ ok: true, why: "test gate" }), fetchLocal: async () => ({ status: 200, body: "<title>Lab</title>" }), hostCheck: async () => ({ status: 200, body: "" }), nap: async () => {},
    spawnTunnel: () => ({ pid: 4243, logFile: "x.log", readUrl: () => "https://gap-river-abc-123.trycloudflare.com" }), watchdog: () => {}, kill: () => {},
    loadState: () => state, saveState: (l) => { state = l; },
    check: async (u, o) => { calls.check.push({ u, o }); return { ok: true, why: "HTTP 200", attempts: 1, ms: 1 }; } } };
};
test("(d) tunnel start records phone: pending on its ok row and says the link is not sendable yet", async () => {
  const { calls, deps } = fakeTunnel();
  const out = await quiet(() => PL.runTunnelStart(["tunnel", "start", "--port", "3218", "--worktree", "C:/x"], deps));
  assert.equal(out.ret, 0);
  assert.equal(calls.check[0].o.extra && calls.check[0].o.extra.phone, "pending");
  assert.match(out.log.join("\n"), /NOT SENDABLE YET/);
  assert.match(out.log.join("\n"), /^https:\/\/gap-river-abc-123\.trycloudflare\.com\nVERIFIED/, "the older output contract (url first line, VERIFIED second) is unchanged");
});

test("(d) `check` writes which phone proof it relied on into its row: receipt:<id>, bypass, or off", async () => {
  const u = "https://gap-check.example/x"; const seen = [];
  const okLoad = { checkLink: async (url, o) => { seen.push(o.extra); return { ok: true, why: "HTTP 200", attempts: 1, ms: 1 }; } };
  mkReceipt({ id: "gap-chk-1", deliver: u });
  assert.equal((await quiet(() => PL.runCheck(["check", u, "--any-body"], okLoad))).ret, 0);
  assert.deepEqual(seen.at(-1), { phone: "receipt:gap-chk-1" });
  const out = await quiet(() => PL.runCheck(["check", u.replace("x", "y"), "--any-body", "--no-phone", "static fixture, nothing to open on a phone"], { ...okLoad, logBypass: () => {} }));
  assert.equal(out.ret, 0); assert.deepEqual(seen.at(-1), { phone: "bypass" });
  process.env.PHONE_PREVIEW_GATE = "off";
  try { assert.equal((await quiet(() => PL.runCheck(["check", u.replace("x", "z"), "--any-body"], okLoad))).ret, 0); assert.deepEqual(seen.at(-1), { phone: "off" }); } finally { delete process.env.PHONE_PREVIEW_GATE; }
});

// ---------- (a) options-link ----------
test("(a) options-link has a phone step: no receipt for the public url = refused (exit 6 path), a receipt or a logged bypass passes", async () => {
  assert.equal(typeof OL.optionsPhoneGate, "function", "options-link must export its phone step");
  const url = "https://gap-options-1.trycloudflare.com/options.html";
  const pending = await quiet(() => OL.optionsPhoneGate(["remake"], { url }));
  assert.equal(pending.ret.ret, 4); assert.match(pending.err.join("\n"), /phone-preview-gate\.mjs capture/);
  mkReceipt({ id: "gap-opt-1", deliver: url });
  assert.equal((await quiet(() => OL.optionsPhoneGate(["remake"], { url }))).ret.ret, 0);
  const u2 = "https://gap-options-2.trycloudflare.com/options.html";
  const bad = await quiet(() => OL.optionsPhoneGate(["remake", "--no-phone", "short"], { url: u2 }));
  assert.equal(bad.ret.ret, 4);
  const good = await quiet(() => OL.optionsPhoneGate(["remake", "--no-phone", "a static stills page, nothing 3D inside"], { url: u2 }, { logBypass: () => {} }));
  assert.equal(good.ret.ret, 0);
});

test("(a) options-link remake runs the phone step after the public probe and marks the row; its source does not print the link before it", () => {
  const src = readFileSync(join(SCRIPTS, "options-link.mjs"), "utf8");
  assert.match(src, /optionsPhoneGate\(/);
  assert.match(src, /extra: \{ phone: "pending" \}/, "the probe row says the phone proof is still pending");
  const body = src.slice(src.indexOf("async function remake"));
  assert.ok(body.indexOf("optionsPhoneGate(argv") > body.indexOf("kind: \"options-link\""), "phone step after the probe");
  assert.ok(body.indexOf("optionsPhoneGate(argv") < body.indexOf("console.log(`${url}/${rel}"), "phone step before the link is printed as sendable");
});

// ---------- opt-in auto capture for `check` (lane idea) ----------
test("check --capture runs the capture when no receipt exists for a public url, never for a private artifact page, and the result is still refused until `looked`", async () => {
  const u = "https://gap-capture.example/app";
  const calls = [];
  const deps = { checkLink: async () => ({ ok: true, why: "HTTP 200", attempts: 1, ms: 1 }), capture: (o) => { calls.push(o); mkReceipt({ id: "gap-cap-1", deliver: o.deliver, looked: false }); return { ok: true, id: "gap-cap-1" }; } };
  const out = await quiet(() => PL.runCheck(["check", u, "--any-body", "--capture"], deps));
  assert.equal(calls.length, 1); assert.equal(calls[0].url, u);
  assert.equal(out.ret, 4, "captured but nobody has looked yet: still refused"); assert.match(out.err.join("\n"), /looked --receipt/);
  const none = await quiet(() => PL.runCheck(["check", u.replace("app", "app2"), "--any-body"], deps));
  assert.equal(calls.length, 1, "no --capture flag, no browser launched"); assert.equal(none.ret, 4);
  const rb = join(home, "rb.html"); writeFileSync(rb, "<meta content=preview-X9>");
  const art = await quiet(() => PL.runCheck(["check", ART, "--marker", "preview-X9", "--readback", rb, "--static", "a stills page with no app inside it", "--capture"], deps));
  assert.equal(calls.length, 1, "a private artifact page cannot be captured by url; it needs --capture-url <built page>");
  assert.equal(art.ret, 4); assert.match(art.err.join("\n"), /capture-url/);
});

test("scratch homes only: nothing was written under the real ~/.claude", () => {
  assert.ok(L.receiptDir().startsWith(home)); assert.ok(LC.RECEIPTS().startsWith(home)); assert.ok(existsSync(L.receiptDir()));
});
