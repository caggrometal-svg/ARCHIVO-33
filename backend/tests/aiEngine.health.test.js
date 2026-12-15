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
    assert.deepEqual(await new AIEngine().probeGroq(), { status: "down", code: "GROQ_HTTP_401" });
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey;
  }
});
