import test from "node:test";
import assert from "node:assert/strict";
import { SentinelSupervisor } from "./sentinel.js";

test("separa comentarios reales de simulaciones y registra el flujo", () => {
  let now = 1000;
  const sentinel = new SentinelSupervisor({ clock: () => now });
  sentinel.recordChat("tiktok_live");
  sentinel.recordChat("simulation_http");
  sentinel.recordQueueResult(true);
  sentinel.recordQueueResult(false);
  sentinel.recordResponse();
  sentinel.recordAudioAcknowledgement();
  const state = sentinel.snapshot({
    tiktokState: "connected",
    publicLiveEnabled: true,
    audioClientConnected: true,
    audioReady: true,
    audioOutputVerified: false,
    groq: { configured: true, verified: true, status: "verified" },
    queue: { pending: 0, generating: false }
  });
  assert.equal(state.counters.realChatReceived, 1);
  assert.equal(state.counters.simulatedChatReceived, 1);
  assert.equal(state.counters.chatAccepted, 1);
  assert.equal(state.counters.chatRejected, 1);
  assert.equal(state.counters.responsesGenerated, 1);
  assert.equal(state.counters.audioAcknowledgements, 1);
  assert.equal(state.issues.some(issue => issue.code === "stream_audio_unverified"), true);
});

test("detecta heartbeat obsoleto y audio no preparado", () => {
  let now = 1000;
  const sentinel = new SentinelSupervisor({ clock: () => now });
  sentinel.heartbeat({ visibility: "visible", localMode: false });
  now += 46000;
  const state = sentinel.snapshot({
    tiktokState: "connected",
    publicLiveEnabled: true,
    audioClientConnected: true,
    audioReady: false,
    groq: { configured: true, verified: true },
    queue: {}
  });
  assert.equal(state.issues.some(issue => issue.code === "frontend_heartbeat_stale"), true);
  assert.equal(state.issues.some(issue => issue.code === "audio_not_ready"), true);
  assert.equal(state.severity, "warning");
});

test("no trata el bloqueo de LIVE como un fallo ni afirma salida de audio", () => {
  const sentinel = new SentinelSupervisor({ clock: () => 5000 });
  const state = sentinel.snapshot({
    tiktokState: "disabled",
    publicLiveEnabled: false,
    audioOutputVerified: false,
    groq: { configured: false },
    queue: {}
  });
  assert.equal(state.issues.some(issue => issue.code === "public_live_gate_closed"), true);
  assert.equal(state.issues.some(issue => issue.code === "tiktok_not_connected"), false);
  assert.equal(state.runtime.audioOutputVerified, false);
});


test("recovery records attempts and blocks excess retries with a circuit breaker", async () => {
  let now = 1000;
  const recorded = [];
  const repository = { persistent: true, async recordIncident(value) { recorded.push(value); return value; } };
  const sentinel = new SentinelSupervisor({
    clock: () => now, repository, maxRecoveryAttempts: 2,
    recoveryWindowMs: 60000, recoveryCooldownMs: 0, circuitOpenMs: 30000
  });
  const first = await sentinel.beginRecovery({ component: "tiktok", incidentType: "disconnect", recoveryAction: "reconnect" });
  assert.equal(first.allowed, true);
  await sentinel.finishRecovery({ attemptId: first.attemptId, component: "tiktok", success: false, result: "failed" });
  now += 1;
  const second = await sentinel.beginRecovery({ component: "tiktok", incidentType: "disconnect", recoveryAction: "reconnect" });
  assert.equal(second.allowed, true);
  await sentinel.finishRecovery({ attemptId: second.attemptId, component: "tiktok", success: false, result: "failed" });
  now += 1;
  const third = await sentinel.beginRecovery({ component: "tiktok", incidentType: "disconnect", recoveryAction: "reconnect" });
  assert.equal(third.allowed, false);
  assert.equal(third.reason, "retry_limit_exceeded");
  assert.equal(sentinel.snapshot().recovery.circuitOpenUntil, now + 30000);
  assert.ok(recorded.length >= 5);
});

test("recovery refuses concurrent attempts and clears breaker after success", async () => {
  let now = 5000;
  const sentinel = new SentinelSupervisor({ clock: () => now, maxRecoveryAttempts: 3, recoveryCooldownMs: 0 });
  const first = await sentinel.beginRecovery({ component: "tiktok" });
  const concurrent = await sentinel.beginRecovery({ component: "tiktok" });
  assert.equal(first.allowed, true);
  assert.equal(concurrent.reason, "recovery_already_running");
  await sentinel.finishRecovery({ attemptId: first.attemptId, success: true });
  const next = await sentinel.beginRecovery({ component: "tiktok" });
  assert.equal(next.allowed, true);
});
