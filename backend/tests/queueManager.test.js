import test from "node:test";
import assert from "node:assert/strict";
import { QueueManager } from "../queueManager.js";

function fakeIo() {
  const events = [];
  return {
    events,
    emit(name, payload) { events.push({ name, payload }); },
    to(id) { return { emit(name, payload) { events.push({ name, payload, to: id }); } }; }
  };
}

test("QueueManager records an unplayed delivery when no audio client is connected", async () => {
  const io = fakeIo();
  const queue = new QueueManager(io, { audioTimeoutMs: 5 });
  queue.enqueue({ type: "chat", text: "test", respond: async () => ({ text: "respuesta", sources: [] }) });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(queue.snapshot().completed, 0);
  assert.equal(queue.snapshot().failed, 1);
  assert.equal(queue.snapshot().lastErrorCode, "AUDIO_CLIENT_UNAVAILABLE");
  assert.equal(queue.snapshot().busy, false);
});

test("QueueManager marks audio acknowledgement timeout as a failed delivery and releases the queue", async () => {
  const io = fakeIo();
  const queue = new QueueManager(io, { audioTimeoutMs: 5 });
  queue.setAudioClient("audio-1");
  queue.enqueue({ type: "chat", text: "test", respond: async () => "respuesta" });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(queue.snapshot().failed, 1);
  assert.equal(queue.snapshot().lastErrorCode, "AUDIO_ACK_TIMEOUT");
  assert.equal(queue.snapshot().busy, false);
});

test("QueueManager tracks rejected and displaced lower-priority events at capacity", () => {
  const io = fakeIo();
  const queue = new QueueManager(io, { maxSize: 1 });
  queue.busy = true;
  const respond = async () => "ok";
  assert.equal(queue.enqueue({ type: "chat", respond }), true);
  assert.equal(queue.enqueue({ type: "follow", respond }), false);
  assert.equal(queue.enqueue({ type: "gift", respond }), true);
  assert.equal(queue.snapshot().rejected, 1);
  assert.equal(queue.snapshot().dropped, 1);
  assert.equal(io.events.some(event => event.name === "queue_rejected"), true);
  assert.equal(io.events.some(event => event.name === "queue_dropped"), true);
});
