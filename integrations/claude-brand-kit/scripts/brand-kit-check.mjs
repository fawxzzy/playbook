#!/usr/bin/env node
// brand-kit-check: the "one brand kit" check (skill brand-kit; Playbook lesson 2026-12-30-one-brand-kit-shared-tokens-fonts-icons-themes).
// Every fawxzzy app PULLS its brand (colour tokens, fonts, fox icon source files, themes) from @fawxzzy/app-kit instead of holding its
// own copy. This script FAILS an app that hard-codes a value the kit owns. Read-only: walks two folders, never writes, no network.
//
//   node brand-kit-check.mjs <app-dir> --kit <app-kit dir> [--json]
//
// What the KIT owns is read from the kit folder itself (never from this script, never from memory):
//   colours  every non-trivial colour (not pure black or white) in the kit CSS under src|dist/{theme,themes,fonts,brand}, brand/, themes/, fonts/
//            (RGB-triplet custom properties like `--fx-accent: 174 203 169`, #hex, rgb()/rgba()), plus `colors` of brand/brand-kit.json
//   fonts    family names in those CSS files (generic families and "* Fallback" dropped), font files (woff/woff2/ttf/otf) by sha256
//   icons    image files (png/svg/ico/webp/jpg) under brand/, src/brand/, assets/brand/, assets/icons/, dist/brand/ by sha256
//   An optional brand/brand-kit.json {schema:"fawxzzy.brand-kit.v1", colors:[{name,rgb:[r,g,b]}], fonts:[name], icons:[{path,sha256}]}
//   adds explicit entries. A kit with no brand data at all is bad input (exit 1), not a pass.
//
// Findings (FAIL blocks, WARN is reported only):
//   FAIL color-hardcoded     a kit colour written as #hex / rgb() / `R G B` in app CSS, TS or JS (comments and tests are ignored)
//   FAIL font-hardcoded      font-family / fontFamily names a kit font family directly instead of var(--fx-font-*)
//   FAIL font-face-own       the app declares its own @font-face for a kit font family
//   FAIL font-file-copied    a font file byte-identical to a kit font file
//   FAIL icon-copied         an image file byte-identical to a kit icon file (a copy, not resolved from the kit)
//   FAIL tokens-not-imported the app never imports @fawxzzy/app-kit/theme/tokens.css (so it cannot be pulling the tokens)
//   FAIL fonts-not-imported  the kit ships fonts/fonts.css and the app never imports it
//   WARN color-in-markup     a kit colour in HTML or a web manifest (cannot import; generate it from the kit value)
//   WARN token-override      the app re-declares a --fx-* custom property the kit defines (a brand override file: move it into the kit)
//
// Exit: 0 OK (no FAIL), 2 FAIL, 1 bad input. Output: one line per finding `FAIL|WARN <rule> <path>[:line] <detail>`, then a RESULT line.
import { readdirSync, readFileSync, statSync, existsSync, lstatSync } from 'node:fs';
import { join, relative, extname, basename, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const SCHEMA = 'brand-kit-check.v1';
export const KIT_MANIFEST_SCHEMA = 'fawxzzy.brand-kit.v1';
const KIT_BRAND_DIRS = ['src/theme', 'src/themes', 'src/fonts', 'src/brand', 'dist/theme', 'dist/themes', 'dist/fonts', 'dist/brand', 'brand', 'themes', 'fonts', 'assets/brand', 'assets/icons'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', '.next', '.vercel', 'coverage', 'docs', 'supabase', 'exports', 'playwright-report', 'test-results', '.turbo', 'tmp', '.playbook']);
const IMG_EXT = new Set(['.png', '.svg', '.ico', '.webp', '.jpg', '.jpeg']);
const FONT_EXT = new Set(['.woff', '.woff2', '.ttf', '.otf']);
const CODE_EXT = new Set(['.css', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const MARKUP_EXT = new Set(['.html', '.webmanifest']);
const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong', 'inherit', 'initial', 'unset', 'revert', '-apple-system', 'blinkmacsystemfont']);
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const rel = (root, p) => relative(root, p).split('\\').join('/');
const isTest = (p) => /(^|[\\/])(__tests__|tests?|testmode|fixtures?)[\\/]|\.(test|spec)\.[cm]?[jt]sx?$/i.test(p);
const colorKey = (r, g, b) => `${r},${g},${b}`;
const trivial = (r, g, b) => (r === 0 && g === 0 && b === 0) || (r === 255 && g === 255 && b === 255);
const validByte = (n) => Number.isInteger(n) && n >= 0 && n <= 255;
const hex2 = (n) => n.toString(16).padStart(2, '0');

/** Hash of an image: text formats (svg) have CRLF normalised, binaries are hashed as they are. */
function fileHash(path) {
  const buf = readFileSync(path);
  if (extname(path).toLowerCase() === '.svg') return sha256(Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n')));
  return sha256(buf);
}

function walk(root, onFile) {
  const go = (dir) => {
    let ents;
    try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const full = join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) go(full); continue; }
      if (e.isFile()) onFile(full);
    }
  };
  go(root);
}

/** Blank comments but keep every newline, so line numbers stay true. */
export function stripComments(text, ext) {
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  let out = text.replace(/\/\*[\s\S]*?\*\//g, blank);
  if (ext === '.html') out = out.replace(/<!--[\s\S]*?-->/g, blank);
  if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext)) out = out.replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p1) => p1 + blank(m.slice(p1.length)));
  return out;
}

/** Colours found in text: [{line, rgb:[r,g,b], raw, name?}] (name = custom property when the colour is a `--x: R G B` value). */
export function findColors(text) {
  const hits = [];
  const lines = text.split('\n');
  lines.forEach((ln, i) => {
    const line = i + 1;
    const push = (r, g, b, raw, name) => { if ([r, g, b].every(validByte)) hits.push({ line, rgb: [r, g, b], raw, name }); };
    for (const m of ln.matchAll(/#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/g)) {
      const after = ln.slice(m.index + m[0].length).trimStart()[0];
      const before = m.index > 0 ? ln[m.index - 1] : '';
      if (after && '{.[>+~:'.includes(after)) continue; // an id selector (#abc {), not a colour
      if (before && /[\w&/]/.test(before)) continue; // a URL fragment or an entity, not a colour
      let h = m[1];
      if (h.length <= 4) h = [...h].map((c) => c + c).join('');
      push(parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), m[0]);
    }
    for (const m of ln.matchAll(/rgba?\(\s*(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})(?![\d%.])/g)) push(+m[1], +m[2], +m[3], m[0]);
    for (const m of ln.matchAll(/(--[\w-]+)\s*:\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\s*(?=[;}!]|$)/g)) push(+m[2], +m[3], +m[4], `${m[2]} ${m[3]} ${m[4]}`, m[1]);
    for (const m of ln.matchAll(/(['"`])(\d{1,3}) (\d{1,3}) (\d{1,3})\1/g)) push(+m[2], +m[3], +m[4], `${m[2]} ${m[3]} ${m[4]}`);
  });
  return hits;
}

/** Family names in a font-family value, minus generics, var() and "* Fallback". */
export function familyNames(value) {
  return value.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '').trim())
    .filter((s) => s && !/^var\(/i.test(s) && !GENERIC_FAMILIES.has(s.toLowerCase()) && !/\bfallback$/i.test(s));
}

/** Read what the kit owns. Returns {ok, reason?, colors:Map, fonts:Set(lower)->name, fontFiles:Map, icons:Map, tokenNames:Set, fontsCss:boolean}. */
export function readKitBrand(kitDir) {
  const kit = { colors: new Map(), fonts: new Map(), fontFiles: new Map(), icons: new Map(), tokenNames: new Set(), fontsCss: false, sources: [] };
  const addColor = (rgb, name, file) => { const [r, g, b] = rgb; if (!validByte(r) || !validByte(g) || !validByte(b) || trivial(r, g, b)) return; const k = colorKey(r, g, b); const nm = name || `#${hex2(r)}${hex2(g)}${hex2(b)}`; const cur = kit.colors.get(k); if (!cur) kit.colors.set(k, { name: nm, names: [nm], file }); else if (!cur.names.includes(nm)) { cur.names.push(nm); cur.name = cur.names.slice(0, 3).join(' / '); } };
  const addFont = (name, file) => { if (!kit.fonts.has(name.toLowerCase())) kit.fonts.set(name.toLowerCase(), { name, file }); };
  for (const sub of KIT_BRAND_DIRS) {
    const dir = join(kitDir, sub);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
    walk(dir, (full) => {
      const ext = extname(full).toLowerCase();
      const file = rel(kitDir, full);
      if (ext === '.css') {
        if (/(^|\/)fonts\/fonts\.css$/.test(file)) kit.fontsCss = true;
        const raw = readFileSync(full, 'utf8');
        const text = stripComments(raw, '.css');
        for (const c of findColors(text)) addColor(c.rgb, c.name, file);
        for (const m of text.matchAll(/(--[\w-]+)\s*:/g)) kit.tokenNames.add(m[1]);
        for (const m of text.matchAll(/(?:font-family|--[\w-]*font[\w-]*)\s*:\s*([^;}]+)/gi)) for (const n of familyNames(m[1])) addFont(n, file);
        kit.sources.push(file);
      } else if (FONT_EXT.has(ext)) {
        const h = sha256(readFileSync(full)); if (!kit.fontFiles.has(h)) kit.fontFiles.set(h, file);
      } else if (IMG_EXT.has(ext) && /(^|\/)(brand|icons)(\/|$)/.test(file)) {
        const h = fileHash(full); if (!kit.icons.has(h)) kit.icons.set(h, file);
      }
    });
  }
  const manifest = join(kitDir, 'brand', 'brand-kit.json');
  if (existsSync(manifest)) {
    try {
      const m = JSON.parse(readFileSync(manifest, 'utf8').replace(/^\uFEFF/, ''));
      if (m.schema !== KIT_MANIFEST_SCHEMA) return { ok: false, reason: `brand/brand-kit.json schema is ${JSON.stringify(m.schema)}, expected ${KIT_MANIFEST_SCHEMA}` };
      for (const c of m.colors ?? []) if (Array.isArray(c.rgb)) addColor(c.rgb, c.name, 'brand/brand-kit.json');
      for (const f of m.fonts ?? []) if (typeof f === 'string') addFont(f, 'brand/brand-kit.json');
      for (const i of m.icons ?? []) if (i && /^[0-9a-f]{64}$/.test(i.sha256 ?? '')) kit.icons.set(i.sha256, i.path ?? 'brand/brand-kit.json');
    } catch (e) { return { ok: false, reason: `brand/brand-kit.json is not readable JSON (${e.message})` }; }
  }
  if (!kit.colors.size && !kit.fonts.size && !kit.icons.size && !kit.fontFiles.size) return { ok: false, reason: 'the kit folder owns no colours, fonts or icons (no tokens.css, fonts.css, brand/ folder or brand-kit.json found): wrong --kit path?' };
  return { ok: true, ...kit };
}

function importsKit(text, subpath) {
  const m = subpath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const spec = `['"]@fawxzzy/app-kit/${m}['"]`;
  return new RegExp(`(^|[\\n;])\\s*(?:import|@import)\\s*(?:url\\()?${spec}`).test(text)
    || new RegExp(`(^|[\\n;])\\s*import\\s+[^;]*?from\\s*${spec}`).test(text)
    || new RegExp(`\\brequire\\(\\s*${spec}\\s*\\)`).test(text);
}

/** Scan one app folder against the kit's brand. Returns {findings:[{severity,rule,file,line,detail}], stats}. */
export function scanApp(appDir, kit) {
  const findings = [];
  const add = (severity, rule, file, line, detail) => findings.push({ severity, rule, file, line: line ?? null, detail });
  let sawSource = false, tokensImported = false, fontsImported = false, files = 0;
  walk(appDir, (full) => {
    const ext = extname(full).toLowerCase();
    const file = rel(appDir, full);
    if (IMG_EXT.has(ext)) {
      const h = fileHash(full);
      if (kit.icons.has(h)) add('FAIL', 'icon-copied', file, null, `byte-identical to kit icon ${kit.icons.get(h)} (sha256 ${h.slice(0, 12)}); resolve it from the kit, do not copy it`);
      return;
    }
    if (FONT_EXT.has(ext)) {
      const h = sha256(readFileSync(full));
      if (kit.fontFiles.has(h)) add('FAIL', 'font-file-copied', file, null, `byte-identical to kit font file ${kit.fontFiles.get(h)} (sha256 ${h.slice(0, 12)}); import the kit fonts.css instead`);
      return;
    }
    const isCode = CODE_EXT.has(ext), isMarkup = MARKUP_EXT.has(ext);
    if (!isCode && !isMarkup) return;
    if (isTest(file) || /\.d\.ts$/.test(file)) return;
    let size = 0; try { size = lstatSync(full).size; } catch { return; }
    if (size > MAX_TEXT_BYTES) return;
    files++;
    const raw = readFileSync(full, 'utf8');
    if (isCode) {
      sawSource = true;
      if (importsKit(raw, 'theme/tokens.css')) tokensImported = true;
      if (importsKit(raw, 'fonts/fonts.css')) fontsImported = true;
    }
    let text = stripComments(raw, ext);
    // own @font-face blocks (CSS only), recorded then blanked so the font-family scan does not double-report them
    if (ext === '.css' || ext === '.html') {
      text = text.replace(/@font-face\s*\{[^}]*\}/gi, (block, off) => {
        const line = text.slice(0, off).split('\n').length;
        const fam = /font-family\s*:\s*([^;}]+)/i.exec(block);
        for (const n of fam ? familyNames(fam[1]) : []) if (kit.fonts.has(n.toLowerCase())) add('FAIL', 'font-face-own', file, line, `own @font-face for kit font "${n}" (kit: ${kit.fonts.get(n.toLowerCase()).file}); import the kit fonts.css`);
        return block.replace(/[^\n]/g, ' ');
      });
    }
    for (const c of findColors(text)) {
      const hit = kit.colors.get(colorKey(...c.rgb));
      if (!hit) continue;
      const detail = `${c.raw}${c.name ? ` (${c.name})` : ''} is the kit colour ${hit.name} (${hit.file}); use the kit token, do not write the value`;
      if (isMarkup) add('WARN', 'color-in-markup', file, c.line, detail);
      else add('FAIL', 'color-hardcoded', file, c.line, detail);
    }
    if (isCode) {
      text.split('\n').forEach((ln, i) => {
        const fams = [];
        for (const m of ln.matchAll(/(?:font-family|--[\w-]*font[\w-]*)\s*:\s*([^;}]+)/gi)) fams.push(...familyNames(m[1]));
        for (const m of ln.matchAll(/fontFamily\s*:\s*(['"`])([^'"`]*)\1/g)) fams.push(...familyNames(m[2]));
        for (const n of fams) if (kit.fonts.has(n.toLowerCase())) add('FAIL', 'font-hardcoded', file, i + 1, `font family "${n}" is a kit font (${kit.fonts.get(n.toLowerCase()).file}); use var(--fx-font-sans) or var(--fx-font-mono)`);
        if (ext === '.css') for (const m of ln.matchAll(/(--fx-[\w-]+)\s*:/g)) if (kit.tokenNames.has(m[1])) add('WARN', 'token-override', file, i + 1, `re-declares kit token ${m[1]}; a brand value belongs in the kit theme, not in an app override file`);
      });
    }
  });
  if (sawSource && !tokensImported) add('FAIL', 'tokens-not-imported', 'package.json', null, 'no source file imports @fawxzzy/app-kit/theme/tokens.css, so the app is not pulling the kit tokens');
  if (sawSource && kit.fontsCss && !fontsImported) add('FAIL', 'fonts-not-imported', 'package.json', null, 'the kit ships fonts/fonts.css and no source file imports @fawxzzy/app-kit/fonts/fonts.css');
  const order = { FAIL: 0, WARN: 1 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
  return { findings, stats: { filesScanned: files } };
}

export function formatText(result) {
  const lines = [`brand-kit-check app=${result.app} kit=${result.kit}`, `kit owns: colors=${result.kitOwns.colors} fonts=[${result.kitOwns.fonts.join(', ')}] fontFiles=${result.kitOwns.fontFiles} icons=${result.kitOwns.icons} fontsCss=${result.kitOwns.fontsCss}`];
  for (const f of result.findings) lines.push(`${f.severity} ${f.rule} ${f.file}${f.line ? `:${f.line}` : ''} ${f.detail}`);
  lines.push(`RESULT ${result.ok ? 'OK' : 'FAIL'} fail=${result.fail} warn=${result.warn} files=${result.filesScanned}`);
  return lines.join('\n');
}

export function run(appDir, kitDir) {
  const kit = readKitBrand(kitDir);
  if (!kit.ok) return { bad: kit.reason };
  const { findings, stats } = scanApp(appDir, kit);
  const fail = findings.filter((f) => f.severity === 'FAIL').length;
  const warn = findings.length - fail;
  return {
    schema: SCHEMA, app: basename(resolve(appDir)), kit: basename(resolve(kitDir)), ok: fail === 0, exit: fail === 0 ? 0 : 2, fail, warn, filesScanned: stats.filesScanned,
    kitOwns: { colors: kit.colors.size, fonts: [...kit.fonts.values()].map((f) => f.name).sort(), fontFiles: kit.fontFiles.size, icons: kit.icons.size, fontsCss: kit.fontsCss },
    findings,
  };
}

export function main(argv, io = { out: (s) => console.log(s), err: (s) => console.error(s) }) {
  const args = [...argv];
  const json = args.includes('--json');
  const ki = args.indexOf('--kit');
  const kitDir = ki >= 0 ? args[ki + 1] : null;
  const rest = args.filter((a, i) => a !== '--json' && a !== '--kit' && i !== ki + 1);
  const appDir = rest[0];
  if (!appDir || !kitDir) { io.err('usage: brand-kit-check.mjs <app-dir> --kit <app-kit dir> [--json]'); return 1; }
  for (const [label, d] of [['app-dir', appDir], ['--kit', kitDir]]) {
    if (!existsSync(d) || !statSync(d).isDirectory()) { io.err(`brand-kit-check: ${label} is not a folder: ${d}`); return 1; }
  }
  const result = run(appDir, kitDir);
  if (result.bad) { io.err(`brand-kit-check: ${result.bad}`); return 1; }
  io.out(json ? JSON.stringify(result, null, 2) : formatText(result));
  return result.exit;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) process.exit(main(process.argv.slice(2)));
