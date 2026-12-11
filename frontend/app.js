(() => {
  const metaUrl = document.querySelector('meta[name="backend-url"]')?.content?.trim();
  const configuredUrl = window.ARCHIVO33_BACKEND_URL || metaUrl;
  const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);
  const backendUrl = (configuredUrl || (isLocal ? "http://localhost:3000" : location.origin)).replace(/\/$/, "");
  const statusEl = document.getElementById("status");
  const stateEl = document.getElementById("systemState");
  const queueEl = document.getElementById("queueCount");
  const logEl = document.getElementById("log");
  const overlay = document.getElementById("startOverlay");
  let socket = null;
  let audioUnlocked = false;
  let voices = [];

  function addLog(message, kind = "event") {
    const p = document.createElement("p");
    p.textContent = "[" + new Date().toLocaleTimeString("es-CL") + "] " + message;
    if (kind === "response") p.style.borderLeftColor = "#ff003c";
    if (logEl.querySelector(".muted")) logEl.innerHTML = "";
    logEl.prepend(p);
    while (logEl.children.length > 30) logEl.lastElementChild.remove();
  }

  function setStatus(status) {
    const labels = { connected: "CONECTADO", reconnecting: "RECONECTANDO", simulation: "SIMULACIÓN ACTIVA" };
    statusEl.textContent = labels[status] || "SIMULACIÓN ACTIVA";
    statusEl.className = "status " + (labels[status] ? status : "simulation");
    stateEl.textContent = labels[status] || "MODO LOCAL";
  }

  function loadVoices() { voices = window.speechSynthesis?.getVoices?.() || []; }
  if ("speechSynthesis" in window) {
    loadVoices();
    speechSynthesis.onvoiceschanged = loadVoices;
  }

  function chooseVoice() {
    const prefs = ["es-CL", "es-MX", "es-ES"];
    for (const lang of prefs) {
      const match = voices.find(v => v.lang?.toLowerCase() === lang.toLowerCase());
      if (match) return match;
    }
    return voices.find(v => v.lang?.toLowerCase().startsWith("es")) || null;
  }

  function speak(text) {
    if (!audioUnlocked || !("speechSynthesis" in window)) {
      addLog("Audio bloqueado por el navegador. Toca ACTIVAR AUDIO.", "event");
      return;
    }
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(String(text).slice(0, 220));
    utterance.lang = "es-CL";
    utterance.pitch = 0.85;
    utterance.rate = 1.05;
    const voice = chooseVoice();
    if (voice) utterance.voice = voice;
    utterance.onend = () => socket?.emit("audio_finished");
    utterance.onerror = () => socket?.emit("audio_finished");
    speechSynthesis.speak(utterance);
  }

  document.getElementById("startButton").addEventListener("click", () => {
    if ("speechSynthesis" in window) {
      const unlock = new SpeechSynthesisUtterance("Audio de Archivo treinta y tres activado.");
      unlock.lang = "es-CL";
      unlock.volume = 0.01;
      speechSynthesis.speak(unlock);
      speechSynthesis.cancel();
    }
    audioUnlocked = true;
    overlay.classList.add("hidden");
    addLog("Audio habilitado en este dispositivo.");
  });

  function connect() {
    if (typeof io !== "function") {
      setStatus("simulation");
      addLog("Socket.IO no disponible. Interfaz en modo local.");
      return;
    }
    socket = io(backendUrl, { reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 1200, timeout: 8000 });
    socket.on("connect", () => addLog("Canal conectado: " + backendUrl));
    socket.on("disconnect", () => setStatus("reconnecting"));
    socket.on("connect_error", () => setStatus("reconnecting"));
    socket.on("connection_status", data => setStatus(data.status));
    socket.on("queue_update", data => queueEl.textContent = data.length ?? 0);
    socket.on("incoming_event", data => addLog((data.type || "evento").toUpperCase() + " · " + (data.username || "Anónimo") + " · " + (data.text || "")));
    socket.on("play_response", data => {
      addLog("ARCHIVO 33: " + data.text, "response");
      speak(data.text);
      if (!audioUnlocked) socket.emit("audio_finished");
    });
    socket.on("system_message", message => addLog(message));
  }
  connect();

  document.querySelectorAll("[data-type]").forEach(button => {
    button.addEventListener("click", () => {
      const type = button.dataset.type;
      socket?.emit("simulate_event", { type, text: document.getElementById("testText").value || "Evento de prueba" });
      addLog("Simulación solicitada: " + type.toUpperCase());
    });
  });
  document.getElementById("sendTest").addEventListener("click", () => {
    socket?.emit("simulate_event", { type: "chat", text: document.getElementById("testText").value || "¿Qué sabemos?" });
  });
  document.getElementById("audioTest").addEventListener("click", () => speak("Sistema de voz de Archivo treinta y tres operativo."));
  document.addEventListener("keydown", event => {
    if (event.key.toLowerCase() === "h") {
      overlay.classList.toggle("hidden");
      if (!overlay.classList.contains("hidden")) audioUnlocked = false;
    }
  });
})();
