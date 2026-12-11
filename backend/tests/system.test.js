import test from "node:test";
import assert from "node:assert/strict";
import { QueueManager } from "../queueManager.js";
import { sanitizeSpeech, AIEngine } from "../aiEngine.js";

function createIO() {
  const events = [];
  return {
    events,
    emit(name, payload) { events.push({ name, payload }); },
    to(socketId) {
      return { emit(name, payload) { events.push({ name, payload, socketId }); } };
    }
  };
}

async function waitFor(predicate, timeoutMs = 1500) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for event");
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test("queue emits pending events in gift, chat, follow priority", async () => {
  const io = createIO();
  const queue = new QueueManager(io);
  const respond = type => async () => type;
  queue.enqueue({ type: "follow", text: "", respond: respond("follow") });
  queue.enqueue({ type: "chat", text: "pregunta", respond: respond("chat") });
  queue.enqueue({ type: "gift", text: "regalo", respond: respond("gift") });
  await waitFor(() => io.events.filter(event => event.name === "incoming_event").length === 3);
  assert.deepEqual(
    io.events.filter(event => event.name === "incoming_event").map(event => event.payload.type),
    ["follow", "gift", "chat"]
  );
});

test("audio acknowledgement is accepted only from the assigned browser", async () => {
  const io = createIO();
  const queue = new QueueManager(io, { audioTimeoutMs: 500 });
  queue.setAudioClient("android-browser");
  queue.enqueue({ type: "gift", text: "regalo", respond: async () => "respuesta" });
  await waitFor(() => io.events.some(event => event.name === "play_response"));
  assert.equal(queue.acknowledgeAudio("other-browser"), false);
  assert.equal(queue.acknowledgeAudio("android-browser"), true);
  await waitFor(() => queue.busy === false);
});

test("speech sanitizer removes emoji and markup and bounds length", () => {
  const result = sanitizeSpeech("**Hola** 😀 https://example.com " + "x".repeat(300));
  assert.equal(result.includes("😀"), false);
  assert.equal(result.includes("**"), false);
  assert.equal(result.length <= 220, true);
});

test("gift and follow answers use local cases without Groq", async () => {
  const previousKey = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  try {
    const engine = new AIEngine();
    const gift = await engine.answer({ type: "gift", text: "regalo" });
    const follow = await engine.answer({ type: "follow", text: "nuevo seguidor" });
    assert.match(gift, /Expediente/);
    assert.match(follow, /Expediente/);
    assert.notEqual(gift, follow);
  } finally {
    if (previousKey !== undefined) process.env.GROQ_API_KEY = previousKey;
  }
});
