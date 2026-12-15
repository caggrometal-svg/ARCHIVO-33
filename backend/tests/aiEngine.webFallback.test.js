import test from "node:test";
import assert from "node:assert/strict";
import { buildWebFallback } from "../aiEngine.js";

test("web fallback answers from retrieved excerpts and names their sources", () => {
  const response = buildWebFallback([
    { title: "Informe científico", extract: "El estudio describe mediciones observadas.", source: "Bing · Revista" },
    { title: "Noticia relacionada", extract: "El reporte documenta un anuncio reciente.", source: "Google News" }
  ]);
  assert.match(response, /Informe científico/);
  assert.match(response, /mediciones observadas/);
  assert.match(response, /Bing · Revista/);
});

test("web fallback refuses to invent a synthesis when results have no excerpts", () => {
  const response = buildWebFallback([{ title: "Resultado sin extracto", extract: "", source: "Mojeek" }]);
  assert.match(response, /no incluyen extractos suficientes/);
  assert.match(response, /No voy a inventar/);
});

test("web fallback returns null when there are no external results", () => {
  assert.equal(buildWebFallback([]), null);
  assert.equal(buildWebFallback(null), null);
});

test("web fallback sanitizes URLs and respects the speech length limit", () => {
  const response = buildWebFallback([{
    title: "Fuente https://example.com",
    extract: "Dato observado ".repeat(80),
    source: "Proveedor"
  }]);
  assert.ok(response.length <= 420);
  assert.doesNotMatch(response, /https?:\/\//);
});
