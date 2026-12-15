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
  monitor.record({ outcome: "ok", queryType: "chat", sources: [] });
  monitor.record({ outcome: "error", errorCode: "UPSTREAM_TIMEOUT" });
  const status = monitor.snapshot();
  assert.equal(status.totals.withoutSources, 1);
  assert.equal(status.totals.failed, 1);
  assert.equal(status.state, "degraded");
  assert.deepEqual(status.incidents.map(item => item.type), ["answer_error", "no_sources"]);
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
