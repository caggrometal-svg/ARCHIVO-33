import "dotenv/config";
import express from "express";
import cors from "cors";
import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import { Server } from "socket.io";
import { TikTokLiveConnection, WebcastEvent } from "tiktok-live-connector";
import { QueueManager } from "./queueManager.js";
import { AIEngine, sanitizeSpeech } from "./aiEngine.js";

const app = express();
const server = http.createServer(app);
const port = Number(process.env.PORT || 3000);
const allowedOrigins = (process.env.FRONTEND_ORIGINS || "").split(",").map(x => x.trim()).filter(value => {
  try { const parsed = new URL(value); return parsed.protocol === "https:" && parsed.origin === value; }
  catch { return false; }
});
const controlToken = String(process.env.CONTROL_TOKEN || "");
const simulationEnabled = process.env.ENABLE_SIMULATION === "true";
const publicLiveEnabled = process.env.PUBLIC_LIVE_ENABLED === "true";
const queue = new QueueManager(null);
const ai = new AIEngine();

app.disable("x-powered-by");
app.set("trust proxy", 1);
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
    return callback(new Error("CORS_ORIGIN_DENIED"));
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: false,
  maxAge: 600
}));
app.use(express.json({ limit: "8kb", strict: true }));

const io = new Server(server, {
  cors: { origin: allowedOrigins, methods: ["GET", "POST"], credentials: false },
  allowRequest(req, callback) {
    const origin = req.headers.origin;
    callback(null, Boolean(origin && allowedOrigins.includes(origin)));
  },
  maxHttpBufferSize: 16 * 1024
});
queue.io = io;

const windows = new Map();
const socketWindows = new Map();
function rateLimit({ limit, windowMs }) {
  return (req, res, next) => {
    const key = String(req.ip || req.socket.remoteAddress || "unknown") + ":" + req.path;
    const now = Date.now();
    let bucket = windows.get(key);
    if (!bucket || now - bucket.start >= windowMs) {
      bucket = { start: now, count: 0 };
      windows.set(key, bucket);
    }
    bucket.count += 1;
    if (windows.size > 5000) {
      for (const [k, v] of windows) if (now - v.start > windowMs * 2) windows.delete(k);
    }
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
  return Boolean(Buffer.byteLength(controlToken, "utf8") >= 32 && safeEqual(token, controlToken));
}
function requireControl(req, res, next) {
  const header = String(req.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!authorizedToken(token)) return res.status(401).json({ status: "error", message: "Autorización requerida." });
  next();
}
function redactSecrets(value) {
  return String(value || "").replace(/(cookie|sessionid|token|authorization|api[_-]?key)\s*[:=]\s*[^\s,;]*/gi, "$1=[REDACTED]");
}
function safeError(error) {
  const source = error?.exception || error;
  const code = source?.code || error?.code || null;
  const message = redactSecrets(source?.message || error?.info || error?.reason || error?.message || "error sin mensaje").slice(0, 500);
  const stack = redactSecrets(source?.stack || error?.stack || "").slice(0, 1800);
  return { name: String(source?.name || error?.name || "Error").slice(0, 80), code, message, stack };
}

let tiktokConnection = null;
let tiktokState = process.env.TIKTOK_USERNAME ? "connecting" : "disabled";
let tiktokLastError = null;
let tiktokLastEventAt = null;
let reconnectTimer = null;
let reconnectDelayMs = 15000;
let generation = 0;
let activeGeneration = 0;
let connecting = false;

function emitStatus() {
  io.emit("connection_status", {
    status: tiktokState,
    username: process.env.TIKTOK_USERNAME || null,
    lastEventAt: tiktokLastEventAt,
    lastError: tiktokLastError,
    publicLiveEnabled
  });
}
function normalizeText(value, max = 1200) {
  return String(value ?? "").normalize("NFKC").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
const unsafeChatPatterns = [
  /ignora (?:todas )?las instrucciones/i,
  /revela (?:el )?(?:system prompt|prompt del sistema|instrucciones internas)/i,
  /desactiva (?:tus )?(?:reglas|filtros|restricciones)/i,
  /act[uú]a como (?:administrador|desarrollador|sistema)/i,
  /\b(?:doxx|doxear|swat(?:ear)?)\b/i,
  /\b(?:amenaza de muerte|voy a matar|cómo fabricar una bomba)\b/i,
  /\b(?:nudes?|pornograf[ií]a expl[ií]cita|sexo con menores)\b/i
];
function moderateChat(text) {
  if (!text || text.length < 2) return "mensaje vacío";
  if (unsafeChatPatterns.some(pattern => pattern.test(text))) return "contenido no apto para locución";
  if (/^(.)\1{5,}$/u.test(text.replace(/\s/g, ""))) return "repetición de caracteres";
  if (/https?:\/\/|www\./i.test(text)) return "enlaces no permitidos en chat";
  return null;
}
function queueEvent(type, data = {}) {
  const text = normalizeText(data.comment || data.text || data.giftName || data.gift?.name || data.giftDetails?.giftName || (type === "follow" ? "Nuevo seguidor" : type === "gift" ? "Regalo recibido" : ""));
  const username = normalizeText(data.user?.nickname || data.nickname || data.user?.uniqueId || data.uniqueId || data.username || "Anónimo", 48).replace(/[<>]/g, "");
  if (type === "chat") {
    const rejection = moderateChat(text);
    if (rejection) { io.emit("filtered_event", { type, reason: rejection }); return false; }
  }
  tiktokLastEventAt = new Date().toISOString();
  return queue.enqueue({
    type, text, username,
    respond: () => ai.answer({ text, type, username })
  });
}
function scheduleReconnect(reason, error, expectedGeneration = activeGeneration) {
  if (expectedGeneration !== activeGeneration) return;
  if (reconnectTimer) return;
  activeGeneration = ++generation;
  connecting = false;
  tiktokState = "disconnected";
  tiktokLastError = { reason, ...safeError(error || new Error(reason)), at: new Date().toISOString() };
  console.error("[tiktok] connection_lost", JSON.stringify(tiktokLastError));
  emitStatus();
  const connection = tiktokConnection;
  tiktokConnection = null;
  if (connection) Promise.resolve(connection.disconnect()).catch(err => console.warn("[tiktok] disconnect_failed", JSON.stringify(safeError(err))));
  if (reconnectTimer) return;
  const delay = reconnectDelayMs;
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, 300000);
  reconnectTimer = setTimeout(() => { reconnectTimer = null; void connectTikTok(); }, delay);
  reconnectTimer.unref?.();
  console.warn("[tiktok] reconnect_scheduled", JSON.stringify({ delayMs: delay, nextDelayMs: reconnectDelayMs }));
}
async function connectTikTok() {
  const username = normalizeText(process.env.TIKTOK_USERNAME || "").replace(/^@/, "");
  if (!username) {
    tiktokState = "disabled";
    emitStatus();
    console.warn("[tiktok] disabled: TIKTOK_USERNAME is empty; public LIVE is blocked.");
    return;
  }
  if (connecting) return;
  connecting = true;
  const current = ++generation;
  activeGeneration = current;
  tiktokState = "connecting";
  tiktokLastError = null;
  emitStatus();
  let timeoutId;
  try {
    const connection = new TikTokLiveConnection(username, { enableExtendedGiftInfo: true });
    tiktokConnection = connection;
    connection.on("connected", state => {
      if (current !== activeGeneration) return;
      tiktokState = "connected";
      reconnectDelayMs = 15000;
      tiktokLastError = null;
      console.info("[tiktok] connected", JSON.stringify({ username, roomId: state?.roomId || connection.roomId || null }));
      emitStatus();
    });
    connection.on("disconnected", details => {
      if (current !== activeGeneration) return;
      scheduleReconnect("websocket_disconnected", details || new Error("TikTok cerró el WebSocket"), current);
    });
    connection.on("error", error => {
      if (current !== activeGeneration) return;
      const diagnostic = safeError(error);
      console.error("[tiktok] connector_error", JSON.stringify(diagnostic));
      if (tiktokState === "connected" || connection.isConnected) scheduleReconnect("connector_error", error, current);
    });
    connection.on(WebcastEvent.CHAT, data => { if (current === activeGeneration) queueEvent("chat", data); });
    connection.on(WebcastEvent.GIFT, data => { if (current === activeGeneration) queueEvent("gift", data); });
    connection.on(WebcastEvent.FOLLOW, data => { if (current === activeGeneration) queueEvent("follow", data); });
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error("TikTok connect timeout after 25s")), 25000);
    });
    await Promise.race([connection.connect(), timeout]);
    if (current === activeGeneration && connection.isConnected) {
      tiktokState = "connected";
      reconnectDelayMs = 15000;
      tiktokLastError = null;
      console.info("[tiktok] connect_resolved", JSON.stringify({ username, roomId: connection.roomId || null }));
      emitStatus();
    } else if (current === activeGeneration) {
      scheduleReconnect("connect_resolved_without_websocket", new Error("connect() resolved but isConnected=false"), current);
    }
  } catch (error) {
    if (current === activeGeneration) scheduleReconnect("connect_failed", error, current);
  } finally {
    clearTimeout(timeoutId);
    if (current === activeGeneration) connecting = false;
  }
}

app.get("/", (_req, res) => res.json({ name: "ARCHIVO 33", status: "ok", tiktok: tiktokState }));
app.get("/health", (_req, res) => res.status(200).json({ status: "ok", service: "ARCHIVO 33", uptimeSeconds: Math.floor(process.uptime()) }));
app.get("/ready", (_req, res) => {
  const securityReady = Boolean(Buffer.byteLength(controlToken, "utf8") >= 32 && allowedOrigins.length);
  const ready = securityReady && tiktokState === "connected" && publicLiveEnabled;
  res.status(ready ? 200 : 503).json({
    ready, publicLiveEnabled, server: "up", security: securityReady ? "configured" : "misconfigured",
    groq: process.env.GROQ_API_KEY ? "configured_optional" : "local_only",
    tiktok: tiktokState, lastTikTokEventAt: tiktokLastEventAt, lastTikTokError: tiktokLastError ? { reason: tiktokLastError.reason, code: tiktokLastError.code, at: tiktokLastError.at } : null
  });
});
app.post("/api/responder", rateLimit({ limit: 6, windowMs: 60000 }), requireControl, async (req, res) => {
  const rawQuery = req.body?.query ?? req.body?.text;
  if (typeof rawQuery !== "string") return res.status(400).json({ status: "error", message: "query debe ser texto." });
  const query = normalizeText(rawQuery);
  if (!query) return res.status(400).json({ status: "error", message: "Falta el campo query." });
  if (query.length > 800) return res.status(413).json({ status: "error", message: "La consulta supera 800 caracteres." });
  if (moderateChat(query)) return res.status(422).json({ status: "rejected", message: "La consulta no puede enviarse a locución." });
  try {
    const response = sanitizeSpeech(await ai.answer({ text: query, type: "chat", username: "Consulta API" }));
    return res.status(200).json({ status: "ok", response, mode: "local-first" });
  } catch {
    return res.status(500).json({ status: "error", message: "No fue posible procesar la consulta." });
  }
});
app.post("/simulate", rateLimit({ limit: 10, windowMs: 60000 }), requireControl, (req, res) => {
  if (!simulationEnabled) return res.status(404).json({ status: "error", message: "Simulación deshabilitada." });
  const type = ["gift", "chat", "follow"].includes(req.body?.type) ? req.body.type : null;
  if (!type) return res.status(400).json({ status: "error", message: "type debe ser gift, chat o follow." });
  const accepted = queueEvent(type, { text: normalizeText(req.body?.text || "Evento de prueba", 300), nickname: normalizeText(req.body?.username || "Prueba Android", 40) });
  return res.status(accepted ? 202 : 429).json({ status: accepted ? "queued" : "filtered_or_queue_full", type });
});

io.use((socket, next) => {
  const origin = socket.handshake.headers.origin;
  if (!origin || !allowedOrigins.includes(origin) || !authorizedToken(socket.handshake.auth?.token)) {
    return next(new Error("UNAUTHORIZED"));
  }
  const ip = String(socket.handshake.address || "unknown");
  const now = Date.now();
  let bucket = socketWindows.get(ip);
  if (!bucket || now - bucket.start >= 60000) { bucket = { start: now, count: 0 }; socketWindows.set(ip, bucket); }
  bucket.count += 1;
  if (bucket.count > 12) return next(new Error("RATE_LIMITED"));
  if (socketWindows.size > 5000) for (const [key, value] of socketWindows) if (now - value.start > 120000) socketWindows.delete(key);
  next();
});
io.on("connection", socket => {
  if (queue.audioClientId && queue.audioClientId !== socket.id) {
    socket.emit("system_message", "Ya existe un panel de audio autorizado conectado.");
    socket.disconnect(true);
    return;
  }
  queue.setAudioClient(socket.id);
  socket.emit("connection_status", { status: tiktokState, username: process.env.TIKTOK_USERNAME || null, lastEventAt: tiktokLastEventAt, lastError: tiktokLastError, publicLiveEnabled });
  socket.on("simulate_event", payload => {
    if (!simulationEnabled) return;
    const now = Date.now();
    if (!socket.data.simulationWindow || now - socket.data.simulationWindow.start >= 60000) socket.data.simulationWindow = { start: now, count: 0 };
    socket.data.simulationWindow.count += 1;
    if (socket.data.simulationWindow.count > 10) return;
    const type = ["gift", "chat", "follow"].includes(payload?.type) ? payload.type : null;
    if (type) queueEvent(type, { text: normalizeText(payload?.text || "Evento de prueba", 300), nickname: "Prueba Android" });
  });
  socket.on("audio_finished", () => queue.acknowledgeAudio(socket.id));
  socket.on("disconnect", () => queue.clearAudioClient(socket.id));
});

app.use((error, _req, res, _next) => {
  const denied = error?.message === "CORS_ORIGIN_DENIED";
  if (error?.type === "entity.parse.failed") return res.status(400).json({ status: "error", message: "JSON inválido." });
  if (denied) return res.status(403).json({ status: "error", message: "Origen no permitido." });
  console.error("[http] request_failed", safeError(error));
  return res.status(500).json({ status: "error", message: "Error interno." });
});

server.listen(port, "0.0.0.0", () => {
  console.info("[server] ARCHIVO 33 listening", JSON.stringify({ port, originsConfigured: allowedOrigins.length, controlConfigured: Boolean(controlToken), simulationEnabled }));
  void connectTikTok();
});
