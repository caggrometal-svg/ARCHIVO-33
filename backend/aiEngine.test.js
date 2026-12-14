import test from "node:test";
import assert from "node:assert/strict";
import { AIEngine } from "./aiEngine.js";

test("keeps viewer histories isolated", () => {
  const ai = new AIEngine({ historyLimit: 3 });
  ai.remember({ username: "Ana", text: "Pregunta de Ana", response: "Respuesta de Ana" });
  ai.remember({ username: "Luis", text: "Pregunta de Luis", response: "Respuesta de Luis" });
  assert.equal(ai.getHistory("Ana").length, 1);
  assert.equal(ai.getHistory("Luis").length, 1);
  assert.equal(ai.getHistory("Ana")[0].response, "Respuesta de Ana");
  assert.equal(ai.getHistory("Luis")[0].response, "Respuesta de Luis");
});

test("uses an explicit session id instead of the display name", () => {
  const ai = new AIEngine();
  ai.remember({ username: "Invitado", sessionId: "live-session-a", text: "Pregunta A" });
  ai.remember({ username: "Invitado", sessionId: "live-session-b", text: "Pregunta B" });
  assert.equal(ai.getHistory("live-session-a")[0].text, "Pregunta A");
  assert.equal(ai.getHistory("live-session-b")[0].text, "Pregunta B");
});

test("bounds history per session and total session count", () => {
  const ai = new AIEngine({ historyLimit: 2 });
  ai.remember({ username: "Ana", text: "uno" });
  ai.remember({ username: "Ana", text: "dos" });
  ai.remember({ username: "Ana", text: "tres" });
  assert.deepEqual(ai.getHistory("Ana").map(entry => entry.text), ["dos", "tres"]);
});
