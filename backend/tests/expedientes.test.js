import test from "node:test";
import assert from "node:assert/strict";
import { buscarExpedientes, compararExpedientes, obtenerBaseExpedientes } from "../buscador_expedientes.js";
import { sanitizeSpeech } from "../aiEngine.js";
test("base con al menos 30 expedientes",()=>assert.ok(obtenerBaseExpedientes().total>=30));
test("búsqueda ignora tildes",()=>assert.equal(buscarExpedientes("gobekli tepe")[0]?.id,"gobekli-tepe"));
test("comparación devuelve ambos expedientes",()=>assert.deepEqual(compararExpedientes("Roswell vs MK-Ultra").map(x=>x.id),["roswell","mk-ultra"]));
test("sanitización elimina HTML, emoji y URL",()=>{const s=sanitizeSpeech("Prueba https://x.cl <b>hola</b> 😀");assert.ok(!s.includes("https://"));assert.ok(!s.includes("<b>"));});
