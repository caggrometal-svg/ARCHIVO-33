import test from "node:test";
import assert from "node:assert/strict";
import { getResearchProviderStatus, researchPublicSources } from "../webResearch.js";
import { AIEngine, sanitizeSpeech } from "../aiEngine.js";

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

test("a timed-out search provider does not block results from healthy providers", async () => {
  const originalFetch = globalThis.fetch;
  const oldTimeout = process.env.SEARCH_PROVIDER_TIMEOUT_MS;
  process.env.SEARCH_PROVIDER_TIMEOUT_MS = "100";
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    if (url.hostname === "html.duckduckgo.com" || url.hostname === "www.mojeek.com") {
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener("abort", () => reject(new Error("provider timeout")), { once: true });
      });
    }
    if (url.hostname === "www.bing.com") {
      return new Response("<rss><channel><item><title>Bing sano</title><link>https://example.org/bing-healthy</link><description>Resultado independiente.</description></item></channel></rss>", { status: 200 });
    }
    if (url.hostname === "news.google.com") return new Response("<rss><channel></channel></rss>", { status: 200 });
    if (url.hostname === "es.wikipedia.org" || url.hostname === "en.wikipedia.org") return new Response(JSON.stringify({ query: { pages: [] } }), { status: 200 });
    if (url.hostname === "www.wikidata.org") return new Response(JSON.stringify({ search: [] }), { status: 200 });
    return new Response(JSON.stringify({}), { status: 200 });
  };
  try {
    const results = await researchPublicSources("investigación de una cuestión pública", 9000);
    assert.ok(results.some(item => item.url === "https://example.org/bing-healthy"));
  } finally {
    globalThis.fetch = originalFetch;
    if (oldTimeout === undefined) delete process.env.SEARCH_PROVIDER_TIMEOUT_MS;
    else process.env.SEARCH_PROVIDER_TIMEOUT_MS = oldTimeout;
  }
});


test("AIEngine excludes search noise that does not match the requested entity", async () => {
  const originalFetch = globalThis.fetch;
  const groq = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "invalid-search-fallback-test-key";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "api.groq.com") return new Response("unauthorized", { status: 401 });
    if (url.hostname === "www.bing.com") {
      return new Response("<rss><channel><item><title>Qué Spanish to English Translation</title><link>https://example.org/dictionary-que</link><description>Translate qué into English.</description></item></channel></rss>", { status: 200 });
    }
    if (url.hostname === "news.google.com") {
      return new Response("<rss><channel><item><title>La CIA habría encontrado el Arca de la Alianza</title><link>https://example.org/arca-alianza</link><description>&amp;lt;a href=&amp;quot;https://example.org&amp;quot; target=&amp;quot;_blank&amp;quot;&amp;gt;La CIA habría encontrado el Arca de la Alianza&amp;lt;/a&amp;gt; &amp;lt;font color=&amp;quot;#6f6f6f&amp;quot;&amp;gt;TVN&amp;lt;/font&amp;gt;</description></item></channel></rss>", { status: 200 });
    }
    if (url.hostname === "es.wikipedia.org") {
      return new Response(JSON.stringify({ query: { pages: {
        "1": { title: "Alianza", extract: "Una alianza es un acuerdo entre partes." },
        "2": { title: "Arca de la Alianza", extract: "El Arca de la Alianza es descrita en textos bíblicos." }
      } } }), { status: 200 });
    }
    if (url.hostname === "en.wikipedia.org") return new Response(JSON.stringify({ query: { pages: [] } }), { status: 200 });
    if (url.hostname === "www.wikidata.org") return new Response(JSON.stringify({ search: [] }), { status: 200 });
    if (url.hostname === "html.duckduckgo.com" || url.hostname === "www.mojeek.com") return new Response("<html></html>", { status: 200 });
    return new Response("{}", { status: 200 });
  };
  try {
    const result = await new AIEngine().answerDetailed({ text: "¿Qué es el Arca de la Alianza?" });
    assert.ok(result.sources.length >= 1);
    const sourceText = result.sources.map(source => [source.title, source.extract, source.url].filter(Boolean).join(" ")).join(" ").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase();
    assert.match(sourceText, /arca de la alianza|arca.*alianza|alianza.*arca/);
    assert.doesNotMatch(sourceText, /spanish to english translation|dictionary-que|translate que/i);
    assert.doesNotMatch(result.text, /Spanish to English Translation|Translate qué/i);
    assert.match(result.text, /Según Wikipedia: El Arca de la Alianza/i);
    assert.doesNotMatch(result.text, /La CIA habría encontrado/i);
    assert.doesNotMatch(sourceText, /a href|font color|target.*blank/i);
    assert.equal(sanitizeSpeech("La respuesta tiene una etiqueta <a href=\"https://example.org\">enlace</a> y termina correctamente."), "La respuesta tiene una etiqueta enlace y termina correctamente.");
    assert.ok(!sanitizeSpeech("Palabra ".repeat(50)).match(/\w$/) || sanitizeSpeech("Palabra ".repeat(50)).endsWith("Palabra"));
  } finally {
    globalThis.fetch = originalFetch;
    if (groq === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = groq;
  }
});

test("AIEngine defaults to a currently supported Groq free-tier model", () => {
  const previous = process.env.GROQ_MODEL;
  delete process.env.GROQ_MODEL;
  try {
    assert.equal(new AIEngine().model, "openai/gpt-oss-20b");
  } finally {
    if (previous === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = previous;
  }
});

test("GPT-OSS chat requests use current Groq reasoning parameters", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GROQ_API_KEY;
  const originalModel = process.env.GROQ_MODEL;
  process.env.GROQ_API_KEY = "test-groq-key";
  delete process.env.GROQ_MODEL;
  let payload;
  globalThis.fetch = async (_url, init) => {
    payload = JSON.parse(init.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: "Respuesta generada correctamente." } }] }), { status: 200 });
  };
  try {
    const engine = new AIEngine();
    const answer = await engine.askGroq("¿Qué es el Arca?", "Contexto verificado.");
    assert.equal(answer, "Respuesta generada correctamente.");
    assert.equal(payload.model, "openai/gpt-oss-20b");
    assert.equal(payload.max_completion_tokens, 256);
    assert.equal(payload.reasoning_effort, "low");
    assert.equal(payload.reasoning_format, "hidden");
    assert.equal(payload.messages.length, 1);
    assert.equal(payload.messages[0].role, "user");
    assert.match(payload.messages[0].content, /Contexto verificado/);
    assert.match(payload.messages[0].content, /¿Qué es el Arca/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = originalModel;
  }
});

test("sanitizeSpeech never cuts a response after a dangling conjunction", () => {
  const longAnswer = "El Arca de la Alianza es un cofre de madera cubierto de oro que, según Éxodo, guardaba las tablas de los Diez Mandamientos; la Carta a los Hebreos añade que también contenía la vara de Aarón y otros objetos sagrados.";
  const safe = sanitizeSpeech(longAnswer);
  assert.ok(safe.length <= 220);
  assert.match(safe, /\.$|…$/);
  assert.doesNotMatch(safe, /\s(?:y|e|o|de|del|la|el|que)$/i);
});

test("AIEngine ignores the retired Llama 3.3 Groq model override", () => {
  const previous = process.env.GROQ_MODEL;
  process.env.GROQ_MODEL = "llama-3.3-70b-versatile";
  try {
    assert.equal(new AIEngine().model, "openai/gpt-oss-20b");
  } finally {
    if (previous === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = previous;
  }
});
