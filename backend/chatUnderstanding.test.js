import test from "node:test";
import assert from "node:assert/strict";
import { understandChatMessage } from "./chatUnderstanding.js";

test("normalizes common chat abbreviations without losing the original", () => {
  const result = understandChatMessage("qe dice el expediente xq no lo muestran?");
  assert.equal(result.original, "qe dice el expediente xq no lo muestran?");
  assert.equal(result.normalized, "que dice el expediente por que no lo muestran?");
  assert.equal(result.changed, true);
});

test("handles omitted punctuation, repeated letters and phonetic spelling", () => {
  const result = understandChatMessage("holaaaa dnd estan las pruevas!!!!");
  assert.equal(result.normalized, "hola donde estan las pruebas!!!!");
});

test("keeps proper names and technical terms untouched", () => {
  const result = understandChatMessage("¿Tesla investigó el caso 33?");
  assert.equal(result.normalized, "¿Tesla investigó el caso 33?");
});

test("does not alter already clear Spanish text", () => {
  const result = understandChatMessage("¿Qué evidencia existe sobre este caso?");
  assert.equal(result.normalized, "¿Qué evidencia existe sobre este caso?");
  assert.equal(result.changed, false);
});

test("limits input length and removes control characters", () => {
  const result = understandChatMessage("  qe\u0000 paso  " + "x".repeat(1300));
  assert.ok(result.original.length <= 1200);
  assert.equal(result.normalized.startsWith("que paso"), true);
});


test("corrects frequent Spanish spelling mistakes in local fallback searches", () => {
  const cases = [
    ["pruevas", "pruebas"],
    ["berdad", "verdad"],
    ["grasias", "gracias"],
    ["aser", "hacer"],
    ["nesesito", "necesito"],
    ["inbestigacion", "investigacion"],
    ["porqe", "porque"],
    ["aveses", "a veces"]
  ];
  for (const [input, expected] of cases) {
    assert.equal(understandChatMessage(input).normalized, expected, input);
  }
});

test("preserves punctuation around corrected words", () => {
  const result = understandChatMessage("¡¡qe pruevas tienes??");
  assert.equal(result.normalized, "¡¡que pruebas tienes??");
});

test("does not rewrite unknown proper nouns or technical identifiers", () => {
  const result = understandChatMessage("¿OpenAI y Groq revisaron XQ-33?");
  assert.equal(result.normalized, "¿OpenAI y Groq revisaron XQ-33?");
});
