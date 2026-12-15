const MAX_TARGETS = 8;

export function parseCentinelaTargets(raw = process.env.CENTINELA_TARGETS) {
  if (!String(raw || "").trim()) return { targets: [], error: null };
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return { targets: [], error: "CENTINELA_TARGETS_INVALID_JSON" }; }
  if (!Array.isArray(parsed) || parsed.length > MAX_TARGETS) {
    return { targets: [], error: "CENTINELA_TARGETS_INVALID_LIST" };
  }
  const targets = [];
  const names = new Set();
  for (const item of parsed) {
    const name = String(item?.name || "").trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,32}$/.test(name) || names.has(name)) {
      return { targets: [], error: "CENTINELA_TARGET_NAME_INVALID" };
    }
    let url;
    try { url = new URL(String(item?.url || "")); } catch { return { targets: [], error: "CENTINELA_TARGET_URL_INVALID" }; }
    if (url.protocol !== "https:" || !url.hostname.endsWith(".onrender.com") ||
        url.username || url.password || url.search || url.hash || !url.pathname.endsWith("/health")) {
      return { targets: [], error: "CENTINELA_TARGET_URL_NOT_ALLOWED" };
    }
    names.add(name);
    targets.push({ name, url: url.toString() });
  }
  return { targets, error: null };
}

export async function probeCentinelaTarget(target, { fetchImpl = fetch, timeoutMs = 12_000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetchImpl(target.url, {
      method: "GET",
      headers: { accept: "application/json", "user-agent": "Centinela33/1.0" },
      signal: controller.signal
    });
    let payload = null;
    try { payload = await response.json(); } catch {}
    const healthy = response.ok && payload?.status === "ok";
    return {
      status: healthy ? "ok" : "degraded",
      httpStatus: response.status,
      latencyMs: Date.now() - startedAt,
      message: healthy ? null : String(payload?.code || "TARGET_HEALTH_NOT_OK").slice(0, 80)
    };
  } catch (error) {
    return {
      status: "degraded",
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
      message: String(error?.name === "AbortError" ? "TARGET_TIMEOUT" : error?.code || error?.name || "TARGET_UNREACHABLE").slice(0, 80)
    };
  } finally {
    clearTimeout(timer);
  }
}
