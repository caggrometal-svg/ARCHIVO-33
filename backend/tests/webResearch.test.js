import test from "node:test";
import assert from "node:assert/strict";
import { needsWebResearch, researchPublicSources, getWebResearchStatus, resetWebResearchStatus } from "../webResearch.js";

const originalFetch = globalThis.fetch;
const rss = (title, url, date = "Mon, 14 Dec 2026 10:00:00 GMT") =>
  `<rss><channel><item><title>${title}</title><link>${url}</link><description>Extracto de prueba</description><pubDate>${date}</pubDate></item></channel></rss>`;

test("needsWebResearch selects current and verifiable questions, not greetings", () => {
  assert.equal(needsWebResearch("¿Qué noticias hay hoy?"), true);
  assert.equal(needsWebResearch("hola, cómo estás"), false);
  assert.equal(needsWebResearch("gracias"), false);
});

test("all providers failing returns no fabricated results and records errors/latency", async () => {
  resetWebResearchStatus();
  globalThis.fetch = async () => new Response("unavailable", { status: 503 });
  try {
    const results = await researchPublicSources("noticias actuales de hoy", 1200);
    assert.deepEqual(results, []);
    const status = getWebResearchStatus();
    assert.ok(Object.keys(status).length >= 5);
    assert.ok(Object.values(status).some(item => item.status === "error"));
    assert.ok(Object.values(status).every(item => item.resultCount === 0));
    assert.ok(Object.values(status).every(item => item.latencyMs === null || item.latencyMs >= 0));
  } finally { globalThis.fetch = originalFetch; }
});

test("RSS providers parse publication dates and canonicalize duplicate tracking URLs", async () => {
  resetWebResearchStatus();
  globalThis.fetch = async input => {
    const host = new URL(String(input)).hostname;
    if (host === "news.google.com") return new Response(rss("Titular compartido", "https://example.org/noticia?utm_source=feed#top"), { status: 200 });
    if (host === "www.bing.com") return new Response(rss("Titular compartido", "https://example.org/noticia?gclid=123"), { status: 200 });
    if (host.includes("wikipedia.org")) return new Response(JSON.stringify({ query: { pages: { 1: { title: "Tema", extract: "Contexto", } } } }), { status: 200 });
    return new Response("<html></html>", { status: 200 });
  };
  try {
    const results = await researchPublicSources("noticias actuales de hoy", 1500);
    const duplicates = results.filter(x => x.url === "https://example.org/noticia");
    assert.equal(duplicates.length, 1);
    assert.ok(duplicates[0].publishedAt || duplicates[0].pubDate);
    assert.ok(Object.values(getWebResearchStatus()).some(x => typeof x.latencyMs === "number"));
  } finally { globalThis.fetch = originalFetch; }
});
