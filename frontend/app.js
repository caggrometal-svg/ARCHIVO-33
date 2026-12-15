(() => {
  const isFeaturePreview = ["archivo-33-preview.onrender.com"].includes(window.location.hostname);
  const metaBackendUrl = document.querySelector('meta[name="archivo33-backend-url"]')?.content || "";
  const configuredUrl = String(window.ARCHIVO33_BACKEND_URL || (isFeaturePreview ? "" : metaBackendUrl)).trim();
  const defaultBackendUrl = isFeaturePreview ? "https://archivo-33-tor-staging.onrender.com" : "https://archivo-33-1.onrender.com";
  const backendUrl = configuredUrl.replace(/\/$/, "") || defaultBackendUrl;
  const $ = id => document.getElementById(id);
  const statusEl=$("status"), stateEl=$("systemState"), queueEl=$("queueCount"), logEl=$("log");
  const overlay=$("startOverlay"), voiceSelect=$("voiceSelect"), modeToggle=$("modeToggle");
  let socket=null, audioUnlocked=false, voices=[], tiktokStatus="simulation", backendStatus="connecting";
  let controlToken=sessionStorage.getItem("archivo33-control-token")||"";
  let controlToken=sessionStorage.getItem("archivo33-control-token")||"";
  let localMode=false, liveMode=false, lastLocalCase=-1, currentUtterance=null, wakeLock=null, eventKind="system";
  const LOCAL_CASES=[
    "Expediente local 001. Tunguska dejó registros de una explosión aérea en 1908. La hipótesis principal apunta a un objeto cósmico.",
    "Expediente local 002. La señal Wow fue detectada en 1977. Su origen sigue sin confirmación extraterrestre.",
    "Expediente local 003. El manuscrito Voynich continúa sin descifrado aceptado. La evidencia todavía no cierra el caso.",
    "Expediente local 004. Hessdalen registra luces inusuales. Cada explicación debe contrastarse con mediciones.",
    "Expediente local 005. El caso Dyatlov acumula hipótesis. Los documentos originales importan más que los relatos virales.",
    "Expediente local 006. BLC1 pareció una señal prometedora. El análisis posterior señaló interferencia terrestre.",
    "Expediente local 007. Gobekli Tepe cambió preguntas sobre la prehistoria. Su función sigue bajo estudio arqueológico.",
    "Expediente local 008. Un UAP es algo aún no identificado. La etiqueta no demuestra un origen extraordinario.",
    "Expediente local 009. Los archivos desclasificados existen. Fecha, procedencia y contexto determinan lo que realmente prueban.",
    "Expediente local 010. Las líneas de Nazca son geoglifos verificables. Su interpretación exige evidencia arqueológica.",
    "Expediente local 011. Hay lagos bajo el hielo antártico. El hallazgo científico no necesita adornos.",
    "Expediente local 012. Los mapas antiguos deben leerse en su época. Una semejanza no demuestra tecnología perdida.",
    "Expediente local 013. Los estallidos rápidos de radio llegan desde el espacio profundo. Algunos tienen origen natural conocido.",
    "Expediente local 014. Una anomalía merece investigación. Una conclusión exige pruebas reproducibles.",
    "Expediente local 015. Cuestiona también la versión oficial. Busca documentos primarios y separa hechos de hipótesis."
  ];
  function log(message,kind="event"){
    const p=document.createElement("p");p.textContent="["+new Date().toLocaleTimeString("es-CL")+"] "+message;
    if(kind==="response")p.classList.add("response");if(logEl.querySelector(".muted"))logEl.replaceChildren();
    logEl.prepend(p);while(logEl.children.length>20)logEl.lastElementChild.remove();
  }
  function logSources(sources){
    if(!Array.isArray(sources)||!sources.length)return;
    const p=document.createElement("p");
    p.className="muted source-list";
    p.textContent="FUENTES CONSULTADAS: ";
    sources.slice(0,6).forEach((source,index)=>{
      try{
        const url=new URL(source.url);
        if(!["http:","https:"].includes(url.protocol))return;
        if(index)p.appendChild(document.createTextNode(" · "));
        const link=document.createElement("a");
        link.href=url.href;link.target="_blank";link.rel="noopener noreferrer";
        link.textContent=(source.title||"Fuente "+(index+1))+" ["+(source.source||"web")+"]";
        p.appendChild(link);
      }catch{}
    });
    if(p.childElementCount){
      logEl.prepend(p);
      while(logEl.children.length>20)logEl.lastElementChild.remove();
    }
  }
  function renderSources(sources,research={}){
    const panel=$("researchResults"),status=$("searchStatus");
    if(!panel||!status)return;
    panel.replaceChildren();
    const valid=(Array.isArray(sources)?sources:[]).filter(source=>{
      try{return ["http:","https:"].includes(new URL(source.url).protocol);}catch{return false;}
    }).slice(0,6);
    if(!valid.length){
      status.textContent=research?.attempted?"BÚSQUEDA REALIZADA · SIN FUENTES":"SIN BÚSQUEDA WEB";
      const empty=document.createElement("p");empty.className="muted";
      empty.textContent="No se recibieron referencias web en este evento.";
      panel.appendChild(empty);return;
    }
    const providers=research?.providers?.length?research.providers:[...new Set(valid.map(source=>String(source.source||"Web").split(" · ")[0]))];
    status.textContent=valid.length+" FUENTES · "+providers.join(" / ").toUpperCase();
    for(const source of valid){
      const card=document.createElement("article");card.className="research-source";
      const provider=document.createElement("span");provider.className="research-provider";
      provider.textContent=String(source.source||"WEB").toUpperCase();
      const link=document.createElement("a");link.href=new URL(source.url).href;
      link.target="_blank";link.rel="noopener noreferrer";
      link.textContent=source.title||"Abrir fuente";
      const extract=document.createElement("p");extract.textContent=source.extract||"Sin extracto disponible.";
      card.append(provider,link,extract);panel.appendChild(card);
    }
  }
  function updateMode(){
    $("app").classList.toggle("live-mode",liveMode);
    $("liveState").textContent=liveMode?"MODO LIVE":"MODO CONTROL";
    $("modeSwitch").setAttribute("aria-pressed",String(liveMode));
  }
  function setLiveStatus(label){$("liveEvent").textContent=label;$("liveEvent").dataset.kind=eventKind;}
  function setBackendStatus(status){
    backendStatus=status;const labels={connecting:"CONECTANDO",connected:"EN VIVO",disconnected:"CONTINGENCIA"};
    statusEl.textContent=labels[status]||"CONTINGENCIA";statusEl.className="status "+status;
    stateEl.textContent=status==="connected"?(tiktokStatus==="connected"?"TIKTOK LIVE CONECTADO":"BACKEND CONECTADO · TIKTOK EN SIMULACIÓN"):status==="connecting"?"REINTENTANDO CONEXIÓN":"SIN SERVIDOR · EXPEDIENTES LOCALES";
    if(status!=="connected"){setLiveStatus(status==="connecting"?"CONECTANDO":"CONTINGENCIA");$("avatarWrap").classList.toggle("offline",status==="disconnected");}
    else {$("avatarWrap").classList.remove("offline");setLiveStatus(tiktokStatus==="connected"?"EN VIVO":"SISTEMA CONECTADO");}
    $("modeState").textContent=localMode?"MODO LOCAL ACTIVO":status==="connected"?"MODO ONLINE":"CONTINGENCIA LOCAL";
  }
  function loadVoices(){
    voices=window.speechSynthesis?.getVoices?.()||[];const previous=voiceSelect.value;
    const spanish=voices.map((voice,index)=>({voice,index})).filter(x=>/^es([_-]|$)/i.test(x.voice.lang||""));
    voiceSelect.replaceChildren();voiceSelect.disabled=false;
    voiceSelect.add(new Option("Automática · español", "auto"));
    spanish.forEach(({voice,index})=>voiceSelect.add(new Option(voice.name+" · "+voice.lang,String(index))));
    if([...voiceSelect.options].some(o=>o.value===previous))voiceSelect.value=previous;
    $("voiceStatus").textContent=spanish.length?spanish.length+" voz o voces en español disponibles.":"No se detectó voz española; se usará la voz predeterminada del teléfono.";
  }
  if("speechSynthesis"in window){loadVoices();window.speechSynthesis.onvoiceschanged=loadVoices;}
  function chooseVoice(){
    if(voiceSelect.value!=="auto"){const v=voices[Number(voiceSelect.value)];if(v)return v;}
    return voices.find(v=>/^es[-_]cl$/i.test(v.lang))||voices.find(v=>/^es([_-]|$)/i.test(v.lang))||null;
  }
  function sanitize(value){
    return String(value||"").normalize("NFKC").replace(/[\u0000-\u001F\u007F-\u009F]/g," ")
      .replace(/\p{Extended_Pictographic}/gu,"").replace(/https?:\/\/\S+/gi,"")
      .replace(/[<>{}\[\]_*~|\\`]/g,"").replace(/[^\p{L}\p{N}\p{P}\p{Zs}¿¡]/gu,"")
      .replace(/\s+/g," ").trim().slice(0,220);
  }
  async function requestWakeLock(){
    if(!("wakeLock"in navigator))return;
    try{wakeLock=await navigator.wakeLock.request("screen");wakeLock.addEventListener("release",()=>{wakeLock=null;});}
    catch(error){log("No se pudo mantener la pantalla activa: "+(error?.message||"permiso no disponible"));}
  }
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&audioUnlocked&&!wakeLock)void requestWakeLock();});
  function unlockAudio(){
    if("speechSynthesis"in window){window.speechSynthesis.resume();const u=new SpeechSynthesisUtterance("Audio habilitado.");u.volume=0;u.lang="es-CL";window.speechSynthesis.speak(u);loadVoices();}
    audioUnlocked=true;overlay.classList.add("hidden");void requestWakeLock();log("Audio activado. Voz: "+(chooseVoice()?.name||"predeterminada del dispositivo")+".");
  }
  $("startButton").addEventListener("click",unlockAudio);$("audioUnlock").addEventListener("click",unlockAudio);
  function finishAudio(){socket?.emit("audio_finished");}
  function setSpeaking(active){$("avatarWrap").classList.toggle("speaking",active);}
  function speak(text,notifyServer=true,type="chat"){
    const clean=sanitize(text);
    if(!audioUnlocked||!("speechSynthesis"in window)||!clean){if(notifyServer)finishAudio();$("subtitle").textContent=clean||"ACTIVA EL AUDIO";return;}
    const utterance=new SpeechSynthesisUtterance(clean),voice=chooseVoice();currentUtterance=utterance;
    utterance.lang=voice?.lang||"es-CL";utterance.voice=voice||null;utterance.rate=0.98;utterance.pitch=0.94;
    utterance.onstart=()=>{setSpeaking(true);$("subtitle").textContent=clean;};
    utterance.onboundary=()=>setSpeaking(true);
    const complete=()=>{setSpeaking(false);if(currentUtterance===utterance)currentUtterance=null;if(notifyServer)finishAudio();};
    utterance.onend=complete;utterance.onerror=complete;
    if(type==="gift"){ $("avatarWrap").classList.add("gift"); window.setTimeout(()=>$("avatarWrap").classList.remove("gift"),1800); }
    window.speechSynthesis.speak(utterance);
  }
  function localResponse(type,text){
    const pool=LOCAL_CASES.map((_,i)=>i).filter(i=>i!==lastLocalCase),index=pool[Math.floor(Math.random()*pool.length)]??0;
    lastLocalCase=index;const response=LOCAL_CASES[index];eventKind=type;setLiveStatus(type.toUpperCase());
    $("captionLabel").textContent="EXPEDIENTE "+String(index+1).padStart(3,"0");$("subtitle").textContent=response;
    log("CONTINGENCIA "+type.toUpperCase()+": "+response,"response");speak(response,false,type);
  }
  function connect(){
    setBackendStatus("connecting");
    if(typeof window.io!=="function"){setBackendStatus("disconnected");log("Socket.IO no disponible. Contingencia local activa.");return;}
    socket=window.io(backendUrl,{reconnection:true,reconnectionAttempts:Infinity,reconnectionDelay:1500,reconnectionDelayMax:8000,timeout:8000});
    socket.on("connect",()=>{setBackendStatus("connected");log("Backend conectado.");});
    socket.on("disconnect",reason=>{setBackendStatus("disconnected");log("Backend desconectado: "+reason);});
    socket.on("connect_error",error=>{setBackendStatus("connecting");log("Reconectando: "+(error.message||"sin respuesta"));});
    socket.io.on("reconnect_attempt",()=>setBackendStatus("connecting"));
    socket.on("connection_status",data=>{tiktokStatus=data?.status||"simulation";if(socket.connected)setBackendStatus("connected");});
    socket.on("queue_update",data=>queueEl.textContent=data?.length??0);
    socket.on("incoming_event",data=>{eventKind=data.type||"chat";setLiveStatus(eventKind.toUpperCase());$("captionLabel").textContent=(data.username||"USUARIO").toUpperCase();log(eventKind.toUpperCase()+" · "+(data.username||"Anónimo")+" · "+(data.text||""));logSources(data.sources);renderSources(data.sources,data.research);});
    socket.on("filtered_event",data=>log("CHAT FILTRADO: "+(data.reason||"spam")));
    socket.on("queue_rejected",data=>log("EVENTO RECHAZADO: cola llena ("+data.type+")."));
    socket.on("play_response",data=>{
      if(localMode){socket.emit("audio_finished");return;}
      $("subtitle").textContent=data.text||"";$("captionLabel").textContent="EXPEDIENTE C33";
      log("ARCHIVO C33: "+data.text,"response");renderSources(data.sources,data.research);speak(data.text,true,data.type);
    });
    socket.on("system_message",message=>log(message));
  }
  function sendSimulation(type,text){
    if(localMode||!socket?.connected){localResponse(type,text);return;}
    socket.emit("simulate_event",{type,text});
  }
  async function askBackend(question){
    const query=String(question||"").trim();
    if(!query){log("Escribe una pregunta antes de enviarla.");return;}
    if(localMode){log("MODO LOCAL: consulta online no ejecutada.");return;}
    if(!controlToken){
      controlToken=String(window.prompt("Introduce CONTROL_TOKEN para autorizar la consulta:")||"").trim();
      if(!controlToken){log("Consulta no enviada: falta autorización del operador.");return;}
      sessionStorage.setItem("archivo33-control-token",controlToken);
    }
    const button=$("sendTest"),previous=button.textContent,controller=new AbortController();
    button.disabled=true;button.textContent="CONSULTANDO…";setLiveStatus("CONSULTA DIRECTA33");
    const timeout=window.setTimeout(()=>controller.abort(),25000);
    const headers={"authorization":"Bearer "+controlToken};
    try{
      const authCheck=await fetch(backendUrl+"/api/centinela/status",{headers,cache:"no-store",signal:controller.signal});
      if(!authCheck.ok){
        controlToken="";sessionStorage.removeItem("archivo33-control-token");
        throw new Error("CONTROL_TOKEN rechazado por Centinela33");
      }
      const response=await fetch(backendUrl+"/api/responder",{
        method:"POST",cache:"no-store",signal:controller.signal,
        headers:{...headers,"content-type":"application/json"},
        body:JSON.stringify({query})
      });
      const payload=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(payload.code||payload.message||"HTTP "+response.status);
      const answer=String(payload.response||"").trim();
      if(!answer)throw new Error("El backend devolvió una respuesta vacía.");
      $("captionLabel").textContent="DIRECTO33 · RESPUESTA";
      $("subtitle").textContent=answer;
      log("CONSULTA MANUAL: "+answer,"response");
      logSources(payload.sources);renderSources(payload.sources,payload.research);
      if(audioUnlocked)speak(answer,false,"chat");
    }catch(error){
      log("CONSULTA NO COMPLETADA: "+(error.name==="AbortError"?"tiempo de espera agotado":error.message));
      $("searchStatus").textContent="CONSULTA NO COMPLETADA";
    }finally{
      window.clearTimeout(timeout);button.disabled=false;button.textContent=previous;
    }
  }
  async function askBackend(question){
    const query=String(question||"").trim();
    if(!query){log("Escribe una pregunta antes de enviarla.");return;}
    if(localMode){log("MODO LOCAL: consulta online no ejecutada.");return;}
    if(!controlToken){
      controlToken=String(window.prompt("Introduce CONTROL_TOKEN para autorizar la consulta:")||"").trim();
      if(!controlToken){log("Consulta no enviada: falta autorización del operador.");return;}
      sessionStorage.setItem("archivo33-control-token",controlToken);
    }
    const button=$("sendTest"),previous=button.textContent,controller=new AbortController();
    button.disabled=true;button.textContent="CONSULTANDO…";setLiveStatus("CONSULTA DIRECTA33");
    const timeout=window.setTimeout(()=>controller.abort(),25000);
    try{
      const response=await fetch(backendUrl+"/api/responder",{
        method:"POST",cache:"no-store",signal:controller.signal,
        headers:{"content-type":"application/json","authorization":"Bearer "+controlToken},
        body:JSON.stringify({query})
      });
      const payload=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(payload.code||payload.message||"HTTP "+response.status);
      const answer=String(payload.response||"").trim();
      if(!answer)throw new Error("El backend devolvió una respuesta vacía.");
      $("captionLabel").textContent="DIRECTO33 · RESPUESTA";
      $("subtitle").textContent=answer;
      log("CONSULTA MANUAL: "+answer,"response");
      logSources(payload.sources);renderSources(payload.sources,payload.research);
      const providers=(payload.research?.providers||[]).join(" / ").toUpperCase();
      if(payload.research?.attempted&&!providers)$("searchStatus").textContent="BÚSQUEDA REALIZADA · SIN PROVEEDORES CON RESULTADOS";
      if(audioUnlocked)speak(answer,false,"chat");
    }catch(error){
      log("CONSULTA NO COMPLETADA: "+(error.name==="AbortError"?"tiempo de espera agotado":error.message));
      $("searchStatus").textContent="CONSULTA NO COMPLETADA";
    }finally{
      window.clearTimeout(timeout);button.disabled=false;button.textContent=previous;
    }
  }
  $("modeSwitch").addEventListener("click",()=>{liveMode=!liveMode;updateMode();});
  modeToggle.addEventListener("click",()=>{localMode=!localMode;modeToggle.textContent=localMode?"VOLVER A MODO ONLINE":"ACTIVAR MODO LOCAL";modeToggle.setAttribute("aria-pressed",String(localMode));$("modeState").textContent=localMode?"MODO LOCAL ACTIVO":"MODO ONLINE";log(localMode?"Contingencia local activada.":"Modo online seleccionado.");});
  $("localCase").addEventListener("click",()=>localResponse("expediente","lectura local"));
  document.querySelectorAll("[data-type]").forEach(button=>button.addEventListener("click",()=>sendSimulation(button.dataset.type,$("testText").value||"Evento de prueba")));
  $("sendTest").addEventListener("click",()=>askBackend($("testText").value||"¿Qué sabemos?"));
  $("openCentinela").addEventListener("click",()=>window.open(backendUrl+"/centinela","_blank","noopener,noreferrer"));
  $("audioTest").addEventListener("click",()=>speak("Sistema de voz de Expediente C33 operativo.",false));
  const torResult=$("torResult");
  async function checkTor(){
    torResult.textContent="Comprobando conexión Tor desde el backend...";
    try{
      const response=await fetch(backendUrl+"/api/tor/status",{headers:{accept:"application/json"}});
      const data=await response.json();
      if(!response.ok)throw new Error(data.code||"TOR_UNAVAILABLE");
      torResult.textContent=data.isTor
        ?"TOR CONFIRMADO · IP DE SALIDA: "+(data.exitIp||"no informada")
        :"El proxy respondió, pero Tor no confirmó la salida. IP: "+(data.exitIp||"no informada");
    }catch(error){torResult.textContent="TOR NO DISPONIBLE: "+(error.message||"sin conexión");}
  }
  async function fetchOnion(){
    const url=$("onionUrl").value.trim();
    if(!url){torResult.textContent="Introduce una dirección .onion v3.";return;}
    torResult.textContent="Abriendo sitio .onion mediante Tor...";
    try{
      const response=await fetch(backendUrl+"/api/tor/fetch",{
        method:"POST",headers:{"content-type":"application/json","accept":"application/json"},
        body:JSON.stringify({url})
      });
      const data=await response.json();
      if(!response.ok)throw new Error(data.code||data.message||"TOR_FETCH_FAILED");
      torResult.textContent="FUENTE: "+data.url+"\nHTTP: "+data.status+"\n\n"+data.text;
    }catch(error){torResult.textContent="NO SE PUDO ABRIR: "+(error.message||"error de conexión");}
  }
  $("torStatus").addEventListener("click",checkTor);
  $("torFetch").addEventListener("click",fetchOnion);
  function tick(){$("clock").textContent=new Intl.DateTimeFormat("es-CL",{timeZone:"America/Santiago",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).format(new Date());}
  tick();setInterval(tick,1000);updateMode();connect();
})();
