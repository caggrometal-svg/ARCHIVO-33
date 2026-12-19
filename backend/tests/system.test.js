import test from "node:test";
import assert from "node:assert/strict";
import { QueueManager } from "../queueManager.js";
import { CentinelaStore } from "../centinelaStore.js";
import { sanitizeSpeech, AIEngine } from "../aiEngine.js";
import { needsWebResearch, researchPublicSources } from "../webResearch.js";
import { getTikTokLiveConfig } from "../tiktokGate.js";
import { validateOnionUrl, extractOnionUrl, validateTorSocksUrl } from "../torResearch.js";
import { createRateLimiter, createConcurrencyLimiter } from "../torRateLimit.js";

function createIO() {
  const events=[];
  return {events,emit(name,payload){events.push({name,payload});},to(socketId){return{emit(name,payload){events.push({name,payload,socketId});}};}};
}
async function waitFor(predicate,timeoutMs=1500){const started=Date.now();while(!predicate()){if(Date.now()-started>timeoutMs)throw new Error("Timed out waiting for event");await new Promise(resolve=>setTimeout(resolve,5));}}

test("queue emits pending events in chat, gift, follow priority",async()=>{
  const io=createIO(),queue=new QueueManager(io),respond=type=>async()=>type;
  queue.enqueue({type:"follow",text:"",respond:respond("follow")});
  queue.enqueue({type:"chat",text:"pregunta",respond:respond("chat")});
  queue.enqueue({type:"gift",text:"regalo",respond:respond("gift")});
  await waitFor(()=>io.events.filter(e=>e.name==="incoming_event").length===3);
  assert.deepEqual(io.events.filter(e=>e.name==="incoming_event").map(e=>e.payload.type),["chat","gift","follow"]);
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
  try{const engine=new AIEngine();const gift=await engine.answer({type:"gift",text:"regalo"});const follow=await engine.answer({type:"follow",text:"nuevo seguidor"});assert.match(gift,/Expediente/);assert.match(follow,/Expediente/);assert.notEqual(gift,follow);}
  finally{if(previous!==undefined)process.env.GROQ_API_KEY=previous;}
});
test("web research is reserved for factual, evidence-requested, or current questions",()=>{
  assert.equal(needsWebResearch("Hola, ¿cómo estás?"),false);
  assert.equal(needsWebResearch("¿Cuáles son las noticias de hoy?"),true);
  assert.equal(needsWebResearch("¿Qué es el fenómeno UAP?"),true);
  assert.equal(needsWebResearch("¿Qué sabemos realmente de los UAP?"),true);
  assert.equal(needsWebResearch("Háblame del Arca de la Alianza"),false);
});
test("public research returns an empty result instead of throwing when lookup fails",async()=>{
  const original=globalThis.fetch;globalThis.fetch=async()=>{throw new Error("offline");};
  try{assert.deepEqual(await researchPublicSources("noticias actuales",80),[]);}
  finally{globalThis.fetch=original;}
});

test("substantive questions use public web research while greetings do not",()=>{
  assert.equal(needsWebResearch("Hola"),false);
  assert.equal(needsWebResearch("¿Qué es el fenómeno UAP?"),true);
  assert.equal(needsWebResearch("¿Qué ocurrió hoy?"),true);
});
test("Tor URL validation accepts v3 onion hosts and rejects public or unsafe URLs",()=>{
  const onion="http://"+"a".repeat(56)+".onion";
  assert.equal(validateOnionUrl(onion).hostname,"a".repeat(56)+".onion");
  assert.throws(()=>validateOnionUrl("https://example.com"),/TOR_V3_ONION_REQUIRED/);
  assert.throws(()=>validateOnionUrl("ftp://"+ "a".repeat(56)+".onion"),/TOR_PROTOCOL_NOT_ALLOWED/);
  assert.throws(()=>validateOnionUrl("http://user:pass@"+ "a".repeat(56)+".onion"),/TOR_URL_COMPONENT_NOT_ALLOWED/);
  assert.throws(()=>validateOnionUrl("http://"+ "a".repeat(56)+".onion:8080"),/TOR_PORT_NOT_ALLOWED/);
});

test("public research extracts a live DuckDuckGo result with its source URL",async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=async input=>{
    const address=String(input);
    if(address.includes("duckduckgo.com")){
      return new Response('<div class="result results_links"><a class="result__a" href="https://example.org/report">Informe de prueba</a><a class="result__snippet">Resumen público de prueba.</a></div></body>',{status:200,headers:{"content-type":"text/html"}});
    }
    return new Response(JSON.stringify({query:{pages:[]}}),{status:200,headers:{"content-type":"application/json"}});
  };
  try{
    const results=await researchPublicSources("investigación sobre un tema público",500);
    assert.ok(results.some(item=>item.source==="DuckDuckGo"&&item.url==="https://example.org/report"));
    assert.ok(results.some(item=>item.extract==="Resumen público de prueba."));
  }finally{globalThis.fetch=original;}
});

test("Tor rate limiter blocks excess requests per client", () => {
  const limit = createRateLimiter({ windowMs: 60_000, max: 2 });
  const makeResponse = () => ({
    headers: {},
    statusCode: 200,
    body: null,
    set(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  });
  let passed = 0;
  const req = { ip: "198.51.100.10" };
  const first = makeResponse();
  const second = makeResponse();
  const third = makeResponse();
  limit(req, first, () => { passed += 1; });
  limit(req, second, () => { passed += 1; });
  limit(req, third, () => { passed += 1; });
  assert.equal(passed, 2);
  assert.equal(third.statusCode, 429);
  assert.equal(third.body.code, "TOR_RATE_LIMITED");
  assert.ok(Number(third.headers["Retry-After"]) > 0);
});


test("Bing and Google News RSS results retain publisher, snippet and source URL", async () => {
  const original = globalThis.fetch;
  const bingXml = '<rss><channel><item><title>Informe Bing</title><link>https://example.org/bing</link><description><![CDATA[Resumen Bing]]></description></item></channel></rss>';
  const newsXml = '<rss><channel><item><title>Informe Google News</title><link>https://example.org/news</link><description><![CDATA[Resumen noticia]]></description><source url="https://example.org">Medio Chile</source></item></channel></rss>';
  globalThis.fetch = async input => {
    const address = String(input);
    if (address.includes("bing.com/search")) return new Response(bingXml, { status: 200 });
    if (address.includes("news.google.com/rss")) return new Response(newsXml, { status: 200 });
    if (address.includes("duckduckgo.com")) return new Response("<html><body></body></html>", { status: 200 });
    return new Response(JSON.stringify({ query: { pages: [] } }), { status: 200 });
  };
  try {
    const results = await researchPublicSources("investigación sobre un asunto público", 500);
    assert.ok(results.some(item => item.source === "Bing" && item.url === "https://example.org/bing" && item.extract === "Resumen Bing"));
    assert.ok(results.some(item => item.source === "Google News · Medio Chile" && item.url === "https://example.org/news"));
  } finally {
    globalThis.fetch = original;
  }
});

test("queue forwards citations separately from the spoken response", async () => {
  const io = createIO();
  const queue = new QueueManager(io, { audioTimeoutMs: 100 });
  queue.setAudioClient("browser");
  const sources = [{ title: "Fuente primaria", url: "https://example.org/source", source: "Bing", extract: "Extracto", provider: "bing" }];
  const research = { attempted: true, sourceCount: 1, providers: ["bing"] };
  queue.enqueue({ type: "chat", text: "consulta", respond: async () => ({ text: "Respuesta hablada", sources, research }) });
  await waitFor(() => io.events.some(event => event.name === "play_response"));
  const incoming = io.events.find(event => event.name === "incoming_event");
  const playback = io.events.find(event => event.name === "play_response");
  assert.deepEqual(incoming.payload.sources, sources);
  assert.equal(playback.payload.text, "Respuesta hablada");
  assert.deepEqual(playback.payload.sources, sources);
  assert.deepEqual(incoming.payload.research, research);
  assert.deepEqual(playback.payload.research, research);
});

test("Tor concurrency limiter releases capacity after a response finishes", () => {
  const limit = createConcurrencyLimiter(1);
  const makeResponse = () => {
    const listeners = {};
    return {
      headers: {}, statusCode: 200, body: null,
      once(event, callback) { listeners[event] = callback; return this; },
      emit(event) { listeners[event]?.(); },
      set(name, value) { this.headers[name] = value; return this; },
      status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; return this; }
    };
  };
  let passed = 0;
  const first = makeResponse();
  const second = makeResponse();
  const third = makeResponse();
  limit({}, first, () => { passed += 1; });
  limit({}, second, () => { passed += 1; });
  assert.equal(second.statusCode, 503);
  assert.equal(second.body.code, "TOR_BUSY");
  first.emit("finish");
  limit({}, third, () => { passed += 1; });
  assert.equal(passed, 2);
  assert.equal(third.statusCode, 200);
});


test("Tor URL extraction accepts only v3 onion addresses",()=>{
  const host="a".repeat(56)+".onion";
  assert.equal(extractOnionUrl("Revisa http://"+host+"/documento"),"http://"+host+"/documento");
  assert.equal(extractOnionUrl("https://example.com"),null);
  assert.equal(extractOnionUrl("http://shortname.onion"),null);
});

test("Directo33 can summarize an explicitly supplied onion page",async()=>{
  const previous=process.env.GROQ_API_KEY, originalFetch=globalThis.fetch;
  delete process.env.GROQ_API_KEY;
  globalThis.fetch=async()=>{throw new Error("public web offline in test");};
  const host="b".repeat(56)+".onion";
  const engine=new AIEngine({onionFetcher:async url=>({
    url,status:200,contentType:"text/plain",text:"Documento público de prueba. Contiene evidencia archivada para el expediente."
  })});
  try{
    const result=await engine.answerDetailed({text:"Resume http://"+host+"/archivo",allowTorResearch:true});
    assert.equal(result.tor.status,"verified");
    assert.equal(result.sources[0].source,"Tor v3 onion");
    assert.match(result.text,/Documento público|Hallazgo web/i);
  }finally{
    globalThis.fetch=originalFetch;
    if(previous!==undefined)process.env.GROQ_API_KEY=previous;
  }
});

test("Directo33 does not invent content when an onion fetch fails",async()=>{
  const previous=process.env.GROQ_API_KEY, originalFetch=globalThis.fetch;
  delete process.env.GROQ_API_KEY;
  globalThis.fetch=async()=>{throw new Error("offline");};
  const host="c".repeat(56)+".onion";
  const engine=new AIEngine({onionFetcher:async()=>{throw new Error("TOR_REQUEST_TIMEOUT");}});
  try{
    const result=await engine.answerDetailed({text:"Resume http://"+host+"/archivo",allowTorResearch:true});
    assert.equal(result.tor.status,"unavailable");
    assert.equal(result.sources.length,0);
    assert.match(result.text,/No pude acceder/);
  }finally{
    globalThis.fetch=originalFetch;
    if(previous!==undefined)process.env.GROQ_API_KEY=previous;
  }
});


test("Tor SOCKS proxy requires socks5h remote DNS",()=>{
  assert.equal(validateTorSocksUrl("socks5h://127.0.0.1:9050"),"socks5h://127.0.0.1:9050");
  assert.throws(()=>validateTorSocksUrl("socks5://127.0.0.1:9050"),/TOR_SOCKS5H_REQUIRED/);
  assert.throws(()=>validateTorSocksUrl("http://127.0.0.1:9050"),/TOR_SOCKS5H_REQUIRED/);
  assert.throws(()=>validateTorSocksUrl("socks5h://:9050"),/TOR_SOCKS_URL_INVALID|TOR_SOCKS5H_REQUIRED/);
});

test("TikTok chat cannot trigger onion fetch without operator authorization",async()=>{
  const previous=process.env.GROQ_API_KEY, originalFetch=globalThis.fetch;
  delete process.env.GROQ_API_KEY;
  globalThis.fetch=async()=>{throw new Error("offline");};
  let calls=0;
  const host="d".repeat(56)+".onion";
  const engine=new AIEngine({onionFetcher:async()=>{calls+=1;return {url:"http://"+host,status:200,text:"contenido"};}});
  try{
    const result=await engine.answerDetailed({text:"Resume http://"+host+"/archivo"});
    assert.equal(calls,0);
    assert.equal(result.tor.status,"blocked");
    assert.match(result.text,/requiere autorización/);
  }finally{
    globalThis.fetch=originalFetch;
    if(previous!==undefined)process.env.GROQ_API_KEY=previous;
  }
});


test("TikTok LIVE is disabled unless explicitly enabled",()=>{
  assert.deepEqual(getTikTokLiveConfig({}),{enabled:false,username:"",shouldConnect:false});
  assert.equal(getTikTokLiveConfig({TIKTOK_USERNAME:"canal"}).shouldConnect,false);
  assert.equal(getTikTokLiveConfig({ENABLE_TIKTOK_LIVE:"false",TIKTOK_USERNAME:"canal"}).shouldConnect,false);
});
test("TikTok LIVE requires both explicit opt-in and a username",()=>{
  assert.equal(getTikTokLiveConfig({ENABLE_TIKTOK_LIVE:"true"}).shouldConnect,false);
  assert.deepEqual(getTikTokLiveConfig({ENABLE_TIKTOK_LIVE:"true",TIKTOK_USERNAME:"@canal"}),{
    enabled:true,username:"canal",shouldConnect:true
  });
});


test("Centinela33 pause control holds D33 queue until resumed", async () => {
  const io = createIO();
  const queue = new QueueManager(io);
  let generated = false;
  queue.setPaused(true);
  queue.enqueue({ type: "chat", text: "consulta", respond: async () => { generated = true; return "respuesta"; } });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(generated, false);
  assert.equal(queue.snapshot().paused, true);
  queue.setPaused(false);
  await waitFor(() => generated && io.events.some(event => event.name === "incoming_event"));
  assert.equal(queue.snapshot().paused, false);
});

test("Centinela33 pause during generation delays D33 delivery until resume", async () => {
  const io = createIO();
  const queue = new QueueManager(io);
  let finishGeneration;
  queue.enqueue({
    type: "chat",
    text: "consulta",
    respond: () => new Promise(resolve => { finishGeneration = () => resolve("respuesta preparada"); })
  });
  await waitFor(() => typeof finishGeneration === "function");
  queue.setPaused(true);
  finishGeneration();
  await waitFor(() => queue.snapshot().busy === false);
  assert.equal(io.events.some(event => event.name === "incoming_event"), false);
  assert.equal(queue.snapshot().pending, 1);
  queue.setPaused(false);
  await waitFor(() => io.events.some(event => event.name === "incoming_event"));
  assert.equal(queue.snapshot().pending, 0);
});

test("Directo33 returns explicit provider metadata for non-AI events", async () => {
  const engine = new AIEngine();
  const gift = await engine.answerDetailed({ type: "gift", text: "regalo" });
  const follow = await engine.answerDetailed({ type: "follow", text: "nuevo seguidor" });
  assert.equal(gift.provider, "none");
  assert.equal(follow.provider, "none");
  assert.deepEqual(gift.expedienteIds, []);
  assert.deepEqual(follow.expedienteIds, []);
});


test("Centinela event persistence survives an unavailable D33 interaction schema", async () => {
  class FakePool {
    constructor() { this.queries = []; }
    async query(sql) {
      const statement = String(sql);
      this.queries.push(statement);
      if (statement.includes("CREATE TABLE IF NOT EXISTS centinela_interactions")) {
        const error = new Error("permission denied");
        error.code = "42501";
        throw error;
      }
      if (statement.includes("SELECT 1 AS ok")) return { rows: [{ ok: 1 }] };
      return { rows: [], rowCount: 1 };
    }
    async end() {}
  }
  const store = new CentinelaStore("postgresql://user:pass@localhost:5432/archivo33", { PoolClass: FakePool });
  await store.initialize();
  assert.equal(store.ready, true);
  assert.equal(store.interactionsReady, false);
  await store.writeEvent({
    at: new Date().toISOString(), level: "info", component: "test",
    type: "event_persisted", detail: { ok: true }
  });
  await assert.rejects(store.writeInteraction({}), /CENTINELA_INTERACTIONS_NOT_READY/);
  const pruned = await store.prune(30);
  assert.equal(pruned.events, 1);
  assert.equal(pruned.interactions, 0);
  assert.equal(store.pool.queries.some(sql => sql.includes("DELETE FROM centinela_interactions")), false);
  await store.close();
});
