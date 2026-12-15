const base = (process.env.ARCHIVO33_BASE_URL || "https://archivo-33-1.onrender.com").replace(/\/$/, "");
const origin = process.env.ARCHIVO33_FRONTEND_ORIGIN || "https://archivo-33-frontend.onrender.com";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function requestJson(path, options = {}) {
  const response = await fetch(base + path, { ...options, signal: AbortSignal.timeout(10_000) });
  const raw = await response.text();
  let body;
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error("NON_JSON_RESPONSE " + path + ": HTTP " + response.status + " " +
      (response.headers.get("content-type") || "unknown") + " " + raw.slice(0, 180));
  }
  return { response, body };
}

async function waitForJson(path, predicate, label) {
  let lastError = "no response";
  for (let attempt = 0; attempt < 24; attempt += 1) {
    try {
      const result = await requestJson(path);
      if (predicate(result)) return result;
      lastError = "HTTP " + result.response.status + " " + JSON.stringify(result.body).slice(0, 180);
    } catch (error) {
      lastError = error?.message || String(error);
    }
    if (attempt < 23) await sleep(5_000);
  }
  throw new Error(label + "_FAILED: " + lastError);
}

const health = await waitForJson(
  "/health",
  result => result.response.ok && result.body.status === "ok" && result.body.service === "ARCHIVO 33",
  "PRODUCTION_HEALTH"
);
const ready = await waitForJson(
  "/ready",
  result => result.response.ok && result.body.ready === true && result.body.checks?.database === "ok",
  "PRODUCTION_READINESS"
);

const providerHealth = await requestJson("/api/health/providers");
const requiredProviders = ["duckduckgo", "mojeek", "bingRss", "googleNewsRss", "wikipedia", "wikidata", "gdelt"];
if (!providerHealth.response.ok || providerHealth.body.status !== "ok" ||
    !requiredProviders.every(name => typeof providerHealth.body.providers?.[name] === "boolean")) {
  throw new Error("PROVIDER_HEALTH_FAILED: " + JSON.stringify(providerHealth.body).slice(0, 300));
}

const protectedStatus = await requestJson("/api/centinela/status");
if (protectedStatus.response.status !== 403 || protectedStatus.body.code !== "CONTROL_ACCESS_REQUIRED") {
  throw new Error("CENTINELA_AUTH_GATE_FAILED: HTTP " + protectedStatus.response.status);
}

const protectedTor = await requestJson("/api/tor/fetch", {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: origin },
  body: JSON.stringify({ url: "http://expyuzz4wqqyqhjn.onion/" })
});
if (protectedTor.response.status !== 403) {
  throw new Error("TOR_PUBLIC_ACCESS_GATE_FAILED: HTTP " + protectedTor.response.status);
}

const preflight = await fetch(base + "/api/responder", {
  method: "OPTIONS",
  headers: {
    Origin: origin,
    "Access-Control-Request-Method": "POST",
    "Access-Control-Request-Headers": "content-type"
  },
  signal: AbortSignal.timeout(10_000)
});
if (![200, 204].includes(preflight.status) || preflight.headers.get("access-control-allow-origin") !== origin) {
  throw new Error("CORS_PREFLIGHT_FAILED: HTTP " + preflight.status + " origin=" +
    (preflight.headers.get("access-control-allow-origin") || "missing"));
}

const socket = await fetch(base + "/socket.io/?EIO=4&transport=polling&t=production-smoke", {
  headers: { Origin: origin },
  signal: AbortSignal.timeout(10_000)
});
if (!socket.ok || socket.headers.get("access-control-allow-origin") !== origin) {
  throw new Error("SOCKET_CORS_FAILED: HTTP " + socket.status + " origin=" +
    (socket.headers.get("access-control-allow-origin") || "missing"));
}

const dashboard = await fetch(base + "/centinela", {
  headers: { Origin: origin },
  signal: AbortSignal.timeout(10_000)
});
if (!dashboard.ok || !String(dashboard.headers.get("content-type") || "").includes("text/html")) {
  throw new Error("CENTINELA_DASHBOARD_FAILED: HTTP " + dashboard.status);
}

console.log(JSON.stringify({
  health: health.body.status,
  ready: ready.body.ready,
  database: ready.body.checks.database,
  providers: providerHealth.body.providers,
  centinelaProtected: protectedStatus.response.status,
  torFetchProtected: protectedTor.response.status,
  corsPreflight: preflight.status,
  socketCors: socket.status,
  dashboard: dashboard.status
}, null, 2));
