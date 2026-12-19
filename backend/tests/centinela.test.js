import test from "node:test";
import assert from "node:assert/strict";
import { Centinela } from "../centinela.js";

test("Centinela tracks source providers, outcomes and Tor state without storing queries", () => {
  const monitor = new Centinela();
  monitor.record({
    outcome: "ok",
    durationMs: 123,
    queryType: "chat",
    sources: [
      { source: "Bing", title: "A", url: "https://example.org/a" },
      { source: "Google News · Medio", title: "B", url: "https://example.org/b" }
    ],
    torStatus: "verified"
  });
  monitor.recordProvider({ provider: "Bing", outcome: "ok", resultCount: 5 });
  monitor.recordProvider({ provider: "Mojeek", outcome: "error", errorCode: "HTTP 403" });
  const status = monitor.snapshot();
  assert.equal(status.totals.requests, 1);
  assert.equal(status.totals.withSources, 1);
  assert.equal(status.providers.find(item => item.name === "Bing").results, 5);
  assert.equal(status.providers.find(item => item.name === "Mojeek").failures, 1);
  assert.equal(status.incidents.some(item => item.type === "provider_error"), true);
  assert.equal(status.tor.verified, 1);
  assert.equal(JSON.stringify(status).includes("https://example.org"), false);
});

test("Centinela records empty-source and answer-error incidents with bounded history", () => {
  const monitor = new Centinela();
  monitor.record({ outcome: "ok", queryType: "chat", sources: [], researchAttempted: true });
  monitor.record({ outcome: "error", errorCode: "UPSTREAM_TIMEOUT" });
  const status = monitor.snapshot();
  assert.equal(status.totals.withoutSources, 1);
  assert.equal(status.totals.failed, 1);
  assert.equal(status.state, "degraded");
  assert.deepEqual(status.incidents.map(item => item.type), ["answer_error", "no_sources"]);
  const localOnly = new Centinela();
  localOnly.record({ outcome: "ok", queryType: "chat", sources: [], researchAttempted: false });
  assert.equal(localOnly.snapshot().incidents.some(item => item.type === "no_sources"), false);
  assert.equal(localOnly.snapshot().totals.withoutSources, 0);
});

test("Centinela persists operational events without query or identity data", async () => {
  const saved = [];
  const store = {
    ready: true,
    async initialize() { this.ready = true; },
    async writeEvent(event) { saved.push(event); },
    async recentEvents() { return saved; },
    async prune() { return 2; }
  };
  const monitor = new Centinela({ store });
  assert.equal(await monitor.initialize(), true);
  monitor.recordCheck("database", "ok", { engine: "PostgreSQL" });
  monitor.record({ outcome: "ok", queryType: "chat", sources: [{ title: "Evidence", url: "https://example.org" }] });
  await monitor.persistChain;
  assert.ok(saved.some(event => event.type === "health_transition"));
  assert.ok(saved.some(event => event.type === "request_completed"));
  assert.equal(JSON.stringify(saved).includes("username"), false);
  assert.equal(JSON.stringify(saved).includes("https://example.org"), false);
  assert.equal(await monitor.prune(), 2);
});

test("Centinela applies a bounded provider cooldown after repeated failures", () => {
  const monitor = new Centinela();
  for (let index = 0; index < 3; index++) {
    monitor.recordProvider({ provider: "Bing", outcome: "error", errorCode: "HTTP 503" });
  }
  assert.equal(monitor.shouldSkipProvider("Bing"), true);
  monitor.recordProvider({ provider: "Bing", outcome: "ok", resultCount: 2 });
  assert.equal(monitor.shouldSkipProvider("Bing"), false);
  assert.equal(monitor.snapshot().providers[0].consecutiveFailures, 0);
});

test("Centinela reports component transitions and only escalates degraded or down states", () => {
  const monitor = new Centinela();
  monitor.recordCheck("tiktok", "disabled", { liveEnabled: false });
  monitor.recordCheck("database", "down", { message: "DB_TIMEOUT" });
  const snapshot = monitor.snapshot();
  assert.equal(snapshot.state, "critical");
  assert.equal(snapshot.incidents[0].component, "database");
  assert.equal(snapshot.checks.tiktok.status, "disabled");
});

test("Centinela replays buffered events after persistence recovers", async () => {
  const written = [];
  let fail = true;
  const store = {
    ready: true,
    async writeEvent(event) {
      if (fail) throw new Error("DATABASE_TEMPORARY_FAILURE");
      written.push(event);
    },
    async recentEvents() { return written; },
    async prune() { return 0; }
  };
  const monitor = new Centinela({ store });
  monitor.emit("warning", "database", "test_event", { code: "temporary" });
  await monitor.persistChain;
  assert.equal(monitor.pendingEvents.length, 1);
  assert.equal(monitor.snapshot().persistence.status, "degraded");
  fail = false;
  await monitor.flushPending();
  assert.equal(monitor.pendingEvents.length, 0);
  assert.equal(written.length, 1);
});

test("Centinela restores checks, providers, incidents and rolling counters after restart", async () => {
  const history = [
    { id: 8, at: "2026-12-15T00:08:00.000Z", level: "info", component: "tor", type: "health_transition", detail: { from: "down", to: "ok" } },
    { id: 7, at: "2026-12-15T00:08:00.000Z", level: "info", component: "tor", type: "health_recovered", detail: { from: "down", to: "ok" } },
    { id: 6, at: "2026-12-15T00:07:00.000Z", level: "critical", component: "tor", type: "health_down", detail: { incidentId: "tor-incident", message: "TOR_TIMEOUT" } },
    { id: 5, at: "2026-12-15T00:06:00.000Z", level: "critical", component: "tor", type: "health_transition", detail: { from: "ok", to: "down" } },
    { id: 4, at: "2026-12-15T00:05:00.000Z", level: "info", component: "database", type: "health_transition", detail: { from: "unknown", to: "ok" } },
    { id: 4, at: "2026-12-15T00:04:00.000Z", level: "info", component: "directo33", type: "request_completed", detail: { durationMs: 140, queryType: "chat", sourceCount: 2, torStatus: "verified" } },
    { id: 3, at: "2026-12-15T00:03:00.000Z", level: "info", component: "search", type: "provider_result", detail: { provider: "Bing", resultCount: 4 } },
    { id: 2, at: "2026-12-15T00:02:00.000Z", level: "warning", component: "search", type: "provider_error", detail: { incidentId: "incident-1", message: "Mojeek HTTP 403" } },
    { id: 1, at: "2026-12-15T00:01:00.000Z", level: "warning", component: "search", type: "provider_failure", detail: { provider: "Mojeek", errorCode: "HTTP 403" } }
  ];
  const store = {
    ready: true,
    async initialize() {},
    async recentEvents() { return history; },
    async summary() {
      return { requests: "1", succeeded: "1", failed: "0", with_sources: "1", without_sources: "0", tor_verified: "1", tor_unavailable: "0", tor_blocked: "0", last_request_at: "2026-12-15T00:04:00.000Z", last_duration_ms: "140" };
    },
    async writeEvent() {},
    async prune() { return 0; }
  };
  const monitor = new Centinela({ store });
  assert.equal(await monitor.initialize(), true);
  const status = monitor.snapshot();
  assert.equal(status.totals.requests, 1);
  assert.equal(status.tor.verified, 1);
  assert.equal(status.checks.database.status, "ok");
  assert.equal(status.checks.tor.status, "ok");
  assert.equal(status.incidents.find(incident => incident.id === "tor-incident").resolvedAt, "2026-12-15T00:08:00.000Z");
  assert.equal(status.providers.find(provider => provider.name === "Bing").results, 4);
  assert.equal(status.providers.find(provider => provider.name === "Mojeek").failures, 1);
  assert.equal(status.incidents.find(incident => incident.id === "incident-1").detail, "Mojeek HTTP 403");
  assert.equal(status.metricsWindowDays, 30);
});

test("Centinela applies longer cooldowns to provider rate limits than network timeouts", () => {
  const monitor = new Centinela();
  for (let index = 0; index < 3; index++) {
    monitor.recordProvider({ provider: "Wikipedia ES", outcome: "error", errorCode: "HTTP 429" });
    monitor.recordProvider({ provider: "DuckDuckGo", outcome: "error", errorCode: "TIMEOUT" });
  }
  const providers = monitor.snapshot().providers;
  const rateLimitDelay = Date.parse(providers.find(provider => provider.name === "Wikipedia ES").nextRetryAt) - Date.now();
  const timeoutDelay = Date.parse(providers.find(provider => provider.name === "DuckDuckGo").nextRetryAt) - Date.now();
  assert.ok(rateLimitDelay > 14 * 60_000);
  assert.ok(timeoutDelay > 60_000 && timeoutDelay <= 2 * 60_000);
});

test("Centinela resolves incidents when a monitored component recovers", () => {
  const monitor = new Centinela();
  monitor.recordCheck("tor", "down", { message: "TOR_UNAVAILABLE" });
  assert.equal(monitor.snapshot().incidents[0].resolvedAt, undefined);
  monitor.recordCheck("tor", "ok", { isTor: true });
  assert.ok(monitor.snapshot().incidents[0].resolvedAt);
  assert.equal(monitor.snapshot().checks.tor.status, "ok");
  assert.equal(monitor.snapshot().state, "healthy");
});

test("Centinela resolves a provider incident after that provider succeeds again", () => {
  const monitor = new Centinela();
  monitor.recordProvider({ provider: "Bing", outcome: "error", errorCode: "HTTP 503" });
  assert.equal(monitor.snapshot().incidents[0].resolvedAt, undefined);
  monitor.recordProvider({ provider: "Bing", outcome: "ok", resultCount: 3 });
  assert.ok(monitor.snapshot().incidents[0].resolvedAt);
});
