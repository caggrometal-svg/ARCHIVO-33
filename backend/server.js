import "dotenv/config";
import express from "express";
import cors from "cors";
import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import { Server } from "socket.io";
import { TikTokLiveConnection, WebcastEvent, ControlEvent } from "tiktok-live-connector";
import { QueueManager } from "./queueManager.js";
import { AIEngine } from "./aiEngine.js";
import { normalizeTikTokUsername, enqueueTikTokEvent, safeTikTokErrorDetails, nextTikTokReconnectDelay } from "./tiktokRuntime.js";
import { evaluateReadiness } from "./readiness.js";
import { SentinelSupervisor } from "./sentinel.js";
import { IncidentRepository } from "./incidentRepository.js";
import { getWebResearchStatus } from "./webResearch.js";

const app = express();
app.set("trust proxy", 1);
const server = http.createServer(app);
const allowedOrigins = (process.env.FRONTEND_ORIGINS || "").split(",").map(value => value.trim()).filter(value => {
  try { const parsed = new URL(value); return parsed.protocol === "https:" && parsed.origin === value; }
  catch { return false; }
});
const controlToken = String(process.env.CONTROL_TOKEN || "");
const controlTokenOptional = process.env.CONTROL_TOKEN_OPTIONAL === "true";
const simulationEnabled = process.env.ENABLE_SIMULATION === "true" && process.env.ENABLE_SIMULATION_ENDPOINT === "true";
const publicLiveEnabled = process.env.PUBLIC_LIVE_ENABLED === "true";

app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, false);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    const error = new Error("Origen no permitido por FRONTEND_ORIGINS");
    error.status = 403;
    return callback(error);
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Diagnostics-Token"],
  credentials: false,
  maxAge: 600
}));
app.use(express.json({ limit: "8kb", strict: true }));

const rateWindows = new Map();
function rateLimit({ limit, windowMs }) {
  return (req, res, next) => {
    const key = String(req.ip || req.socket.remoteAddress || "unknown") + ":" + req.path;
    const now = Date.now();
    let bucket = rateWindows.get(key);
    if (!bucket || now - bucket.start >= windowMs) { bucket = { start: now, count: 0 }; rateWindows.set(key, bucket); }
    bucket.count += 1;
    if (rateWindows.size > 5000) for (const [k, v] of rateWindows) if (now - v.start > windowMs * 2) rateWindows.delete(k);
    res.setHeader("RateLimit-Limit", String(limit));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, limit - bucket.count)));
    if (bucket.count > limit) {
      res.setHeader("Retry-After", String(Math.ceil((bucket.start + windowMs - now) / 1000)));
      return res.status(429).json({ status: "error", message: "Demasiadas solicitudes. Intenta más tarde." });
    }
    next();
  };
}
function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}
function authorizedToken(token) {
  return controlTokenOptional || Boolean(Buffer.byteLength(controlToken, "utf8") >= 32 && safeEqual(token, controlToken));
}
function requireControl(req, res, next) {
  const header = String(req.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!authorizedToken(token)) return res.status(401).json({ status: "error", message: "Autorización requerida." });
  next();
}

const io = new Server(server, {
  cors: { origin: allowedOrigins, methods: ["GET", "POST"] },
  allowRequest(req, callback) {
    const origin = req.headers.origin;
    callback(null, Boolean(origin) && allowedOrigins.includes(origin));
  },
  maxHttpBufferSize: 16 * 1024
});
const queue = new QueueManager(io);
const ai = new AIEngine();
const incidentRepository = new IncidentRepository();
await incidentRepository.initialize();
const sentinel = new SentinelSupervisor({ repository: incidentRepository });

io.use((socket, next) => {
  const origin = socket.handshake.headers.origin;
  if (!origin || !allowedOrigins.includes(origin) || !authorizedToken(socket.handshake.auth?.token)) {
    return next(new Error("UNAUTHORIZED"));
  }
  next();
});

// Filtro de chat en memoria: no persiste datos y se limpia por antigüedad.
const recentMessages = new Map();
const userWindows = new Map();
const MESSAGE_TTL_MS = 90_000;
const USER_WINDOW_MS = 12_000;
const MAX_USER_MESSAGES = 5;
let lastSubstantiveChatAt = Date.now();
let lastDeadAirAt = 0;

app.get("/", (_req, res) => res.json({ name: "ARCHIVO 33", status: "ok", mode: tiktokState }));
app.get("/health", (_req, res) => res.status(200).json({ status: "ok", service: "ARCHIVO 33" }));

app.get("/ready", (_req, res) => {
  const groq = ai.getGroqStatus();
  const checks = {
    process: true,
    tiktok: {
      status: tiktokState,
      connected: tiktokState === "connected",
      usernameConfigured: Boolean(normalizeTikTokUsername(process.env.TIKTOK_USERNAME)),
      simulation: tiktokState === "simulation"
    },
    groq: {
      configured: groq.configured,
      formatValid: groq.formatValid,
      verified: groq.verified,
      status: groq.status,
      providerCode: groq.providerCode
    },
    audioClientConnected: Boolean(queue.audioClientId),
    audioBrowserTtsUnlocked: Boolean(queue.audioReady),
    audioStreamOutputVerified: process.env.LIVE_AUDIO_OUTPUT_VERIFIED === "true",
    audioScope: "browser_tts_only_not_stream_output"
  };
  const result = evaluateReadiness(checks);
  const securityReady = (controlTokenOptional || Buffer.byteLength(controlToken, "utf8") >= 32) && allowedOrigins.length > 0;
  const ready = result.httpStatus === 200 && securityReady && publicLiveEnabled;
  return res.status(ready ? 200 : 503).json({
    ...result.body,
    ready,
    security: controlTokenOptional ? "token_optional_staging" : securityReady ? "configured" : "misconfigured",
    publicLiveEnabled,
    incidentPersistence: { configured: Boolean(process.env.DATABASE_URL), active: Boolean(incidentRepository.persistent) }
  });
});

app.post("/api/diagnostics/groq", async (req, res) => {
  const expected = String(process.env.DIAGNOSTICS_TOKEN || "");
  const supplied = String(req.get("x-diagnostics-token") || "");
  const authorized = expected.length >= 24 && Buffer.byteLength(expected) === Buffer.byteLength(supplied) && timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
  if (!authorized) return res.status(404).json({ status: "not_found" });
  const result = await ai.checkGroq();
  return res.status(result.verified ? 200 : 503).json({
    status: result.verified ? "verified" : "unavailable",
    configured: result.configured,
    formatValid: result.formatValid,
    verified: result.verified,
    providerStatus: result.status,
    providerCode: result.providerCode,
    checkedAt: result.lastCheckedAt,
    error: result.error
  });
});

const responderWindows = new Map();
function allowResponderRequest(ip) {
  const now = Date.now();
  const key = String(ip || "unknown").slice(0, 80);
  const current = responderWindows.get(key);
  if (!current || now - current.startedAt >= 60_000) {
    responderWindows.set(key, { startedAt: now, count: 1 });
    if (responderWindows.size > 5000) responderWindows.delete(responderWindows.keys().next().value);
    return true;
  }
  if (current.count >= 10) return false;
  current.count += 1;
  return true;
}

app.post("/api/responder", rateLimit({ limit: 6, windowMs: 60000 }), requireControl, async (req, res) => {
  if (!allowResponderRequest(req.ip)) return res.status(429).json({ status: "error", message: "Límite temporal de consultas alcanzado." });
  const query = String(req.body?.query ?? req.body?.text ?? "").trim();
  if (!query) return res.status(400).json({ status: "error", message: "Falta el campo query." });
  if (query.length > 1200) return res.status(413).json({ status: "error", message: "La consulta supera 1200 caracteres." });
  try {
    const result = await ai.answerWithMetadata({ text: query, type: "chat", username: "Consulta API" });
    const groq = ai.getGroqStatus();
    return res.status(200).json({ status: "ok", response: result.response, provider: result.provider, fallback: result.provider !== "groq", groqStatus: groq.status });
  } catch (error) {
    console.error("[api/responder] Error interno", JSON.stringify(safeErrorDetails(error)));
    return res.status(500).json({ status: "error", message: "No fue posible procesar la consulta." });
  }
});

let tiktokConnection = null;
let tiktokState = "simulation";
let tiktokConnectStarted = false;
let tiktokDisconnectHandled = false;
let reconnectTimer = null;
let reconnectDelayMs = 15000;
let connectionGeneration = 0;
let activeGeneration = 0;

function safeErrorDetails(error) {
  return safeTikTokErrorDetails(error, Object.values(process.env));
}

function emitStatus() {
  io.emit("connection_status", {
    status: tiktokState,
    mode: tiktokState === "connected" ? "live" : tiktokState === "simulation" ? "simulation" : "unavailable",
    usernameConfigured: Boolean(normalizeTikTokUsername(process.env.TIKTOK_USERNAME))
  });
}
function scheduleTikTokReconnect(generation) {
  const username = normalizeTikTokUsername(process.env.TIKTOK_USERNAME);
  if (!username || reconnectTimer || generation !== activeGeneration) return;
  const delay = reconnectDelayMs;
  reconnectDelayMs = nextTikTokReconnectDelay(reconnectDelayMs);
  tiktokState = "reconnecting";
  emitStatus();
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    const attempt = await sentinel.beginRecovery({ component: "tiktok", incidentType: "connection_lost", cause: "TikTok connection unavailable", recoveryAction: "reconnect_tiktok" });
    if (!attempt.allowed) {
      tiktokState = "recovery_blocked";
      emitStatus();
      console.warn("[sentinel] Recuperación TikTok bloqueada", JSON.stringify({ reason: attempt.reason }));
      return;
    }
    tiktokConnectStarted = false;
    await connectTikTok();
    const success = tiktokState === "connected";
    await sentinel.finishRecovery({ attemptId: attempt.attemptId, component: "tiktok", incidentType: "reconnect_attempt", cause: "Automatic TikTok recovery", recoveryAction: "reconnect_tiktok", success, result: success ? "connected" : "not_connected" });
  }, delay);
  reconnectTimer.unref?.();
  console.log("[tiktok] Reconexión programada", JSON.stringify({ delayMs: delay }));
}

function handleTikTokUnavailable(reason, error, generation = activeGeneration) {
  if (generation !== activeGeneration || tiktokDisconnectHandled) return;
  tiktokDisconnectHandled = true;
  tiktokState = "disconnected";
  console.error("[tiktok] Conector no disponible", JSON.stringify({
    reason: String(reason || "connection_failed").slice(0, 80),
    error: safeErrorDetails(error || new Error(String(reason || "unknown_error")))
  }));
  emitStatus();

  const connection = tiktokConnection;
  tiktokConnection = null;
  if (connection) {
    Promise.resolve().then(() => connection.disconnect()).catch(closeError => {
      console.warn("[tiktok] Error cerrando conexión", JSON.stringify(safeErrorDetails(closeError)));
    });
  }
  void sentinel.recordIncident({ severity: "warning", component: "tiktok", incident_type: "connection_lost", cause: String(reason || "connection_failed"), recovery_action: publicLiveEnabled ? "reconnect_tiktok" : null, recovery_result: publicLiveEnabled ? "scheduled" : "blocked_public_live_disabled", metadata: { publicLiveEnabled } });
  if (publicLiveEnabled && normalizeTikTokUsername(process.env.TIKTOK_USERNAME)) scheduleTikTokReconnect(generation);
  else if (!publicLiveEnabled) {
    tiktokState = "disabled";
    emitStatus();
  } else {
    tiktokState = "simulation";
    emitStatus();
  }
}

async function connectTikTok() {
  const username = normalizeTikTokUsername(process.env.TIKTOK_USERNAME);
  if (username && !publicLiveEnabled) {
    tiktokState = "disabled";
    emitStatus();
    console.info("[tiktok] Conexión LIVE bloqueada por PUBLIC_LIVE_ENABLED=false.");
    return;
  }
  if (username === null) {
    tiktokState = "disconnected";
    console.error("[tiktok] TIKTOK_USERNAME inválido; se requiere un identificador de 2 a 24 caracteres alfanuméricos, punto o guion bajo.");
    emitStatus();
    return;
  }
  if (!username) {
    tiktokState = "simulation";
    emitStatus();
    console.log("[tiktok] TIKTOK_USERNAME no configurado; simulación explícita.");
    return;
  }
  if (tiktokConnectStarted) return;

  tiktokConnectStarted = true;
  tiktokDisconnectHandled = false;
  const generation = ++connectionGeneration;
  activeGeneration = generation;
  tiktokState = "connecting";
  emitStatus();

  try {
    const connection = new TikTokLiveConnection(username);
    tiktokConnection = connection;
    connection.on(WebcastEvent.CHAT, data => {
      if (generation === activeGeneration) queueEvent("chat", data, "tiktok_live");
    });
    connection.on(WebcastEvent.GIFT, data => {
      if (generation === activeGeneration) queueEvent("gift", data, "tiktok_live");
    });
    connection.on(WebcastEvent.FOLLOW, data => {
      if (generation === activeGeneration) queueEvent("follow", data, "tiktok_live");
    });
    connection.on(ControlEvent.DISCONNECTED, data => handleTikTokUnavailable("disconnected_event", data, generation));
    connection.on(ControlEvent.ERROR, payload => {
      const details = safeErrorDetails(payload);
      console.error("[tiktok] Evento de error del conector", JSON.stringify(details));
    });
    connection.on(ControlEvent.WEBSOCKET_CONNECTED, () => {
      if (generation === activeGeneration) console.log("[tiktok] WebSocket establecido");
    });

    let timeoutId;
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error("TikTok connection timeout")), 12000);
      timeoutId.unref?.();
    });
    try {
      await Promise.race([connection.connect(), timeout]);
    } finally {
      clearTimeout(timeoutId);
    }

    if (generation === activeGeneration && !tiktokDisconnectHandled) {
      tiktokState = "connected";
      reconnectDelayMs = 15000;
      tiktokConnectStarted = true;
      console.log("[tiktok] Conexión LIVE establecida", JSON.stringify({ usernameConfigured: true }));
      emitStatus();
    }
  } catch (error) {
    handleTikTokUnavailable("connect_failed", error, generation);
  }
}

function normalizeChat(text) {
  return String(text || "").normalize("NFKC").toLowerCase()
    .replace(/https?:\/\/\S+|www\.\S+/g, " url ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ").trim();
}

function rejectChatSpam(text, username = "Anónimo") {
  const normalized = normalizeChat(text);
  if (!normalized || normalized.length < 2) return "mensaje vacío";
  if (/^(.)\1{5,}$/u.test(normalized.replace(/\s/g, ""))) return "repetición de caracteres";
  if (/^(jaja+|jeje+|xd+|follow|sígueme|seguime)$/iu.test(normalized)) {
    return "mensaje de reacción sin contenido";
  }
  if (/(https?:\/\/|www\.)/i.test(String(text)) && normalized.split(" ").length < 12) return "enlace promocional";
  if (/\b(gana dinero rápido|cripto gratis|visita mi perfil|sígueme y te sigo|free followers)\b/i.test(normalized)) {
    return "promoción automática";
  }

  const now = Date.now();
  for (const [key, value] of recentMessages) {
    if (now - value.time > MESSAGE_TTL_MS) recentMessages.delete(key);
  }
  for (const [key, value] of userWindows) {
    if (now - value.started > USER_WINDOW_MS * 2) userWindows.delete(key);
  }

  const user = String(username || "Anónimo").toLowerCase().slice(0, 80);
  const key = user + ":" + normalized;
  if (recentMessages.has(key)) return "mensaje repetido";
  const window = userWindows.get(user);
  if (window && now - window.started < USER_WINDOW_MS && window.count >= MAX_USER_MESSAGES) {
    return "frecuencia excesiva";
  }

  recentMessages.set(key, { time: now });
  if (recentMessages.size > 5000) recentMessages.delete(recentMessages.keys().next().value);
  if (!window || now - window.started >= USER_WINDOW_MS) {
    userWindows.set(user, { started: now, count: 1 });
    if (userWindows.size > 3000) userWindows.delete(userWindows.keys().next().value);
  } else {
    window.count += 1;
  }
  return null;
}

function queueEvent(type, data = {}, source = "unknown") {
  try {
    if (type !== "chat") {
      io.emit("filtered_event", { type, reason: "non_conversational_event" });
      return false;
    }
    const normalized = normalizeTikTokEvent(type, data);
    if (!normalized) return false;
    sentinel.recordChat(source);
    if (type === "chat") {
      io.emit("chat_received", {
        source,
        username: normalized.username,
        text: normalized.text.slice(0, 300),
        receivedAt: new Date().toISOString()
      });
    }
    console.info("[events] Evento recibido", JSON.stringify({ source, type, textLength: normalized.text.length, usernamePresent: normalized.username !== "Anónimo" }));
    const accepted = enqueueTikTokEvent({
      type,
      data,
      queue,
      io,
      rejectChat: rejectChatSpam,
      respond: async ({ text, type: eventType, username, sessionId }) => {
        try {
          const response = await ai.answer({ text, type: eventType, username, sessionId });
          sentinel.recordResponse();
          return response;
        } catch (error) {
          sentinel.recordError("ai", error?.code || error?.name || "generation_failed");
          throw error;
        }
      }
    });
    sentinel.recordQueueResult(accepted);
    console.info("[events] Resultado de cola", JSON.stringify({ source, type, accepted }));
    if (accepted && type === "chat") lastSubstantiveChatAt = Date.now();
    return accepted;
  } catch (error) {
    sentinel.recordError("event_pipeline", error?.code || error?.name || "event_rejected");
    console.warn("[events] Evento descartado", JSON.stringify(safeErrorDetails(error)));
    return false;
  }
}

const deadAirIntervalMs = Math.max(30000, Math.min(Number(process.env.DEAD_AIR_INTERVAL_MS || 45000), 180000));
const deadAirCooldownMs = Math.max(90000, Math.min(Number(process.env.DEAD_AIR_COOLDOWN_MS || 120000), 600000));
const deadAirTimer = setInterval(() => {
  const now = Date.now();
  if (tiktokState !== "connected" || !queue.audioClientId || !queue.audioReady) return;
  if (now - lastSubstantiveChatAt < deadAirIntervalMs || now - lastDeadAirAt < deadAirCooldownMs) return;
  if (queue.generating || queue.audioWaiter || queue.items.length || queue.readyResponses.length) return;
  lastDeadAirAt = now;
  queue.enqueue({
    type: "chat",
    text: "Intervención editorial basada en expediente local",
    username: "ARCHIVO 33",
    respond: () => ai.deadAirObservation()
  });
}, 5000);
deadAirTimer.unref?.();

function normalizeSimulationType(type) {
  return ["gift", "chat", "follow"].includes(type) ? type : null;
}

app.post("/simulate", (req, res, next) => {
  if (!simulationEnabled) return res.status(404).json({ status: "not_found" });
  next();
}, rateLimit({ limit: 10, windowMs: 60000 }), requireControl, (req, res) => {
  const type = normalizeSimulationType(req.body?.type);
  if (!type) return res.status(400).json({ status: "error", message: "type debe ser gift, chat o follow" });
  const text = String(req.body?.text || "Evento de prueba").slice(0, 300);
  const accepted = queueEvent(type, {
    text,
    nickname: String(req.body?.username || "Prueba Android").slice(0, 40)
  }, "simulation_http");
  return res.status(accepted ? 202 : 429).json({
    status: accepted ? "queued" : "filtered_or_queue_full",
    type
  });
});

io.on("connection", socket => {
  if (queue.audioClientId && queue.audioClientId !== socket.id) {
    socket.emit("system_message", "Ya existe un panel de audio autorizado conectado.");
    socket.disconnect(true);
    return;
  }
  queue.setAudioClient(socket.id);
  socket.emit("connection_status", {
    status: tiktokState,
    usernameConfigured: Boolean(normalizeTikTokUsername(process.env.TIKTOK_USERNAME))
  });
  socket.on("simulate_event", payload => {
    if (!simulationEnabled) {
      socket.emit("simulation_disabled");
      return;
    }
    const { type, text } = payload || {};
    const safeType = normalizeSimulationType(type);
    if (!safeType) return;
    queueEvent(safeType, { text: String(text || "Evento de prueba").slice(0, 300), nickname: "Prueba Android" }, "simulation_socket");
  });
  socket.on("sentinel_heartbeat", data => sentinel.heartbeat(data || {}));
  socket.on("audio_ready", () => queue.setAudioReady(socket.id, true));
  socket.on("audio_finished", () => {
    sentinel.recordAudioAcknowledgement();
    queue.acknowledgeAudio(socket.id);
  });
  socket.on("disconnect", () => queue.clearAudioClient(socket.id));
});

function getSentinelSnapshot() {
  const groq = ai.getGroqStatus();
  return sentinel.snapshot({
    tiktokState,
    publicLiveEnabled,
    queue: {
      pending: (queue.items?.length || 0) + (queue.readyResponses?.length || 0),
      generating: Boolean(queue.generating)
    },
    groq,
    searchEngines: getWebResearchStatus(),
    audioClientConnected: Boolean(queue.audioClientId),
    audioReady: Boolean(queue.audioReady),
    audioOutputVerified: process.env.LIVE_AUDIO_OUTPUT_VERIFIED === "true",
    uptimeSeconds: process.uptime(),
    memoryUsage: process.memoryUsage()
  });
}

app.get("/api/search/status", rateLimit({ limit: 30, windowMs: 60000 }), requireControl, (_req, res) => {
  return res.status(200).json({ status: "ok", providers: getWebResearchStatus() });
});

app.get("/api/sentinel/status", rateLimit({ limit: 30, windowMs: 60000 }), requireControl, (_req, res) => {
  return res.status(200).json(getSentinelSnapshot());
});

app.get("/api/sentinel/incidents", rateLimit({ limit: 20, windowMs: 60000 }), requireControl, async (req, res) => {
  const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
  const incidents = await incidentRepository.listIncidents({ limit });
  return res.status(200).json({ persistent: incidentRepository.persistent, mode: incidentRepository.persistent ? "postgresql" : "degraded_memory_only", incidents });
});

app.post("/api/sentinel/analyze", rateLimit({ limit: 4, windowMs: 60000 }), requireControl, async (_req, res) => {
  const snapshot = getSentinelSnapshot();
  const prompt = "Eres CENTINELA 33, supervisor técnico de ARCHIVO 33. Analiza únicamente este diagnóstico JSON. Distingue hechos medidos de inferencias. No afirmes que el audio llegó a TikTok si audioOutputVerified es false. No inventes reparaciones ni ejecutes acciones. Devuelve en español: causa probable, evidencia, prioridad y siguiente paso seguro. Diagnóstico: " + JSON.stringify(snapshot);
  try {
    const result = await ai.answerWithMetadata({ text: prompt, type: "chat", username: "CENTINELA 33", allowWebResearch: false });
    return res.status(200).json({ status: "ok", analysis: result.response, provider: result.provider, snapshot });
  } catch (error) {
    sentinel.recordError("sentinel_ai", error?.code || error?.name || "analysis_failed");
    return res.status(200).json({ status: "rules_only", analysis: "El análisis generativo no está disponible. Se conserva el diagnóstico determinista y sus acciones seguras.", snapshot: getSentinelSnapshot() });
  }
});

app.post("/api/sentinel/actions/reconnect-tiktok", rateLimit({ limit: 2, windowMs: 60000 }), requireControl, async (_req, res) => {
  if (!publicLiveEnabled) return res.status(409).json({ status: "blocked", message: "La puerta de LIVE público está cerrada; no se iniciará ninguna conexión." });
  if (tiktokState === "connected" || tiktokState === "connecting") return res.status(409).json({ status: "blocked", message: "TikTok ya está conectado o conectando. No se interrumpirá una sesión activa." });
  if (!normalizeTikTokUsername(process.env.TIKTOK_USERNAME)) return res.status(409).json({ status: "blocked", message: "No hay un usuario TikTok válido configurado." });
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  const attempt = await sentinel.beginRecovery({ component: "tiktok", incidentType: "operator_reconnect", cause: "Operator requested reconnection", recoveryAction: "reconnect_tiktok" });
  if (!attempt.allowed) return res.status(429).json({ status: "blocked", reason: attempt.reason, message: "Recuperación bloqueada por límite, enfriamiento o circuito abierto." });
  tiktokConnectStarted = false;
  tiktokDisconnectHandled = false;
  await connectTikTok();
  const success = tiktokState === "connected";
  await sentinel.finishRecovery({ attemptId: attempt.attemptId, component: "tiktok", incidentType: "operator_reconnect_result", cause: "Operator requested reconnection", recoveryAction: "reconnect_tiktok", success, result: success ? "connected" : "not_connected" });
  return res.status(success ? 200 : 502).json({ status: success ? "connected" : "failed", message: success ? "TikTok reconectado." : "No se pudo confirmar la reconexión." });
});

app.use((req, res) => res.status(404).json({ status: "not_found" }));
app.use((error, _req, res, _next) => {
  console.error("[http] Solicitud rechazada", JSON.stringify(safeErrorDetails(error)));
  if (res.headersSent) return;
  const status = Number(error?.statusCode || error?.status || 500);
  return res.status(status >= 400 && status < 600 ? status : 500).json({
    status: "error",
    message: status >= 500 ? "Error interno." : "Solicitud no válida."
  });
});

const port = Number(process.env.PORT || 3000);
server.listen(port, "0.0.0.0", () => {
  console.log("[server] ARCHIVO 33 escuchando en puerto " + port);
  void connectTikTok();
});
