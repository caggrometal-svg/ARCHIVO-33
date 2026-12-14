import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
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

test("el JavaScript embebido del panel CENTINELA compila", () => {
  const html = readFileSync(new URL("../frontend/centinela.html", import.meta.url), "utf8");
  const match = html.match(/<script>([\\s\\S]*?)<\\/script>/);
  assert.ok(match, "se esperaba un bloque script en centinela.html");
  assert.doesNotThrow(() => new Script(match[1]));
});
