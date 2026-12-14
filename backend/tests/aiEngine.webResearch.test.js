import test from "node:test";
import assert from "node:assert/strict";
import { AIEngine } from "../aiEngine.js";

test("Directo33 does not invent an answer when local and web evidence are absent", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("unavailable", { status: 503 });
  try {
    const engine = new AIEngine();
    const result = await engine.answerWithMetadata({ text: "¿Qué noticias actuales hay hoy sobre un tema sin expediente?" });
    assert.equal(result.provider, "local");
    assert.match(result.response, /No pude verificar|No voy a inventar/i);
    assert.deepEqual(result.webResults, []);
    assert.ok(result.searchStatus);
  } finally { globalThis.fetch = originalFetch; }
});
