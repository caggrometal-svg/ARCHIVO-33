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
  let socket = null;
  let audioUnlocked = false;
  let voices = [];
  let tiktokStatus = "simulation";

  function addLog(message, kind = "event") {
    const paragraph = document.createElement("p");
    paragraph.textContent = "[" + new Date().toLocaleTimeString("es-CL") + "] " + message;
    if (kind === "response") paragraph.style.borderLeftColor = "#ff003c";
    if (logEl.querySelector(".muted")) logEl.replaceChildren();
    logEl.prepend(paragraph);
    while (logEl.children.length > 30) logEl.lastElementChild.remove();
  }

  function setBackendStatus(status) {
    const labels = { connecting: "CONECTANDO", connected: "CONECTADO", disconnected: "DESCONECTADO" };
    const normalized = labels[status] ? status : "disconnected";
    statusEl.textContent = labels[normalized];
    statusEl.className = "status " + normalized;
    stateEl.textContent = normalized === "connected"
      ? "BACKEND OK · " + (tiktokStatus === "connected" ? "TIKTOK LIVE CONECTADO" : "TIKTOK LIVE EN SIMULACIÓN")
      : labels[normalized];
  }

  function loadVoices() {
    voices = window.speechSynthesis?.getVoices?.() || [];
    if (!voiceSelect) return;
    const selected = voiceSelect.value;
    voiceSelect.replaceChildren(new Option("Voz española automática", "auto"));
    voices.forEach((voice, index) => {
      if (voice.lang?.toLowerCase().startsWith("es")) {
        voiceSelect.add(new Option(voice.name + " (" + voice.lang + ")", String(index)));
      }
    });
    if ([...voiceSelect.options].some(option => option.value === selected)) voiceSelect.value = selected;
  }

  if ("speechSynthesis" in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  function chooseVoice() {
    if (voiceSelect?.value !== "auto") {
      const selected = voices[Number(voiceSelect.value)];
      if (selected?.lang?.toLowerCase().startsWith("es")) return selected;
    }
    for (const language of ["es-CL", "es-MX", "es-ES"]) {
      const voice = voices.find(item => item.lang?.toLowerCase() === language.toLowerCase());
      if (voice) return voice;
    }
    return voices.find(item => item.lang?.toLowerCase().startsWith("es")) || null;
  }

  function finishAudio() {
    socket?.emit("audio_finished");
  }

  function unlockAudio() {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const unlock = new SpeechSynthesisUtterance("Audio de Archivo treinta y tres activado.");
      unlock.lang = "es-CL";
      unlock.volume = 0.01;
      window.speechSynthesis.speak(unlock);
      window.speechSynthesis.cancel();
      loadVoices();
    }
    audioUnlocked = true;
    overlay.classList.add("hidden");
    addLog("Audio desbloqueado. Voz: " + (chooseVoice()?.name || "español predeterminado") + ".");
  }

  document.getElementById("startButton").addEventListener("click", unlockAudio);
  document.getElementById("audioUnlock").addEventListener("click", unlockAudio);

  function speak(text) {
    if (!audioUnlocked || !("speechSynthesis" in window)) {
      addLog("Pulsa ACTIVAR AUDIO para escuchar las respuestas.");
      finishAudio();
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(String(text).slice(0, 220));
    const voice = chooseVoice();
    utterance.lang = voice?.lang || "es-CL";
    utterance.pitch = 0.85;
    utterance.rate = 1.05;
    if (voice) utterance.voice = voice;
    utterance.onend = finishAudio;
    utterance.onerror = finishAudio;
    window.speechSynthesis.speak(utterance);
  }

  function connect() {
    setBackendStatus("connecting");
    if (typeof window.io !== "function") {
      setBackendStatus("disconnected");
      addLog("No se pudo cargar Socket.IO. Revisa la conexión a Internet.");
      return;
    }
    socket = window.io(backendUrl, {
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1500,
      timeout: 8000
    });
    socket.on("connect", () => {
      setBackendStatus("connected");
      addLog("Backend conectado: " + backendUrl);
    });
    socket.on("disconnect", () => {
      setBackendStatus("disconnected");
      addLog("Backend desconectado. Reintentando conexión.");
    });
    socket.on("connect_error", error => {
      setBackendStatus("connecting");
      addLog("Conexión pendiente: " + (error.message || "sin respuesta"));
    });
    socket.on("connection_status", data => {
      tiktokStatus = data?.status || "simulation";
      if (socket.connected) setBackendStatus("connected");
    });
    socket.on("queue_update", data => {
      queueEl.textContent = Array.isArray(data) ? data.length : (data?.length ?? 0);
    });
    socket.on("incoming_event", data => {
      addLog((data.type || "evento").toUpperCase() + " · " + (data.username || "Anónimo") + " · " + (data.text || ""));
    });
    socket.on("play_response", data => {
      addLog("ARCHIVO 33: " + data.text, "response");
      speak(data.text);
    });
    socket.on("system_message", message => addLog(message));
  }

  function sendSimulation(type, text) {
    if (!socket?.connected) {
      addLog("Backend desconectado. No se pudo enviar la simulación.");
      return;
    }
    socket.emit("simulate_event", { type, text });
  }

  document.querySelectorAll("[data-type]").forEach(button => {
    button.addEventListener("click", () => {
      const type = button.dataset.type;
      sendSimulation(type, document.getElementById("testText").value || "Evento de prueba");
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

  connect();
})();
