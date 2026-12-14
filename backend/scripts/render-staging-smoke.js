const base = (process.env.ARCHIVO33_BASE_URL || "https://archivo-33-tor-staging.onrender.com").replace(/\/$/, "");
const previewOrigin = process.env.ARCHIVO33_PREVIEW_ORIGIN || "https://archivo-33-preview.onrender.com";
const onionUrl = "http://2gzyxa5ihm7nsggfxnu52rck2vv4rvmdlkiu3zzui5du4xyclen53wid.onion/";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) });
  const body = await response.json();
  return { response, body };
}

let health = null;
let lastError = "service did not respond";
for (let attempt = 1; attempt <= 30; attempt += 1) {
  try {
    const result = await fetchJson(base + "/health");
    if (result.response.ok && result.body.status === "ok") {
      health = result.body;
      break;
    }
    lastError = "HTTP " + result.response.status;
  } catch (error) {
    lastError = error?.message || String(error);
  }
  await sleep(10_000);
}
if (!health) throw new Error("RENDER_HEALTH_FAILED: " + lastError);

let tor = null;
for (let attempt = 1; attempt <= 24; attempt += 1) {
  try {
    const result = await fetchJson(base + "/api/tor/status", {
      headers: { origin: previewOrigin }
    });
    if (result.response.ok && result.body.isTor === true) {
      tor = result.body;
      break;
    }
    lastError = result.body.code || "Tor not ready";
  } catch (error) {
    lastError = error?.message || String(error);
  }
  await sleep(10_000);
}
if (!tor) throw new Error("RENDER_TOR_FAILED: " + lastError);

const onion = await fetchJson(base + "/api/tor/fetch", {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json", origin: previewOrigin },
  body: JSON.stringify({ url: onionUrl })
});
if (!onion.response.ok || onion.body.status !== 200 || !String(onion.body.text || "").trim()) {
  throw new Error("RENDER_ONION_FAILED: " + JSON.stringify(onion.body).slice(0, 500));
}

const research = await fetchJson(base + "/api/responder", {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json", origin: previewOrigin },
  body: JSON.stringify({ query: "NASA Artemis program" })
});
const liveSources = Array.isArray(research.body.sources) ? research.body.sources : [];
const sourceProviders = [...new Set(liveSources.map(source => String(source.source || "").split(" · ")[0]))];
if (!research.response.ok || research.body.status !== "ok" || liveSources.length === 0 ||
    !liveSources.every(source => /^https?:\/\//i.test(source.url || "")) ||
    !sourceProviders.includes("Bing") || !sourceProviders.includes("Google News")) {
  throw new Error("RENDER_LIVE_RESEARCH_FAILED: " + JSON.stringify({
    status: research.response.status,
    body: research.body,
    sourceProviders
  }).slice(0, 900));
}

const socketUrl = base + "/socket.io/?EIO=4&transport=polling";
const socket = await fetch(socketUrl, {
  headers: { origin: previewOrigin },
  signal: AbortSignal.timeout(20_000)
});
const socketPayload = await socket.text();
const allowedOrigin = socket.headers.get("access-control-allow-origin");
if (!socket.ok || !socketPayload.startsWith("0") || allowedOrigin !== previewOrigin) {
  throw new Error("FRONTEND_BACKEND_CORS_FAILED: " + JSON.stringify({
    httpStatus: socket.status, allowedOrigin, expectedOrigin: previewOrigin, payload: socketPayload.slice(0, 100)
  }));
}

console.log(JSON.stringify({
  renderHealth: health.status,
  torConfirmed: tor.isTor,
  torExitIpReturned: Boolean(tor.exitIp),
  onionHttpStatus: onion.body.status,
  onionCharacters: onion.body.text.length,
  liveWebSources: liveSources.length,
  sourceProviders: [...new Set(liveSources.map(source => source.source))],
  socketIoHandshake: socket.ok,
  frontendOriginAllowed: allowedOrigin === previewOrigin,
  previewOrigin
}, null, 2));
