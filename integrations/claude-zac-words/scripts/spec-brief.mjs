#!/usr/bin/env node
// spec-brief: every orchestrator-to-worker brief carries Zac's own words (Zac 2026-12-29, Mazer Daily incident).
//   node spec-brief.mjs template                              print the two-block template to paste into a brief
//   node spec-brief.mjs check <brief-file> [--source <file>]... [--allow-unsourced] [--json]
//        exit 0 ok | 1 problems (block missing/empty, quote not a substring of a spec source, no checklist items, ...) | 2 usage
//        --require-receipt also fails a legacy spec source with no zac-words receipt (zac-words 2026-12-30)
//   node spec-brief.mjs save <name> --text "<zac's words>" | --from <file> --where <sid>[:L<line>] [--where ...]
//        write ~/.claude/state/specs/<name>.md (the `Spec source:` file) ONLY after every line is verified as words Zac typed there; sealed
//        with a `<!-- zac-words: ... -->` receipt. No `--where`: `--unverified "<30+ chars why>"` writes a marked UNVERIFIED-SPEC file that `check` fails.
// Brief rule: skills project-batch / options-page, agents lane-worker / reviewer / card-worker. A worker that fails `check` returns
// status "blocked" and does not start. Dispatch nudge: hooks/spec-brief-gate.cjs. Test: node --test ~/.claude/scripts/tests/spec-brief.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const L = require(path.join(here, "lib", "spec-brief-lib.cjs"));
const Z = require(path.join(here, "zac-words-lib.cjs"));
const argv = process.argv.slice(2);
const all = (k) => argv.flatMap((a, i) => (a === k && argv[i + 1] ? [argv[i + 1]] : []));
const one = (k, d = null) => all(k)[0] ?? d;
const has = (k) => argv.includes(k);

function main() {
  const cmd = argv[0];
  if (cmd === "template") { process.stdout.write(L.TEMPLATE); return 0; }
  if (cmd === "save") {
    const name = (argv[1] || "").replace(/[^\w.-]/g, "_");
    const text = one("--text") ?? (one("--from") ? fs.readFileSync(one("--from"), "utf8") : null);
    if (!name || name.startsWith("--") || !text || !text.trim()) { console.error("usage: spec-brief.mjs save <name> --text \"<words>\" | --from <file>"); return 2; }
    const dir = path.join(process.env.SPEC_BRIEF_HOME || os.homedir(), ".claude", "state", "specs");
    // Zac 2026-12-30: a saved spec is his typed words or it is marked. `--where <sid>[:L<line>]` (repeatable) verifies every line against
    // what he typed in that session and seals the file; `--unverified "<reason 30+>"` saves it marked UNVERIFIED-SPEC (never "his words").
    const wheres = all("--where"), unverified = one("--unverified");
    let content;
    if (wheres.length) {
      const sealed = Z.sealSpec(text, wheres);
      if (!sealed.ok) { console.error("spec-brief: REFUSED. " + sealed.error + "\nFind his message: node ~/.claude/scripts/zac-words.mjs find \"<a few of his words>\" --sid <session>"); return 1; }
      content = sealed.text;
    } else if (unverified && unverified.length >= 30) {
      content = `<!-- UNVERIFIED-SPEC: ${unverified.replace(/-->/g, "").trim()} -->\n` + text.replace(/\r\n/g, "\n").trimEnd() + "\n";
    } else {
      console.error("spec-brief: save needs --where <session id>[:L<line>] (repeatable; every line must be words Zac typed there) or --unverified \"<why this is not his typed words, 30+ chars>\".\nFind his message: node ~/.claude/scripts/zac-words.mjs find \"<a few of his words>\" --sid <session>");
      return 2;
    }
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `${name}.md`);
    fs.writeFileSync(f, content);
    console.log(f);
    return 0;
  }
  if (cmd === "check") {
    const file = argv[1];
    if (!file || file.startsWith("--") || !fs.existsSync(file)) { console.error("usage: spec-brief.mjs check <brief-file> [--source <file>] [--allow-unsourced] [--json]"); return 2; }
    const r = L.checkBrief(fs.readFileSync(file, "utf8"), { sources: all("--source"), allowUnsourced: has("--allow-unsourced"), requireReceipt: has("--require-receipt"), cwd: path.dirname(path.resolve(file)) });
    if (has("--json")) console.log(JSON.stringify(r));
    else {
      console.log(r.ok ? `spec-brief OK: ${r.items.length} must-be-true item(s), ${r.noSpec ? "NO-SPEC (reason: " + r.noSpec.slice(0, 60) + ")" : r.sources.length + " spec source(s)"}` : "spec-brief FAIL");
      for (const p of r.problems) console.log(`  FAIL ${p}`);
      for (const n of r.notes) console.log(`  NOTE ${n}`);
      if (!r.ok) console.log("A worker with this brief returns status \"blocked\" (reason: spec block). Template: node ~/.claude/scripts/spec-brief.mjs template");
    }
    return r.ok ? 0 : 1;
  }
  console.error("usage: spec-brief.mjs template | check <brief-file> [--source <file>] [--allow-unsourced] [--json] | save <name> --text|--from");
  return 2;
}
process.exit(main());
