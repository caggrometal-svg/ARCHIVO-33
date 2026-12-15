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
