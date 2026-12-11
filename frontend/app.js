(() => {
  const configuredUrl = String(window.ARCHIVO33_BACKEND_URL || document
    .querySelector('meta[name="archivo33-backend-url"]')?.content || "").trim();
  const isLocal = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  const backendUrl = configuredUrl
    ? configuredUrl.replace(/\/$/, "")
    : (isLocal ? "http://localhost:3000" : "https://archivo-33-1.onrender.com");

  const statusEl = document.getElementById("status");
  const stateEl = document.getElementById("systemState");
  const queueEl = document.getElementById("queueCount");
  const logEl = document.getElementById("log");
  const overlay = document.getElementById("startOverlay");
  const voiceSelect = document.getElementById("voiceSelect");
  const modeToggle = document.getElementById("modeToggle");
  const modeState = document.getElementById("modeState");
  let socket = null;
  let audioUnlocked = false;
  let voices = [];
  let tiktokStatus = "simulation";
  let backendStatus = "connecting";
  let localMode = false;
  let lastLocalCase = -1;
  const localHistory = [];
  const LOCAL_CASES = [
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

  function addLog(message, kind = "event") {
    const paragraph = document.createElement("p");
    paragraph.textContent = "[" + new Date().toLocaleTimeString("es-CL") + "] " + message;
    if (kind === "response") paragraph.style.borderLeftColor = "#FF003C";
    if (logEl.querySelector(".muted")) logEl.replaceChildren();
    logEl.prepend(paragraph);
    while (logEl.children.length > 24) logEl.lastElementChild.remove();
  }

  function updateModeUI() {
    modeState.textContent = localMode ? "MODO LOCAL ACTIVO" :
      (backendStatus === "connected" ? "MODO ONLINE" : "MODO LOCAL DISPONIBLE");
    modeToggle.textContent = localMode ? "VOLVER A MODO ONLINE" : "ACTIVAR MODO LOCAL";
    modeToggle.setAttribute("aria-pressed", String(localMode));
  }

  function setBackendStatus(status) {
    const labels = {
      connecting: "CONECTANDO",
      connected: "CONECTADO",
      disconnected: "DESCONECTADO"
    };
    backendStatus = labels[status] ? status : "disconnected";
    statusEl.textContent = labels[backendStatus];
    statusEl.className = "status " + backendStatus;
    if (backendStatus === "connected") {
      stateEl.textContent = "BACKEND OK · " +
        (tiktokStatus === "connected" ? "TIKTOK LIVE CONECTADO" : "TIKTOK LIVE EN SIMULACIÓN");
    } else if (backendStatus === "connecting") {
      stateEl.textContent = "REINTENTANDO CONEXIÓN · MODO LOCAL DISPONIBLE";
    } else {
      stateEl.textContent = "SIN SERVIDOR · MODO LOCAL DISPONIBLE";
    }
    updateModeUI();
  }

  function isSpanishVoice(voice) {
    return voice.lang?.toLowerCase().startsWith("es");
  }

  function isLikelyMaleVoice(voice) {
    return /male|masculin|jorge|pablo|diego|carlos|miguel|andres|andrés|juan|david|raul|raúl|enrique|jorge/i.test(voice.name || "");
  }

  function loadVoices() {
    voices = window.speechSynthesis?.getVoices?.() || [];
    if (!voiceSelect) return;
    const selected = voiceSelect.value;
    const spanishVoices = voices
      .map((voice, index) => ({ voice, index }))
      .filter(({ voice }) => isSpanishVoice(voice));
    voiceSelect.replaceChildren();
    voiceSelect.add(new Option("Automática · masculina preferida", "auto"));
    spanishVoices.forEach(({ voice, index }) => {
      const genderHint = isLikelyMaleVoice(voice) ? " · posible masculina" : "";
      voiceSelect.add(new Option(voice.name + " (" + voice.lang + genderHint + ")", String(index)));
    });
    voiceSelect.disabled = spanishVoices.length === 0;
    updateVoiceStatus(spanishVoices.length > 0);
    if ([...voiceSelect.options].some(option => option.value === selected)) voiceSelect.value = selected;
  }

  function updateVoiceStatus(available) {
    const status = document.getElementById("voiceStatus");
    if (!status) return;
    status.textContent = available
      ? "Voces en español disponibles. Se prioriza una voz masculina cuando puede identificarse."
      : "Android no informa voces en español. Revisa el motor de texto a voz del teléfono.";
    status.dataset.available = String(available);
  }

  if ("speechSynthesis" in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  function chooseVoice() {
    if (voiceSelect?.value && voiceSelect.value !== "auto") {
      const selected = voices[Number(voiceSelect.value)];
      if (selected && isSpanishVoice(selected)) return selected;
    }
    const spanish = voices.filter(isSpanishVoice);
    const languagePriority = ["es-cl", "es-mx", "es-us", "es-es"];
    for (const language of languagePriority) {
      const group = spanish.filter(item => item.lang?.toLowerCase().replace("_", "-") === language);
      const male = group.find(isLikelyMaleVoice);
      if (male) return male;
      if (group.length) return group[0];
    }
    return spanish.find(isLikelyMaleVoice) || spanish[0] || null;
  }


  function sanitizeSpeech(value = "") {
    return String(value)
      .normalize("NFKC")
      .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
      .replace(/\p{Extended_Pictographic}/gu, "")
      .replace(/https?:\/\/\S+/gi, "enlace")
      .replace(/[<>{}\[\]_*~|\\]/g, "")
      .replace(/\x60/g, "")
      .replace(/[^\p{L}\p{N}\p{P}\p{Zs}¿¡]/gu, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 220);
  }
  function finishAudio() {
    socket?.emit("audio_finished");
  }

  function unlockAudio() {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.resume();
      const unlock = new SpeechSynthesisUtterance("Audio habilitado.");
      unlock.lang = "es-CL";
      unlock.volume = 0;
      window.speechSynthesis.speak(unlock);
      loadVoices();
    }
    audioUnlocked = true;
    overlay.classList.add("hidden");
    const voice = chooseVoice();
    addLog("Audio habilitado. Voz: " + (voice?.name || "español predeterminado") + ".");
  }

  document.getElementById("startButton").addEventListener("click", unlockAudio);
  document.getElementById("audioUnlock").addEventListener("click", unlockAudio);

  function speak(text, notifyServer = true) {
    if (!audioUnlocked || !("speechSynthesis" in window)) {
      addLog("Pulsa ACTIVAR AUDIO para escuchar las respuestas.");
      if (notifyServer) finishAudio();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(sanitizeSpeech(text));
    const voice = chooseVoice();
    if (!voice) {
      addLog("No hay una voz española instalada; se usará la voz predeterminada del dispositivo.");
    }
    let completed = false;
    const complete = () => {
      if (completed) return;
      completed = true;
      if (notifyServer) finishAudio();
    };
    utterance.lang = voice?.lang || "es-ES";
    utterance.pitch = 0.85;
    utterance.rate = 1.05;
    if (voice) utterance.voice = voice;
    utterance.onend = complete;
    utterance.onerror = complete;
    window.speechSynthesis.speak(utterance);
  }

  function localResponse(type, text) {
    const indexPool = LOCAL_CASES.map((_, index) => index).filter(index => index !== lastLocalCase);
    const index = indexPool[Math.floor(Math.random() * indexPool.length)] ?? 0;
    lastLocalCase = index;
    const response = LOCAL_CASES[index];
    localHistory.push({ type, text: String(text || "").slice(0, 100), response });
    if (localHistory.length > 8) localHistory.shift();
    addLog("CONTINGENCIA " + type.toUpperCase() + ": " + response, "response");
    speak(response, false);
  }

  function connect() {
    setBackendStatus("connecting");
    if (typeof window.io !== "function") {
      setBackendStatus("disconnected");
      addLog("Socket.IO no disponible. Puedes usar expedientes locales.");
      return;
    }
    socket = window.io(backendUrl, {
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 8000,
      timeout: 8000
    });
    socket.on("connect", () => {
      setBackendStatus("connected");
      addLog("Backend conectado: " + backendUrl);
    });
    socket.on("disconnect", reason => {
      setBackendStatus("disconnected");
      addLog("Backend desconectado (" + reason + "). Modo local disponible.");
    });
    socket.on("connect_error", error => {
      setBackendStatus("connecting");
      addLog("Reconectando: " + (error.message || "sin respuesta") + ".");
    });
    socket.io.on("reconnect_attempt", attempt => {
      setBackendStatus("connecting");
      if (attempt === 1 || attempt % 5 === 0) addLog("Intento de reconexión " + attempt + ".");
    });
    socket.on("connection_status", data => {
      tiktokStatus = data?.status || "simulation";
      if (socket.connected) setBackendStatus("connected");
    });
    socket.on("queue_update", data => {
      queueEl.textContent = data?.length ?? 0;
    });
    socket.on("incoming_event", data => {
      addLog((data.type || "evento").toUpperCase() + " · " +
        (data.username || "Anónimo") + " · " + (data.text || ""));
    });
    socket.on("filtered_event", data => {
      addLog("CHAT FILTRADO: " + (data.reason || "spam"));
    });
    socket.on("queue_rejected", data => {
      addLog("EVENTO RECHAZADO: cola llena (" + data.type + ").");
    });
    socket.on("play_response", data => {
      if (localMode) {
        addLog("Respuesta del servidor omitida: modo local activo.");
        socket.emit("audio_finished");
        return;
      }
      addLog("ARCHIVO 33: " + data.text, "response");
      speak(data.text);
    });
    socket.on("system_message", message => addLog(message));
  }

  function sendSimulation(type, text) {
    if (localMode || !socket?.connected) {
      if (!localMode) addLog("Servidor no disponible. Respuesta local activada para este evento.");
      localResponse(type, text);
      return;
    }
    socket.emit("simulate_event", { type, text });
  }

  modeToggle.addEventListener("click", () => {
    localMode = !localMode;
    updateModeUI();
    addLog(localMode ? "Modo local activado. No consume Groq ni requiere conexión." : "Modo online seleccionado.");
  });

  document.getElementById("localCase").addEventListener("click", () => {
    localResponse("expediente", "lectura local");
  });

  document.querySelectorAll("[data-type]").forEach(button => {
    button.addEventListener("click", () => {
      const type = button.dataset.type;
      sendSimulation(type, document.getElementById("testText").value || "Evento de prueba");
      if (localMode || !socket?.connected) return;
      addLog("Simulación solicitada: " + type.toUpperCase());
    });
  });

  document.getElementById("sendTest").addEventListener("click", () => {
    sendSimulation("chat", document.getElementById("testText").value || "¿Qué sabemos?");
  });
  document.getElementById("audioTest").addEventListener("click", () => {
    speak("Sistema de voz de Archivo treinta y tres operativo.");
  });

  document.addEventListener("keydown", event => {
    if (event.key.toLowerCase() === "h") {
      overlay.classList.toggle("hidden");
      if (!overlay.classList.contains("hidden")) audioUnlocked = false;
    }
  });

  updateModeUI();
  connect();
})();
