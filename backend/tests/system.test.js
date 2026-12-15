import test from "node:test";
import assert from "node:assert/strict";
import { QueueManager } from "../queueManager.js";
import { sanitizeSpeech, AIEngine } from "../aiEngine.js";
import { needsWebResearch, researchPublicSources, getResearchProviderStatus } from "../webResearch.js";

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
  try{const engine=new AIEngine();const gift=await engine.answer({type:"gift",text:"regalo"});const follow=await engine.answer({type:"follow",text:"nuevo seguidor"});assert.match(gift,/Expediente/);assert.match(follow,/Expediente/);assert.notEqual(gift,follow);}
  finally{if(previous!==undefined)process.env.GROQ_API_KEY=previous;}
});
test("web research includes factual queries and excludes small talk",()=>{
  assert.equal(needsWebResearch("Hola"),false);
  assert.equal(needsWebResearch("¿Cómo estás?"),false);
  assert.equal(needsWebResearch("¿Qué es el Arca de la Alianza?"),true);
  assert.equal(needsWebResearch("¿Cuáles son las noticias de hoy?"),true);
});
test("public research returns an empty result instead of throwing when lookup fails",async()=>{
  const original=globalThis.fetch;globalThis.fetch=async()=>{throw new Error("offline");};
  try{assert.deepEqual(await researchPublicSources("noticias actuales",80),[]);}
  finally{globalThis.fetch=original;}
});
test("Directo33 returns external source metadata and grounds fallback response",async()=>{
  const originalFetch=globalThis.fetch, previousKey=process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  globalThis.fetch=async input=>{
    const url=String(input);
    if(url.includes("wikipedia.org")) return {
      ok:true,json:async()=>({query:{pages:{"1":{title:"Arca de la Alianza",extract:"El Arca de la Alianza es un objeto descrito en textos bíblicos como un cofre sagrado."}}}})
    };
    if(url.includes("wikidata.org")) return {
      ok:true,json:async()=>({search:[{id:"Q123",label:"Arca de la Alianza",description:"Objeto religioso descrito en la Biblia"}]})
    };
    return {ok:true,json:async()=>({articles:[]})};
  };
  try {
    const result=await new AIEngine().answerDetailed({text:"¿Qué es el Arca de la Alianza?"});
    assert.equal(result.research.attempted,true);
    assert.ok(result.sources.length>=1);
    assert.ok(result.sources.every(source=>source.url.startsWith("https://")));
    assert.match(result.response,/Arca de la Alianza|fuente consultada/i);
    assert.ok(result.research.providers.includes("wikipedia-es"));
    assert.ok(result.research.providers.includes("wikidata"));
  } finally {
    globalThis.fetch=originalFetch;
    if(previousKey!==undefined)process.env.GROQ_API_KEY=previousKey;
  }
});

test("queue forwards answer sources to the live browser",async()=>{
  const io=createIO(),queue=new QueueManager(io,{audioTimeoutMs:500});
  queue.setAudioClient("live-browser");
  queue.enqueue({type:"chat",text:"pregunta",respond:async()=>({
    response:"Respuesta contrastada.",
    sources:[{title:"Fuente primaria",url:"https://example.org/source",provider:"test"}],
    research:{attempted:true,sourceCount:1,providers:["test"]}
  })});
  await waitFor(()=>io.events.some(event=>event.name==="play_response"));
  const event=io.events.find(item=>item.name==="play_response");
  assert.equal(event.payload.text,"Respuesta contrastada.");
  assert.equal(event.payload.sources[0].url,"https://example.org/source");
  assert.equal(event.payload.research.sourceCount,1);
  queue.acknowledgeAudio("live-browser");
  await waitFor(()=>queue.busy===false);
});

test("research provider diagnostics expose availability without secrets",()=>{
  const status=getResearchProviderStatus();
  assert.equal(status.wikipedia,true);
  assert.equal(status.wikidata,true);
  assert.equal(status.gdelt,true);
  assert.equal(typeof status.brave,"boolean");
  assert.equal(typeof status.tavily,"boolean");
});
