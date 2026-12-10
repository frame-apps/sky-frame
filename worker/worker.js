// Sky Frame — Cloudflare Worker
// 1. "/"      serves the latest page straight from GitHub Pages, so updates pushed
//             to GitHub reach the tablet automatically (cached for 5 minutes).
// 2. "/relay" fetches live flight data for the page from an allow-list of free
//             community services, adding the browser permission header they lack.
// Deploy once by pasting this file into the Cloudflare Worker editor.

const PAGE_URL = "https://frame-apps.github.io/sky-frame/";
const ALLOWED = ["api.adsb.lol", "opendata.adsb.fi", "api.adsbdb.com", "api.planespotters.net", "opensky-network.org"];

// Recent answers kept in memory (the Cache API does nothing on workers.dev addresses).
const MEM = new Map();

function cors(extra) {
  const h = new Headers(extra || {});
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  h.set("Access-Control-Allow-Headers", "Content-Type");
  return h;
}

async function relay(request, url, env) {
  if (request.method === "OPTIONS") return new Response(null, { headers: cors() });
  let target;
  try { target = new URL(url.searchParams.get("u") || ""); } catch (e) {
    return new Response("Bad address", { status: 400, headers: cors() });
  }
  if (target.protocol !== "https:" || !ALLOWED.includes(target.hostname)) {
    return new Response("Not an allowed flight data service", { status: 403, headers: cors() });
  }
  if (target.hostname === "opensky-network.org") return opensky(target, env || {});
  const isGet = request.method !== "POST";
  // Share answers between all screens for a few seconds so the free services see far fewer requests.
  const ttl = target.hostname === "api.adsbdb.com" ? 21600 : 8;
  const k = target.toString(), now = Date.now();
  if (isGet) {
    const m = MEM.get(k);
    if (m && now - m.t < ttl * 1000) return new Response(m.body, { status: 200, headers: cors({ "Content-Type": "application/json", "X-Relay-Cache": "hit" }) });
  }
  const init = {
    method: isGet ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "SkyFrame/1.2 (personal wall display; +https://github.com/frame-apps/sky-frame)" }
  };
  if (!isGet) init.body = await request.text();
  try {
    const r = await fetch(target.toString(), init);
    const body = await r.arrayBuffer();
    if (isGet && r.ok) {
      if (MEM.size > 300) MEM.clear();
      MEM.set(k, { t: now, body: body });
    }
    return new Response(body, {
      status: r.status,
      headers: cors({ "Content-Type": "application/json", "Cache-Control": "no-store", "X-Relay-Cache": "miss" })
    });
  } catch (e) {
    return new Response("Upstream unreachable", { status: 502, headers: cors() });
  }
}

// ---------- OpenSky Network (fallback source) ----------
// Signs in with the client credentials stored as Worker secrets OPENSKY_CLIENT_ID / OPENSKY_CLIENT_SECRET,
// fetches the state vectors for the requested box, and returns them in the same shape as adsb.lol (ft, kt, ft/min).
// Answers are shared for 30 s so a registered account's 4,000 daily credits last all day.
const TOKEN_URL = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
let osToken = null, osTokenExp = 0;

async function osAuth(env) {
  if (osToken && Date.now() < osTokenExp - 60000) return osToken;
  const body = "grant_type=client_credentials&client_id=" + encodeURIComponent(env.OPENSKY_CLIENT_ID) +
               "&client_secret=" + encodeURIComponent(env.OPENSKY_CLIENT_SECRET);
  const r = await fetch(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body });
  if (!r.ok) throw new Error("OpenSky sign-in failed (" + r.status + ")");
  const j = await r.json();
  osToken = j.access_token; osTokenExp = Date.now() + (j.expires_in || 1800) * 1000;
  return osToken;
}

async function opensky(target, env) {
  const k = target.toString(), now = Date.now(), m = MEM.get(k);
  if (m && now - m.t < 30000) {
    return new Response(m.body, { status: m.status, headers: cors({ "Content-Type": "application/json", "X-Relay-Cache": "hit" }) });
  }
  if (!env.OPENSKY_CLIENT_ID || !env.OPENSKY_CLIENT_SECRET) {
    return new Response('{"error":"OpenSky not set up"}', { status: 503, headers: cors({ "Content-Type": "application/json" }) });
  }
  let status = 502, body = '{"error":"OpenSky unreachable"}';
  try {
    const tok = await osAuth(env);
    const r = await fetch(k, { headers: { Authorization: "Bearer " + tok, "User-Agent": "SkyFrame/1.2 (personal wall display; +https://github.com/frame-apps/sky-frame)" } });
    status = r.status;
    if (r.status === 401) osToken = null;
    if (r.ok) {
      const j = await r.json();
      const ac = (j.states || []).filter(function (s) { return s[5] != null && s[6] != null; }).map(function (s) {
        return {
          hex: s[0], flight: (s[1] || "").trim(), lat: s[6], lon: s[5],
          alt_baro: s[8] ? "ground" : (s[7] != null ? Math.round(s[7] * 3.28084) : null),
          alt_geom: s[13] != null ? Math.round(s[13] * 3.28084) : null,
          gs: s[9] != null ? Math.round(s[9] * 1.94384) : 0,
          track: s[10] != null ? s[10] : 0,
          baro_rate: s[11] != null ? Math.round(s[11] * 196.85) : 0,
          src: "opensky"
        };
      });
      body = JSON.stringify({ ac: ac, now: (j.time || 0) * 1000 });
    } else {
      body = JSON.stringify({ error: "OpenSky answered " + r.status });
    }
  } catch (e) {
    body = JSON.stringify({ error: String(e.message || e) });
  }
  MEM.set(k, { t: now, body: body, status: status });   // failures are also held for 30 s, so we never hammer OpenSky
  return new Response(body, { status: status, headers: cors({ "Content-Type": "application/json", "X-Relay-Cache": "miss" }) });
}

async function page() {
  try {
    const r = await fetch(PAGE_URL, { cf: { cacheTtl: 300, cacheEverything: true } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return new Response(r.body, {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }
    });
  } catch (e) {
    return new Response(
      "<!DOCTYPE html><meta name=viewport content='width=device-width'><title>Sky Frame</title>" +
      "<body style='font:20px sans-serif;background:#21201c;color:#eee;display:grid;place-items:center;height:100vh;margin:0'>" +
      "<p>Sky Frame page is unavailable right now — retrying in a minute.</p>" +
      "<script>setTimeout(function(){location.reload()},60000)</script>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/relay") return relay(request, url, env);
    return page();
  }
};
