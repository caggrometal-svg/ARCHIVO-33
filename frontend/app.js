(() => {
  "use strict";
  const configuredUrl = String(window.ARCHIVO33_BACKEND_URL || document.querySelector('meta[name="archivo33-backend-url"]')?.content || "").trim();
  const backendUrl = configuredUrl.replace(/\/$/, "") || "https://archivo-33-staging.onrender.com";
  const $ = id => document.getElementById(id);
  const statusEl=$("status"), connectionStateEl=$("connectionState"), generationStateEl=$("generationState"), voiceStateEl=$("voiceState");
  const logEl=$("log"), overlay=$("startOverlay"), voiceSelect=$("voiceSelect"), modeToggle=$("modeToggle");
  let socket=null, controlToken=sessionStorage.getItem("archivo33-control-token")||"", audioUnlocked=false, voices=[];
  let currentUtterance=null, utteranceWatchdog=null, voiceCooldownTimer=null, wakeLock=null, localRecords=[];
  let manualLocalMode=false, automaticLocalMode=false, localMode=false, liveMode=false, tiktokStatus="disabled", receivedChatCount=0;
  const localSpeechQueue=[];
  const FALLBACK_RECORDS=[
    {id:"tunguska",titulo:"Evento de Tunguska",evidencia:"Una explosión atmosférica devastó una amplia zona forestal en Siberia en 1908; no se halló un cráter convencional.",hipotesis:"La explicación más aceptada es la fragmentación aérea de un objeto cósmico.",fuentes:"Expediciones científicas y estudios geofísicos.",estado:"Evento documentado; explicación cósmica ampliamente respaldada.",palabras_clave:["tunguska","siberia","1908"]},
    {id:"wow",titulo:"Señal Wow!",evidencia:"Una señal de radio estrecha e intensa fue detectada por Big Ear en 1977 y no volvió a observarse de forma concluyente.",hipotesis:"Su origen exacto continúa sin resolución definitiva.",fuentes:"Archivo Big Ear y análisis SETI posteriores.",estado:"Señal real; origen desconocido.",palabras_clave:["wow","big ear","seti"]},
    {id:"voynich",titulo:"Manuscrito Voynich",evidencia:"El pergamino fue datado en el siglo XV y contiene escritura sin descifrado consensuado.",hipotesis:"Se investigan lengua, cifrado, autoría y propósito.",fuentes:"Beinecke Library de Yale y estudios de datación.",estado:"Objeto auténtico; contenido sin resolver.",palabras_clave:["voynich","manuscrito","cifrado"]}
  ];
  function log(message,kind="event"){const p=document.createElement("p");p.textContent="["+new Date().toLocaleTimeString("es-CL")+"] "+String(message||"");if(kind==="response")p.classList.add("response");if(logEl.querySelector(".muted"))logEl.replaceChildren();logEl.prepend(p);while(logEl.children.length>20)logEl.lastElementChild.remove();}
  function setConnectionState(state){const labels={online:"ONLINE",connecting:"CONECTANDO",local:"MODO LOCAL"},label=labels[state]||labels.local;connectionStateEl.textContent=label;connectionStateEl.dataset.state=state;statusEl.textContent=label;statusEl.className="status "+(state==="online"?"connected":state==="connecting"?"connecting":"disconnected");$("systemState").textContent=label+(tiktokStatus==="connected"?" · TIKTOK OK":"");}
  function setGenerationState(state){const labels={listening:"ESCUCHANDO",analyzing:"ANALIZANDO",generating:"GENERANDO"};generationStateEl.textContent=labels[state]||labels.listening;generationStateEl.dataset.state=state==="listening"?"idle":"busy";}
  function setVoiceState(state){const labels={ready:"LISTA",speaking:"HABLANDO",cooling:"ENFRIAMIENTO"};voiceStateEl.textContent=labels[state]||labels.ready;voiceStateEl.dataset.state=state==="speaking"?"speaking":"idle";}
  function refreshLocalMode(){localMode=manualLocalMode||automaticLocalMode;modeToggle.textContent=manualLocalMode?"VOLVER A MODO ONLINE":"ACTIVAR MODO LOCAL";modeToggle.setAttribute("aria-pressed",String(manualLocalMode));$("modeState").textContent=localMode?"MODO LOCAL ACTIVO":"MODO ONLINE";$("avatarWrap").classList.toggle("offline",localMode);if(localMode)setConnectionState("local");else if(socket?.connected)setConnectionState("online");}
  function updateMode(){$("app").classList.toggle("live-mode",liveMode);$("liveState").textContent=liveMode?"MODO LIVE":"MODO CONTROL";$("modeSwitch").setAttribute("aria-pressed",String(liveMode));}
  function setLiveStatus(label,kind="system"){$("liveEvent").textContent=label;$("liveEvent").dataset.kind=kind;}
  function normalize(value){return String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9\s-]/g," ").replace(/\s+/g," ").trim();}
  async function loadLocalRecords(){try{const response=await fetch("./expedientes.local.json",{cache:"force-cache"});if(!response.ok)throw new Error("HTTP "+response.status);const data=await response.json();const records=Array.isArray(data)?data:data.expedientes;if(!Array.isArray(records)||!records.length)throw new Error("Base local vacía");localRecords=records;log("Base local cargada: "+records.length+" expedientes.");}catch{localRecords=FALLBACK_RECORDS;log("Base documental completa no disponible; usando respaldo mínimo local.");}}
  function searchLocal(query,limit=4){const q=normalize(query);if(!q)return[];const stop=new Set(["que","como","cuando","donde","para","por","una","uno","los","las","del","con","sobre","entre","este","esta","hay","son","fue","the","and"]);const terms=q.split(" ").filter(word=>word.length>2&&!stop.has(word));return localRecords.map(record=>{const sources=Array.isArray(record.fuentes)?record.fuentes.map(x=>typeof x==="string"?x:x?.titulo||x?.nombre||x?.url).join(" "):String(record.fuentes||"");const fields=[record.titulo,record.categoria,record.ubicacion,record.evidencia,record.hipotesis,record.especulacion,record.estado,sources,...(record.palabras_clave||[])].map(normalize);const title=normalize(record.titulo);let score=title&&q.includes(title)?15:0;for(const term of terms){if(title.split(" ").includes(term))score+=6;if((record.palabras_clave||[]).some(keyword=>normalize(keyword).includes(term)))score+=5;if(fields.some(field=>field.includes(term)))score+=1;}return{record,score};}).filter(item=>item.score>0).sort((a,b)=>b.score-a.score).slice(0,limit).map(item=>item.record);}
  function trimWords(value,maxWords){const words=String(value||"").replace(/\s+/g," ").trim().split(" ").filter(Boolean);return words.length>maxWords?words.slice(0,maxWords).join(" ")+"…":words.join(" ");}
  function formatLocalAnswer(query){const matches=searchLocal(query,3);if(!matches.length)return"No encontré coincidencias suficientes en los expedientes locales. No voy a completar los vacíos con suposiciones; prueba con un nombre, lugar o documento concreto.";const item=matches[0];const source=Array.isArray(item.fuentes)?item.fuentes.map(x=>typeof x==="string"?x:x?.titulo||x?.nombre||x?.url).filter(Boolean).join(", "):item.fuentes;const sentences=[String(item.titulo||"Expediente relacionado")+".",item.evidencia?"La evidencia registrada indica "+trimWords(item.evidencia,17)+".":"",item.hipotesis?"La hipótesis plantea "+trimWords(item.hipotesis,13)+".":"",source?"Fuentes atribuidas: "+trimWords(source,9)+".":item.estado?"Estado: "+trimWords(item.estado,12)+".":""].filter(Boolean);let result=sentences.slice(0,4).join(" ");const words=result.split(/\s+/);if(words.length>60)result=words.slice(0,60).join(" ").replace(/[,:;]$/,"")+".";return result;}
  function loadVoices(){if(!("speechSynthesis"in window))return;voices=window.speechSynthesis.getVoices()||[];const previous=voiceSelect.value;const spanish=voices.map((voice,index)=>({voice,index})).filter(item=>/^es([_-]|$)/i.test(item.voice.lang||""));voiceSelect.replaceChildren();voiceSelect.add(new Option("Automática · español","auto"));spanish.forEach(({voice,index})=>voiceSelect.add(new Option(voice.name+" · "+voice.lang,String(index))));if([...voiceSelect.options].some(option=>option.value===previous))voiceSelect.value=previous;$("voiceStatus").textContent=spanish.length?spanish.length+" voces españolas disponibles. Prioridad automática: español de Chile.":"No se detectó voz española; se usará la voz predeterminada del dispositivo.";}
  function chooseVoice(){if(voiceSelect.value!=="auto"){const selected=voices[Number(voiceSelect.value)];if(selected)return selected;}return voices.find(v=>/^es[-_]cl$/i.test(v.lang||""))||voices.find(v=>/^es[-_]mx$/i.test(v.lang||""))||voices.find(v=>/^es[-_]es$/i.test(v.lang||""))||voices.find(v=>/^es([_-]|$)/i.test(v.lang||""))||null;}
  function sanitizeSpeech(value){return String(value||"").normalize("NFKC").replace(/https?:\/\/\S+|www\.\S+/gi," enlace omitido ").replace(/[\u0000-\u001F\u007F-\u009F]/g," ").replace(/\x60/g," ").replace(/[*_~#>|[\]{}]/g," ").replace(/\p{Extended_Pictographic}/gu," ").replace(/\s+/g," ").trim().slice(0,420);}
  async function requestWakeLock(){if(!audioUnlocked||!("wakeLock"in navigator))return;try{if(wakeLock&&!wakeLock.released)return;wakeLock=await navigator.wakeLock.request("screen");wakeLock.addEventListener("release",()=>{wakeLock=null;});}catch(error){log("Wake Lock no disponible: "+(error?.message||"permiso del navegador"));}}
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&audioUnlocked)void requestWakeLock();});
  function unlockAudio(){audioUnlocked=true;if("speechSynthesis"in window){window.speechSynthesis.resume();const silent=new SpeechSynthesisUtterance("Audio habilitado.");silent.volume=0;silent.lang="es-CL";window.speechSynthesis.speak(silent);loadVoices();}if(socket?.connected)socket.emit("audio_ready");overlay.classList.add("hidden");void requestWakeLock();log("Audio habilitado. Voz seleccionada: "+(chooseVoice()?.name||"automática del teléfono")+".");}
  $("startButton").addEventListener("click",unlockAudio);$("audioUnlock").addEventListener("click",unlockAudio);
  function finishServerAudio(){if(socket?.connected)socket.emit("audio_finished");}
  function speak(text,notifyServer=true){const clean=sanitizeSpeech(text);if(!clean||!audioUnlocked||!("speechSynthesis"in window)){if(notifyServer)finishServerAudio();setVoiceState("ready");return;}if(currentUtterance){localSpeechQueue.push({text:clean,notifyServer});return;}const utterance=new SpeechSynthesisUtterance(clean),voice=chooseVoice();currentUtterance=utterance;utterance.lang=voice?.lang||"es-CL";utterance.voice=voice||null;utterance.rate=1.02;utterance.pitch=0.96;utterance.volume=1;let completed=false;const watchdogMs=Math.min(60000,Math.max(8000,clean.length*105+5000));const complete=reason=>{if(completed)return;completed=true;if(utteranceWatchdog)clearTimeout(utteranceWatchdog);utteranceWatchdog=null;if(currentUtterance===utterance)currentUtterance=null;setVoiceState("cooling");$("avatarWrap").classList.remove("speaking");if(notifyServer)finishServerAudio();if(reason==="watchdog")log("TTS liberado por watchdog; el navegador no confirmó el fin de voz.");if(voiceCooldownTimer)clearTimeout(voiceCooldownTimer);voiceCooldownTimer=setTimeout(()=>{setVoiceState("ready");const next=localSpeechQueue.shift();if(next)speak(next.text,next.notifyServer);},900);};utterance.onstart=()=>{setVoiceState("speaking");$("avatarWrap").classList.add("speaking");$("subtitle").textContent=clean;log("VOZ INICIADA EN EL DISPOSITIVO.");};utterance.onend=()=>complete("end");utterance.onerror=()=>complete("error");utteranceWatchdog=setTimeout(()=>complete("watchdog"),watchdogMs);try{window.speechSynthesis.speak(utterance);}catch(error){complete("error");log("TTS no pudo iniciar: "+(error?.message||"error del navegador"));}}
  function localResponse(query,type="chat"){const actualQuery=String(query||"").trim()||(localRecords[0]?.titulo||"Tunguska");const response=formatLocalAnswer(actualQuery);setGenerationState("listening");setLiveStatus("CONSULTA LOCAL",type);$("captionLabel").textContent="BÚSQUEDA EN EXPEDIENTES";$("subtitle").textContent=response;log("MODO LOCAL · "+actualQuery+" · "+response,"response");speak(response,false);return response;}
  function connect(){if(!controlToken){controlToken=window.prompt("Clave de operador ARCHIVO 33. Se conserva solo durante esta sesión del navegador.")||"";if(controlToken)sessionStorage.setItem("archivo33-control-token",controlToken);}if(!controlToken){automaticLocalMode=true;refreshLocalMode();setConnectionState("local");log("Autenticación de operador pendiente. Introduce la clave para conectar con el backend.");return;}if(typeof window.io!=="function"){automaticLocalMode=true;refreshLocalMode();setConnectionState("local");log("Socket.IO no disponible. Modo local activado.");return;}setConnectionState("connecting");socket=window.io(backendUrl,{auth:{token:controlToken},reconnection:true,reconnectionAttempts:Infinity,reconnectionDelay:1200,reconnectionDelayMax:7000,timeout:7000});socket.on("connect",()=>{void refreshSentinelMini();automaticLocalMode=false;refreshLocalMode();setConnectionState(manualLocalMode?"local":"online");setGenerationState("listening");if(audioUnlocked)socket.emit("audio_ready");log("Backend autenticado y conectado.");});socket.on("disconnect",reason=>{automaticLocalMode=true;refreshLocalMode();setConnectionState("local");setGenerationState("listening");log("Backend desconectado: "+reason+". Expedientes locales disponibles.");});socket.on("connect_error",error=>{if(error?.message==="UNAUTHORIZED"){sessionStorage.removeItem("archivo33-control-token");controlToken="";automaticLocalMode=true;refreshLocalMode();setConnectionState("local");log("ACCESO DENEGADO · La clave de operador fue rechazada. Vuelve a autenticarte.");}else{setConnectionState("connecting");automaticLocalMode=true;refreshLocalMode();log("Reconexión en curso; Modo Local sigue disponible.");}});socket.io.on("reconnect_attempt",()=>setConnectionState("connecting"));socket.on("connection_status",data=>{tiktokStatus=data?.status||"disabled";setLiveStatus(tiktokStatus==="connected"?"TIKTOK LIVE CONECTADO":"BACKEND DISPONIBLE · TIKTOK NO CONECTADO");$("systemState").textContent=(localMode?"MODO LOCAL":"ONLINE")+(tiktokStatus==="connected"?" · TIKTOK OK":" · TIKTOK "+String(tiktokStatus).toUpperCase());});socket.on("chat_received",data=>{const username=String(data?.username||"ESPECTADOR").replace(/^@/,"").slice(0,32);const message=String(data?.text||"").replace(/\s+/g," ").trim().slice(0,100);if(data?.source==="tiktok_live"){receivedChatCount+=1;$("liveChatSignal").textContent="COMENTARIO REAL #"+receivedChatCount+" · @"+username+" · "+message;setLiveStatus("COMENTARIO REAL RECIBIDO","chat");log("TIKTOK CHAT REAL · @"+username+" · "+message);}else{$("liveChatSignal").textContent="SIMULACIÓN · @"+username+" · "+message;setLiveStatus("MENSAJE DE PRUEBA","simulation");log("SIMULACIÓN DE CHAT · @"+username+" · "+message);}});socket.on("queue_update",data=>{$("queueCount").textContent=String(Number(data?.length||0));if(data?.generating)setGenerationState("generating");else if(data?.processing)setGenerationState("analyzing");else setGenerationState("listening");});socket.on("analysis_started",data=>{setGenerationState("analyzing");if(data?.username)$("captionLabel").textContent=String(data.username).toUpperCase();});socket.on("generation_started",()=>setGenerationState("generating"));socket.on("generation_complete",()=>setGenerationState("listening"));socket.on("incoming_event",data=>{setGenerationState("listening");setLiveStatus(String(data?.type||"chat").toUpperCase(),data?.type||"chat");$("captionLabel").textContent=String(data?.username||"ESPECTADOR").toUpperCase();log((data?.type||"CHAT").toUpperCase()+" · "+(data?.username||"Anónimo")+" · "+(data?.text||""));});socket.on("filtered_event",data=>log("CHAT FILTRADO: "+(data?.reason||"spam")));socket.on("queue_rejected",data=>log("MENSAJE DESCARTADO: "+(data?.reason||"cola llena")));socket.on("queue_discarded",data=>log("MENSAJES ANTIGUOS DESCARTADOS: "+(data?.count||0)));socket.on("play_response",data=>{if(localMode){finishServerAudio();return;}$("subtitle").textContent=data?.text||"";$("captionLabel").textContent="EXPEDIENTE C33";log("DIRECTO33: "+(data?.text||""),"response");speak(data?.text||"",true);});socket.on("system_message",message=>log(message));socket.on("simulation_disabled",()=>log("Simulación deshabilitada en este entorno."));socket.on("response_waiting_for_audio",()=>setVoiceState("ready"));}
  function sendSimulation(type,text){if(localMode||!socket?.connected){localResponse(text,type);return;}socket.emit("simulate_event",{type,text});}
  async function askBackend(query){
    const question=String(query||"").trim();
    if(!question){log("Escribe una pregunta antes de enviarla.");return;}
    if(localMode||!controlToken){
      const message="CONSULTA ONLINE NO EJECUTADA · El panel está en MODO LOCAL o no tiene autenticación. Esta prueba no consultó Internet ni el motor del backend.";
      $("subtitle").textContent=message;
      log(message,"event");
      return;
    }
    const button=$("sendTest");
    button.disabled=true;
    button.textContent="CONSULTANDO MOTOR...";
    setGenerationState("analyzing");
    setLiveStatus("CONSULTA DIRECTA AL MOTOR","chat");
    log("CONSULTA ONLINE ENVIADA · "+question);
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),25000);
    try{
      const response=await fetch(backendUrl+"/api/responder",{
        method:"POST",
        headers:{"Content-Type":"application/json","Authorization":"Bearer "+controlToken},
        body:JSON.stringify({query:question}),
        signal:controller.signal,
        cache:"no-store"
      });
      const payload=await response.json().catch(()=>({}));
      if(!response.ok){
        if(response.status===401){
          sessionStorage.removeItem("archivo33-control-token");
          controlToken="";
          automaticLocalMode=true;
          refreshLocalMode();
        }
        throw new Error(payload.message||("HTTP "+response.status));
      }
      if(payload.status!=="ok"||typeof payload.response!=="string"||!payload.response.trim())throw new Error("El backend no entregó una respuesta válida.");
      const answer=payload.response.trim();
      $("subtitle").textContent=answer;
      $("captionLabel").textContent="DIRECTO33 · "+String(payload.provider||"backend").toUpperCase();
      log("DIRECTO33 · "+answer,"response");
      log("Proveedor de respuesta: "+String(payload.provider||"no informado")+". Estado Groq: "+String(payload.groqStatus||"no informado")+".");
      setLiveStatus("RESPUESTA DEL MOTOR RECIBIDA","response");
      if(audioUnlocked)speak(answer,false);
    }catch(error){
      const message=error?.name==="AbortError"?"Tiempo de espera agotado: el motor no respondió en 25 segundos.":"FALLO DE CONSULTA ONLINE · "+String(error?.message||"Error de conexión");
      $("subtitle").textContent=message;
      log(message,"event");
      setLiveStatus("ERROR DE CONSULTA","error");
    }finally{
      clearTimeout(timeout);
      button.disabled=false;
      button.textContent="ENVIAR PREGUNTA";
      setGenerationState("listening");
    }
  }
  $("modeSwitch").addEventListener("click",()=>{liveMode=!liveMode;updateMode();});
  modeToggle.addEventListener("click",()=>{manualLocalMode=!manualLocalMode;refreshLocalMode();log(manualLocalMode?"Modo Local manual activado.":"Modo Online solicitado.");});
  $("localCase").addEventListener("click",()=>localResponse($("testText").value||localRecords[0]?.titulo||"Tunguska","expediente"));
  $("localSearch").addEventListener("click",()=>localResponse($("testText").value,"consulta"));
  document.querySelectorAll("[data-type]").forEach(button=>button.addEventListener("click",()=>sendSimulation(button.dataset.type,$("testText").value||"¿Qué evidencia existe en los expedientes?")));
  $("sendTest").addEventListener("click",()=>void askBackend($("testText").value));
  $("audioTest").addEventListener("click",()=>speak("Sistema de voz de Expediente C33 operativo.",false));
  if("speechSynthesis"in window){loadVoices();window.speechSynthesis.onvoiceschanged=loadVoices;}else $("voiceStatus").textContent="Este navegador no ofrece síntesis de voz.";
  if("serviceWorker"in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));
  window.setInterval(()=>{if(socket?.connected)socket.emit("sentinel_heartbeat",{visibility:document.visibilityState,localMode,tiktokStatus});},15000);
  async function refreshSentinelMini(){
    const el=$("sentinelMini");
    if(!el)return;
    
    try{
      const response=await fetch(backendUrl+"/api/sentinel/status",{headers:controlToken?{Authorization:"Bearer "+controlToken}:{},cache:"no-store"});
      if(!response.ok)throw new Error("HTTP "+response.status);
      const data=await response.json();
      const issues=Array.isArray(data.issues)?data.issues:[];
      const warnings=issues.filter(issue=>issue.severity==="warning"||issue.severity==="critical").length;
      const label=data.severity==="healthy"?"ESTABLE":data.severity==="critical"?"CRÍTICO":"ATENCIÓN";
      const heartbeat=data.frontend?.heartbeatAgeMs;
      el.textContent="CENTINELA 33 · "+label+" · "+warnings+" ALERTAS · "+(heartbeat!==null&&heartbeat<=45000?"LATIDO OK":"LATIDO PENDIENTE");
      el.dataset.state=data.severity||"offline";
    }catch(error){
      el.textContent="CENTINELA 33 · SIN DIAGNÓSTICO · "+(error?.message==="HTTP 401"?"TOKEN INVÁLIDO":"BACKEND NO DISPONIBLE");
      el.dataset.state="offline";
    }
  }
  window.setInterval(()=>void refreshSentinelMini(),15000);
  function tick(){$("clock").textContent=new Intl.DateTimeFormat("es-CL",{timeZone:"America/Santiago",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).format(new Date());}
  tick();window.setInterval(tick,1000);setGenerationState("listening");setVoiceState("ready");setConnectionState("connecting");updateMode();void loadLocalRecords().finally(connect);
})();