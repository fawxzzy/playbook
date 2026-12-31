// Tests for brand-kit-check.mjs (the "one brand kit" check). Each rule is proven red on a fixture app that breaks it
// and green on a conforming fixture. Run: node --test ~/.claude/scripts/tests/brand-kit-check.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, run, readKitBrand, findColors, familyNames, stripComments } from '../brand-kit-check.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'brand-kit-check.mjs');
const dirs = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const put = (root, rel, content) => { const f = join(root, rel); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, content); };

// Fake binary assets: any bytes will do, the check hashes them.
const FOX_BLACK = Buffer.from('FAKE-PNG-fox-black-grey-0001');
const FOX_LIME = Buffer.from('FAKE-PNG-fox-neon-lime-0002');
const GEIST = Buffer.from('FAKE-WOFF2-geist-variable');

const TOKENS = `:root {
  --fx-canvas: 10 10 12;
  --fx-text: 245 245 247;
  --fx-accent: 179 237 55;
  --fx-accent-strong: 126 167 39;
  --fx-gold: #c9900c;
  --fx-warn: #fa0;
  --fx-shadow-card: 0 30px 90px rgba(0, 0, 0, 0.38);
  --fx-font-sans: "Geist", "Geist Fallback", ui-sans-serif, system-ui, sans-serif;
  --fx-font-mono: "Geist Mono", ui-monospace, monospace;
}
:root[data-theme="light"] { --fx-canvas: 246 246 243; --fx-on-accent: 255 255 255; }
`;
const FONTS = `@font-face { font-family: "Geist"; src: url("./Geist-Variable.woff2") format("woff2"); }
@font-face { font-family: "Geist Mono"; src: url("./Geist-Variable.woff2") format("woff2"); }
`;

function makeKit(extra = {}) {
  const kit = tmp('bkc-kit-');
  put(kit, 'src/theme/tokens.css', TOKENS);
  put(kit, 'src/fonts/fonts.css', FONTS);
  put(kit, 'src/fonts/Geist-Variable.woff2', GEIST);
  put(kit, 'brand/fox-black-grey.png', FOX_BLACK);
  put(kit, 'brand/fox-neon-lime.png', FOX_LIME);
  for (const [p, c] of Object.entries(extra)) put(kit, p, c);
  return kit;
}

const CONFORMING = {
  'package.json': '{"name":"conforming","dependencies":{"@fawxzzy/app-kit":"github:fawxzzy/fawxzzy-app-kit#v0.2.0"}}',
  'src/main.tsx': `import "@fawxzzy/app-kit/theme/tokens.css";\nimport "@fawxzzy/app-kit/fonts/fonts.css";\nimport "./app.css";\nexport const x = 1;\n`,
  'src/app.css': `body { background: rgb(var(--fx-canvas)); color: rgb(var(--fx-text)); font-family: var(--fx-font-sans); }\n.card { box-shadow: var(--fx-shadow-card); border: 1px solid #000; color: #fff; }\n#hero { margin: 0 }\n`,
  'public/icon-192.png': Buffer.from('this app derived icon, different bytes'),
};

function makeApp(files, overrides = {}) {
  const app = tmp('bkc-app-');
  for (const [p, c] of Object.entries({ ...files, ...overrides })) if (c !== null) put(app, p, c);
  return app;
}
const capture = (argv) => { const out = [], err = []; const code = main(argv, { out: (s) => out.push(s), err: (s) => err.push(s) }); return { code, out: out.join('\n'), err: err.join('\n') }; };
const rules = (r) => r.findings.map((f) => `${f.severity}:${f.rule}`);

test('GREEN: a conforming app (imports kit tokens + fonts, uses var(), black/white literals, an id selector) passes with exit 0', () => {
  const kit = makeKit(), app = makeApp(CONFORMING);
  const r = run(app, kit);
  assert.deepEqual(r.findings, []);
  assert.equal(r.exit, 0);
  assert.equal(capture([app, '--kit', kit]).code, 0);
  assert.match(capture([app, '--kit', kit]).out, /^RESULT OK fail=0 warn=0/m);
});

test('the kit reader finds what the kit owns: colours (triplet, hex, not black/white/shadows), fonts, font files, icons', () => {
  const k = readKitBrand(makeKit());
  assert.equal(k.ok, true);
  assert.ok(k.colors.has('10,10,12') && k.colors.has('179,237,55') && k.colors.has('201,144,12') && k.colors.has('246,246,243'));
  assert.ok(!k.colors.has('0,0,0') && !k.colors.has('255,255,255'), 'pure black and white are never kit-owned');
  assert.deepEqual([...k.fonts.keys()].sort(), ['geist', 'geist mono']);
  assert.equal(k.icons.size, 2);
  assert.equal(k.fontFiles.size, 1);
  assert.equal(k.fontsCss, true);
  assert.ok(k.tokenNames.has('--fx-accent'));
});

// One violating fixture per rule: each is RED alone and the conforming app proves the same files without the violation are GREEN.
const VIOLATIONS = [
  { rule: 'color-hardcoded', name: 'hex of a kit colour', files: { 'src/brand.css': '.btn { background: #b3ed37; }\n' } },
  { rule: 'color-hardcoded', name: 'RGB triplet custom property of a kit colour', files: { 'src/brand.css': ':root { --brand: 179 237 55; }\n' } },
  { rule: 'color-hardcoded', name: 'rgb() of a kit colour (comma and space forms)', files: { 'src/brand.css': '.a { color: rgb(126, 167, 39); }\n.b { color: rgb(126 167 39 / 0.5); }\n' } },
  { rule: 'color-hardcoded', name: 'kit colour in a TS string', files: { 'src/theme.ts': 'export const ACCENT = "#B3ED37";\nexport const TRIPLET = "10 10 12";\n' } },
  { rule: 'color-hardcoded', name: 'three-digit hex that expands to a kit colour is not a free pass', files: { 'src/x.css': '.a { color: #FA0; }\n' } },
  { rule: 'font-hardcoded', name: 'font-family names Geist', files: { 'src/f.css': 'body { font-family: "Geist", system-ui, sans-serif; }\n' } },
  { rule: 'font-hardcoded', name: 'fontFamily in TS', files: { 'src/f.tsx': 'export const s = { fontFamily: "Geist Mono, monospace" };\n' } },
  { rule: 'font-face-own', name: 'own @font-face for a kit family', files: { 'src/f.css': '@font-face { font-family: "Geist"; src: url(/fonts/g.woff2) format("woff2"); }\n' } },
  { rule: 'font-file-copied', name: 'copied kit font file', files: { 'public/fonts/Geist-Variable.woff2': GEIST } },
  { rule: 'icon-copied', name: 'kit fox icon copied into public/', files: { 'public/brand/fox.png': FOX_LIME } },
  { rule: 'icon-copied', name: 'kit fox icon copied into brand/source', files: { 'brand/source/fox-black.png': FOX_BLACK } },
  { rule: 'tokens-not-imported', name: 'app never imports the kit tokens', files: { 'src/main.tsx': 'import "@fawxzzy/app-kit/fonts/fonts.css";\nexport const x = 1;\n' } },
  { rule: 'fonts-not-imported', name: 'app never imports the kit fonts', files: { 'src/main.tsx': 'import "@fawxzzy/app-kit/theme/tokens.css";\nexport const x = 1;\n' } },
];

for (const v of VIOLATIONS) {
  test(`RED without the rule / ${v.rule}: ${v.name}`, () => {
    const kit = makeKit();
    const app = makeApp(CONFORMING, v.files);
    const r = run(app, kit);
    assert.equal(r.exit, 2, JSON.stringify(r.findings));
    assert.ok(rules(r).includes(`FAIL:${v.rule}`), `${v.rule} not in ${rules(r)}`);
    const c = capture([app, '--kit', kit]);
    assert.equal(c.code, 2);
    assert.match(c.out, new RegExp(`^FAIL ${v.rule} \\S+`, 'm'));
    assert.match(c.out, /^RESULT FAIL fail=\d+/m);
  });
}

test('the violating fixture app (all hard-coded brand values at once) fails with every rule and a stable, sorted report', () => {
  const kit = makeKit();
  const app = makeApp(CONFORMING, Object.assign({}, ...VIOLATIONS.filter((v) => v.rule !== 'tokens-not-imported' && v.rule !== 'fonts-not-imported').map((v) => v.files)));
  const a = run(app, kit), b = run(app, kit);
  assert.deepEqual(a, b, 'deterministic');
  assert.equal(a.exit, 2);
  for (const rule of ['color-hardcoded', 'font-hardcoded', 'font-face-own', 'font-file-copied', 'icon-copied']) assert.ok(rules(a).includes(`FAIL:${rule}`), rule);
  const keys = a.findings.map((f) => `${f.severity === 'FAIL' ? 0 : 1}|${f.rule}|${f.file}|${f.line ?? 0}`);
  assert.deepEqual(keys, [...keys].sort((x, y) => { const [a1, a2, a3, a4] = x.split('|'), [b1, b2, b3, b4] = y.split('|'); return (a1 - b1) || a2.localeCompare(b2) || a3.localeCompare(b3) || (a4 - b4); }), 'sorted: FAIL first, then rule, file, line');
  const text = capture([app, '--kit', kit]).out;
  for (const line of text.split('\n').slice(2, -1)) assert.match(line, /^(FAIL|WARN) [a-z-]+ \S+( |:\d+ )/, line);
});

test('comments, tests, node_modules, dist and docs are ignored; a kit colour inside a comment is not a finding', () => {
  const kit = makeKit();
  const app = makeApp(CONFORMING, {
    'src/c.css': '/* the lime #b3ed37 and "Geist" are in the kit */\n.a { color: rgb(var(--fx-accent)); }\n',
    'src/c.ts': '// accent #b3ed37 lives in the kit\nexport const url = "https://example.com/#b3ed37x";\n',
    'src/c.test.ts': 'expect(x).toBe("#b3ed37");\n',
    'test/pins.ts': 'export const a = "#b3ed37";\n',
    'node_modules/pkg/index.css': '.a { color: #b3ed37 }\n',
    'dist/app.css': '.a { color: #b3ed37 }\n',
    'docs/BRAND.md': '#b3ed37',
    'public/fonts/other.woff2': Buffer.from('different font bytes'),
  });
  assert.deepEqual(run(app, kit).findings, []);
});

test('WARN only: a kit colour in HTML or a web manifest, and an app re-declaring a kit token, do not fail the check', () => {
  const kit = makeKit();
  const app = makeApp(CONFORMING, {
    'index.html': '<meta name="theme-color" content="#0a0a0c">\n',
    'public/manifest.webmanifest': '{"theme_color":"#b3ed37"}',
    'src/brand.css': ':root { --fx-canvas: 1 2 3; }\n',
  });
  const r = run(app, kit);
  assert.equal(r.exit, 0);
  assert.deepEqual([...new Set(rules(r))].sort(), ['WARN:color-in-markup', 'WARN:token-override']);
});

test('an app brand override that is NOT in the kit passes today (lime not in the kit yet is a kit gap, reported as token-override only)', () => {
  const kit = makeKit();
  const app = makeApp(CONFORMING, { 'src/brand.css': ':root { --fx-accent: 1 200 3; }\n' });
  const r = run(app, kit);
  assert.equal(r.exit, 0);
  assert.deepEqual(rules(r), ['WARN:token-override']);
});

test('brand-kit.json adds explicit kit-owned values (colour, font, icon hash) and a wrong schema is bad input', () => {
  const sha = (b) => createHashHex(b);
  const manifest = JSON.stringify({ schema: 'fawxzzy.brand-kit.v1', colors: [{ name: 'neon', rgb: [200, 255, 0] }], fonts: ['Outfit'], icons: [{ path: 'brand/x.png', sha256: sha(Buffer.from('X-ICON')) }] });
  const kit = makeKit({ 'brand/brand-kit.json': manifest });
  const app = makeApp(CONFORMING, { 'src/a.css': '.a { color: #c8ff00; font-family: Outfit, sans-serif; }\n', 'public/x.png': Buffer.from('X-ICON') });
  const r = run(app, kit);
  assert.deepEqual([...new Set(rules(r))].sort(), ['FAIL:color-hardcoded', 'FAIL:font-hardcoded', 'FAIL:icon-copied']);
  const badKit = makeKit({ 'brand/brand-kit.json': JSON.stringify({ schema: 'nope' }) });
  assert.equal(capture([makeApp(CONFORMING), '--kit', badKit]).code, 1);
});

import { createHash } from 'node:crypto';
function createHashHex(b) { return createHash('sha256').update(b).digest('hex'); }

test('bad input exits 1: missing args, missing folders, a kit that owns nothing', () => {
  const kit = makeKit(), app = makeApp(CONFORMING), empty = tmp('bkc-empty-');
  assert.equal(capture([]).code, 1);
  assert.equal(capture([app]).code, 1);
  assert.equal(capture(['/no/such/app', '--kit', kit]).code, 1);
  assert.equal(capture([app, '--kit', '/no/such/kit']).code, 1);
  const e = capture([app, '--kit', empty]);
  assert.equal(e.code, 1);
  assert.match(e.err, /owns no colours, fonts or icons/);
});

test('CLI as a command: exit codes 0 / 2 / 1 and --json carries schema brand-kit-check.v1 with the findings', () => {
  const kit = makeKit();
  const ok = spawnSync(process.execPath, [SCRIPT, makeApp(CONFORMING), '--kit', kit], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  const bad = spawnSync(process.execPath, [SCRIPT, makeApp(CONFORMING, { 'src/b.css': 'a{color:#b3ed37}' }), '--kit', kit, '--json'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  const j = JSON.parse(bad.stdout);
  assert.equal(j.schema, 'brand-kit-check.v1');
  assert.equal(j.ok, false);
  assert.equal(j.findings[0].rule, 'color-hardcoded');
  assert.equal(j.findings[0].file, 'src/b.css');
  assert.equal(j.findings[0].line, 1);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' }).status, 1);
});

test('helpers: stripComments keeps line numbers, findColors skips id selectors and URL fragments, familyNames drops generics and var()', () => {
  assert.equal(stripComments('a\n/* x\ny */\nb', '.css').split('\n').length, 4);
  assert.deepEqual(findColors('#abc { color: red }\na { color: #abc; }\n[href="x.html#fff"]').map((c) => c.line), [2]);
  assert.deepEqual(familyNames('"Geist", var(--x), "Geist Fallback", ui-sans-serif, system-ui, Outfit'), ['Geist', 'Outfit']);
  assert.deepEqual(findColors('--a: 1 2 3;').map((c) => [c.rgb, c.name]), [[[1, 2, 3], '--a']]);
  assert.deepEqual(findColors('--space: 4px 8px 12px;'), []);
});

test('a mutant check: with the colour rule removed the violating fixture would pass (the test above is not vacuous)', () => {
  const kit = makeKit();
  const app = makeApp(CONFORMING, { 'src/b.css': 'a{color:#b3ed37}' });
  const r = run(app, kit);
  const withoutColorRule = r.findings.filter((f) => f.rule !== 'color-hardcoded');
  assert.equal(withoutColorRule.filter((f) => f.severity === 'FAIL').length, 0, 'only the colour rule catches this fixture');
  assert.equal(r.exit, 2);
});

test('the script file itself never writes: no fs write calls', () => {
  const src = readFileSync(SCRIPT, 'utf8');
  assert.doesNotMatch(src, /\b(writeFile|writeFileSync|appendFile|unlink|rmSync|mkdirSync|renameSync|copyFile)\b/);
});
