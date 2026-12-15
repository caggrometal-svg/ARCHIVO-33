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

test("Groq HTTP 401 falls back to the matching local dossier", async () => {
  const oldKey = process.env.GROQ_API_KEY;
  const oldFetch = globalThis.fetch;
  try {
    process.env.GROQ_API_KEY = "invalid-local-fallback-key";
    globalThis.fetch = async input => {
      const url = String(input);
      if (url.includes("api.groq.com")) return new Response("unauthorized", { status: 401 });
      if (url.includes("duckduckgo.com") || url.includes("mojeek.com")) return new Response("<html></html>", { status: 200 });
      if (url.includes("bing.com") || url.includes("news.google.com")) return new Response("<rss><channel></channel></rss>", { status: 200 });
      return new Response(JSON.stringify({ query: { pages: [] }, search: [] }), { status: 200 });
    };
    const result = await new AIEngine().answerDetailed({ text: "¿Qué sabemos de Göbekli Tepe?" });
    assert.match(result.text, /Göbekli Tepe/i);
    assert.match(result.text, /Evidencia:/i);
    assert.equal(result.sources.length, 0);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey;
  }
});

test("Groq health probe records one 401 and suppresses repeated probes for the same key", async () => {
  const oldKey = process.env.GROQ_API_KEY;
  const oldFetch = globalThis.fetch;
  let requests = 0;
  const failures = [];
  try {
    process.env.GROQ_API_KEY = "invalid-probe-key";
    globalThis.fetch = async () => { requests += 1; return new Response("unauthorized", { status: 401 }); };
    const engine = new AIEngine({ onGroqAuthFailure: code => failures.push(code) });
    assert.deepEqual(await engine.probeGroq(), { status: "degraded", code: "GROQ_HTTP_401" });
    assert.deepEqual(await engine.probeGroq(), { status: "degraded", code: "GROQ_HTTP_401" });
    assert.equal(requests, 1);
    assert.deepEqual(failures, ["GROQ_HTTP_401"]);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey;
  }
});
