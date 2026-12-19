const MAX_INCIDENTS = 60;
const MAX_PROVIDERS = 12;
const MAX_EVENTS = 120;
const PROVIDER_TIMEOUT_COOLDOWN_MS = 2 * 60_000;
const PROVIDER_RATE_LIMIT_COOLDOWN_MS = 15 * 60_000;

function safeText(value, max = 120) {
  return String(value ?? "").replace(/[\r\n\t]/g, " ").slice(0, max);
}

export class Centinela {
  constructor({ store = null, onAlert = null } = {}) {
    this.store = store;
    this.onAlert = onAlert;
    this.startedAt = new Date().toISOString();
    this.total = 0;
    this.succeeded = 0;
    this.failed = 0;
    this.withSources = 0;
    this.withoutSources = 0;
    this.tor = { verified: 0, unavailable: 0, blocked: 0 };
    this.providers = new Map();
    this.incidents = [];
    this.checks = {};
    this.events = [];
    this.persistence = { status: store ? "connecting" : "not_configured", lastError: null, lastWriteAt: null };
    this.lastRequestAt = null;
    this.lastDurationMs = null;
    this.persistChain = Promise.resolve();
    this.pendingEvents = [];
    this.persistenceDropped = 0;
    this.flushing = false;
  }

  async initialize() {
    if (!this.store) return false;
    try {
      await this.store.initialize();
      await this.hydrateFromStore();
      this.persistence = { status: "ok", lastError: null, lastWriteAt: null, pending: this.pendingEvents.length, dropped: this.persistenceDropped };
      this.emit("info", "database", "persistence_ready", {});
      return true;
    } catch (error) {
      this.persistence = { status: "degraded", lastError: safeText(error?.code || error?.message || "DATABASE_ERROR") };
      this.addIncident("database", "persistence_unavailable", this.persistence.lastError, "critical");
      return false;
    }
  }

  async hydrateFromStore() {
    if (!this.store?.ready) return;
    const history = await this.store.recentEvents(1000);
    this.events = history.slice(0, MAX_EVENTS).map(event => ({
      at: new Date(event.at).toISOString(),
      level: event.level,
      component: event.component,
      type: event.type,
      detail: event.detail || {}
    }));
    const chronological = [...history].reverse();
    for (const event of chronological) {
      const detail = event.detail || {};
      if (event.type === "provider_result" || event.type === "provider_failure") {
        const name = safeText(detail.provider || "Other", 60);
        const current = this.providers.get(name) || {
          requests: 0, successes: 0, failures: 0, results: 0, consecutiveFailures: 0,
          lastStatus: null, lastSeenAt: null, lastErrorCode: null, nextRetryAt: null
        };
        current.requests += 1;
        current.lastSeenAt = event.at;
        if (event.type === "provider_failure") {
          current.failures += 1;
          current.consecutiveFailures += 1;
          current.lastStatus = "error";
          current.lastErrorCode = safeText(detail.errorCode || "PROVIDER_ERROR", 60);
          if (current.consecutiveFailures >= 3) {
            const cooldown = /HTTP (403|429)/.test(current.lastErrorCode) ? PROVIDER_RATE_LIMIT_COOLDOWN_MS : PROVIDER_TIMEOUT_COOLDOWN_MS;
            current.nextRetryAt = Date.now() + cooldown;
          }
        } else {
          current.successes += 1;
          current.results += Math.max(0, Number(detail.resultCount) || 0);
          current.consecutiveFailures = 0;
          current.lastStatus = "ok";
          current.lastErrorCode = null;
          current.nextRetryAt = null;
        }
        this.providers.set(name, current);
      }
    }
    for (const event of history) {
      if (event.type === "health_transition" && !this.checks[event.component]) {
        this.checks[event.component] = {
          status: event.detail?.to || "unknown",
          checkedAt: event.at,
          detail: event.detail || {}
        };
      }
    }
    if (typeof this.store.summary === "function") {
      const summary = await this.store.summary(30);
      this.total = Number(summary.requests) || 0;
      this.succeeded = Number(summary.succeeded) || 0;
      this.failed = Number(summary.failed) || 0;
      this.withSources = Number(summary.with_sources) || 0;
      this.withoutSources = Number(summary.without_sources) || 0;
      this.tor = {
        verified: Number(summary.tor_verified) || 0,
        unavailable: Number(summary.tor_unavailable) || 0,
        blocked: Number(summary.tor_blocked) || 0
      };
      this.lastRequestAt = summary.last_request_at ? new Date(summary.last_request_at).toISOString() : null;
      this.lastDurationMs = summary.last_duration_ms === null ? null : Math.max(0, Number(summary.last_duration_ms) || 0);
    }
    this.incidents = history
      .filter(event => event.detail?.incidentId)
      .slice(0, MAX_INCIDENTS)
      .map(event => {
        const incident = {
          id: event.detail.incidentId,
          at: event.at,
          component: event.component,
          type: event.type,
          detail: safeText(event.detail.message || event.type, 160),
          level: event.level
        };
        const recovery = history.find(item =>
          item.at > event.at &&
          ((item.type === "health_recovered" && item.component === event.component) ||
           (item.type === "provider_recovered" && event.component === "search" && incident.detail.startsWith(String(item.detail?.provider || "") + ": ")))
        );
        if (recovery) incident.resolvedAt = recovery.at;
        return incident;
      });
  }

  emit(level, component, type, detail = {}) {
    const event = {
      at: new Date().toISOString(),
      level: ["info", "warning", "critical"].includes(level) ? level : "info",
      component: safeText(component, 40),
      type: safeText(type, 60),
      detail: detail && typeof detail === "object" ? detail : {}
    };
    this.events.unshift(event);
    this.events = this.events.slice(0, MAX_EVENTS);
    if (this.store) {
      this.pendingEvents.push(event);
      if (this.pendingEvents.length > 1000) {
        this.pendingEvents.shift();
        this.persistenceDropped += 1;
      }
      this.persistChain = this.persistChain.then(() => this.flushPending()).catch(error => {
        this.persistence = { status: "degraded", lastError: safeText(error?.code || error?.message || "DATABASE_WRITE_FAILED"), lastWriteAt: this.persistence.lastWriteAt };
      });
    }
    return event;
  }

  async flushPending() {
    if (!this.store?.ready || !this.pendingEvents.length || this.flushing) return 0;
    this.flushing = true;
    let written = 0;
    try {
      while (this.pendingEvents.length) {
        const event = this.pendingEvents[0];
        await this.store.writeEvent(event);
        this.pendingEvents.shift();
        written += 1;
      }
      this.persistence = { status: "ok", lastError: null, lastWriteAt: new Date().toISOString(), pending: 0, dropped: this.persistenceDropped };
      return written;
    } catch (error) {
      this.persistence = {
        status: "degraded",
        lastError: safeText(error?.code || error?.message || "DATABASE_WRITE_FAILED"),
        lastWriteAt: this.persistence.lastWriteAt,
        pending: this.pendingEvents.length,
        dropped: this.persistenceDropped
      };
      throw error;
    } finally {
      this.flushing = false;
    }
  }

  addIncident(component, type, detail, level = "warning") {
    const incident = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      at: new Date().toISOString(),
      component: safeText(component, 40),
      type: safeText(type, 60),
      detail: safeText(detail, 160),
      level
    };
    this.incidents.unshift(incident);
    this.incidents = this.incidents.slice(0, MAX_INCIDENTS);
    this.emit(level, incident.component, incident.type, { message: incident.detail, incidentId: incident.id });
    if (this.onAlert) Promise.resolve(this.onAlert(incident)).catch(() => {});
    return incident;
  }

  record({ outcome = "ok", durationMs = 0, queryType = "chat", sources = [], torStatus = "not_requested", errorCode = "" } = {}) {
    this.total += 1;
    this.lastRequestAt = new Date().toISOString();
    this.lastDurationMs = Math.max(0, Number(durationMs) || 0);
    if (outcome === "error") {
      this.failed += 1;
      this.emit("warning", "directo33", "request_failed", {
        durationMs: this.lastDurationMs, queryType, errorCode: safeText(errorCode || "ANSWER_ERROR", 60)
      });
      this.addIncident("directo33", "answer_error", errorCode || "ANSWER_ERROR", "critical");
      return;
    }
    this.succeeded += 1;
    const validSources = Array.isArray(sources) ? sources : [];
    if (validSources.length) this.withSources += 1;
    else {
      this.withoutSources += 1;
      if (queryType === "chat") this.addIncident("directo33", "no_sources", "Consulta sustantiva sin fuentes recuperadas", "warning");
    }
    if (Object.hasOwn(this.tor, torStatus)) this.tor[torStatus] += 1;
    if (torStatus === "unavailable") this.addIncident("tor", "tor_unavailable", "No se pudo recuperar el contenido onion", "critical");
    if (torStatus === "blocked") this.addIncident("tor", "tor_blocked", "Acceso onion bloqueado por autorización", "warning");
    this.emit("info", "directo33", "request_completed", {
      durationMs: this.lastDurationMs, queryType, sourceCount: validSources.length, torStatus: safeText(torStatus, 30)
    });
  }

  recordProvider({ provider = "Other", outcome = "ok", resultCount = 0, errorCode = "" } = {}) {
    const name = safeText(provider, 60);
    const current = this.providers.get(name) || {
      requests: 0, successes: 0, failures: 0, results: 0, consecutiveFailures: 0,
      lastStatus: null, lastSeenAt: null, lastErrorCode: null, nextRetryAt: null
    };
    current.requests += 1;
    current.lastSeenAt = new Date().toISOString();
    if (outcome === "error") {
      current.failures += 1;
      current.consecutiveFailures += 1;
      current.lastStatus = "error";
      current.lastErrorCode = safeText(errorCode || "PROVIDER_ERROR", 60);
      if (current.consecutiveFailures >= 3) {
        const cooldown = /HTTP (403|429)/.test(current.lastErrorCode) ? PROVIDER_RATE_LIMIT_COOLDOWN_MS : PROVIDER_TIMEOUT_COOLDOWN_MS;
        current.nextRetryAt = Date.now() + cooldown;
      }
      this.emit("warning", "search", "provider_failure", { provider: name, errorCode: current.lastErrorCode });
      this.addIncident("search", "provider_error", name + ": " + current.lastErrorCode, "warning");
    } else if (outcome === "skipped") {
      current.lastStatus = "cooldown";
      this.emit("info", "search", "provider_cooldown", { provider: name });

    } else {
      current.successes += 1;
      current.results += Math.max(0, Number(resultCount) || 0);
      current.consecutiveFailures = 0;
      current.lastStatus = "ok";
      current.lastErrorCode = null;
      current.nextRetryAt = null;
      let resolvedCount = 0;
      const resolvedAt = new Date().toISOString();
      for (const incident of this.incidents) {
        if (incident.component === "search" && incident.type === "provider_error" &&
            incident.detail.startsWith(name + ": ") && !incident.resolvedAt) {
          incident.resolvedAt = resolvedAt;
          resolvedCount += 1;
        }
      }
      if (resolvedCount) this.emit("info", "search", "provider_recovered", { provider: name, resolvedCount });
      this.emit("info", "search", "provider_result", { provider: name, resultCount: Math.max(0, Number(resultCount) || 0) });
    }
    this.providers.delete(name);
    this.providers.set(name, current);
    while (this.providers.size > MAX_PROVIDERS) this.providers.delete(this.providers.keys().next().value);
  }

  shouldSkipProvider(provider) {
    const current = this.providers.get(String(provider));
    if (!current?.nextRetryAt) return false;
    if (Date.now() >= current.nextRetryAt) { current.nextRetryAt = null; return false; }
    return true;
  }

  recordCheck(component, status, detail = {}) {
    const allowed = ["ok", "degraded", "down", "not_configured", "disabled", "unknown"];
    const nextStatus = allowed.includes(status) ? status : "unknown";
    const previous = this.checks[component]?.status;
    this.checks[component] = { status: nextStatus, checkedAt: new Date().toISOString(), detail };
    if (previous !== nextStatus) {
      const level = nextStatus === "down" ? "critical" : nextStatus === "degraded" ? "warning" : "info";
      this.emit(level, component, "health_transition", { from: previous || "unknown", to: nextStatus, ...detail });
      if (["down", "degraded"].includes(nextStatus)) {
        this.addIncident(component, "health_" + nextStatus, safeText(detail.message || nextStatus, 120), level);
      } else if (nextStatus === "ok" && ["down", "degraded"].includes(previous)) {
        const resolvedAt = new Date().toISOString();
        for (const incident of this.incidents) {
          if (incident.component === component && !incident.resolvedAt) incident.resolvedAt = resolvedAt;
        }
        this.emit("info", component, "health_recovered", { from: previous, to: "ok" });
      }
    }
  }


  async registerDirecto33(entry) {
    if (!this.store?.ready) throw new Error("DIRECTO33_STORE_UNAVAILABLE");
    return this.store.createInteraction(entry);
  }

  async validateDirecto33State(interactionId, status, patch = {}) {
    if (!this.store?.ready) throw new Error("DIRECTO33_STORE_UNAVAILABLE");
    return this.store.updateInteraction(interactionId, status, patch);
  }

  async getDirecto33History(options = {}) {
    if (!this.store?.ready) throw new Error("DIRECTO33_STORE_UNAVAILABLE");
    return this.store.getInteractionHistory(options);
  }

  snapshot() {
    const states = Object.values(this.checks).map(check => check.status);
    const state = states.includes("down") ? "critical"
      : states.includes("degraded") || this.failed > 0 || this.persistence.status === "degraded" ? "degraded"
      : "healthy";
    return {
      state, startedAt: this.startedAt, metricsWindowDays: 30,
      totals: { requests: this.total, succeeded: this.succeeded, failed: this.failed, withSources: this.withSources, withoutSources: this.withoutSources },
      lastRequestAt: this.lastRequestAt, lastDurationMs: this.lastDurationMs,
      providers: [...this.providers.entries()].map(([name, stats]) => ({
        name, ...stats, nextRetryAt: stats.nextRetryAt ? new Date(stats.nextRetryAt).toISOString() : null
      })),
      tor: { ...this.tor }, checks: { ...this.checks },
      persistence: { ...this.persistence, pending: this.pendingEvents.length, dropped: this.persistenceDropped }, incidents: this.incidents.map(item => ({ ...item })),
      recentEvents: this.events.slice(0, 20)
    };
  }

  async recentEvents(limit = 100) {
    if (this.store?.ready) {
      try { return await this.store.recentEvents(limit); } catch {}
    }
    return this.events.slice(0, Math.max(1, Math.min(200, Number(limit) || 100)));
  }

  async prune() {
    if (!this.store?.ready) return 0;
    try { return await this.store.prune(30); } catch { return 0; }
  }
}
