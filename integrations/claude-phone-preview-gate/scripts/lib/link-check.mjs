// link-check: "does this preview link actually load from outside this machine?" (Zac 2026-12-29: tunnel names never resolved twice,
// and a home-Wi-Fi-only URL was sent as the answer). No deps. Used by preview-link.mjs (check, tunnel start) and options-link.mjs.
//
//   checkLink(url, opts) -> { ok, why, status, attempts, ms, via }
//     1. DNS truth: the host must resolve through Cloudflare DoH (https://1.1.1.1/dns-query), not through this machine's resolver
//        (which caches NXDOMAIN and hides what a phone would see). IP literals and localhost skip DNS (the local-server test case).
//     2. Load: a fresh HTTP client (new socket, no cookies, no cache) connects to the DoH-resolved address with the real Host/SNI,
//        and must get the expected status (default 200) AND, when given, a body that contains `marker`.
//     3. Retries with growing backoff until `attempts` or `deadlineMs` runs out. A name that never resolves fails loudly.
//   Receipt: every run appends one line to ~/.claude/state/link-checks.jsonl (the Stop hook reads it before a tunnel link may be sent).
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DOH_URL = "https://1.1.1.1/dns-query";
export const RECEIPTS = () => join(process.env.LINK_CHECK_HOME || homedir(), ".claude", "state", "link-checks.jsonl");

export const isLocalHost = (h) => net.isIP(h) !== 0 || /^(localhost|.*\.localhost)$/i.test(h);
export const isPrivateHost = (h) => {
  if (/^localhost$/i.test(h)) return true;
  if (net.isIPv4(h)) { const [a, b] = h.split(".").map(Number); return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a === 0; }
  if (net.isIPv6(h)) return /^(::1|fe80:|fc|fd)/i.test(h);
  return false;
};
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** DNS over HTTPS (JSON API). Returns { ok, addrs, status, why }. status: DNS RCODE (0 ok, 3 NXDOMAIN) or -1 when the DoH call itself failed. */
export async function dohResolve(host, { dohUrl = DOH_URL, fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  try {
    for (const type of ["A", "AAAA"]) {
      const r = await fetchImpl(`${dohUrl}?name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) return { ok: false, addrs: [], status: -1, why: `DoH HTTP ${r.status}` };
      const j = await r.json();
      if (j.Status !== 0) return { ok: false, addrs: [], status: j.Status, why: j.Status === 3 ? `NXDOMAIN (${host} does not exist yet)` : `DNS RCODE ${j.Status}` };
      const addrs = (j.Answer || []).filter((a) => a.type === (type === "A" ? 1 : 28)).map((a) => a.data);
      if (addrs.length) return { ok: true, addrs, status: 0, why: `${host} -> ${addrs[0]}` };
    }
    return { ok: false, addrs: [], status: 0, why: `no A/AAAA answer for ${host}` };
  } catch (e) { return { ok: false, addrs: [], status: -1, why: `DoH unreachable (${e.message})` }; }
}

/** One fresh GET (no keep-alive, no cookies). `addrs` pins the connection to the DoH answer. Follows up to `redirects` redirects. */
export function loadOnce(url, { addrs, timeoutMs = 12000, redirects = 5, maxBody = 4e6 } = {}) {
  return new Promise((resolve) => {
    let u; try { u = new URL(url); } catch (e) { return resolve({ status: 0, body: "", why: `bad url (${e.message})` }); }
    const mod = u.protocol === "https:" ? https : http;
    const opts = { method: "GET", agent: false, timeout: timeoutMs, headers: { "user-agent": "link-check/1 (fresh client)", accept: "text/html,*/*", connection: "close" } };
    if (addrs && addrs.length && !isLocalHost(u.hostname)) opts.lookup = (_h, o, cb) => (o && o.all ? cb(null, addrs.map((a) => ({ address: a, family: net.isIPv6(a) ? 6 : 4 }))) : cb(null, addrs[0], net.isIPv6(addrs[0]) ? 6 : 4));
    const req = mod.request(u, opts, (r) => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && redirects > 0) {
        r.resume(); let next; try { next = new URL(r.headers.location, u).toString(); } catch { return resolve({ status: r.statusCode, body: "", why: "bad redirect" }); }
        return resolve({ redirect: next, status: r.statusCode, body: "" });
      }
      let b = ""; r.setEncoding("utf8"); r.on("data", (c) => { if (b.length < maxBody) b += c; });
      r.on("end", () => resolve({ status: r.statusCode, body: b, headers: r.headers }));
    });
    req.on("error", (e) => resolve({ status: 0, body: "", why: String(e.code || e.message) }));
    req.on("timeout", () => { req.destroy(); resolve({ status: 0, body: "", why: "timeout" }); });
    req.end();
  });
}

/** Title text of an HTML page (or null): the marker the tunnel path derives from the LOCAL page it is exposing. */
export function titleOf(html) { const m = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(String(html || "")); return m ? m[1].trim() : null; }

function record(entry) { try { mkdirSync(join(RECEIPTS(), ".."), { recursive: true }); appendFileSync(RECEIPTS(), JSON.stringify({ t: new Date().toISOString(), ...entry }) + "\n"); } catch { /* best effort */ } }

/**
 * Load-check a link. Pure apart from the injectable `resolve` / `load` / `sleep` (tests pass fakes) and the receipt line.
 * opts: marker (string that the body must contain), expectStatus (200), attempts (6), backoffMs (2000, x1.6 per try, cap maxBackoffMs),
 *       deadlineMs (60000: total budget), doh (true; false skips DNS), onTry(i, why) progress callback, receipt (true), kind (label in the receipt),
 *       extra (fields merged into the receipt row, e.g. { phone: "receipt:<id>" | "bypass" | "off" | "pending" }: the phone proof the link relied on; it cannot override kind/url/ok).
 */
export async function checkLink(url, opts = {}) {
  const { marker = null, expectStatus = 200, attempts = 6, backoffMs = 2000, maxBackoffMs = 15000, deadlineMs = 60000, doh = true, resolve = dohResolve, load = loadOnce, nap = sleep, onTry = null, receipt = true, kind = "check", extra = null } = opts;
  const t0 = Date.now(); let last = "no attempt", status = 0, via = "";
  let u; try { u = new URL(url); } catch (e) { return { ok: false, why: `not a URL (${e.message})`, status: 0, attempts: 0, ms: 0 }; }
  const finish = (o) => { const r = { ms: Date.now() - t0, ...o }; if (receipt) record({ ...(extra || {}), kind, url, ok: r.ok, why: r.why, status: r.status, attempts: r.attempts, marker: marker ? String(marker).slice(0, 60) : null }); return r; };
  let n = 0, wait = backoffMs;
  while (n < attempts) {
    n++;
    let addrs = null;
    if (doh && !isLocalHost(u.hostname)) {
      const d = await resolve(u.hostname);
      if (!d.ok) { last = `DNS: ${d.why}`; status = 0; }
      else { addrs = d.addrs; via = `DoH ${DOH_URL.replace(/^https:\/\//, "").replace(/\/.*/, "")}`; }
    }
    if (!doh || isLocalHost(u.hostname) || addrs) {
      let cur = url, resp = null;
      for (let hop = 0; hop < 6; hop++) {
        resp = await load(cur, { addrs });
        if (!resp.redirect) break;
        cur = resp.redirect; const nh = new URL(cur).hostname;
        if (doh && !isLocalHost(nh)) { const d2 = await resolve(nh); if (!d2.ok) { resp = { status: 0, body: "", why: `redirect target DNS: ${d2.why}` }; break; } addrs = d2.addrs; } else addrs = null;
      }
      status = resp.status;
      if (resp.status === expectStatus && (!marker || String(resp.body).includes(marker))) return finish({ ok: true, why: `HTTP ${resp.status}${marker ? `, marker present` : ""}${via ? `, ${via}` : ""}`, status: resp.status, attempts: n, via });
      last = resp.status === expectStatus ? `HTTP ${resp.status} but the page lacks the marker "${String(marker).slice(0, 60)}"` : (resp.status ? `HTTP ${resp.status} (wanted ${expectStatus})` : `no response (${resp.why || "error"})`);
    }
    if (onTry) onTry(n, last);
    if (n >= attempts || Date.now() - t0 + wait > deadlineMs) break;
    await nap(wait); wait = Math.min(Math.round(wait * 1.6), maxBackoffMs);
  }
  return finish({ ok: false, why: `${last} after ${n} attempt(s), ${Math.round((Date.now() - t0) / 1000)} s`, status, attempts: n });
}
