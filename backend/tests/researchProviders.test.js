import test from "node:test";
import assert from "node:assert/strict";
import { getResearchProviderStatus, researchPublicSources } from "../webResearch.js";
import { AIEngine } from "../aiEngine.js";

function response(body, type = "application/json") {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status: 200, headers: { "content-type": type }
  });
}

function mockResearchFetch(input) {
  const url = new URL(String(input));
  if (url.hostname === "www.wikidata.org") {
    return response({ search: [{ id: "Q42", label: "Douglas Adams", description: "Escritor británico." }] });
  }
  if (url.hostname === "api.gdeltproject.org") {
    return response({ articles: [{ title: "Informe de actualidad", url: "https://example.org/current", domain: "example.org", seendate: "20261215000000" }] });
  }
  if (url.hostname === "es.wikipedia.org") {
    return response({ query: { pages: { "1": {
      title: "Arca de la Alianza",
      extract: "La tradición histórica describe el Arca de la Alianza como un objeto religioso antiguo mencionado en textos históricos.",
      fullurl: "https://es.wikipedia.org/wiki/Arca_de_la_Alianza"
    } } } });
  }
  if (url.hostname === "en.wikipedia.org") return response({ query: { pages: [] } });
  if (url.hostname === "html.duckduckgo.com" || url.hostname === "www.mojeek.com") return response("<html><body></body></html>", "text/html");
  if (url.hostname === "www.bing.com" || url.hostname === "news.google.com") return response("<rss><channel></channel></rss>", "application/rss+xml");
  return response({});
}

test("provider availability exposes booleans and never exposes key values", () => {
  const status = getResearchProviderStatus({ BRAVE_SEARCH_API_KEY: "secret-value", TAVILY_API_KEY: "" });
  assert.equal(status.wikidata, true);
  assert.equal(status.gdelt, true);
  assert.equal(status.brave, true);
  assert.equal(status.tavily, false);
  assert.equal(JSON.stringify(status).includes("secret-value"), false);
});

test("Wikidata and GDELT are included for current-information questions", async () => {
  const originalFetch = globalThis.fetch;
  const brave = process.env.BRAVE_SEARCH_API_KEY;
  const tavily = process.env.TAVILY_API_KEY;
  delete process.env.BRAVE_SEARCH_API_KEY;
  delete process.env.TAVILY_API_KEY;
  globalThis.fetch = mockResearchFetch;
  try {
    const results = await researchPublicSources("noticias de hoy sobre un tema público", 3000);
    assert.ok(results.some(item => item.provider === "wikidata" && item.url.includes("wikidata.org")));
    assert.ok(results.some(item => item.provider === "gdelt" && item.url === "https://example.org/current"));
  } finally {
    globalThis.fetch = originalFetch;
    if (brave !== undefined) process.env.BRAVE_SEARCH_API_KEY = brave;
    if (tavily !== undefined) process.env.TAVILY_API_KEY = tavily;
  }
});

test("AIEngine returns grounded sources and provider metadata", async () => {
  const originalFetch = globalThis.fetch;
  const groq = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  globalThis.fetch = mockResearchFetch;
  try {
    const result = await new AIEngine().answerDetailed({ text: "¿Qué es el Arca de la Alianza?" });
    assert.equal(result.research.attempted, true);
    assert.ok(result.sources.length > 0);
    assert.ok(result.sources.every(source => source.url.startsWith("https://")));
    assert.ok(result.research.providers.includes("wikipedia"));
  } finally {
    globalThis.fetch = originalFetch;
    if (groq !== undefined) process.env.GROQ_API_KEY = groq;
  }
});
