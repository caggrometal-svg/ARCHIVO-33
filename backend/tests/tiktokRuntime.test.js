import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeTikTokUsername,
  normalizeTikTokEvent,
  enqueueTikTokEvent,
  safeTikTokErrorDetails,
  nextTikTokReconnectDelay,
  shouldProcessTikTokEvent,
  shouldRespondToChat
} from "../tiktokRuntime.js";
import { evaluateReadiness } from "../readiness.js";

test("TikTok username trims whitespace and optional @ while rejecting invalid values", () => {
  assert.equal(normalizeTikTokUsername("  @archivo33  "), "archivo33");
  assert.equal(normalizeTikTokUsername(""), "");
  assert.equal(normalizeTikTokUsername("   "), "");
  assert.equal(normalizeTikTokUsername("https://tiktok.com/@archivo33"), null);
  assert.equal(normalizeTikTokUsername("a"), null);
  assert.equal(normalizeTikTokUsername("invalid name"), null);
});

test("LIVE gate blocks TikTok events until explicitly enabled but preserves private simulations", () => {
  assert.equal(shouldProcessTikTokEvent("tiktok_live", false), false);
  assert.equal(shouldProcessTikTokEvent("tiktok_live", true), true);
  assert.equal(shouldProcessTikTokEvent("simulation_socket", false), true);
});

test("chat classifier prioritizes direct questions and mentions over reactions", () => {
  assert.equal(shouldRespondToChat("¿Qué sabemos realmente de Roswell?"), true);
  assert.equal(shouldRespondToChat("Archivo 33, ¿qué opinas de esto?"), true);
  assert.equal(shouldRespondToChat("¿Existe evidencia documental?"), true);
  assert.equal(shouldRespondToChat("La cámara se ve bien"), false);
  assert.equal(shouldRespondToChat("jajajaja"), false);
  assert.equal(shouldRespondToChat("hola"), false);
});

test("TikTok chat, gift and follow payloads normalize to a stable event shape", () => {
  assert.deepEqual(normalizeTikTokEvent("chat", { comment: "Hola", user: { nickname: "Camilo" } }), {
    type: "chat", text: "Hola", username: "Camilo"
  });
  assert.deepEqual(normalizeTikTokEvent("gift", { giftDetails: { giftName: "Rosa" }, user: { uniqueId: "viewer" } }), {
    type: "gift", text: "Rosa", username: "viewer"
  });
  assert.deepEqual(normalizeTikTokEvent("follow", { user: { nickname: "Nuevo" } }), {
    type: "follow", text: "Nuevo seguidor", username: "Nuevo"
  });
  assert.equal(normalizeTikTokEvent("unknown", {}), null);
});

test("chat gift and follow events all enter the processing queue with normalized payloads", async () => {
  const queued = [];
  const queue = { enqueue(item) { queued.push(item); return true; } };
  const io = { events: [], emit(name, payload) { this.events.push({ name, payload }); } };
  const respond = async event => event.type + ":" + event.text;
  assert.equal(enqueueTikTokEvent({ type: "chat", data: { comment: "Consulta real", user: { nickname: "viewer" } }, queue, io, respond }), true);
  assert.equal(enqueueTikTokEvent({ type: "gift", data: { giftName: "Rosa" }, queue, io, respond }), true);
  assert.equal(enqueueTikTokEvent({ type: "follow", data: { nickname: "nuevo" }, queue, io, respond }), true);
  assert.deepEqual(queued.map(item => item.type), ["chat", "gift", "follow"]);
  assert.equal(await queued[0].respond(), "chat:Consulta real");
  assert.equal(await queued[1].respond(), "gift:Rosa");
  assert.equal(await queued[2].respond(), "follow:Nuevo seguidor");
});

test("chat spam rejection does not enqueue and emits a filtered event", () => {
  const queued = [];
  const queue = { enqueue(item) { queued.push(item); return true; } };
  const io = { events: [], emit(name, payload) { this.events.push({ name, payload }); } };
  const accepted = enqueueTikTokEvent({
    type: "chat",
    data: { comment: "spam", nickname: "bot" },
    queue,
    io,
    respond: async () => "ignored",
    rejectChat: () => "mensaje repetido"
  });
  assert.equal(accepted, false);
  assert.equal(queued.length, 0);
  assert.deepEqual(io.events[0], { name: "filtered_event", payload: { type: "chat", reason: "mensaje repetido" } });
});

test("TikTok connector error wrapper retains underlying error and redacts secrets", () => {
  const secret = "secret-token-value";
  const details = safeTikTokErrorDetails({
    info: "connect",
    exception: Object.assign(new Error("request failed with Bearer " + secret), {
      code: "ECONNRESET",
      statusCode: 502,
      cause: new Error("upstream " + secret)
    })
  }, [secret]);
  assert.equal(details.name, "Error");
  assert.equal(details.code, "ECONNRESET");
  assert.equal(details.statusCode, 502);
  assert.match(details.message, /REDACTED/);
  assert.match(details.cause, /REDACTED/);
  assert.equal(JSON.stringify(details).includes(secret), false);
});

test("TikTok WebSocket close details retain code and reason", () => {
  const details = safeTikTokErrorDetails({ code: 1006, reason: "connection reset" });
  assert.equal(details.websocketCode, "1006");
  assert.equal(details.websocketReason, "connection reset");
});

test("TikTok reconnect backoff is 15, 30, 60, 120, 240, then capped at 300 seconds", () => {
  const sequence = [];
  let delay = 15000;
  for (let i = 0; i < 7; i++) {
    sequence.push(delay);
    delay = nextTikTokReconnectDelay(delay);
  }
  assert.deepEqual(sequence, [15000, 30000, 60000, 120000, 240000, 300000, 300000]);
});

test("readiness is 503 until every live dependency and browser TTS gate is true", () => {
  const checks = {
    securityConfigured: true,
    publicLiveEnabled: true,
    tiktok: { status: "connected", connected: true },
    groq: { verified: true },
    audioClientConnected: true,
    audioBrowserTtsUnlocked: true,
    audioStreamOutputVerified: true
  };
  assert.equal(evaluateReadiness(checks).httpStatus, 200);
  assert.equal(evaluateReadiness({ ...checks, groq: { verified: false } }).httpStatus, 503);
  assert.equal(evaluateReadiness({ ...checks, tiktok: { status: "simulation", connected: false } }).httpStatus, 503);
  assert.equal(evaluateReadiness({ ...checks, audioStreamOutputVerified: false }).httpStatus, 503);
  assert.equal(evaluateReadiness({ ...checks, audioBrowserTtsUnlocked: false }).httpStatus, 503);
  assert.equal(evaluateReadiness({ ...checks, securityConfigured: false }).httpStatus, 503);
  assert.equal(evaluateReadiness({ ...checks, publicLiveEnabled: false }).httpStatus, 503);
});
