const MAX_INCIDENTS = 30;
const MAX_PROVIDERS = 12;

export class Centinela {
  constructor() {
    this.startedAt = new Date().toISOString();
    this.total = 0;
    this.succeeded = 0;
    this.failed = 0;
    this.withSources = 0;
    this.withoutSources = 0;
    this.tor = { verified: 0, unavailable: 0, blocked: 0 };
    this.providers = new Map();
    this.incidents = [];
    this.lastRequestAt = null;
    this.lastDurationMs = null;
  }

  record({ outcome = "ok", durationMs = 0, queryType = "chat", sources = [], torStatus = "not_requested", errorCode = "" } = {}) {
    this.total += 1;
    this.lastRequestAt = new Date().toISOString();
    this.lastDurationMs = Math.max(0, Number(durationMs) || 0);
    if (outcome === "error") {
      this.failed += 1;
      this.addIncident("answer_error", errorCode || "ANSWER_ERROR");
      return;
    }

    this.succeeded += 1;
    const validSources = Array.isArray(sources) ? sources : [];
    if (validSources.length) this.withSources += 1;
    else {
      this.withoutSources += 1;
      if (queryType === "chat") this.addIncident("no_sources", "La consulta terminó sin fuentes públicas.");
    }

    if (Object.hasOwn(this.tor, torStatus)) this.tor[torStatus] += 1;
    if (torStatus === "unavailable") this.addIncident("tor_unavailable", "No se pudo recuperar el contenido onion.");
    if (torStatus === "blocked") this.addIncident("tor_blocked", "Acceso onion bloqueado por autorización.");
  }

  recordProvider({ provider = "Other", outcome = "ok", resultCount = 0, errorCode = "" } = {}) {
    const name = String(provider).slice(0, 60);
    const current = this.providers.get(name) || {
      requests: 0, successes: 0, failures: 0, results: 0, lastStatus: null, lastSeenAt: null, lastErrorCode: null
    };
    current.requests += 1;
    current.lastStatus = outcome === "error" ? "error" : "ok";
    current.lastSeenAt = new Date().toISOString();
    if (outcome === "error") {
      current.failures += 1;
      current.lastErrorCode = String(errorCode || "PROVIDER_ERROR").slice(0, 60);
      this.addIncident("provider_error", name + ": " + current.lastErrorCode);
    } else {
      current.successes += 1;
      current.results += Math.max(0, Number(resultCount) || 0);
      current.lastErrorCode = null;
    }
    this.providers.delete(name);
    this.providers.set(name, current);
    while (this.providers.size > MAX_PROVIDERS) this.providers.delete(this.providers.keys().next().value);
  }

  addIncident(type, detail) {
    this.incidents.unshift({ type, detail: String(detail).slice(0, 100), at: new Date().toISOString() });
    this.incidents = this.incidents.slice(0, MAX_INCIDENTS);
  }

  snapshot() {
    return {
      state: this.failed ? "degraded" : [...this.providers.values()].some(provider => provider.lastStatus === "error") ? "partial" : "observing",
      startedAt: this.startedAt,
      totals: {
        requests: this.total,
        succeeded: this.succeeded,
        failed: this.failed,
        withSources: this.withSources,
        withoutSources: this.withoutSources
      },
      lastRequestAt: this.lastRequestAt,
      lastDurationMs: this.lastDurationMs,
      providers: [...this.providers.entries()].map(([name, stats]) => ({ name, ...stats })),
      tor: { ...this.tor },
      incidents: this.incidents.map(item => ({ ...item }))
    };
  }
}
