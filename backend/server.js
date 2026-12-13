import "dotenv/config";
import express from "express";
import cors from "cors";
import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import { Server } from "socket.io";
import { TikTokLiveConnection, WebcastEvent, ControlEvent } from "tiktok-live-connector";
import { QueueManager } from "./queueManager.js";
import { AIEngine } from "./aiEngine.js";

const app = express();
app.set("trust proxy", 1);
const server = http.createServer(app);
const allowedOrigins = (process.env.FRONTEND_ORIGINS || "")
  .split(",").map(value => value.trim()).filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origen no permitido por FRONTEND_ORIGINS"));
  }
}));
app.use(express.json({ limit: "32kb" }));

const io = new Server(server, {
  cors: { origin: allowedOrigins, methods: ["GET", "POST"] },
  maxHttpBufferSize: 16 * 1024
});
const queue = new QueueManager(io);
const ai = new AIEngine();

// Filtro de chat en memoria: no persiste datos y se limpia por antigüedad.
const recentMessages = new Map();
const userWindows = new Map();
const MESSAGE_TTL_MS = 90_000;
const USER_WINDOW_MS = 12_000;
const MAX_USER_MESSAGES = 5;

app.get("/", (_req, res) => res.json({ name: "ARCHIVO 33", status: "ok", mode: tiktokState }));
app.get("/health", (_req, res) => res.status(200).json({ status: "ok", service: "ARCHIVO 33" }));

app.get("/ready", async (_req, res) => {
  const groq = ai.getGroqStatus();
  const checks = {
    process: true,
    tiktok: { status: tiktokState, connected: tiktokState === "connected", usernameConfigured: Boolean(normalizeTikTokUsername()) },
    groq: { configured: groq.configured, formatValid: groq.formatValid, verified: groq.verified, status: groq.status },
    audioClientConnected: Boolean(queue.audioClientId),
    audioUnlocked: Boolean(queue.audioReady)
  };
  const ready = checks.tiktok.connected && checks.groq.verified && checks.audioClientConnected && checks.audioUnlocked;
  return res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "not_ready", mode: checks.tiktok.connected ? "live" : "simulation_or_disconnected", checks });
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

app.post("/api/responder", async (req, res) => {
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

function normalizeTikTokUsername() {
  const username = String(process.env.TIKTOK_USERNAME || "").trim().replace(/^@+/, "");
  if (!username) return "";
  return /^[A-Za-z0-9._]{2,24}$/.test(username) ? username : null;
}

function safeErrorDetails(error) {
  const redact = value => {
    let safe = String(value || "");
    for (const secret of Object.values(process.env)) {
      if (secret && secret.length >= 12) safe = safe.split(secret).join("[REDACTED]");
    }
    return safe.replace(/(Bearer\s+)[^\s]+/gi, "$1[REDACTED]")
      .replace(/(token|cookie|authorization|api[_-]?key)(\s*[:=]\s*)[^\s,;]+/gi, "$1$2[REDACTED]");
  };
  const message = redact(error?.message || "Error sin mensaje")
    .replace(/(token|cookie|authorization|api[_-]?key)(\s*[:=]\s*)[^\s,;]+/gi, "$1$2[REDACTED]").slice(0, 240);
  const cause = error?.cause;
  return {
    name: String(error?.name || "Error").slice(0, 60),
    message,
    code: String(error?.code || error?.statusCode || "").slice(0, 60) || null,
    cause: cause ? redact(cause?.message || cause).slice(0, 160) : null
  };
}

function emitStatus() {
  io.emit("connection_status", {
    status: tiktokState,
    mode: tiktokState === "connected" ? "live" : "simulation",
    usernameConfigured: Boolean(normalizeTikTokUsername())
  });
}
function scheduleTikTokReconnect(generation) {
  const username = normalizeTikTokUsername();
  if (!username || reconnectTimer || generation !== activeGeneration) return;
  const delay = reconnectDelayMs;
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, 300000);
  tiktokState = "reconnecting";
  emitStatus();
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    tiktokConnectStarted = false;
    void connectTikTok();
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
  if (normalizeTikTokUsername()) scheduleTikTokReconnect(generation);
  else {
    tiktokState = "simulation";
    emitStatus();
  }
}

async function connectTikTok() {
  const username = normalizeTikTokUsername();
  if (username === null) {
    tiktokState = "simulation";
    console.error("[tiktok] TIKTOK_USERNAME tiene formato inválido; simulación explícita.");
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
      if (generation === activeGeneration) queueEvent("chat", data);
    });
    connection.on(WebcastEvent.GIFT, data => {
      if (generation === activeGeneration) queueEvent("gift", data);
    });
    connection.on(WebcastEvent.FOLLOW, data => {
      if (generation === activeGeneration) queueEvent("follow", data);
    });
    connection.on(ControlEvent.DISCONNECTED, data => handleTikTokUnavailable("disconnected_event", data, generation));
    connection.on(ControlEvent.ERROR, error => handleTikTokUnavailable("connector_error", error, generation));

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

function normalizeSimulationType(type) {
  return ["gift", "chat", "follow"].includes(type) ? type : null;
}

app.post("/simulate", (req, res) => {
  if (process.env.ENABLE_SIMULATION_ENDPOINT !== "true") return res.status(404).json({ status: "not_found" });
  const type = normalizeSimulationType(req.body?.type);
  if (!type) return res.status(400).json({ status: "error", message: "type debe ser gift, chat o follow" });
  const text = String(req.body?.text || "Evento de prueba").slice(0, 300);
  const accepted = queueEvent(type, {
    text,
    nickname: String(req.body?.username || "Prueba Android").slice(0, 40)
  });
  return res.status(accepted ? 202 : 429).json({
    status: accepted ? "queued" : "filtered_or_queue_full",
    type
  });
});

io.on("connection", socket => {
  queue.setAudioClient(socket.id);
  socket.emit("connection_status", {
    status: tiktokState,
    usernameConfigured: Boolean(normalizeTikTokUsername())
  });
  socket.on("simulate_event", payload => {
    if (process.env.ENABLE_SIMULATION_ENDPOINT !== "true") {
      socket.emit("simulation_disabled");
      return;
    }
    const { type, text } = payload || {};
    const safeType = normalizeSimulationType(type);
    if (!safeType) return;
    queueEvent(safeType, { text: String(text || "Evento de prueba").slice(0, 300), nickname: "Prueba Android" });
  });
  socket.on("audio_ready", () => queue.setAudioReady(socket.id, true));
  socket.on("audio_finished", () => queue.acknowledgeAudio(socket.id));
  socket.on("disconnect", () => queue.clearAudioClient(socket.id));
});

const port = Number(process.env.PORT || 3000);
server.listen(port, "0.0.0.0", () => {
  console.log("[server] ARCHIVO 33 escuchando en puerto " + port);
  void connectTikTok();
});
