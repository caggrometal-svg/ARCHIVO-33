import test from "node:test";
import assert from "node:assert/strict";
import { QueueManager } from "../queueManager.js";

function makeIo(onEmit = () => {}) {
  return {
    emit: (event, payload) => onEmit(event, payload, null),
    to: socketId => ({ emit: (event, payload) => onEmit(event, payload, socketId) })
  };
}

test("audio acknowledgement requires the exact socket and interactionId", async () => {
  const queue = new QueueManager(makeIo());
  const pending = queue.waitForAudio("socket-A", "interaction-A");
  assert.equal(queue.acknowledgeAudio("socket-B", "interaction-A"), false);
  assert.equal(queue.acknowledgeAudio("socket-A", "interaction-B"), false);
  assert.equal(queue.acknowledgeAudio("socket-A", ""), false);
  assert.equal(queue.acknowledgeAudio("socket-A", "interaction-A"), true);
  assert.deepEqual(await pending, { acknowledged: true, reason: "onended" });
});

test("audio waiter resolves not_played when its socket disconnects", async () => {
  const queue = new QueueManager(makeIo());
  queue.setAudioClient("socket-A");
  const pending = queue.waitForAudio("socket-A", "interaction-A");
  queue.clearAudioClient("socket-A");
  assert.deepEqual(await pending, { acknowledged: false, reason: "audio_socket_disconnected" });
});

test("audio waiter resolves not_played on timeout", async () => {
  const queue = new QueueManager(makeIo(), { audioTimeoutMs: 8 });
  const result = await queue.waitForAudio("socket-A", "interaction-A");
  assert.deepEqual(result, { acknowledged: false, reason: "audio_timeout" });
});

test("PostgreSQL tracking failure does not stop live audio delivery", async () => {
  let queue;
  let delivered = 0;
  const io = makeIo((event, payload, socketId) => {
    if (event === "play_response") {
      delivered += 1;
      queue.acknowledgeAudio(socketId, payload.interactionId);
    }
  });
  queue = new QueueManager(io, {
    centinela: {
      registerDirecto33: async () => { throw new Error("DATABASE_TEMPORARILY_UNAVAILABLE"); },
      validateDirecto33State: async () => { throw new Error("DATABASE_TEMPORARILY_UNAVAILABLE"); }
    }
  });
  queue.setAudioClient("audio-socket");
  assert.equal(queue.enqueue({ type: "chat", text: "Pregunta", username: "QA", respond: async () => ({ text: "Respuesta" }) }), true);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(delivered, 1);
  assert.equal(queue.completedCount, 1);
  assert.equal(queue.failedCount, 0);
});

test("a replacement audio socket closes the previous waiter as not_played", async () => {
  const queue = new QueueManager(makeIo());
  queue.setAudioClient("socket-A");
  const pending = queue.waitForAudio("socket-A", "interaction-A");
  queue.setAudioClient("socket-B");
  assert.deepEqual(await pending, { acknowledged: false, reason: "audio_client_replaced" });
});
