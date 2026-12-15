import test from "node:test";
import assert from "node:assert/strict";
import { buscarExpedientes } from "../buscador_expedientes.js";

const normalize = value => String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

test("an unrelated substring inside 'marcas' cannot match 'arca de la alianza'", () => {
  const results = buscarExpedientes("arca de la alianza", 10);
  assert.equal(results.some(item => normalize(item.titulo).includes("piramide")), false);
});

test("whole-word title matches still find the intended local dossier", () => {
  const results = buscarExpedientes("gran piramide", 5);
  assert.ok(results.some(item => normalize(item.titulo).includes("piramide")));
});

test("a single weak body-word match is not enough to select a dossier", () => {
  const results = buscarExpedientes("arca", 10);
  assert.equal(results.some(item => normalize(item.titulo).includes("piramide")), false);
});

test("the common standalone typo 'qe' normalizes to 'que' without broad fuzzy matching", () => {
  const corrected = buscarExpedientes("qe es gobekli tepe", 10);
  assert.ok(corrected.some(item => normalize(item.titulo).includes("gobekli")));
  assert.equal(corrected.some(item => normalize(item.titulo).includes("piramide")), false);
  const unrelated = buscarExpedientes("qe", 10);
  assert.deepEqual(unrelated, []);
  const unknown = buscarExpedientes("qe es el arca de la alianza", 10);
  assert.equal(unknown.some(item => normalize(item.titulo).includes("piramide")), false);
});
