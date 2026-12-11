import test from "node:test";
import assert from "node:assert/strict";
import { buscarExpedientes, compararExpedientes, obtenerBaseExpedientes } from "../buscador_expedientes.js";
import { sanitizeSpeech } from "../aiEngine.js";

test("base con al menos 30 expedientes", () => assert.ok(obtenerBaseExpedientes().total >= 30));
test("búsqueda ignora tildes", () => assert.equal(buscarExpedientes("gobekli tepe")[0]?.id, "gobekli-tepe"));
test("comparación reconoce vs, diferencia entre, relación entre y comparar con", () => {
  for (const query of ["Roswell vs MK-Ultra", "diferencia entre Roswell y MK-Ultra", "relación entre Roswell y MK-Ultra", "comparar Roswell con MK-Ultra"]) {
    assert.deepEqual(compararExpedientes(query).map(x => x.id), ["roswell", "mk-ultra"]);
  }
});
test("sanitización elimina HTML, emoji y URL", () => {
  const speech = sanitizeSpeech("Prueba https://x.cl <b>hola</b> 😀");
  assert.ok(!speech.includes("https://"));
  assert.ok(!speech.includes("<b>"));
  assert.ok(!speech.includes("😀"));
});
test("la locución omite datos de contacto y limita a 220 caracteres", () => {
  const speech = sanitizeSpeech("Contacto prueba@example.com y +56 9 1234 5678 " + "x".repeat(300));
  assert.ok(!speech.includes("prueba@example.com"));
  assert.ok(!speech.includes("1234 5678"));
  assert.ok(speech.length <= 220);
});
test("la locución rechaza contenido explícito no apto", () => {
  assert.match(sanitizeSpeech("contenido de pornografía explícita"), /No puedo reproducir/);
});
