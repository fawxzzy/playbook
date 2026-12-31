// Tests for the harness leak gate: scripts/harness-leak-gate.mjs. Run: node --test ~/.claude/scripts/tests/harness-leak-gate.test.mjs
// Proof that the gate fires, on FIXTURE SITES only (never a real app):
//   clean                  -> green (static + fresh launch + every poison lands on Home)
//   leaky                  -> RED  (harness hook names, ?testmode, test storage key, testHarness module shipped; poisons open a test screen)
//   poisoned               -> RED  only in the launch check (a stale debug key in storage opens a test level; the text scan cannot see it)
//   newplayer-test-level   -> RED  on the FRESH launch (a new player is sent to a test level and a harness URL: the incident shape)
// The launch tests need Playwright + WebKit (scripts/lib/pw.mjs); they FAIL, not skip, when it is missing, so a green run always means the browser ran.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as gate from "../harness-leak-gate.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, "..", "harness-leak-gate.mjs");
const fx = (name) => path.join(here, "fixtures", "harness-leak-gate", name);
const cfg = (name) => path.join(fx(name), "config.json");
const run = (args) => { const r = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split("\n").filter(Boolean) }; };
const has = (r, re) => r.lines.some((l) => re.test(l));
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
/** A config variant written next to nothing: dist points at the fixture's dist by absolute path. */
const variant = (name, edit) => {
  const base = JSON.parse(fs.readFileSync(cfg(name), "utf8"));
  base.dist = path.join(fx(name), "dist");
  edit(base);
  const dir = tmp("hlg-cfg-");
  const file = path.join(dir, "c.json");
  fs.writeFileSync(file, JSON.stringify(base));
  return { file, dir };
};

// ---------- STATIC ---------------------------------------------------------------------------------------------------------------------
test("static: clean fixture is green (exit 0, no FAIL line)", () => {
  const r = run(["--config", cfg("clean"), "--only", "static"]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.ok(!has(r, /^FAIL /));
  assert.ok(has(r, /^OK static window-hooks:/));
  assert.match(r.lines.at(-1), /^harness-leak-gate: OK app=fixture-clean \(0 fail/);
});

test("static: leaky fixture is RED (exit 2) with one line per leak: query param, storage key, window hooks, harness module", () => {
  const r = run(["--config", cfg("leaky"), "--only", "static"]);
  assert.equal(r.code, 2, r.out + r.err);
  assert.ok(has(r, /^FAIL static testmode-param: query-param "testmode" is reachable in the production bundle: app\.js/));
  assert.ok(has(r, /^FAIL static test-level-key: storage-key "fixture\.test\.level"/));
  assert.ok(has(r, /^FAIL static test-hook: window-hook "__FIXTURE_TEST__"/));
  assert.ok(has(r, /^FAIL static hook __FIXTURE_QA__: window test\/QA hook name/), "the generic detector finds a hook the config never named");
  assert.ok(has(r, /^FAIL static module .*testHarness.*: harness module shipped \(not tree-shaken\): \.\.\/src\/testHarness\/scenarios\.ts/), "sourcemap sources are read");
  assert.match(r.lines.at(-1), /^harness-leak-gate: FAIL app=fixture-leaky \(5 fail/);
});

test("static alone is blind to a runtime-built key: the poisoned fixture passes the text scan (so the launch check is needed)", () => {
  const r = run(["--config", cfg("poisoned"), "--only", "static"]);
  assert.equal(r.code, 0, r.out + r.err);
});

test("static: the generic window-hook detector matches test/QA/harness hooks and leaves ordinary globals alone", () => {
  const hits = (s) => s.match(gate.WINDOW_HOOK_RE) ?? [];
  assert.deepEqual(hits("window.__APP_QA__=1;window.__MAZER_TEST__=2;window.__DEMO_DEBUG__=3"), ["__APP_QA__", "__MAZER_TEST__", "__DEMO_DEBUG__"]);
  assert.deepEqual(hits("__SHOP_E2E_STATE__ __X_TEST_HARNESS_SUPABASE__"), ["__SHOP_E2E_STATE__", "__X_TEST_HARNESS_SUPABASE__"]);
  assert.deepEqual(hits("__REACT_DEVTOOLS_GLOBAL_HOOK__ __NEXT_DATA__ __webpack_require__ __proto__ __TESTING_LIB__"), []);
});

test("static: an allowed marker needs a written reason, prints ALLOWED with it, and does not fail the run", () => {
  const bareAllow = variant("leaky", (c) => { c.static.markers[0].allowedInProd = true; delete c.static.markers[0].why; });
  assert.equal(run(["--config", bareAllow.file]).code, 1, "allowedInProd without why is bad input");
  const ok = variant("leaky", (c) => {
    for (const m of c.static.markers) if (m.id !== "debug-level-key") { m.allowedInProd = true; m.why = "QA route kept on purpose, owner decision recorded"; }
    c.static.allowHooks = [{ name: "__FIXTURE_QA__", why: "QA hook, off unless the param is set" }];
    c.static.forbiddenPaths = [];
  });
  const r = run(["--config", ok.file, "--only", "static"]);
  assert.equal(r.code, 0, r.out);
  assert.ok(has(r, /^ALLOWED static testmode-param: .*allowed, QA route kept on purpose/));
  assert.ok(has(r, /^ALLOWED static hook __FIXTURE_QA__: .*allowed, QA hook, off unless/));
});

// ---------- LAUNCH (needs Playwright WebKit) -------------------------------------------------------------------------------------------
test("launch: clean fixture is green: fresh storage lands on Home and every poison (param, storage keys) is ignored", () => {
  const r = run(["--config", cfg("clean"), "--only", "launch"]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.ok(has(r, /^OK launch fresh storage \(new player\): landed on Home/));
  assert.equal(r.lines.filter((l) => /^OK launch (param|storage) /.test(l)).length, 3, "testmode param + two storage keys");
});

test("launch: leaky fixture is RED when a harness param or storage key is poisoned in, though a clean first launch is Home", () => {
  const r = run(["--config", cfg("leaky"), "--only", "launch"]);
  assert.equal(r.code, 2, r.out + r.err);
  assert.ok(has(r, /^OK launch fresh storage \(new player\): landed on Home/));
  assert.ok(has(r, /^FAIL launch param testmode=1: first screen is the test screen "test-level", not Home/));
  assert.ok(has(r, /^FAIL launch storage fixture\.test\.level=1: first screen is the test screen/));
});

test("launch: poisoned fixture is RED only on the stale-storage run, which the static scan cannot see", () => {
  const r = run(["--config", cfg("poisoned"), "--only", "launch"]);
  assert.equal(r.code, 2, r.out + r.err);
  assert.deepEqual(r.lines.filter((l) => l.startsWith("FAIL ")).map((l) => l.split(":")[0]), ["FAIL launch storage fixture.debug.level=1"]);
  assert.ok(has(r, /^OK launch fresh storage \(new player\)/));
});

test("launch: a new player sent to a test level is RED on the FRESH launch itself (the incident shape)", () => {
  const r = run(["--config", cfg("newplayer-test-level"), "--only", "launch"]);
  assert.equal(r.code, 2, r.out + r.err);
  assert.ok(has(r, /^FAIL launch fresh storage \(new player\): first screen is the test screen "test-level", not Home/));
});

test("launch: a harness URL for a new player is a FAIL even when Home is also on screen (forbiddenUrl)", () => {
  const v = variant("newplayer-test-level", (c) => {
    c.launch.testScreen = [];
    c.launch.home = { expr: "document.querySelector('main') !== null" };
  });
  const r = run(["--config", v.file, "--only", "launch"]);
  assert.equal(r.code, 2, r.out);
  assert.ok(has(r, /^FAIL launch fresh storage \(new player\): a new player was sent to a harness URL \(\/\?previewLevel=5&seed=7 contains "previewLevel"\)/));
});

test("launch: an owner-declared alternate first screen passes with its reason on the line; Home itself is not claimed", () => {
  const v = variant("newplayer-test-level", (c) => {
    c.launch.testScreen = [];
    c.launch.forbiddenUrl = [];
    c.launch.alsoAccept = [{ id: "demo", selector: "[data-screen=test-level]", reason: "Zac decided the demo maze is the first screen" }];
  });
  const r = run(["--config", v.file, "--only", "launch"]);
  assert.equal(r.code, 0, r.out);
  assert.ok(has(r, /^OK launch fresh storage \(new player\): landed on accepted alternate "demo" \(Zac decided the demo maze is the first screen\); not Home itself/));
  const noReason = variant("newplayer-test-level", (c) => { c.launch.alsoAccept = [{ id: "demo", selector: "main" }]; });
  assert.equal(run(["--config", noReason.file]).code, 1, "an alternate without a written reason is bad input");
});

test("launch: a missing Home marker is a FAIL after the timeout, and a waived poison is printed WAIVED with its reason", () => {
  const v = variant("clean", (c) => {
    c.launch.home = { selector: "[data-screen=nowhere]" };
    c.launch.timeoutMs = 1500;
    c.static.markers[0].poison = false;
    c.static.markers[0].why = "route kept for QA, owner accepted";
  });
  const r = run(["--config", v.file, "--only", "launch"]);
  assert.equal(r.code, 2, r.out);
  assert.ok(has(r, /^FAIL launch fresh storage \(new player\): Home marker not seen within 1500 ms/));
  assert.ok(has(r, /^WAIVED launch query-param testmode: poison run skipped by the config: route kept for QA, owner accepted/));
  assert.ok(!has(r, /param testmode=1/), "the waived poison did not run");
});

test("launch: --shots writes one PNG per case and --json carries the same findings", () => {
  const dir = tmp("hlg-shots-");
  const r = run(["--config", cfg("clean"), "--only", "launch", "--shots", dir, "--json"]);
  assert.equal(r.code, 0, r.out + r.err);
  const j = JSON.parse(r.out);
  assert.equal(j.exit, 0);
  assert.equal(j.findings.filter((f) => f.check === "launch").length, 4);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith(".png")).length, 4);
});

// ---------- exit codes -----------------------------------------------------------------------------------------------------------------
test("exit 1 on bad input: no config, unreadable config, wrong schema, unknown flag, bad --only, missing dist", () => {
  assert.equal(run([]).code, 1);
  assert.equal(run(["--config", path.join(here, "nope.json")]).code, 1);
  const dir = tmp("hlg-bad-");
  fs.writeFileSync(path.join(dir, "a.json"), "{ not json");
  assert.equal(run(["--config", path.join(dir, "a.json")]).code, 1);
  fs.writeFileSync(path.join(dir, "b.json"), JSON.stringify({ schema: "other", app: "x" }));
  assert.equal(run(["--config", path.join(dir, "b.json")]).code, 1);
  assert.equal(run(["--config", cfg("clean"), "--nope"]).code, 1);
  assert.equal(run(["--config", cfg("clean"), "--only", "sideways"]).code, 1);
  const v = variant("clean", () => {});
  assert.equal(run(["--config", v.file, "--dist", path.join(dir, "missing-dist")]).code, 1);
  assert.match(run(["--config", cfg("clean"), "--nope"]).err, /bad input: unknown flag --nope/);
});

test("exit 3 UNKNOWN, never a silent pass: an empty dist, and --only launch with no launch section", () => {
  const empty = tmp("hlg-empty-");
  const r = run(["--config", cfg("clean"), "--only", "static", "--dist", empty]);
  assert.equal(r.code, 3, r.out + r.err);
  assert.ok(has(r, /^UNKNOWN static scan: no scannable files/));
  const noLaunch = variant("clean", (c) => { delete c.launch; });
  const r2 = run(["--config", noLaunch.file]);
  assert.equal(r2.code, 3, r2.out);
  assert.ok(has(r2, /^UNKNOWN launch config: the config has no launch section/));
});

test("FAIL beats UNKNOWN: a leak in the static scan stays exit 2 even when the launch section is missing", () => {
  const v = variant("leaky", (c) => { delete c.launch; });
  const r = run(["--config", v.file]);
  assert.equal(r.code, 2, r.out);
  assert.equal(gate.exitFor([{ status: "UNKNOWN" }, { status: "FAIL" }, { status: "OK" }]), 2);
  assert.equal(gate.exitFor([{ status: "UNKNOWN" }, { status: "OK" }]), 3);
  assert.equal(gate.exitFor([{ status: "OK" }, { status: "ALLOWED" }, { status: "WAIVED" }]), 0);
});
