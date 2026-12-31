// structure-signature: a COLOUR-BLIND structure signature of a rendered screen, and a per-axis comparison of two of them.
// Zac 2026-12-30: design-round options "came back looking the same but slight diff" twice (PR 285 A/B/C "only rearranged the same cards";
// earlier rounds differed in colour). `options-differ` is a PIXEL difference, so a colour shift passes it. This module judges the
// STRUCTURE: it ignores colour, typography (font, size, weight), opacity and copy, and looks at four axes:
//   layout            where the boxes are: leaf boxes rasterised onto an 8-column grid, 12 rows per viewport height (weighted Jaccard)
//   screen structure  the shape of the DOM of visible elements: preorder `depth:tag` tokens, normalised edit distance
//   menus             nav/menu/tab-bar/drawer/menu-button elements: kind, placement, orientation, item count (multiset Jaccard)
//   HUD               overlay and status elements (fixed/sticky/absolute or named hud/score/coin/...): 3x3 region + size bucket
//   picture           (only when a canvas/video/image fills >= 40 % of the screen) a colour-blind edge map of the pixels, on a 12x20 grid
// Two options with no axis over its threshold have "the same structure signature": they differ only in colour/typography/opacity/copy.
// Pure compare half runs in Node (unit-testable); `extractStructure` runs in the page (Playwright serialises it, so it is self-contained).

/** Per-axis thresholds: an axis "differs" when its distance is >= thr (0 = identical, 1 = nothing in common). */
export const AXES = [
  { id: "layout", label: "layout", thr: 0.12 },
  { id: "structure", label: "screen structure", thr: 0.1 },
  { id: "menus", label: "menus", thr: 0.2 },
  { id: "hud", label: "HUD", thr: 0.2 },
  { id: "picture", label: "picture", thr: 0.2 },
];
export const GRID_COLS = 8;
export const ROWS_PER_VIEWPORT = 12;
export const EDGE_COLS = 12;
export const EDGE_ROWS = 20;
export const MENU_NAME = /(^|[^a-z])(menu|nav|navbar|navigation|tabbar|tab-bar|tabs|tablist|dock|drawer|sidebar|sidenav|hamburger|burger|bottombar|bottom-bar|toolbar|topbar|appbar|header-links|footer-links)([^a-z]|$)/;
export const HUD_NAME = /(^|[^a-z])(hud|score|coin|coins|counter|timer|lives|health|hearts|currency|gem|gems|key|keys|stat|stats|status|badge|streak|xp|meter|gauge|toast|snackbar|banner|chip|pill|fab|floating)([^a-z]|$)/;

/** Runs IN THE PAGE (page.evaluate). Returns {W, regionVh, vh, n, nodes:[tree]} of visible elements with colour-free facts only. */
export function extractStructure(opt) {
  const fullPage = !!(opt && opt.fullPage);
  const W = Math.max(window.innerWidth, 1), VH = Math.max(window.innerHeight, 1);
  const docH = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0, VH);
  const regionH = fullPage ? Math.min(docH, VH * 3) : VH;
  const sy = fullPage ? window.scrollY || 0 : 0;
  const SKIP = new Set(["SCRIPT", "STYLE", "META", "LINK", "NOSCRIPT", "TEMPLATE", "HEAD", "TITLE", "BR", "WBR", "BASE"]);
  const LEAFY = new Set(["IMG", "CANVAS", "VIDEO", "IFRAME", "PICTURE", "INPUT", "SELECT", "TEXTAREA", "HR", "PROGRESS", "METER", "OBJECT", "EMBED", "svg", "SVG"]);
  const INTER = new Set(["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "SUMMARY"]);
  const SEMANTIC = new Set(["NAV", "HEADER", "FOOTER", "MAIN", "ASIDE", "SECTION", "ARTICLE", "FORM", "UL", "OL", "LI", "TABLE", "DIALOG", "MENU", "FIGURE", "DL", "H1", "H2", "H3", "H4", "H5", "H6"]);
  const IMPL = { NAV: "navigation", HEADER: "banner", FOOTER: "contentinfo", MAIN: "main", ASIDE: "complementary", UL: "list", OL: "list", LI: "listitem", A: "link", BUTTON: "button", IMG: "img", TABLE: "table", FORM: "form", DIALOG: "dialog", MENU: "menu", H1: "heading", H2: "heading", H3: "heading", H4: "heading", H5: "heading", H6: "heading" };
  let count = 0;
  const near = (a, b) => Math.abs(a.x - b.x) < 0.006 && Math.abs(a.y - b.y) < 0.006 && Math.abs(a.w - b.w) < 0.012 && Math.abs(a.h - b.h) < 0.012;
  function visit(el, opacity) {
    if (!el || el.nodeType !== 1 || count > 1500) return [];
    const tag = el.tagName;
    if (SKIP.has(tag)) return [];
    const cs = getComputedStyle(el);
    if (cs.display === "none") return [];
    const parsed = parseFloat(cs.opacity);
    const op = opacity * (Number.isNaN(parsed) ? 1 : parsed);
    if (op < 0.05) return []; // fully faded subtree: not on screen (an opacity-only difference must not count as structure either way)
    let kids = [];
    if (!LEAFY.has(tag)) for (const c of el.children) kids = kids.concat(visit(c, op));
    const hidden = cs.visibility === "hidden" || cs.visibility === "collapse";
    const r = el.getBoundingClientRect();
    const top = r.top + sy, bottom = r.bottom + sy;
    if (cs.display === "contents" || hidden || r.width < 2 || r.height < 2 || r.right <= 0 || r.left >= W || bottom <= 0 || top >= regionH) return kids;
    const x0 = Math.max(0, r.left), x1 = Math.min(W, r.right), y0 = Math.max(0, top), y1 = Math.min(regionH, bottom);
    const node = { t: tag.toLowerCase(), x: x0 / W, y: y0 / VH, w: (x1 - x0) / W, h: (y1 - y0) / VH };
    const roleAttr = (el.getAttribute("role") || "").toLowerCase();
    node.ro = roleAttr || IMPL[tag] || "";
    node.ps = cs.position === "fixed" ? "fixed" : cs.position === "sticky" ? "sticky" : cs.position === "absolute" ? "abs" : "flow";
    node.tx = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
    node.it = INTER.has(tag) || /^(button|tab|link|menuitem|menuitemradio|menuitemcheckbox|switch|option)$/.test(roleAttr);
    node.ex = el.hasAttribute("aria-haspopup") || el.hasAttribute("aria-expanded") || el.hasAttribute("aria-controls");
    const cls = typeof el.className === "string" ? el.className : (el.getAttribute("class") || "");
    node.nm = ((el.id || "") + " " + cls).toLowerCase().slice(0, 120);
    node.k = kids;
    const generic = !SEMANTIC.has(tag) && !INTER.has(tag) && !LEAFY.has(tag) && !roleAttr;
    if (generic && kids.length === 1 && !node.tx && near(node, kids[0])) return kids; // a wrapper that adds no box
    count++;
    return [node];
  }
  const nodes = visit(document.body || document.documentElement, 1);
  return { W, vh: VH, regionVh: regionH / VH, n: count, nodes };
}

// ---------------- pure half ----------------

function flatten(nodes, depth = 0, out = [], parent = null) {
  for (const n of nodes) { const f = { ...n, depth, parent }; out.push(f); flatten(n.k || [], depth + 1, out, f); }
  return out;
}
const area = (n) => n.w * n.h;
function placement(n, regionVh) {
  const fx = n.x + n.w / 2, fy = (n.y + n.h / 2) / regionVh;
  if (n.w >= 0.6) return fy < 0.25 ? "top" : fy > 0.75 ? "bottom" : "middle";
  if (n.h / regionVh >= 0.5 && n.w < 0.5) return fx < 0.5 ? "left" : "right";
  return (fy < 0.34 ? "t" : fy < 0.67 ? "m" : "b") + (fx < 0.34 ? "l" : fx < 0.67 ? "c" : "r");
}
const orient = (n) => (n.w >= n.h * 1.5 ? "h" : n.h >= n.w * 1.5 ? "v" : "b");
const sizeBucket = (n) => { const a = n.w * n.h; return a < 0.005 ? "s0" : a < 0.02 ? "s1" : a < 0.06 ? "s2" : a < 0.15 ? "s3" : "s4"; };

/** Menus: nav/menu elements, named menu containers, menu buttons, and bars of >= 3 aligned interactive items. [{desc, kind, items}] */
export function menusOf(flat, regionVh) {
  const inter = (n) => n.it;
  const inside = (n, anc) => { for (let p = n.parent; p; p = p.parent) if (p === anc) return true; return false; };
  const interDesc = (n) => flat.filter((d) => d !== n && inter(d) && inside(d, n) && !(d.parent && flat.some((a) => a !== n && inter(a) && inside(d, a) && inside(a, n))));
  const menus = [];
  const taken = new Set();
  const isMenuNode = (n) => n.t === "nav" || n.t === "menu" || /^(navigation|menu|menubar|tablist|toolbar)$/.test(n.ro) || (MENU_NAME.test(n.nm) && interDesc(n).length >= 2);
  for (const n of flat) {
    if (!isMenuNode(n)) continue;
    if (flat.some((a) => a !== n && menus.some((m) => m.node === a) && inside(n, a))) continue; // outermost menu only
    const items = interDesc(n);
    menus.push({ node: n, kind: "bar", items: items.length, itemSet: new Set(items) });
  }
  // menu buttons (hamburger, "Menu" disclosure): interactive + expandable/popup + not already inside a menu
  for (const n of flat) {
    if (!n.it || menus.some((m) => m.node === n || inside(n, m.node))) continue;
    if (n.ex || /(^|[^a-z])(hamburger|burger|menu-?(btn|button|toggle|trigger))([^a-z]|$)/.test(n.nm)) menus.push({ node: n, kind: "button", items: 0, itemSet: new Set() });
  }
  // aligned bars of >= 3 interactive items that no menu above already owns
  const cands = new Map();
  for (const c of flat) {
    if (c.it || menus.some((m) => m.node === c || inside(c, m.node))) continue;
    const items = interDesc(c);
    if (items.length < 3 || items.some((i) => menus.some((m) => m.itemSet.has(i)))) continue;
    const cy = items.map((i) => i.y + i.h / 2), cx = items.map((i) => i.x + i.w / 2);
    const spread = (a) => Math.max(...a) - Math.min(...a);
    const maxH = Math.max(...items.map((i) => i.h)), maxW = Math.max(...items.map((i) => i.w));
    const row = spread(cy) <= maxH * 0.6 && c.w >= 0.5;
    const col = spread(cx) <= maxW * 0.6 && c.h / regionVh >= 0.5;
    if (!row && !col) continue;
    const key = items.map((i) => flat.indexOf(i)).join(",");
    const prev = cands.get(key);
    if (!prev || area(c) < area(prev.node)) cands.set(key, { node: c, kind: "bar", items: items.length, itemSet: new Set(items) });
  }
  for (const m of cands.values()) menus.push(m);
  return menus.map((m) => { const key = `${m.kind}:${placement(m.node, regionVh)}:${orient(m.node)}`; return { ...m, key, desc: `${key}:${Math.min(m.items, 8)}` }; });
}

/** HUD: overlay / status elements that are not menus. [{desc}] */
export function hudOf(flat, menus, regionVh) {
  const menuNodes = new Set(menus.map((m) => m.node));
  const inMenu = (n) => { for (let p = n; p; p = p.parent) if (menuNodes.has(p)) return true; return false; };
  const cands = flat.filter((n) => {
    if (inMenu(n) || n.t === "html" || n.t === "body" || area(n) / regionVh >= 0.6) return false;
    return n.ps === "fixed" || n.ps === "sticky" || n.ps === "abs" || HUD_NAME.test(n.nm);
  });
  const set = new Set(cands);
  const top = cands.filter((n) => { for (let p = n.parent; p; p = p.parent) if (set.has(p)) return false; return true; }); // outermost only
  return top.map((n) => ({ node: n, key: placement(n, regionVh), area: area(n), desc: `${placement(n, regionVh)}:${sizeBucket(n)}` }));
}

/** Layout grid: leaf boxes (and interactive boxes) rasterised; a text-only leaf counts as a small blob in its centre cell, so a
 *  typography change (font, size, weight) that only reflows the same text does not read as a layout change. */
export function gridOf(flat, regionVh) {
  const rows = Math.max(ROWS_PER_VIEWPORT, Math.round(regionVh * ROWS_PER_VIEWPORT));
  const g = new Array(GRID_COLS * rows).fill(0);
  const cw = 1 / GRID_COLS, ch = 1 / ROWS_PER_VIEWPORT;
  for (const n of flat) {
    const leaf = !(n.k && n.k.length);
    const weight = leaf || n.it ? 1 : 0.4; // a container box counts less than the leaves in it: the page frame matters, but a card's inner reflow does not
    if (n.tx && leaf && !n.it && !/^(img|canvas|video|svg|iframe|input)$/.test(n.t)) {
      const c = Math.min(GRID_COLS - 1, Math.floor((n.x + n.w / 2) / cw)), r = Math.min(rows - 1, Math.floor((n.y + n.h / 2) / ch));
      g[r * GRID_COLS + c] = Math.min(1, g[r * GRID_COLS + c] + 0.3);
      continue;
    }
    const c0 = Math.floor(n.x / cw), c1 = Math.min(GRID_COLS - 1, Math.floor((n.x + n.w - 1e-9) / cw));
    const r0 = Math.floor(n.y / ch), r1 = Math.min(rows - 1, Math.floor((n.y + n.h - 1e-9) / ch));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const ox = Math.min(n.x + n.w, (c + 1) * cw) - Math.max(n.x, c * cw), oy = Math.min(n.y + n.h, (r + 1) * ch) - Math.max(n.y, r * ch);
      if (ox > 0 && oy > 0) g[r * GRID_COLS + c] = Math.min(1, g[r * GRID_COLS + c] + weight * (ox * oy) / (cw * ch));
    }
  }
  return g;
}

/** raw (extractStructure result) [+ edges: array of 0/1 from edgeGridOf] -> signature. */
export function signatureOf(raw, edges = null) {
  const flat = flatten(raw.nodes || []);
  const regionVh = raw.regionVh || 1;
  const menus = menusOf(flat, regionVh);
  const hud = hudOf(flat, menus, regionVh);
  const big = flat.filter((n) => /^(canvas|video|img|iframe|svg|picture)$/.test(n.t));
  const opaque = big.reduce((m, n) => Math.max(m, n.w * n.h / Math.min(regionVh, 1)), 0);
  return {
    nodes: flat.length,
    tokens: flat.slice(0, 600).map((n) => `${n.depth}:${n.t}`),
    grid: gridOf(flat, regionVh),
    menus: menus.map((m) => ({ key: m.key, items: m.items, desc: m.desc })).sort((p, q) => p.desc.localeCompare(q.desc)),
    hud: hud.map((h) => ({ key: h.key, area: Number(h.area.toFixed(4)), desc: h.desc })).sort((p, q) => p.desc.localeCompare(q.desc)),
    opaque: Number(opaque.toFixed(3)),
    edges: edges || null,
  };
}

function editDistance(a, b) {
  if (!a.length || !b.length) return Math.max(a.length, b.length);
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** Soft match two lists of {key,...}: same key pairs up (cost from costFn, 0 = same thing), anything left over costs 1. -> 0..1 */
function softDistance(a, b, costFn) {
  if (!a.length && !b.length) return 0;
  const groups = new Map();
  for (const x of a) { const g = groups.get(x.key) || [[], []]; g[0].push(x); groups.set(x.key, g); }
  for (const x of b) { const g = groups.get(x.key) || [[], []]; g[1].push(x); groups.set(x.key, g); }
  let cost = 0;
  for (const [p, q] of groups.values()) { const m = Math.min(p.length, q.length); for (let i = 0; i < m; i++) cost += costFn(p[i], q[i]); cost += Math.abs(p.length - q.length); }
  return cost / Math.max(a.length, b.length);
}
const menuCost = (p, q) => { const d = Math.abs(p.items - q.items); return d === 0 ? 0 : d === 1 ? 0.3 : 0.6; };
const hudCost = (p, q) => { const r = Math.max(p.area, q.area) / Math.max(Math.min(p.area, q.area), 1e-6); return r <= 2.5 ? 0 : 0.5; };
function multisetDistance(a, b) {
  const m = new Map();
  for (const x of a) m.set(x, [(m.get(x) || [0, 0])[0] + 1, (m.get(x) || [0, 0])[1]]);
  for (const x of b) m.set(x, [(m.get(x) || [0, 0])[0], (m.get(x) || [0, 0])[1] + 1]);
  let inter = 0, uni = 0;
  for (const [p, q] of m.values()) { inter += Math.min(p, q); uni += Math.max(p, q); }
  return uni === 0 ? 0 : 1 - inter / uni;
}
function weightedJaccard(a, b) {
  const n = Math.max(a.length, b.length); let mn = 0, mx = 0;
  for (let i = 0; i < n; i++) { const p = a[i] || 0, q = b[i] || 0; mn += Math.min(p, q); mx += Math.max(p, q); }
  return mx === 0 ? 0 : 1 - mn / mx;
}

/** Compare two signatures. -> { axes: { layout:{d,thr,differs,note}, ... }, differing:[axis label], ratio, same } */
export function compareSignatures(a, b) {
  const axes = {};
  const put = (id, d, note) => { const ax = AXES.find((x) => x.id === id); axes[id] = { d: Number(d.toFixed(3)), thr: ax.thr, differs: d >= ax.thr, label: ax.label, note: note || "" }; };
  put("layout", weightedJaccard(a.grid, b.grid));
  put("structure", editDistance(a.tokens, b.tokens) / Math.max(a.tokens.length, b.tokens.length, 1));
  put("menus", softDistance(a.menus, b.menus, menuCost), !a.menus.length && !b.menus.length ? "none in either" : "");
  put("hud", softDistance(a.hud, b.hud, hudCost), !a.hud.length && !b.hud.length ? "none in either" : "");
  if (a.edges && b.edges && (needsPicture(a) || needsPicture(b))) put("picture", weightedJaccard(a.edges, b.edges));
  const differing = Object.values(axes).filter((x) => x.differs).map((x) => x.label);
  const ratio = Math.max(...Object.values(axes).map((x) => x.d / x.thr));
  return { axes, differing, ratio: Number(ratio.toFixed(2)), same: differing.length === 0 };
}

/** Browser-side helper source for the picture axis: PNG buffers (several frames) -> one 12x20 binary grid, majority vote across frames.
 *  Edge = any channel's central-difference gradient > 36, so a hue/palette change keeps the edges where the shapes are. */
export function edgeGridFn([pngsB64, cols, rows]) {
  const load = (s) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = "data:image/png;base64," + s; });
  return Promise.all(pngsB64.map(load)).then((imgs) => {
    const votes = new Array(cols * rows).fill(0);
    for (const im of imgs) {
      const w = im.width, h = im.height;
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const c = cv.getContext("2d", { willReadFrequently: true }); c.drawImage(im, 0, 0);
      const d = c.getImageData(0, 0, w, h).data;
      const cnt = new Array(cols * rows).fill(0), tot = new Array(cols * rows).fill(0);
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = (y * w + x) * 4, l = i - 4, r = i + 4, u = i - w * 4, dn = i + w * 4;
        let g = 0;
        for (let k = 0; k < 3; k++) g = Math.max(g, Math.abs(d[r + k] - d[l + k]), Math.abs(d[dn + k] - d[u + k]));
        const cell = Math.min(rows - 1, Math.floor((y / h) * rows)) * cols + Math.min(cols - 1, Math.floor((x / w) * cols));
        tot[cell]++; if (g > 36) cnt[cell]++;
      }
      for (let k = 0; k < votes.length; k++) if (tot[k] && cnt[k] / tot[k] > 0.03) votes[k]++;
    }
    const need = Math.floor(imgs.length / 2) + 1;
    return votes.map((v) => (v >= need ? 1 : 0));
  });
}

/** Does this signature need the picture axis (a canvas/video/image fills most of the screen)? */
export const needsPicture = (sig) => sig.opaque >= 0.4;

/** Compare two options that were captured in several frames (levels, pages, viewports): per axis the LARGEST distance over the frames counts, so
 *  a pair is the same only when it is the same in every frame. */
export function compareMulti(as, bs) {
  const cs = as.map((a, i) => compareSignatures(a, bs[Math.min(i, bs.length - 1)]));
  if (cs.length === 1) return cs[0];
  const axes = {};
  for (const id of Object.keys(cs[0].axes)) { const best = cs.map((c) => c.axes[id]).filter(Boolean).reduce((m, x) => (x.d > m.d ? x : m)); axes[id] = best; }
  for (const c of cs) for (const id of Object.keys(c.axes)) if (!axes[id] || c.axes[id].d > axes[id].d) axes[id] = c.axes[id];
  const differing = Object.values(axes).filter((x) => x.differs).map((x) => x.label);
  return { axes, differing, ratio: Number(Math.max(...Object.values(axes).map((x) => x.d / x.thr)).toFixed(2)), same: differing.length === 0 };
}

/** Pairwise findings. entries = [{id, sig}] (sig may be an ARRAY of signatures, one per frame). opts = { check, label, exempt (string >= 30 chars or null), minAxes (default 1) }
 *  Returns [{status, check, detail}] : one row per pair (the per-axis report) and one roll-up row. */
export function pairFindings(entries, opts = {}) {
  const check = opts.check || "structure-differ", label = opts.label || "options", minAxes = opts.minAxes || 1;
  const exempt = typeof opts.exempt === "string" && opts.exempt.trim().length >= 30 ? opts.exempt.trim() : null;
  const rows = [];
  const sigsOf = (e) => (Array.isArray(e.sig) ? e.sig : [e.sig]);
  const empty = entries.filter((e) => !e.sig || sigsOf(e).some((x) => !x || x.nodes === 0));
  if (empty.length) return [{ status: "UNVERIFIED", check, detail: `${label}: no visible elements found for ${empty.map((e) => e.id).join(", ")} (blank frame or a frame that has not loaded): the structure check cannot judge it` }];
  const same = [], thin = [];
  const fmt = (c) => Object.values(c.axes).map((x) => `${x.label} ${x.d.toFixed(2)}${x.differs ? ` >= ${x.thr}` : x.note ? ` (${x.note})` : ` < ${x.thr}`}`).join(", ");
  for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
    const a = entries[i], b = entries[j];
    const c = compareMulti(sigsOf(a), sigsOf(b));
    const pair = `${a.id}/${b.id}`;
    const n = c.differing.length;
    let status = "PASS";
    if (n < minAxes) { status = exempt ? "WARN" : "FAIL"; same.push(pair); } else if (n === 1 && minAxes === 1 && entries.length > 1) { status = "WARN"; thin.push(`${pair} (${c.differing[0]} only)`); }
    const verdict = n === 0 ? "SAME STRUCTURE: differs only in colour, typography, opacity or copy" : `differs in: ${c.differing.join(", ")}`;
    rows.push({ status, check, detail: `${label} ${pair}: structural distance ${c.ratio} (1.0 = at the threshold on its worst axis); ${verdict}; per axis: ${fmt(c)}` });
  }
  if (same.length) rows.push({ status: exempt ? "WARN" : "FAIL", check, detail: `${label}: ${same.length} of ${rows.length} pair(s) have the SAME structure signature (${same.join(", ")})${exempt ? `; exempt, declared: ${exempt}` : `. Zac: options came back "the same but slight diff". Each option must change layout, menus, HUD or screen structure, not just colour. Redesign one of each pair, or merge them. A round that is genuinely only about colour sets structureExempt with Zac's words`}` });
  else if (thin.length) rows.push({ status: "WARN", check, detail: `${label}: every pair differs structurally, but ${thin.length} only on ONE axis (${thin.join("; ")}). Zac asked for options that vary layout, menus, HUD and screen structure; check these are not "the same with one tweak"` });
  else rows.push({ status: "PASS", check, detail: `${label}: all ${rows.length} pair(s) differ on 2+ structural axes (closest pair ratio ${Math.min(...rows.map((r) => Number(/distance ([\d.]+)/.exec(r.detail)[1]))).toFixed(2)})` });
  return rows;
}

/** Playwright side: capture one option's signature. frame = the Frame holding the app (page.mainFrame() for a plain page), shot = async () => PNG Buffer
 *  of what is on screen, helper = any Page (runs the edge map in a canvas). Edges are always computed; they only count when a picture fills the screen. */
export async function captureSignature({ frame, shot, helper, fullPage = false, settleMs = 300 }) {
  const raw = await frame.evaluate(extractStructure, { fullPage });
  const pngs = [];
  for (let i = 0; i < 3; i++) { pngs.push((await shot()).toString("base64")); if (i < 2) await new Promise((r) => setTimeout(r, settleMs)); }
  const edges = await helper.evaluate(edgeGridFn, [pngs, EDGE_COLS, EDGE_ROWS]);
  return signatureOf(raw, edges);
}
