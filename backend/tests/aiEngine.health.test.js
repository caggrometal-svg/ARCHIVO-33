import test from "node:test";
import assert from "node:assert/strict";
import { AIEngine } from "../aiEngine.js";

test("Groq probe is non-billing and reports configuration and authentication", async () => {
  const oldKey = process.env.GROQ_API_KEY;
  const oldFetch = globalThis.fetch;
  try {
    delete process.env.GROQ_API_KEY;
    assert.deepEqual(await new AIEngine().probeGroq(), { status: "not_configured" });
    process.env.GROQ_API_KEY = "test-groq-key";
    let requested = "";
    globalThis.fetch = async url => {
      requested = String(url);
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "content-type": "application/json" } });
    };
    assert.deepEqual(await new AIEngine().probeGroq(), { status: "ok" });
    assert.equal(requested, "https://api.groq.com/openai/v1/models");
    globalThis.fetch = async () => new Response("unauthorized", { status: 401 });
    assert.deepEqual(await new AIEngine().probeGroq(), { status: "degraded", code: "GROQ_HTTP_401" });
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey;
  }
});

test("Groq 401 is logged once, stops repeated requests, and a rotated key can recover", async () => {
  const oldKey = process.env.GROQ_API_KEY;
  const oldFetch = globalThis.fetch;
  let requests = 0;
  const failures = [];
  try {
    process.env.GROQ_API_KEY = "  Bearer invalid-test-key  ";
    globalThis.fetch = async (_url, options) => {
      requests += 1;
      assert.equal(options.headers.Authorization, "Bearer invalid-test-key");
      return new Response("unauthorized", { status: 401 });
    };
    const engine = new AIEngine({ onGroqAuthFailure: code => failures.push(code) });
    assert.equal(await engine.askGroq("pregunta", "contexto"), null);
    assert.equal(await engine.askGroq("pregunta repetida", "contexto"), null);
    assert.equal(requests, 1);
    assert.deepEqual(failures, ["GROQ_HTTP_401"]);
    assert.deepEqual(await engine.probeGroq(), { status: "degraded", code: "GROQ_HTTP_401" });

    process.env.GROQ_API_KEY = "rotated-test-key";
    globalThis.fetch = async () => {
      requests += 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: "Respuesta recuperada." } }] }), {
        status: 200, headers: { "content-type": "application/json" }
      });
    };
    assert.equal(await engine.askGroq("pregunta", "contexto"), "Respuesta recuperada.");
    assert.equal(requests, 2);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey;
  }
});

test("Groq 401 falls back to the local dossier without retrying the rejected key", async () => {
  const oldKey = process.env.GROQ_API_KEY;
  const oldFetch = globalThis.fetch;
  const incidents = [];
  try {
    process.env.GROQ_API_KEY = "invalid-fallback-test-key";
    globalThis.fetch = async input => {
      const url = new URL(String(input));
      if (url.hostname === "api.groq.com") return new Response("unauthorized", { status: 401 });
      if (url.hostname === "html.duckduckgo.com" || url.hostname === "www.mojeek.com") return new Response("<html></html>", { status: 200 });
      if (url.hostname === "www.bing.com" || url.hostname === "news.google.com") return new Response("<rss><channel></channel></rss>", { status: 200 });
      if (url.hostname === "es.wikipedia.org" || url.hostname === "en.wikipedia.org") return new Response(JSON.stringify({ query: { pages: [] } }), { status: 200 });
      if (url.hostname === "www.wikidata.org") return new Response(JSON.stringify({ search: [] }), { status: 200 });
      return new Response("{}", { status: 200 });
    };
    const engine = new AIEngine({ onGroqAuthFailure: code => incidents.push(code) });
    const result = await engine.answerDetailed({ text: "Gran Pirámide de Guiza" });
    assert.match(result.text, /Evidencia:/);
    assert.match(result.text, /Gran Pirámide de Guiza/);
    assert.deepEqual(incidents, ["GROQ_HTTP_401"]);
    assert.equal(result.sources.length, 0);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey;
  }
});

test("Groq system instructions separate documented facts, hypotheses and contradictory sources", async () => {
  const oldKey = process.env.GROQ_API_KEY;
  const oldFetch = globalThis.fetch;
  let systemPrompt = "";
  try {
    process.env.GROQ_API_KEY = "prompt-test-key";
    globalThis.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      systemPrompt = body.messages[0].content;
      return new Response(JSON.stringify({ choices: [{ message: { content: "Las fuentes presentan versiones distintas." } }] }), {
        status: 200, headers: { "content-type": "application/json" }
      });
    };
    const engine = new AIEngine();
    assert.equal(await engine.askGroq("¿Qué ocurrió?", "Fuente A y Fuente B discrepan."), "Las fuentes presentan versiones distintas.");
    assert.match(systemPrompt, /hechos documentados/);
    assert.match(systemPrompt, /hipótesis/);
    assert.match(systemPrompt, /fuentes se contradicen/);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey;
  }
});
