(() => {
  const configuredUrl = String(window.ARCHIVO33_BACKEND_URL || document.querySelector('meta[name="archivo33-backend-url"]')?.content || "").trim();
  const backendUrl = configuredUrl.replace(/\/$/, "") || "https://archivo-33-1.onrender.com";
  const $ = id => document.getElementById(id);
  const statusEl=$("status"), stateEl=$("systemState"), queueEl=$("queueCount"), logEl=$("log");
  const overlay=$("startOverlay"), voiceSelect=$("voiceSelect"), modeToggle=$("modeToggle");
  let socket=null, audioUnlocked=false, voices=[], tiktokStatus="simulation", backendStatus="connecting";
  let controlToken=sessionStorage.getItem("archivo33-control-token")||"";
  let publicLiveEnabled=false;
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
    if(status!=="connected"){
      setLiveStatus(status==="connecting"?"CONECTANDO":"CONTINGENCIA");
      $("avatarWrap").classList.toggle("offline",status==="disconnected");
      setListening(false);setThinking(false);
    }else{
      $("avatarWrap").classList.remove("offline");
      setLiveStatus(tiktokStatus==="connected"?"EN VIVO":"SISTEMA CONECTADO");
      setListening(tiktokStatus==="connected");
    }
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
    audioUnlocked=true;if(socket?.connected)socket.emit("audio_ready");overlay.classList.add("hidden");void requestWakeLock();log("Audio activado. Voz: "+(chooseVoice()?.name||"predeterminada del dispositivo")+".");
  }
  $("startButton").addEventListener("click",unlockAudio);$("audioUnlock").addEventListener("click",unlockAudio);
  function finishAudio(){socket?.emit("audio_finished");}
  function setThinking(active){
    const avatar=$("avatarWrap");avatar.classList.toggle("thinking",active);
    if(active)avatar.classList.remove("listening");
  }
  function setListening(active){
    const avatar=$("avatarWrap");avatar.classList.toggle("listening",active);
    if(active)avatar.classList.remove("thinking");
  }
  function setSpeaking(active){
    const avatar=$("avatarWrap");avatar.classList.toggle("speaking",active);
    if(active){avatar.classList.remove("thinking","listening");}
    else if(backendStatus==="connected"&&tiktokStatus==="connected")setListening(true);
  }
  function speak(text,notifyServer=true,type="chat"){
    const clean=sanitize(text);
    if(!audioUnlocked||!("speechSynthesis"in window)||!clean){
      setThinking(false);if(notifyServer)finishAudio();$("subtitle").textContent=clean||"ACTIVA EL AUDIO";return;
    }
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
    if(!controlToken){
      controlToken=window.prompt("Introduce el CONTROL_TOKEN configurado en Render. No lo compartas ni lo publiques.")||"";
      if(controlToken)sessionStorage.setItem("archivo33-control-token",controlToken);
    }
    if(!controlToken){setBackendStatus("disconnected");log("Sesión no autorizada. El panel queda en modo local.");return;}
    socket=window.io(backendUrl,{auth:{token:controlToken},reconnection:true,reconnectionAttempts:Infinity,reconnectionDelay:1500,reconnectionDelayMax:8000,timeout:8000});
    socket.on("connect",()=>{setBackendStatus("connected");if(audioUnlocked)socket.emit("audio_ready");log("Backend conectado.");});
    socket.on("disconnect",reason=>{setBackendStatus("disconnected");log("Backend desconectado: "+reason);});
    socket.on("connect_error",error=>{
      if(error?.message==="UNAUTHORIZED"){
        sessionStorage.removeItem("archivo33-control-token");controlToken="";
        setBackendStatus("disconnected");log("Token rechazado. Recarga e introduce el CONTROL_TOKEN correcto.");
      }else{setBackendStatus("connecting");log("Reconectando: "+(error.message||"sin respuesta"));}
    });
    socket.io.on("reconnect_attempt",()=>setBackendStatus("connecting"));
    socket.on("connection_status",data=>{
      tiktokStatus=data?.status||"simulation";
      publicLiveEnabled=data?.publicLiveEnabled===true&&tiktokStatus==="connected";
      if(socket.connected)setBackendStatus("connected");
    });
    socket.on("queue_update",data=>queueEl.textContent=data?.length??0);
    socket.on("incoming_event",data=>{
      eventKind=data.type||"chat";setLiveStatus(eventKind.toUpperCase());
      $("captionLabel").textContent=(data.username||"USUARIO").toUpperCase();
      if(data.gated){log("LIVE retenido por compuerta: "+(data.text||""));return;}
      if(data.ignored){log("CHAT recibido, sin pregunta directa: "+(data.username||"Anónimo")+" · "+(data.text||""));return;}
      setThinking(true);
      log(eventKind.toUpperCase()+" · "+(data.username||"Anónimo")+" · "+(data.text||""));
    });
    socket.on("filtered_event",data=>log("CHAT FILTRADO: "+(data.reason||"spam")));
    socket.on("queue_rejected",data=>log("EVENTO RECHAZADO: cola llena ("+data.type+")."));
    socket.on("play_response",data=>{
      setThinking(false);
      if(localMode){socket.emit("audio_finished");return;}
      $("subtitle").textContent=data.text||"";$("captionLabel").textContent="EXPEDIENTE C33";
      log("ARCHIVO C33: "+data.text,"response");speak(data.text,true,data.type);
    });
    socket.on("system_message",message=>log(message));
    socket.on("simulation_disabled",()=>log("Simulación deshabilitada en producción; activa ENABLE_SIMULATION_ENDPOINT solo para pruebas controladas."));
  }
  function sendSimulation(type,text){
    if(localMode||!socket?.connected){localResponse(type,text);return;}
    socket.emit("simulate_event",{type,text});
  }
  $("modeSwitch").addEventListener("click",()=>{
    if(!liveMode&&!publicLiveEnabled){log("LIVE público bloqueado: falta habilitación operativa del backend.");return;}
    liveMode=!liveMode;updateMode();
  });
  modeToggle.addEventListener("click",()=>{localMode=!localMode;modeToggle.textContent=localMode?"VOLVER A MODO ONLINE":"ACTIVAR MODO LOCAL";modeToggle.setAttribute("aria-pressed",String(localMode));$("modeState").textContent=localMode?"MODO LOCAL ACTIVO":"MODO ONLINE";log(localMode?"Contingencia local activada.":"Modo online seleccionado.");});
  $("localCase").addEventListener("click",()=>localResponse("expediente","lectura local"));
  document.querySelectorAll("[data-type]").forEach(button=>button.addEventListener("click",()=>sendSimulation(button.dataset.type,$("testText").value||"Evento de prueba")));
  $("sendTest").addEventListener("click",()=>sendSimulation("chat",$("testText").value||"¿Qué sabemos?"));
  $("audioTest").addEventListener("click",()=>speak("Sistema de voz de Expediente C33 operativo.",false));
  function tick(){$("clock").textContent=new Intl.DateTimeFormat("es-CL",{timeZone:"America/Santiago",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).format(new Date());}
  tick();setInterval(tick,1000);updateMode();connect();
})();
