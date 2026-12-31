// Fixture app for the design-round structure tests. One HTML generator, several variants:
//   base            top HUD (coins, score), card board, bottom tab bar (4 tabs)
//   recolor         the SAME DOM and boxes with new colours (the "same but slight diff" failure)
//   recolor2        another colour + font + copy + opacity variant of base
//   typo            base with bigger/other fonts and new copy only
//   layout-rail     left rail menu, floating HUD chips in corners, 2-column cards (different layout/menus/HUD/structure)
//   layout-burger   hamburger button + slide-in drawer menu, HUD stacked at the bottom, one hero card + list
//   tweak           base with ONE HUD chip nudged (a "slight diff": must not count as a structural difference by itself on every axis)
const PALETTES = {
  base: { bg: "#10151f", card: "#1d2635", ink: "#e8eefc", accent: "#4da3ff" },
  recolor: { bg: "#1f1016", card: "#35202a", ink: "#fce8ef", accent: "#ff4d8a" },
  recolor2: { bg: "#f4efe6", card: "#ffffff", ink: "#14110f", accent: "#d9411e" },
};
// canvas-only apps (a game): no DOM to read, so the structure comes from the picture (edge map). Same drawing in other colours must read as the SAME.
const CANVAS_SCENES = {
  "canvas-a": { bg: "#101820", ink: "#f0b040", rects: [[0, 0, 390, 60], [20, 100, 160, 140], [210, 100, 160, 140], [20, 270, 160, 140], [210, 270, 160, 140], [20, 440, 350, 80]] },
  "canvas-a-recolor": { bg: "#2a0f2a", ink: "#40e0a0", rects: [[0, 0, 390, 60], [20, 100, 160, 140], [210, 100, 160, 140], [20, 270, 160, 140], [210, 270, 160, 140], [20, 440, 350, 80]] },
  "canvas-b": { bg: "#101820", ink: "#f0b040", rects: [[0, 0, 80, 844], [100, 120, 270, 380], [100, 520, 270, 60], [100, 700, 270, 100]] },
};
export function appHtml(variant = "base") {
  if (CANVAS_SCENES[variant]) {
    const sc = CANVAS_SCENES[variant];
    return `<!doctype html><meta charset="utf-8"><meta name=viewport content="width=device-width,initial-scale=1"><title>canvas</title><body data-ready="1" style="margin:0;background:${sc.bg};overflow:hidden"><canvas id="c" width="390" height="844" style="display:block;width:100vw;height:100vh"></canvas><script>(()=>{const g=document.getElementById("c").getContext("2d");g.fillStyle="${sc.bg}";g.fillRect(0,0,390,844);g.fillStyle="${sc.ink}";for(const r of ${JSON.stringify(sc.rects)})g.fillRect(r[0],r[1],r[2],r[3]);})();</` + `script>`;
  }
  const p = PALETTES[variant] || (variant === "typo" || variant === "tweak" ? PALETTES.base : PALETTES[variant] || PALETTES.base);
  const css = (extra) => `<style>*{box-sizing:border-box}html,body{margin:0;height:100%}body{background:${p.bg};color:${p.ink};font:16px system-ui;overflow:hidden}button{font:inherit;color:${p.ink};background:${p.card};border:0}${extra}</style>`;
  const wrap = (body, extra, head = "") => `<!doctype html><meta charset="utf-8"><meta name=viewport content="width=device-width,initial-scale=1"><title>fixture</title>${css(extra)}${head}<body data-ready="1">${body}</body>`;
  const cards = (n, cls = "card") => Array.from({ length: n }, (_, i) => `<article class="${cls}"><h3>Level ${i + 1}</h3><p>Play</p></article>`).join("");
  if (variant === "layout-rail") return wrap(
    `<div class="rail" role="navigation"><button>Home</button><button>Shop</button><button>Stats</button><button>More</button></div>
     <div class="chip" style="left:76px;top:8px">Coins 12</div><div class="chip" style="right:8px;top:8px">Score 340</div><div class="chip" style="right:8px;bottom:8px">Key 1</div>
     <main class="grid">${cards(6)}</main>`,
    `.rail{position:fixed;left:0;top:0;bottom:0;width:64px;display:flex;flex-direction:column;gap:8px;padding:8px;background:${p.card}}.rail button{height:56px}.chip{position:fixed;background:${p.card};padding:6px 10px;border-radius:12px}.grid{margin:48px 8px 8px 76px;display:grid;grid-template-columns:1fr 1fr;gap:8px}.card{background:${p.card};height:96px;padding:8px;border-radius:10px}`);
  if (variant === "layout-burger") return wrap(
    `<header><button aria-haspopup="menu" aria-expanded="false" class="burger">Menu</button><h1>Maze</h1></header>
     <aside class="drawer"><ul><li><a href="#">Home</a></li><li><a href="#">Shop</a></li><li><a href="#">Stats</a></li></ul></aside>
     <section class="hero"><h2>Today</h2><button class="go">Play now</button></section><ol class="list">${Array.from({ length: 4 }, (_, i) => `<li>Run ${i + 1}</li>`).join("")}</ol>
     <footer class="hud"><span class="coins">12</span><span class="score">340</span><span class="keys">1</span></footer>`,
    `header{display:flex;gap:8px;align-items:center;padding:8px}.burger{min-width:64px;height:44px;margin-left:auto;order:2}.drawer{position:fixed;left:0;top:60px;width:70%;background:${p.card};padding:8px;border-radius:0 12px 12px 0}.drawer ul{margin:0;padding:0;list-style:none}.drawer li{padding:10px}.hero{margin:200px 12px 8px;padding:28px;background:${p.card};border-radius:16px;height:150px}.list{margin:8px 12px;padding-left:20px}.hud{position:fixed;bottom:0;left:0;right:0;display:flex;justify-content:space-around;padding:12px;background:${p.card}}`);
  // base family: same DOM
  const font = variant === "typo" ? "font-family:Georgia,serif;font-size:22px;font-weight:300;letter-spacing:.04em" : variant === "recolor2" ? "font-family:'Courier New',monospace" : "";
  const copy = variant === "recolor2" ? { coins: "Gold", score: "Points", tabs: ["Start", "Store", "Me", "Help"], lvl: "Stage" } : variant === "typo" ? { coins: "Coins:", score: "Score:", tabs: ["Home", "Shop", "Stats", "More"], lvl: "Level" } : { coins: "Coins", score: "Score", tabs: ["Home", "Shop", "Stats", "More"], lvl: "Level" };
  const nudge = variant === "tweak" ? "margin-left:6px;" : "";
  const deco = variant === "recolor" ? `<div style="position:fixed;inset:0;pointer-events:none;opacity:.0001"></div>` : "";
  return wrap(
    `${deco}<header class="hud"><span class="chip" id="coins" style="${nudge}">${copy.coins} 12</span><span class="chip" id="score">${copy.score} 340</span></header>
     <main class="board">${Array.from({ length: 4 }, (_, i) => `<article class="card"><h3>${copy.lvl} ${i + 1}</h3><p>Play</p></article>`).join("")}</main>
     <nav class="tabbar">${copy.tabs.map((t) => `<button>${t}</button>`).join("")}</nav>`,
    `body{${font}}.hud{position:fixed;top:0;left:0;right:0;display:flex;justify-content:space-between;padding:10px 12px}.chip{background:${p.card};padding:6px 12px;border-radius:14px;color:${p.accent};opacity:${variant === "recolor2" ? 0.7 : 1}}.board{margin:56px 12px 80px;display:flex;flex-direction:column;gap:10px}.card{background:${p.card};height:96px;padding:12px;border-radius:12px;border-left:6px solid ${p.accent}}.tabbar{position:fixed;left:0;right:0;bottom:0;display:flex;background:${p.card};height:64px}.tabbar button{flex:1;color:${p.accent}}`);
}
export const VARIANTS = ["base", "recolor", "recolor2", "typo", "tweak", "layout-rail", "layout-burger"];
export const CANVAS_VARIANTS = Object.keys(CANVAS_SCENES);
