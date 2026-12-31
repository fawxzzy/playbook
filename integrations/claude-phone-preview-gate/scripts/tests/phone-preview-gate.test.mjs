// Contract test for the phone-preview gate (Zac 2026-12-30: "the Roblox 3D preview got stuck loading on my iPhone. Gate: every preview is checked at
// phone size and in a phone browser before I get the link"). Run: node --test ~/.claude/scripts/tests/phone-preview-gate.test.mjs
// Real headless WebKit (iPhone) + Chromium (phone) against local fixture pages; needs Playwright (scripts/lib/pw.mjs finds it). Red without the
// receipt / with a page stuck loading, green with a ready page. Emulation is never called a real iPhone: a 3D page says EMULATED ONLY and needs a Phone Checks row.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = join(HERE, "..");
const FIX = join(HERE, "fixtures", "phone-preview");
const home = mkdtempSync(join(tmpdir(), "phone-preview-"));
process.env.PHONE_PREVIEW_HOME = join(home, "receipts");
process.env.PHONE_CHECKS_HOME = join(home, "pc");
process.env.LINK_CHECK_HOME = join(home, "lc");
delete process.env.PHONE_PREVIEW_GATE;
mkdirSync(join(home, "pc", "state"), { recursive: true });

const require = createRequire(import.meta.url);
const L = require(join(SCRIPTS, "lib", "phone-preview-lib.cjs"));
const G = await import("../phone-preview-gate.mjs");
const PL = await import("../preview-link.mjs");

let server; let base; const sockets = new Set();
before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/hang.png") return; // never answered: the load event never fires
    const f = req.url.replace(/^\//, "").split("?")[0] || "ready.html";
    try { const b = readFileSync(join(FIX, f)); res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(b); } catch { res.writeHead(404); res.end("no"); }
  });
  server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { for (const s of sockets) s.destroy(); await new Promise((r) => server.close(r)); });

const OBS = "Home screen centered, title and card fully visible at 390 and 320 wide, nothing cut off or overlapping.";
const cap = (page, extra = []) => G.capture(G.parseCapture(["--url", `${base}/${page}`, "--deliver", `https://example-preview.test/${page}`, "--out", join(home, "shots", page + Math.random().toString(36).slice(2, 6)), ...extra]));
const look = (rec) => G.lookedCmd(["--receipt", rec.id, "--observed", OBS]);
const writePhoneRows = (items) => writeFileSync(join(home, "pc", "state", "phone-checks.json"), JSON.stringify({ items }));
const gate = (rec, over = {}) => L.gateFor({ url: rec.deliver, marker: rec.marker, ...over });

test("green: a ready page loads in all four phone cells (iPhone WebKit + Chromium, 390 and 320), is looked at, and the gate passes", async () => {
  const rec = await cap("ready.html", ["--marker", "preview-202612301200-fixok"]);
  assert.equal(rec.status, "pass", JSON.stringify(rec.cells.map((c) => [c.id, c.why])));
  assert.deepEqual(rec.cells.map((c) => `${c.engine}-${c.width}x${c.height}@${c.dpr}`).sort(), ["chromium-320x568@2", "chromium-390x844@3", "webkit-320x568@2", "webkit-390x844@3"]);
  assert.ok(rec.cells.every((c) => c.readyBy && c.readyMs <= rec.boundMs && c.markerSeen), "each cell reached ready inside the bound and saw the marker");
  assert.equal(rec.heavy, false);
  assert.equal(gate(rec).ok, false, "a capture nobody looked at is not enough");
  assert.equal(look(rec), 0);
  const g = gate(rec);
  assert.equal(g.ok, true, g.why);
  assert.match(g.word, /emulation-checked/); assert.match(g.word, /NOT a real iPhone/); assert.equal(g.emulatedOnly, false);
});

test("green: a page that declares nothing but settled (complete, no spinner, visible text) passes", async () => {
  const rec = await cap("settled.html");
  assert.equal(rec.status, "pass", JSON.stringify(rec.cells.map((c) => [c.id, c.why])));
  assert.ok(rec.cells.every((c) => c.readyBy === "settled"), JSON.stringify(rec.cells.map((c) => c.readyBy)));
});

test("RED: a page stuck on a spinner and 'Loading...' (the Roblox incident) fails every cell at the bound; no gate pass", async () => {
  const rec = await cap("stuck.html", ["--bound-ms", "1500"]);
  assert.equal(rec.status, "fail");
  assert.ok(rec.cells.every((c) => !c.ok && /still loading|spinner|Loading/i.test(c.why)), JSON.stringify(rec.cells.map((c) => c.why)));
  assert.equal(look(rec), 4, "looked refuses to attest a failed capture");
  assert.equal(gate(rec).ok, false);
});

test("RED: a page whose load event never fires (an asset never answers) is stuck loading even though text is visible", async () => {
  const rec = await cap("hang.html", ["--bound-ms", "1500"]);
  assert.equal(rec.status, "fail");
  assert.ok(rec.cells.every((c) => !c.ok), JSON.stringify(rec.cells.map((c) => c.why)));
});

test("RED: a ready page that throws a console/page error fails; --ignore-error is recorded in the receipt, not silent", async () => {
  const bad = await cap("console-error.html");
  assert.equal(bad.status, "fail");
  assert.ok(bad.cells.every((c) => /error/i.test(c.why)), JSON.stringify(bad.cells.map((c) => c.why)));
  const ign = await cap("console-error.html", ["--ignore-error", "scene init failed"]);
  assert.equal(ign.status, "pass", JSON.stringify(ign.cells.map((c) => c.why)));
  assert.deepEqual(ign.ignoredErrors, ["scene init failed"]);
});

test("RED: a link with no receipt is refused by the gate and by `preview-link check` (exit 4, names what is missing)", async () => {
  const g = L.gateFor({ url: "https://never-captured.example/x", marker: "preview-202612301200-nothere" });
  assert.equal(g.ok, false); assert.match(g.why, /no phone-size\/phone-browser receipt/); assert.match(g.why, /phone-preview-gate\.mjs capture/);
  const errs = []; const oe = console.error; console.error = (...a) => errs.push(a.join(" "));
  try {
    const ret = PL.phoneGateStep(["check", "https://never-captured.example/x"], { url: "https://never-captured.example/x", marker: "preview-202612301200-nothere" });
    assert.equal(ret.ret, 4);
  } finally { console.error = oe; }
  assert.match(errs.join("\n"), /check REFUSED \(phone\)/);
  const r = spawnSync("node", [join(SCRIPTS, "preview-link.mjs"), "check", "https://never-captured.example/x", "--marker", "preview-202612301200-nothere", "--static", "fixture page with no app inside, gate test"], { encoding: "utf8", env: { ...process.env } });
  assert.equal(r.status, 4, r.stdout + r.stderr); assert.match(r.stderr, /phone/i);
});

test("RED: looked needs a real description, and a changed screenshot or an old receipt voids it", async () => {
  const rec = await cap("ready.html", ["--marker", "preview-202612301200-fixok"]);
  assert.equal(G.lookedCmd(["--receipt", rec.id, "--observed", "ok"]), 4, "short --observed refused");
  assert.equal(look(rec), 0);
  assert.equal(gate(rec).ok, true);
  assert.equal(gate(rec, { now: Date.now() + 25 * 3600 * 1000 }).ok, false, "a 25 h old receipt is stale");
  assert.equal(L.gateFor({ url: rec.deliver, marker: "preview-202612301200-other" }).ok, false, "a receipt for another marker/build is no receipt");
  const shot = rec.cells[0].shot; const keep = readFileSync(shot);
  writeFileSync(shot, Buffer.concat([keep, Buffer.from("tamper")]));
  try { const g = gate(rec); assert.equal(g.ok, false); assert.match(g.why, /screenshot changed/); } finally { writeFileSync(shot, keep); }
  assert.equal(gate(rec, { receiptFile: join(L.receiptDir(), rec.id + ".json") }).ok, true);
});

test("3D: a WebGL scene that draws passes the cells, is HEAVY, and may NOT be sent without a Phone Checks row (emulated only)", async () => {
  const rec = await cap("scene3d.html", ["--marker", "preview-202612301200-fix3d"]);
  assert.equal(rec.status, "pass", JSON.stringify(rec.cells.map((c) => [c.id, c.why])));
  assert.equal(rec.heavy, true); assert.ok(rec.cells.every((c) => c.gl), "WebGL context seen in each cell");
  assert.equal(look(rec), 0);
  const none = gate(rec);
  assert.equal(none.ok, false); assert.match(none.why, /heavy page/); assert.match(none.why, /Phone Checks row/);
  writePhoneRows([{ id: "pp-3d-wrong", project: "x", title: "t", status: "pending", build: "preview-OTHER-build", url: "https://elsewhere.example/" }]);
  const wrong = gate(rec, { phoneRowId: "pp-3d-wrong" });
  assert.equal(wrong.ok, false); assert.match(wrong.why, /not for this build/);
  writePhoneRows([{ id: "pp-3d", project: "x", title: "t", status: "pending", build: "preview-202612301200-fix3d", url: rec.deliver }]);
  const pending = gate(rec, { phoneRowId: "pp-3d" });
  assert.equal(pending.ok, true, pending.why);
  assert.equal(pending.emulatedOnly, true); assert.match(pending.word, /^EMULATED ONLY/); assert.match(pending.word, /NOT a real iPhone/);
  writePhoneRows([{ id: "pp-3d", project: "x", title: "t", status: "ok", checkedAt: new Date(Date.parse(rec.at) - 3600e3).toISOString(), build: "preview-202612301200-fix3d", url: rec.deliver }]);
  assert.equal(gate(rec, { phoneRowId: "pp-3d" }).emulatedOnly, true, "an ok row checked BEFORE this capture does not count");
  writePhoneRows([{ id: "pp-3d", project: "x", title: "t", status: "ok", checkedAt: new Date(Date.now() + 60e3).toISOString(), build: "preview-202612301200-fix3d", url: rec.deliver }]);
  const okRow = gate(rec, { phoneRowId: "pp-3d" });
  assert.equal(okRow.ok, true); assert.equal(okRow.emulatedOnly, false); assert.match(okRow.word, /checked on a real phone by Zac/);
});

test("3D: `preview-link check` prints SAY WITH THE LINK: EMULATED ONLY for a heavy page (phoneGateStep)", async () => {
  const rec = await cap("scene3d.html", ["--marker", "preview-202612301200-fix3d"]);
  look(rec);
  writePhoneRows([{ id: "pp-3d-say", project: "x", title: "t", status: "pending", build: "preview-202612301200-fix3d", url: rec.deliver }]);
  const step = PL.phoneGateStep(["check", rec.deliver, "--phone-row", "pp-3d-say"], { url: rec.deliver, marker: rec.marker });
  assert.equal(step.ret, 0); assert.match(step.say, /^EMULATED ONLY/);
  const light = await cap("ready.html", ["--marker", "preview-202612301200-fixok"]); look(light);
  assert.equal(PL.phoneGateStep(["check", light.deliver], { url: light.deliver, marker: light.marker }).say, "", "a light page carries no emulated-only warning");
});

test("RED: a 3D page whose canvas never drew and never declared ready (model never loaded) fails", async () => {
  const rec = await cap("scene3d-blank.html", ["--bound-ms", "1500"]);
  assert.equal(rec.status, "fail", JSON.stringify(rec.cells.map((c) => [c.id, c.ok, c.why])));
  assert.ok(rec.cells.every((c) => !c.ok));
});

test("RED: a 3D page that DECLARES ready while its canvas is one flat colour is still refused (a declared marker cannot lie past the draw check)", async () => {
  const rec = await cap("scene3d-lies.html", ["--bound-ms", "1500"]);
  assert.equal(rec.status, "fail", JSON.stringify(rec.cells.map((c) => [c.id, c.ok, c.why])));
  assert.ok(rec.cells.every((c) => !c.ok && /nothing was drawn|flat colour/.test(c.why)), JSON.stringify(rec.cells.map((c) => c.why)));
});

test("kill switch and bypass: PHONE_PREVIEW_GATE=off|warn change the verdict and say so; --no-phone needs a 20+ character reason", () => {
  const url = "https://never-captured.example/y";
  process.env.PHONE_PREVIEW_GATE = "off";
  try { const g = L.gateFor({ url, marker: "m-1" }); assert.equal(g.ok, true); assert.equal(g.off, true); } finally { delete process.env.PHONE_PREVIEW_GATE; }
  process.env.PHONE_PREVIEW_GATE = "warn";
  try { const g = L.gateFor({ url, marker: "m-1" }); assert.equal(g.ok, true); assert.equal(g.warn, true); assert.match(g.why, /no phone-size/); } finally { delete process.env.PHONE_PREVIEW_GATE; }
  const oe = console.error; console.error = () => {};
  try {
    assert.equal(PL.phoneGateStep(["check", url, "--no-phone", "short"], { url, marker: "m-1" }).ret, 4);
    let logged = null;
    const ok = PL.phoneGateStep(["check", url, "--no-phone", "static fixture, nothing to open on a phone"], { url, marker: "m-1" }, { logBypass: (_a, why) => { logged = why; } });
    assert.equal(ok.ret, 0); assert.match(logged, /^no-phone: static fixture/);
  } finally { console.error = oe; }
});

test("Stop hook: a tunnel link with no passing phone receipt is blocked; with one it passes; a heavy page must say EMULATED ONLY", async () => {
  const hookHome = mkdtempSync(join(tmpdir(), "stop-wrap-pp-")); mkdirSync(join(hookHome, "state"), { recursive: true });
  const link = "https://quiet-river-pp-123.trycloudflare.com/";
  writeFileSync(join(hookHome, "state", "link-checks.jsonl"), JSON.stringify({ t: new Date().toISOString(), kind: "tunnel", url: link, ok: true }) + "\n");
  const { judge } = require(join(SCRIPTS, "..", "hooks", "stop-wrap.cjs"));
  const msg = `[Mazer] Preview: ${link} (60 min).`;
  const old = process.env.STOP_WRAP_HOME; process.env.STOP_WRAP_HOME = hookHome;
  try {
    assert.ok(judge({ last_assistant_message: msg }).reasons.includes("phone"), "no phone receipt for that host");
    const rec = await G.capture(G.parseCapture(["--url", `${base}/ready.html`, "--deliver", link, "--out", join(home, "shots", "hook-light")]));
    assert.equal(rec.status, "pass");
    assert.ok(judge({ last_assistant_message: msg }).reasons.includes("phone"), "captured but not looked at");
    assert.equal(look(rec), 0);
    assert.ok(!judge({ last_assistant_message: msg }).reasons.includes("phone"), "receipt that was looked at passes");
    const link3 = "https://quiet-river-3d-456.trycloudflare.com/";
    writeFileSync(join(hookHome, "state", "link-checks.jsonl"), JSON.stringify({ t: new Date().toISOString(), kind: "tunnel", url: link3, ok: true }) + "\n");
    const r3 = await G.capture(G.parseCapture(["--url", `${base}/scene3d.html`, "--deliver", link3, "--out", join(home, "shots", "hook-3d")]));
    assert.equal(r3.status, "pass"); look(r3);
    writePhoneRows([{ id: "pp-hook-3d", project: "x", title: "t", status: "pending", url: link3 }]);
    const f = join(L.receiptDir(), r3.id + ".json"); const j = JSON.parse(readFileSync(f, "utf8")); j.phoneRow = { id: "pp-hook-3d" }; writeFileSync(f, JSON.stringify(j));
    const m3 = `[Mazer] Preview: ${link3} (60 min).`;
    const blocked = judge({ last_assistant_message: m3 });
    assert.ok(blocked.reasons.includes("phone"), "heavy page without the words EMULATED ONLY");
    assert.match(blocked.phoneIssues[0].why, /EMULATED ONLY/);
    assert.ok(!judge({ last_assistant_message: m3 + " EMULATED ONLY: not checked on a real iPhone." }).reasons.includes("phone"));
    process.env.PHONE_PREVIEW_GATE = "off";
    assert.ok(!judge({ last_assistant_message: msg.replace("quiet-river-pp-123", "unknown-host-999") }).reasons.includes("phone"), "kill switch");
  } finally { delete process.env.PHONE_PREVIEW_GATE; if (old === undefined) delete process.env.STOP_WRAP_HOME; else process.env.STOP_WRAP_HOME = old; }
});

test("fixtures exist and receipts were written only under the scratch home", () => {
  assert.ok(readdirSync(FIX).length >= 8);
  assert.ok(readdirSync(L.receiptDir()).length >= 8);
  assert.ok(L.receiptDir().startsWith(home));
});
