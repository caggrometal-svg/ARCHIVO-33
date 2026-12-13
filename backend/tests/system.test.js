import test from "node:test";
import assert from "node:assert/strict";
import { QueueManager } from "../queueManager.js";
import { sanitizeSpeech, AIEngine } from "../aiEngine.js";
import { needsWebResearch, researchPublicSources } from "../webResearch.js";

function createIO() {
  const events=[];
  return {events,emit(name,payload){events.push({name,payload});},to(socketId){return{emit(name,payload){events.push({name,payload,socketId});}};}};
}
async function waitFor(predicate,timeoutMs=1500){const started=Date.now();while(!predicate()){if(Date.now()-started>timeoutMs)throw new Error("Timed out waiting for event");await new Promise(resolve=>setTimeout(resolve,5));}}

test("queue emits pending events in gift, chat, follow priority",async()=>{
  const io=createIO(),queue=new QueueManager(io),respond=type=>async()=>type;
  queue.enqueue({type:"follow",text:"",respond:respond("follow")});
  queue.enqueue({type:"chat",text:"pregunta",respond:respond("chat")});
  queue.enqueue({type:"gift",text:"regalo",respond:respond("gift")});
  await waitFor(()=>io.events.filter(e=>e.name==="incoming_event").length===3);
  assert.deepEqual(io.events.filter(e=>e.name==="incoming_event").map(e=>e.payload.type),["gift","chat","follow"]);
});
test("audio acknowledgement is accepted only from assigned browser",async()=>{
  const io=createIO(),queue=new QueueManager(io,{audioTimeoutMs:500});queue.setAudioClient("android-browser");
  queue.enqueue({type:"gift",text:"regalo",respond:async()=>"respuesta"});
  await waitFor(()=>io.events.some(e=>e.name==="play_response"));
  assert.equal(queue.acknowledgeAudio("other-browser"),false);
  assert.equal(queue.acknowledgeAudio("android-browser"),true);
  await waitFor(()=>queue.busy===false);
});
test("speech sanitizer removes emoji and markup and bounds length",()=>{
  const result=sanitizeSpeech("**Hola** 😀 https://example.com "+"x".repeat(300));
  assert.equal(result.includes("😀"),false);assert.equal(result.includes("**"),false);assert.ok(result.length<=220);
});
test("gift and follow answers use local cases without Groq",async()=>{
  const previous=process.env.GROQ_API_KEY;delete process.env.GROQ_API_KEY;
  try{const engine=new AIEngine();const gift=await engine.answerWithMetadata({type:"gift",text:"regalo"});const follow=await engine.answerWithMetadata({type:"follow",text:"nuevo seguidor"});assert.match(gift.response,/Expediente/);assert.match(follow.response,/Expediente/);assert.equal(gift.provider,"local");assert.equal(follow.provider,"local");assert.notEqual(gift.response,follow.response);}
  finally{if(previous!==undefined)process.env.GROQ_API_KEY=previous;}
});
test("web research is reserved for current-information questions",()=>{
  assert.equal(needsWebResearch("Hola, ¿cómo estás?"),false);
  assert.equal(needsWebResearch("¿Cuáles son las noticias de hoy?"),true);
});
test("public research returns an empty result instead of throwing when lookup fails",async()=>{
  const original=globalThis.fetch;globalThis.fetch=async()=>{throw new Error("offline");};
  try{assert.deepEqual(await researchPublicSources("noticias actuales",80),[]);}
  finally{globalThis.fetch=original;}
});


test("Groq health reports missing key without exposing credentials", async () => {
  const previous = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  try {
    const engine = new AIEngine();
    const status = await engine.checkGroq();
    assert.equal(status.configured, false);
    assert.equal(status.verified, false);
    assert.equal(status.status, "not_configured");
    assert.equal(JSON.stringify(status).includes("Bearer"), false);
  } finally {
    if (previous !== undefined) process.env.GROQ_API_KEY = previous;
  }
});

test("Groq health validates key format before network access", async () => {
  const previous = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "not-a-valid-key";
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("network should not be called"); };
  try {
    const engine = new AIEngine();
    const status = await engine.checkGroq();
    assert.equal(status.formatValid, false);
    assert.equal(status.verified, false);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous;
  }
});

test("Groq 401 is classified and never exposes provider response body", async () => {
  const previous = process.env.GROQ_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.GROQ_API_KEY = "gsk_" + "a".repeat(52);
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: { code: "invalid_api_key" } }) });
  try {
    const engine = new AIEngine();
    const status = await engine.checkGroq();
    assert.equal(status.status, "unauthorized");
    assert.equal(status.providerCode, "invalid_api_key");
    assert.equal(status.verified, false);
    assert.equal(JSON.stringify(status).includes("a".repeat(20)), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous;
  }
});


test("audio readiness belongs only to the active browser socket", () => {
  const queue = new QueueManager(createIO());
  queue.setAudioClient("browser-a");
  assert.equal(queue.audioReady, false);
  assert.equal(queue.setAudioReady("browser-b", true), false);
  assert.equal(queue.audioReady, false);
  assert.equal(queue.setAudioReady("browser-a", true), true);
  assert.equal(queue.audioReady, true);
  queue.clearAudioClient("browser-a");
  assert.equal(queue.audioReady, false);
});


test("Groq rejects keys with surrounding whitespace before network access", async () => {
  const previous = process.env.GROQ_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.GROQ_API_KEY = " gsk_" + "b".repeat(52) + String.fromCharCode(10);
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("network must not be called"); };
  try {
    const status = await new AIEngine().checkGroq();
    assert.equal(status.configured, true);
    assert.equal(status.formatValid, false);
    assert.equal(status.verified, false);
    assert.equal(status.status, "invalid_format");
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous;
  }
});

test("Groq 401 activates an explicitly identified local fallback", async () => {
  const previous = process.env.GROQ_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.GROQ_API_KEY = "gsk_" + "c".repeat(52);
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: { code: "invalid_api_key" } }) });
  try {
    const result = await new AIEngine().answerWithMetadata({ text: "Tunguska", type: "chat", username: "tester" });
    assert.equal(result.provider, "local");
    assert.ok(result.response.length > 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous;
  }
});

test("Groq 429 is classified without exposing provider payload", async () => {
  const previous = process.env.GROQ_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.GROQ_API_KEY = "gsk_" + "d".repeat(52);
  globalThis.fetch = async () => ({ ok: false, status: 429, json: async () => ({ error: { code: "rate_limit_exceeded" } }) });
  try {
    const status = await new AIEngine().checkGroq();
    assert.equal(status.status, "rate_limited");
    assert.equal(status.providerCode, "rate_limit_exceeded");
    assert.equal(status.verified, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous;
  }
});

test("Groq network failures are categorized and do not leak exception text", async () => {
  const previous = process.env.GROQ_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.GROQ_API_KEY = "gsk_" + "e".repeat(52);
  globalThis.fetch = async () => { throw new TypeError("network down"); };
  try {
    const status = await new AIEngine().checkGroq();
    assert.equal(status.status, "request_failed");
    assert.equal(status.verified, false);
    assert.equal(status.error, "request_failed");
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous;
  }
});


test("Groq timeout is classified without returning the abort message", async () => {
  const previousKey = process.env.GROQ_API_KEY;
  const previousTimeout = process.env.GROQ_TIMEOUT_MS;
  const originalFetch = globalThis.fetch;
  process.env.GROQ_API_KEY = "gsk_" + "f".repeat(52);
  process.env.GROQ_TIMEOUT_MS = "1000";
  globalThis.fetch = async (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => {
      const error = new Error("request aborted");
      error.name = "AbortError";
      reject(error);
    }, { once: true });
  });
  try {
    const status = await new AIEngine().checkGroq();
    assert.equal(status.status, "timeout");
    assert.equal(status.verified, false);
    assert.equal(status.error, "timeout");
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousKey;
    if (previousTimeout === undefined) delete process.env.GROQ_TIMEOUT_MS;
    else process.env.GROQ_TIMEOUT_MS = previousTimeout;
  }
});


test("Groq prompt includes recent viewer and assistant turns for conversational context", async () => {
  const previousKey = process.env.GROQ_API_KEY;
  const originalFetch = globalThis.fetch;
  const requests = [];
  process.env.GROQ_API_KEY = "gsk_" + "z".repeat(52);
  globalThis.fetch = async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ choices: [{ message: { content: "Respuesta contextual de prueba." } }] }) };
  };
  try {
    const engine = new AIEngine();
    await engine.answerWithMetadata({ text: "Roswell", type: "chat", username: "espectador" });
    await engine.answerWithMetadata({ text: "¿Qué relación tiene con MK-Ultra?", type: "chat", username: "espectador" });
    const messages = requests[1].messages;
    assert.ok(messages.some(message => message.role === "user" && message.content.includes("Roswell")));
    assert.ok(messages.some(message => message.role === "assistant" && message.content.includes("Respuesta contextual de prueba")));
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousKey;
  }
});
