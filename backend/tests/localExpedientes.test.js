import test from "node:test";
import assert from "node:assert/strict";
import { buscarExpedientes, obtenerExpedientes } from "../buscador_expedientes.js";
import { AIEngine } from "../aiEngine.js";

test("local expediente search indexes evidence, hypotheses, keywords and sources", () => {
  const results = buscarExpedientes("Tunguska Siberia explosión atmosférica", 3);
  assert.ok(results.length > 0);
  assert.match(results[0].titulo, /Tunguska/i);
  assert.ok(results[0].evidencia);
  assert.ok(results[0].fuentes);
});

test("read-only expediente snapshot contains searchable records", () => {
  const records = obtenerExpedientes();
  assert.ok(records.length >= 15);
  assert.ok(records.every(record => typeof record.titulo === "string"));
  assert.ok(Array.isArray(records[0].palabras_clave));
});

test("dead-air intervention uses a real local expediente when Groq is unavailable", async () => {
  const previous = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "";
  try {
    const ai = new AIEngine();
    const response = await ai.deadAirObservation();
    assert.ok(response.length > 20);
    assert.ok(response.includes("."));
    assert.equal(response.length <= 420, true);
    assert.equal(ai.getHistory("archivo33-editorial").at(-1).type, "dead_air");
  } finally {
    if (previous === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous;
  }
});
