const base = (process.env.ARCHIVO33_BASE_URL || "https://archivo-33-tor-staging.onrender.com").replace(/\/$/, "");
const previewOrigin = process.env.ARCHIVO33_PREVIEW_ORIGIN || "https://archivo-33-preview.onrender.com";
const onionUrl = "http://2gzyxa5ihm7nsggfxnu52rck2vv4rvmdlkiu3zzui5du4xyclen53wid.onion/";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) });
  const raw = await response.text();
  let body;
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error("NON_JSON_RESPONSE: HTTP " + response.status + " " +
      (response.headers.get("content-type") || "unknown-content-type") + " " + raw.slice(0, 240));
  }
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

let ready = null;
let readyError = "";
for (let attempt = 0; attempt < 12; attempt += 1) {
  try {
    const result = await fetchJson(base + "/ready");
    if (result.response.ok && result.body.ready === true && result.body.checks?.database === "ok") {
      ready = result;
      break;
    }
    readyError = "HTTP " + result.response.status + ": " + JSON.stringify(result.body).slice(0, 240);
  } catch (error) {
    readyError = error?.message || String(error);
  }
  if (attempt < 11) await sleep(5_000);
}
if (!ready) throw new Error("RENDER_READINESS_FAILED: " + readyError);

const providerHealth = await fetchJson(base + "/api/health/providers");
const requiredProviders = ["duckduckgo", "mojeek", "bingRss", "googleNewsRss", "wikipedia", "wikidata", "gdelt"];
if (!providerHealth.response.ok || providerHealth.body.status !== "ok" ||
    !requiredProviders.every(name => typeof providerHealth.body.providers?.[name] === "boolean")) {
  throw new Error("PROVIDER_HEALTH_FAILED: " + JSON.stringify(providerHealth.body).slice(0, 500));
}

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

const protectedFetch = await fetchJson(base + "/api/tor/fetch", {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json", origin: previewOrigin },
  body: JSON.stringify({ url: onionUrl })
});
if (protectedFetch.response.status !== 403 || protectedFetch.body.code !== "TOR_ACCESS_DISABLED") {
  throw new Error("TOR_ACCESS_GATE_FAILED: " + JSON.stringify({
    status: protectedFetch.response.status, body: protectedFetch.body
  }).slice(0, 500));
}

const protectedStatus = await fetchJson(base + "/api/centinela/status", {
  headers: { origin: previewOrigin }
});
if (protectedStatus.response.status !== 403 || protectedStatus.body.code !== "CONTROL_ACCESS_REQUIRED") {
  throw new Error("CENTINELA_ACCESS_GATE_FAILED: " + JSON.stringify({
    status: protectedStatus.response.status, body: protectedStatus.body
  }).slice(0, 500));
}

const research = await fetchJson(base + "/api/responder", {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json", origin: previewOrigin },
  body: JSON.stringify({ query: "NASA Artemis program" })
});
const liveSources = Array.isArray(research.body.sources) ? research.body.sources : [];
const sourceProviders = [...new Set(liveSources.map(source => String(source.source || "").split(" · ")[0]))];
if (!research.response.ok || research.body.status !== "ok" || liveSources.length === 0 ||
    !research.body.research?.attempted || research.body.research.sourceCount !== liveSources.length ||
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
  renderReady: ready.body.ready,
  databaseReady: ready.body.checks.database,
  providerHealth: providerHealth.body.providers,
  torConfirmed: tor.isTor,
  torExitIpReturned: Boolean(tor.exitIp),
  torPublicFetchBlockedWithoutOperatorToken: protectedFetch.response.status === 403,
  centinelaStatusProtected: protectedStatus.response.status === 403,
  liveWebSources: liveSources.length,
  sourceProviders,
  socketIoHandshake: socket.ok,
  frontendOriginAllowed: allowedOrigin === previewOrigin,
  previewOrigin
}, null, 2));
