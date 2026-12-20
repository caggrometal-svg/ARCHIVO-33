import test from "node:test";
import assert from "node:assert/strict";
import { recordDirecto33Interaction } from "../directo33History.js";

test("Directo33 writes the exact question and answer as a structured Render log event", () => {
  const lines = [];
  const event = recordDirecto33Interaction({
    question: "¿Qué es la cámara de Anticitera?",
    answer: "Es un antiguo mecanismo astronómico.",
    occurredAt: "2026-12-19T12:00:00.000Z",
    logger: line => lines.push(line)
  });
  assert.equal(lines.length, 1);
  assert.ok(lines[0].startsWith("[DIRECTO33_QA] "));
  const payload = JSON.parse(lines[0].slice("[DIRECTO33_QA] ".length));
  assert.equal(payload.event, "directo33_interaction");
  assert.equal(payload.question, event.question);
  assert.equal(payload.answer, event.answer);
  assert.equal(payload.at, "2026-12-19T12:00:00.000Z");
});
