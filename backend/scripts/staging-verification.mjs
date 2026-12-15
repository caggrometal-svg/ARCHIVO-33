const baseUrl = String(process.env.SMOKE_BASE_URL || "https://archivo-33-staging.onrender.com").replace(/\/$/, "");
const token = String(process.env.CONTROL_TOKEN || "");
const timeoutMs = Math.max(1000, Math.min(Number(process.env.SMOKE_TIMEOUT_MS || 12000), 30000));
const selectedHeaders = ["content-type", "cache-control", "x-content-type-options", "referrer-policy", "ratelimit-limit", "ratelimit-remaining", "retry-after", "server"];

function safeBody(path, body) {
  if (!body || typeof body !== "object") return {};
  if (path === "/ready") return {
    status: body.status,
    ready: body.ready,
    mode: body.mode,
    security: body.security,
    publicLiveEnabled: body.publicLiveEnabled,
    incidentPersistence: body.incidentPersistence
  };
  if (path === "/api/sentinel/status") return {
    supervisor: body.supervisor,
    status: body.status,
    severity: body.severity,
    persistent: body.persistent,
    persistence: body.persistence,
    recovery: body.recovery
  };
  if (path === "/api/sentinel/incidents") return {
    persistent: body.persistent,
    mode: body.mode,
    incidentCount: Array.isArray(body.incidents) ? body.incidents.length : null
  };
  return { status: body.status };
}

async function request(path, authenticated = false) {
  const headers = { Accept: "application/json" };
  if (authenticated && token) headers.Authorization = "Bearer " + token;
  const started = performance.now();
  const response = await fetch(baseUrl + path, {
    method: "GET",
    headers,
    signal: AbortSignal.timeout(timeoutMs),
    redirect: "manual"
  });
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  const elapsedMs = Math.round((performance.now() - started) * 10) / 10;
  const responseHeaders = {};
  for (const name of selectedHeaders) {
    const value = response.headers.get(name);
    if (value !== null) responseHeaders[name] = value;
  }
  const report = {
    path,
    auth: authenticated ? "bearer_token" : "none",
    httpStatus: response.status,
    elapsedMs,
    headers: responseHeaders,
    body: safeBody(path, body)
  };
  console.log(JSON.stringify(report));
  return { status: response.status, body };
}

let failed = false;
try {
  const health = await request("/health");
  if (health.status !== 200) failed = true;

  const ready = await request("/ready");
  if (![200, 503].includes(ready.status)) failed = true;

  for (const path of ["/api/sentinel/status", "/api/sentinel/incidents", "/api/search/status"]) {
    const anonymous = await request(path, false);
    if (anonymous.status !== 401) failed = true;

    if (token) {
      if (Buffer.byteLength(token, "utf8") < 32) {
        console.error("CONTROL_TOKEN is present but shorter than 32 bytes; value was not displayed.");
        failed = true;
        continue;
      }
      const authorized = await request(path, true);
      if (authorized.status !== 200) failed = true;
    } else {
      console.log(JSON.stringify({ path, authenticatedCheck: "SKIPPED", reason: "CONTROL_TOKEN not provided; no secret requested or printed." }));
    }
  }
} catch (error) {
  console.error(JSON.stringify({
    status: "transport_error",
    name: String(error?.name || "Error"),
    code: String(error?.cause?.code || error?.code || ""),
    message: String(error?.message || "Request failed").slice(0, 180),
    hint: "Check DNS, proxy, TLS and outbound network from the runner."
  }));
  failed = true;
}

if (failed) process.exitCode = 1;
