import test from "node:test";
import assert from "node:assert/strict";
import { QueueManager } from "../queueManager.js";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function createIO() {
  const events = [];
  return {
    events,
    emit(name, payload) { events.push({ name, payload }); },
    to(socketId) {
      return {
        emit(name, payload) { events.push({ name, payload, socketId }); }
      };
    }
  };
}

test("chat questions outrank reactions and non-conversational events", () => {
  const queue = new QueueManager(createIO());
  assert.ok(queue.priority({ type: "chat", text: "¿Qué evidencia existe sobre este caso?" }) > queue.priority({ type: "chat", text: "hola" }));
  assert.ok(queue.priority({ type: "chat", text: "hola" }) < queue.priority({ type: "follow", text: "Nuevo seguidor" }));
  assert.ok(queue.priority({ type: "chat", text: "¿Qué evidencia existe sobre este caso?" }) > queue.priority({ type: "follow", text: "Nuevo seguidor" }));
  assert.ok(queue.priority({ type: "chat", text: "¿Qué evidencia existe sobre este caso?" }) > queue.priority({ type: "gift", text: "Rosa" }));
});

test("nearby chat messages are batched into one response request", async () => {
  const io = createIO();
  const queue = new QueueManager(io, { batchWindowMs: 15 });
  let request;
  queue.enqueue({ type: "chat", text: "¿Qué pruebas hay?", username: "Ana", respond: async value => { request = value; return "Respuesta conjunta."; } });
  queue.enqueue({ type: "chat", text: "¿Y qué dice el expediente?", username: "Luis", respond: async () => "No debe usarse el segundo callback." });
  await sleep(60);
  assert.equal(request.batchSize, 2);
  assert.match(request.text, /Ana/);
  assert.match(request.text, /Luis/);
  assert.equal(io.events.filter(event => event.name === "incoming_event").length, 1);
});

test("LLM generation continues while the previous TTS response is playing", async () => {
  const io = createIO();
  const queue = new QueueManager(io, { batchWindowMs: 10, audioTimeoutMs: 1000, speechTurnCooldownMs: 0 });
  queue.setAudioClient("audio-1");
  queue.setAudioReady("audio-1", true);

  queue.enqueue({ type: "chat", text: "Primera pregunta sustancial", username: "Ana", respond: async () => "Primera respuesta." });
  await sleep(35);
  assert.equal(io.events.filter(event => event.name === "play_response").length, 1);

  queue.enqueue({ type: "chat", text: "Segunda pregunta sustancial", username: "Luis", respond: async () => "Segunda respuesta." });
  await sleep(35);
  assert.equal(io.events.filter(event => event.name === "incoming_event").length, 2);
  assert.equal(io.events.filter(event => event.name === "play_response").length, 1);

  assert.equal(queue.acknowledgeAudio("audio-1"), true);
  await sleep(10);
  assert.equal(io.events.filter(event => event.name === "play_response").length, 2);
});

test("expired chat is discarded instead of being spoken late", async () => {
  const io = createIO();
  const queue = new QueueManager(io, { batchWindowMs: 30, maxAgeMs: 5 });
  queue.enqueue({ type: "chat", text: "Pregunta que ya perdió contexto", username: "Ana", respond: async () => "No debe hablarse." });
  await sleep(60);
  assert.equal(io.events.filter(event => event.name === "incoming_event").length, 0);
  assert.ok(io.events.some(event => event.name === "queue_discarded"));
});

test("repeat messages from the same viewer are demoted during the cooldown", () => {
  const io = createIO();
  const queue = new QueueManager(io, { batchWindowMs: 500, userCooldownMs: 10000 });
  queue.enqueue({ type: "chat", text: "¿Qué evidencia existe sobre este expediente?", username: "Ana", respond: async () => "Primera." });
  queue.enqueue({ type: "chat", text: "¿Qué evidencia existe sobre este expediente?", username: "Ana", respond: async () => "Segunda." });
  const first = queue.items.find(item => !item.repeatedUser);
  const repeated = queue.items.find(item => item.repeatedUser);
  assert.ok(first);
  assert.ok(repeated);
  assert.ok(repeated.priority < first.priority);
});

test("audio turn cooldown prevents immediate back-to-back speech", async () => {
  const io = createIO();
  const queue = new QueueManager(io, { batchWindowMs: 5, audioTimeoutMs: 1000, speechTurnCooldownMs: 40 });
  queue.setAudioClient("audio-2");
  queue.setAudioReady("audio-2", true);
  queue.enqueue({ type: "chat", text: "Primera pregunta sustancial", username: "Ana", respond: async () => "Primera respuesta." });
  await sleep(25);
  assert.equal(io.events.filter(event => event.name === "play_response").length, 1);
  queue.enqueue({ type: "chat", text: "Segunda pregunta sustancial", username: "Luis", respond: async () => "Segunda respuesta." });
  await sleep(25);
  assert.equal(io.events.filter(event => event.name === "play_response").length, 1);
  queue.acknowledgeAudio("audio-2");
  await sleep(10);
  assert.equal(io.events.filter(event => event.name === "play_response").length, 1);
  await sleep(45);
  assert.equal(io.events.filter(event => event.name === "play_response").length, 2);
});
