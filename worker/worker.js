// Sky Frame — Cloudflare Worker
// 1. "/"      serves the latest page straight from GitHub Pages, so updates pushed
//             to GitHub reach the tablet automatically (cached for 5 minutes).
// 2. "/relay" fetches live flight data for the page from an allow-list of free
//             community services, adding the browser permission header they lack.
// Deploy once by pasting this file into the Cloudflare Worker editor.

const PAGE_URL = "https://frame-apps.github.io/sky-frame/";
const ALLOWED = ["api.airplanes.live", "api.adsb.lol", "opendata.adsb.fi", "api.adsbdb.com"];

// Recent answers kept in memory (the Cache API does nothing on workers.dev addresses).
const MEM = new Map();

function cors(extra) {
  const h = new Headers(extra || {});
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  h.set("Access-Control-Allow-Headers", "Content-Type");
  return h;
}

async function relay(request, url) {
  if (request.method === "OPTIONS") return new Response(null, { headers: cors() });
  let target;
  try { target = new URL(url.searchParams.get("u") || ""); } catch (e) {
    return new Response("Bad address", { status: 400, headers: cors() });
  }
  if (target.protocol !== "https:" || !ALLOWED.includes(target.hostname)) {
    return new Response("Not an allowed flight data service", { status: 403, headers: cors() });
  }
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
    headers: { "Content-Type": "application/json", "User-Agent": "SkyFrame/1.1 (personal wall display)" }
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
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/relay") return relay(request, url);
    return page();
  }
};
