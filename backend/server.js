import "dotenv/config";
import express from "express";
import cors from "cors";
import http from "node:http";
import { timingSafeEqual, randomUUID } from "node:crypto";
import { Server } from "socket.io";
import { TikTokLiveConnection, WebcastEvent } from "tiktok-live-connector";
import { QueueManager } from "./queueManager.js";
import { AIEngine } from "./aiEngine.js";
import { getTikTokLiveConfig } from "./tiktokGate.js";
import { torStatus, fetchOnionPage, validateOnionUrl } from "./torResearch.js";
import { createRateLimiter, createConcurrencyLimiter } from "./torRateLimit.js";
import { Centinela } from "./centinela.js";
import { CentinelaStore } from "./centinelaStore.js";
import { sendCentinelaAlert } from "./centinelaAlerts.js";
import { centinelaDashboard } from "./centinelaDashboard.js";
import { createCentinelaShareToken, verifyCentinelaShareToken } from "./centinelaShare.js";
import { getResearchProviderStatus, researchPublicSources } from "./webResearch.js";
import { isAllowedOrigin } from "./corsPolicy.js";
import { parseCentinelaTargets, probeCentinelaTarget } from "./centinelaTargets.js";

const app = express();
let lastInboundAt = Date.now();
app.use((req, _res, next) => {
  const remote = String(req.socket?.remoteAddress || "");
  const internal = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote);
  if (!internal && req.path !== "/health" && req.path !== "/ready") lastInboundAt = Date.now();
  next();
});
app.set("trust proxy", 1);
const server = http.createServer(app);
const allowedOrigins = (process.env.FRONTEND_ORIGINS || "")
  .split(",").map(value => value.trim()).filter(Boolean);

const controlToken = String(process.env.CONTROL_TOKEN || "");
function hasControlAccess(req) {
  const header = String(req.headers.authorization || "");
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
  const expected = Buffer.from(controlToken, "utf8");
  const actual = Buffer.from(supplied, "utf8");
  return expected.length >= 32 && actual.length === expected.length && timingSafeEqual(actual, expected);
}
function requireTorFetchAccess(req, res, next) {
  if (process.env.TOR_PUBLIC_FETCH_ENABLED === "true" || hasControlAccess(req)) return next();
  return res.status(403).json({ status: "error", code: "TOR_ACCESS_DISABLED" });
}

app.use(cors({
  origin(origin, callback) {
    // Deny browser access without turning a rejected CORS origin into an HTTP 500.
    return callback(null, isAllowedOrigin(origin, allowedOrigins));
  }
}));
app.use(express.json({ limit: "32kb" }));

const io = new Server(server, {
  cors: { origin: allowedOrigins, methods: ["GET", "POST"] }
});
const queue = new QueueManager(io);
const centinelaStore = process.env.CENTINELA_DATABASE_URL ? new CentinelaStore() : null;
const centinela = new Centinela({ store: centinelaStore, onAlert: sendCentinelaAlert });
const ai = new AIEngine({
  onProviderObservation: observation => centinela.recordProvider(observation),
  shouldSkipProvider: provider => centinela.shouldSkipProvider(provider),
  onGroqFailure: code => { centinela.emit("warning", "groq", code, {}); centinela.recordCheck("groq", "degraded", { message: code }); },
  onGroqRecovered: () => centinela.recordCheck("groq", "ok", { model: "openai/gpt-oss-20b" })
});

function refreshSearchHealth() {
  const providers = centinela.snapshot().providers;
  if (!providers.length) return;
  const successful = providers.filter(provider => provider.lastStatus === "ok").length;
  const degraded = providers.filter(provider => ["error", "cooldown"].includes(provider.lastStatus)).length;
  const state = successful > 0 ? (degraded > 0 ? "degraded" : "ok") : degraded > 0 ? "down" : "unknown";
  centinela.recordCheck("search", state, { providersOk: successful, providersDegraded: degraded });
}

async function monitoredAnswer(args) {
  const startedAt = Date.now();
  const interactionId = args.interactionId || randomUUID();
  const startedAtIso = new Date(startedAt).toISOString();
  const query = String(args.text || "").slice(0, 1200);
  const base = { interactionId, queryType: args.type || "chat", query, startedAt: startedAtIso };
  try {
    try { await centinelaStore?.writeInteraction({ ...base, status: "started" }); } catch (persistenceError) { centinela.emit("warning", "centinela33", "interaction_persistence_failed", { interactionId, phase: "started", code: String(persistenceError?.code || "DATABASE_WRITE_FAILED").slice(0, 60) }); }
    centinela.emit("info", "directo33", "interaction_started", { interactionId, queryType: base.queryType });
    const result = await ai.answerDetailed(args);
    const completedAt = new Date().toISOString();
    const durationMs = Date.now() - startedAt;
    const interaction = {
      ...base, status: "completed", response: String(result.text || "").slice(0, 2000),
      completedAt, durationMs, sources: result.sources || [], research: result.research || {},
      tor: result.tor || {}, provider: result.provider || "unknown", model: result.model || null,
      fallback: result.fallback || null, expedienteIds: result.expedienteIds || []
    };
    try { await centinelaStore?.writeInteraction(interaction); } catch (persistenceError) { centinela.emit("critical", "centinela33", "interaction_persistence_failed", { interactionId, phase: "completed", code: String(persistenceError?.code || "DATABASE_WRITE_FAILED").slice(0, 60) }); }
    centinela.record({
      outcome: "ok", durationMs, queryType: base.queryType,
      sources: result.sources || [], researchAttempted: Boolean(result.research?.attempted),
      torStatus: result.tor?.status || "not_requested",
      interactionId, provider: interaction.provider
    });
    centinela.emit("info", "directo33", "interaction_completed", {
      interactionId, durationMs, provider: interaction.provider, sourceCount: interaction.sources.length
    });
    refreshSearchHealth();
    return { ...result, interactionId };
  } catch (error) {
    const completedAt = new Date().toISOString();
    const errorCode = String(error?.code || error?.name || "ANSWER_ERROR").slice(0, 60);
    try { await centinelaStore?.writeInteraction({ ...base, status: "failed", completedAt, durationMs: Date.now() - startedAt, errorCode }); } catch {}
    centinela.record({
      outcome: "error", durationMs: Date.now() - startedAt, queryType: base.queryType,
      errorCode, interactionId
    });
    centinela.emit("critical", "directo33", "interaction_failed", { interactionId, errorCode });
    refreshSearchHealth();
    throw error;
  }
}

// Filtro de chat en memoria: no persiste datos y se limpia por antigüedad.
const recentMessages = new Map();
const userWindows = new Map();
const MESSAGE_TTL_MS = 90_000;
const USER_WINDOW_MS = 12_000;
const MAX_USER_MESSAGES = 5;

app.get("/", (_req, res) => res.json({ name: "ARCHIVO 33", status: "ok", mode: tiktokState }));
app.get("/api/health/providers", (_req, res) => res.status(200).json({ status: "ok", providers: getResearchProviderStatus() }));
app.get("/health", (_req, res) => res.status(200).json({
  status: "ok", service: "ARCHIVO 33", groqConfigured: Boolean(process.env.GROQ_API_KEY),
  supervisor: "Centinela33", persistence: centinela.snapshot().persistence.status
}));
app.get("/ready", (_req, res) => {
  const databaseReady = Boolean(centinelaStore?.ready);
  const status = databaseReady ? 200 : 503;
  return res.status(status).json({
    ready: databaseReady,
    service: "ARCHIVO 33",
    checks: { database: databaseReady ? "ok" : centinelaStore ? "connecting_or_degraded" : "not_configured" }
  });
});
app.get("/centinela", (_req, res) => res.type("html").send(centinelaDashboard));
app.get("/api/centinela/status", (req, res) => {
  res.set("Cache-Control", "no-store, private");
  return res.status(200).json({ status: "ok", supervisor: "Centinela33", ...centinela.snapshot(), queue: queue.snapshot() });
});
app.get("/api/centinela/events", async (req, res) => {
  res.set("Cache-Control", "no-store, private");
  if (!hasControlAccess(req)) return res.status(403).json({ status: "error", code: "CONTROL_ACCESS_REQUIRED" });
  const events = await centinela.recentEvents(req.query.limit);
  return res.status(200).json({ status: "ok", events });
});
app.get("/api/centinela/interactions", async (req, res) => {
  res.set("Cache-Control", "no-store, private");
  if (!hasControlAccess(req)) return res.status(403).json({ status: "error", code: "CONTROL_ACCESS_REQUIRED" });
  if (!centinelaStore?.interactionsReady) return res.status(503).json({ status: "error", code: "INTERACTION_STORE_UNAVAILABLE" });
  const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
  const before = req.query.before ? String(req.query.before) : null;
  const status = req.query.status ? String(req.query.status).slice(0, 20) : null;
  const interactions = await centinelaStore.listInteractions({ limit, before, status });
  centinela.emit("info", "centinela33", "interaction_history_read", { limit, count: interactions.length });
  return res.status(200).json({ status: "ok", interactions, nextBefore: interactions.at(-1)?.startedAt || null });
});
app.get("/api/centinela/interactions/:id", async (req, res) => {
  res.set("Cache-Control", "no-store, private");
  if (!hasControlAccess(req)) return res.status(403).json({ status: "error", code: "CONTROL_ACCESS_REQUIRED" });
  if (!centinelaStore?.interactionsReady) return res.status(503).json({ status: "error", code: "INTERACTION_STORE_UNAVAILABLE" });
  const interaction = await centinelaStore.getInteraction(String(req.params.id).slice(0, 80));
  if (!interaction) return res.status(404).json({ status: "error", code: "INTERACTION_NOT_FOUND" });
  centinela.emit("info", "centinela33", "interaction_detail_read", { interactionId: interaction.interactionId });
  return res.status(200).json({ status: "ok", interaction });
});
app.post("/api/centinela/control", (req, res) => {
  res.set("Cache-Control", "no-store, private");
  if (!hasControlAccess(req)) return res.status(403).json({ status: "error", code: "CONTROL_ACCESS_REQUIRED" });
  const action = String(req.body?.action || "").trim().toLowerCase();
  if (!["pause_d33", "resume_d33"].includes(action)) {
    return res.status(400).json({ status: "error", code: "UNSUPPORTED_CONTROL_ACTION" });
  }
  const paused = queue.setPaused(action === "pause_d33");
  const event = centinela.emit("warning", "centinela33", "control_action_executed", {
    action, target: "directo33_queue", result: paused ? "paused" : "resumed"
  });
  return res.status(200).json({ status: "ok", action, queue: queue.snapshot(), eventAt: event.at });
});

app.post("/api/centinela/alerts/test", async (req, res) => {
  res.set("Cache-Control", "no-store, private");
  if (!hasControlAccess(req)) return res.status(403).json({ status: "error", code: "CONTROL_ACCESS_REQUIRED" });
  const result = await sendCentinelaAlert({
    id: "manual-" + Date.now().toString(36),
    at: new Date().toISOString(),
    level: "info",
    component: "operator",
    type: "test_alert",
    detail: "Prueba del canal de alertas Centinela33"
  });
  return res.status(result.delivered ? 200 : 503).json({ status: result.delivered ? "ok" : "error", ...result });
});
app.get("/api/centinela/assistant/brief", async (req, res) => {
  res.set("Cache-Control", "no-store, private");
  if (!hasControlAccess(req)) return res.status(403).json({ status: "error", code: "CONTROL_ACCESS_REQUIRED" });
  return res.status(200).json({
    status: "ok",
    generatedAt: new Date().toISOString(),
    service: "ARCHIVO 33",
    supervisor: centinela.snapshot(),
    queue: queue.snapshot(),
    events: await centinela.recentEvents(40),
    recentInteractions: centinelaStore?.interactionsReady ? await centinelaStore.listInteractions({ limit: 25 }) : [],
    safeActions: ["Revisar el componente con estado down o degraded", "Comprobar los últimos eventos persistidos", "No modificar producción sin autorización del operador"]
  });
});
app.post("/api/centinela/assistant/share", (req, res) => {
  res.set("Cache-Control", "no-store, private");
  if (!hasControlAccess(req)) return res.status(403).json({ status: "error", code: "CONTROL_ACCESS_REQUIRED" });
  try {
    const { token, expiresAt } = createCentinelaShareToken(900);
    const baseUrl = String(process.env.CENTINELA_PUBLIC_BASE_URL || "https://archivo-33-1.onrender.com").replace(/\/$/, "");
    return res.status(201).json({
      status: "ok",
      expiresAt,
      shareUrl: baseUrl + "/api/centinela/assistant/share/" + token,
      note: "Enlace temporal de solo lectura. Incluye hasta 25 preguntas y respuestas públicas recientes de Directo33 y el estado operativo; no incluye nombres de usuario ni secretos."
    });
  } catch {
    return res.status(503).json({ status: "error", code: "SHARE_LINK_NOT_CONFIGURED" });
  }
});
app.get("/api/centinela/assistant/share/:token", async (req, res) => {
  res.set("Cache-Control", "no-store, private");
  if (!verifyCentinelaShareToken(req.params.token)) {
    return res.status(401).json({ status: "error", code: "SHARE_LINK_INVALID_OR_EXPIRED" });
  }
  return res.status(200).json({
    status: "ok",
    generatedAt: new Date().toISOString(),
    service: "ARCHIVO 33",
    supervisor: centinela.snapshot(),
    queue: queue.snapshot(),
    events: await centinela.recentEvents(40),
    recentInteractions: centinelaStore?.interactionsReady ? await centinelaStore.listInteractions({ limit: 25 }) : [],
    access: "temporary_read_only",
    interactionHistoryAvailable: Boolean(centinelaStore?.interactionsReady)
  });
});
app.post("/api/centinela/assistant/advice", (req, res) => {
  if (!hasControlAccess(req)) return res.status(403).json({ status: "error", code: "CONTROL_ACCESS_REQUIRED" });
  const assessment = String(req.body?.assessment || "").trim().slice(0, 1500);
  const incidentId = String(req.body?.incidentId || "").slice(0, 80);
  const actions = Array.isArray(req.body?.recommendedActions)
    ? req.body.recommendedActions.slice(0, 6).map(item => String(item).trim().slice(0, 180)).filter(Boolean)
    : [];
  if (!assessment) return res.status(400).json({ status: "error", code: "ASSESSMENT_REQUIRED" });
  const event = centinela.emit("info", "chatgpt", "assistant_advice_received", {
    incidentId, assessment, recommendedActions: actions
  });
  return res.status(202).json({ status: "accepted", eventAt: event.at });
});

app.post("/api/responder", async (req, res) => {
  const query = String(req.body?.query ?? req.body?.text ?? "").trim();
  if (!query) return res.status(400).json({ status: "error", message: "Falta el campo query." });
  if (query.length > 1200) return res.status(413).json({ status: "error", message: "La consulta supera 1200 caracteres." });
  try {
    const result = await monitoredAnswer({
      text: query, type: "chat", username: "Consulta API",
      allowTorResearch: hasControlAccess(req)
    });
    return res.status(200).json({ status: "ok", interactionId: result.interactionId, response: result.text, sources: result.sources, research: result.research, tor: result.tor, provider: result.provider, model: result.model, fallback: result.fallback, expedienteIds: result.expedienteIds, mode: "local-first", groqConfigured: Boolean(process.env.GROQ_API_KEY) });
  } catch (error) {
    console.error("[api/responder]", error?.message || error);
    return res.status(500).json({ status: "error", message: "No fue posible procesar la consulta." });
  }
});

const torStatusRateLimit = createRateLimiter({ windowMs: 60_000, max: 12 });
const torFetchRateLimit = createRateLimiter({ windowMs: 60_000, max: 6 });
const torFetchConcurrency = createConcurrencyLimiter(2);

app.get("/api/tor/status", torStatusRateLimit, async (_req, res) => {
  try {
    const status = await torStatus();
    return res.status(200).json({ status: "ok", service: "ARCHIVO 33 Tor", ...status });
  } catch (error) {
    return res.status(503).json({
      status: "unavailable",
      service: "ARCHIVO 33 Tor",
      code: String(error?.message || "TOR_UNAVAILABLE").slice(0, 100)
    });
  }
});

app.post("/api/tor/fetch", torFetchRateLimit, requireTorFetchAccess, torFetchConcurrency, async (req, res) => {
  const target = String(req.body?.url || "").trim();
  if (!target || target.length > 2048) {
    return res.status(400).json({ status: "error", message: "Se requiere una URL .onion v3 válida." });
  }
  try {
    validateOnionUrl(target);
    const result = await fetchOnionPage(target);
    return res.status(200).json({ status: "ok", ...result });
  } catch (error) {
    const code = String(error?.message || "TOR_FETCH_FAILED").slice(0, 100);
    const invalid = code.startsWith("TOR_INVALID") || code.startsWith("TOR_PROTOCOL") ||
      code.startsWith("TOR_URL") || code.startsWith("TOR_V3") || code.startsWith("TOR_PORT");
    return res.status(invalid ? 400 : 502).json({ status: "error", code });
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

function emitStatus() {
  io.emit("connection_status", {
    status: tiktokState,
    username: process.env.TIKTOK_USERNAME || null
  });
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

function queueEvent(type, data = {}) {
  try {
    const eventText = data.comment || data.text || data.giftName ||
      data.gift?.name || data.giftDetails?.giftName ||
      (type === "follow" ? "Nuevo seguidor" : type === "gift" ? "Regalo recibido" : "");
    const text = String(eventText).slice(0, 1200);
    const username = data.user?.nickname || data.nickname || data.user?.uniqueId ||
      data.uniqueId || data.username || "Anónimo";
    if (type === "chat") {
      const rejection = rejectChatSpam(text, username);
      if (rejection) {
        io.emit("filtered_event", { type, reason: rejection });
        return false;
      }
    }
    return queue.enqueue({
      type,
      text,
      username,
      respond: () => monitoredAnswer({ text, type, username })
    });
  } catch (error) {
    console.warn("[events] Evento descartado:", error?.message || error);
    return false;
  }
}

function handleTikTokUnavailable(reason = "conexión no disponible", generation = activeGeneration) {
  if (generation !== activeGeneration || tiktokDisconnectHandled) return;
  tiktokDisconnectHandled = true;
  tiktokState = "simulation";
  console.warn("[tiktok] " + String(reason).slice(0, 180) + "; modo simulación activo.");
  emitStatus();

  const connection = tiktokConnection;
  tiktokConnection = null;
  if (connection) {
    Promise.resolve().then(() => connection.disconnect()).catch(error => {
      console.warn("[tiktok] Error al cerrar conexión:", String(error?.message || error).slice(0, 160));
    });
  }

  const liveConfig = getTikTokLiveConfig();
  if (liveConfig.shouldConnect && !reconnectTimer) {
    const offline = /requested user isn't online/i.test(String(reason));
    const delay = offline ? 30000 : reconnectDelayMs;
    reconnectDelayMs = offline ? 30000 : Math.min(reconnectDelayMs * 2, 300000);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      tiktokConnectStarted = false;
      void connectTikTok();
    }, delay);
    reconnectTimer.unref?.();
    console.log("[tiktok] Próximo intento de conexión en " + Math.round(delay / 1000) + " segundos.");
  }
}

function describeTikTokError(error) {
  if (error instanceof Error) {
    const code = error.code ? " code=" + String(error.code).slice(0, 60) : "";
    return (error.name + ": " + error.message + code).slice(0, 200);
  }
  if (typeof error === "string") return error.slice(0, 200);
  if (error && typeof error === "object") {
    const keys = ["name", "message", "code", "status", "statusCode", "reason", "info", "exception"];
    const details = keys
      .filter(key => error[key] !== undefined && error[key] !== null)
      .map(key => key + "=" + String(error[key]).slice(0, 80));
    if (details.length) return details.join(" ").slice(0, 200);
    try {
      const serialized = JSON.stringify(error);
      if (serialized && serialized !== "{}") return serialized.slice(0, 200);
    } catch {}
    return Object.prototype.toString.call(error);
  }
  return String(error ?? "sin detalle").slice(0, 200);
}

async function connectTikTok() {
  const liveConfig = getTikTokLiveConfig();
  if (!liveConfig.enabled) {
    tiktokState = "simulation";
    emitStatus();
    console.log("[tiktok] Integración LIVE desactivada; modo simulación activo.");
    return;
  }
  const username = liveConfig.username;
  if (!username) {
    tiktokState = "simulation";
    emitStatus();
    console.log("[tiktok] TIKTOK_USERNAME vacío; modo simulación activo.");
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
    connection.on("disconnected", reason => {
      handleTikTokUnavailable("TikTok LIVE se desconectó: " + describeTikTokError(reason), generation);
    });
    connection.on("error", (...errors) => {
      const details = errors.length ? errors.map(describeTikTokError).join(" | ") : "sin detalle del conector";
      handleTikTokUnavailable("Error del conector: " + details, generation);
    });

    let timeoutId;
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error("Tiempo de espera agotado al conectar con TikTok LIVE")),
        12000
      );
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
      console.log("[tiktok] Conectado a @" + username);
      emitStatus();
    }
  } catch (error) {
    handleTikTokUnavailable("TikTok LIVE no disponible: " + describeTikTokError(error), generation);
  }
}

function normalizeSimulationType(type) {
  return ["gift", "chat", "follow"].includes(type) ? type : null;
}

app.post("/simulate", (req, res) => {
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
    username: process.env.TIKTOK_USERNAME || null
  });
  socket.on("simulate_event", payload => {
    const { type, text } = payload || {};
    const safeType = normalizeSimulationType(type);
    if (!safeType) return;
    queueEvent(safeType, { text: String(text || "Evento de prueba").slice(0, 300), nickname: "Prueba Android" });
  });
  socket.on("audio_finished", () => queue.acknowledgeAudio(socket.id));
  socket.on("disconnect", () => queue.clearAudioClient(socket.id));
});

const port = Number(process.env.PORT || 3000);
let healthCycleRunning = false;
let lastTorProbeAt = 0;
let torProbeFailures = 0;
let lastSearchProbeAt = 0;
let lastGroqProbeAt = 0;
let lastPruneAt = 0;
let lastTargetProbeAt = 0;
const targetFailureCounts = new Map();

async function runCentinelaHealthCycle() {
  if (healthCycleRunning) return;
  healthCycleRunning = true;
  try {
    const selfStarted = Date.now();
    try {
      const response = await fetch("http://127.0.0.1:" + port + "/health", { signal: AbortSignal.timeout(4000) });
      centinela.recordCheck("archivo33_http", response.ok ? "ok" : "down", { code: "HTTP_" + response.status, durationMs: Date.now() - selfStarted });
    } catch (error) {
      centinela.recordCheck("archivo33_http", "down", { message: String(error?.name || "HTTP_SELF_CHECK_FAILED") });
    }

    if (centinelaStore) {
      try {
        await centinelaStore.ping();
        centinela.recordCheck("database", "ok", { engine: "PostgreSQL" });
      } catch {
        try {
          await centinelaStore.reconnect();
          await centinela.flushPending();
          centinela.addIncident("database", "automatic_recovery", "Conexión PostgreSQL restablecida mediante reconexión segura", "warning");
          centinela.recordCheck("database", "ok", { engine: "PostgreSQL", recovered: true });
        } catch (error) {
          centinela.recordCheck("database", "down", { message: String(error?.code || "DATABASE_UNAVAILABLE") });
        }
      }
    } else {
      centinela.recordCheck("database", "not_configured", { message: "Falta CENTINELA_DATABASE_URL" });
    }

    if (centinelaStore?.ready) {
      try {
        await centinela.persistChain;
        await centinela.flushPending();
      } catch {}
      const persistence = centinela.snapshot().persistence;
      const persistenceHealthy = persistence.status === "ok" && (persistence.pending || 0) === 0;
      centinela.recordCheck("database_persistence", persistenceHealthy ? "ok" : "degraded", {
        pendingEvents: persistence.pending || 0, droppedEvents: persistence.dropped || 0
      });
    } else {
      centinela.recordCheck("database_persistence", "down", { message: "Persistencia no disponible" });
    }

    const interactionHistoryState = !centinelaStore
      ? "not_configured"
      : !centinelaStore.ready
        ? "down"
        : centinelaStore.interactionsReady
          ? "ok"
          : "degraded";
    centinela.recordCheck("interaction_history", interactionHistoryState, {
      available: Boolean(centinelaStore?.interactionsReady),
      message: interactionHistoryState === "degraded"
        ? "Historial de preguntas y respuestas D33 no disponible; los eventos de Centinela siguen persistiendo"
        : interactionHistoryState === "not_configured"
          ? "Base de datos de Centinela no configurada"
          : interactionHistoryState === "down"
            ? "Base de datos de Centinela no disponible"
            : "Historial de preguntas y respuestas D33 disponible"
    });

    if (Date.now() - lastGroqProbeAt >= 5 * 60_000) {
      lastGroqProbeAt = Date.now();
      const groq = await ai.probeGroq();
      centinela.recordCheck("groq", groq.status, groq.code ? { message: groq.code } : { configured: groq.status !== "not_configured" });
    }

    const torProbeInterval = torProbeFailures > 0 ? 60_000 : 5 * 60_000;
    if (process.env.TOR_SOCKS_URL && Date.now() - lastTorProbeAt >= torProbeInterval) {
      lastTorProbeAt = Date.now();
      try {
        const tor = await torStatus();
        if (tor.isTor) {
          torProbeFailures = 0;
          centinela.recordCheck("tor", "ok", { isTor: true });
        } else {
          torProbeFailures += 1;
          centinela.recordCheck("tor", torProbeFailures >= 3 ? "down" : "degraded", {
            isTor: false, consecutiveFailures: torProbeFailures, message: "TOR_EXIT_NOT_VERIFIED"
          });
        }
      } catch (error) {
        torProbeFailures += 1;
        centinela.recordCheck("tor", torProbeFailures >= 3 ? "down" : "degraded", {
          consecutiveFailures: torProbeFailures,
          message: String(error?.message || "TOR_UNAVAILABLE").slice(0, 80)
        });
      }
    } else if (!process.env.TOR_SOCKS_URL) {
      centinela.recordCheck("tor", "not_configured", { message: "Tor no está configurado en este servicio" });
    }

    if (Date.now() - lastSearchProbeAt >= 15 * 60_000) {
      lastSearchProbeAt = Date.now();
      const observations = [];
      const sources = await researchPublicSources(
        "ARCHIVO 33 verificación de conectividad y fuentes públicas",
        7000,
        observation => { observations.push(observation); centinela.recordProvider(observation); },
        provider => centinela.shouldSkipProvider(provider)
      );
      const successful = observations.filter(item => item.outcome === "ok").length;
      const failed = observations.filter(item => item.outcome === "error").length;
      const skipped = observations.filter(item => item.outcome === "skipped").length;
      const attempted = observations.filter(item => item.outcome !== "skipped").length;
      const searchState = successful > 0 ? (failed > 0 || skipped > 0 ? "degraded" : "ok") : attempted > 0 ? "down" : "degraded";
      centinela.recordCheck("search", searchState, {
        sources: sources.length, providersOk: successful, providersFailed: failed,
        providersSkipped: skipped, providersAttempted: attempted
      });
    }

    const targetConfig = parseCentinelaTargets();
    if (targetConfig.error) {
      centinela.recordCheck("external_targets", "degraded", { message: targetConfig.error });
    } else if (!targetConfig.targets.length) {
      centinela.recordCheck("external_targets", "not_configured", { message: "CENTINELA_TARGETS vacío" });
    } else {
      const operatorActive = Date.now() - lastInboundAt < 120_000;
      const targetInterval = operatorActive ? 5 * 60_000 : 60 * 60_000;
      if (Date.now() - lastTargetProbeAt >= targetInterval) {
        lastTargetProbeAt = Date.now();
        const results = await Promise.all(targetConfig.targets.map(async target => {
          const probe = await probeCentinelaTarget(target);
          const failures = probe.status === "ok" ? 0 : (targetFailureCounts.get(target.name) || 0) + 1;
          if (probe.status === "ok") targetFailureCounts.delete(target.name);
          else targetFailureCounts.set(target.name, failures);
          const state = probe.status === "ok" ? "ok" : failures >= 3 ? "down" : "degraded";
          centinela.recordCheck("target_" + target.name, state, {
            httpStatus: probe.httpStatus,
            latencyMs: probe.latencyMs,
            consecutiveFailures: failures,
            message: probe.message || (probe.status === "ok" ? "HTTP health verified" : "Target health not confirmed")
          });
          return { name: target.name, status: state };
        }));
        const allHealthy = results.every(result => result.status === "ok");
        centinela.recordCheck("external_targets", allHealthy ? "ok" : "degraded", {
          checked: results.length,
          healthy: results.filter(result => result.status === "ok").length,
          degraded: results.filter(result => result.status !== "ok").length,
          operatorActive
        });
      }
    }

    const queueState = queue.snapshot();
    const queueRecentError = [queueState.lastErrorAt, queueState.lastRejectedAt].some(value =>
      value && Date.now() - new Date(value).getTime() < 10 * 60_000
    );
    const queueDegraded = queueState.processingDurationMs > 30_000 || queueState.pending >= 12 || queueRecentError;
    centinela.recordCheck("queue", queueDegraded ? "degraded" : "ok", {
      pending: queueState.pending, busy: queueState.busy, audioClientConnected: queueState.audioClientConnected,
      processingDurationMs: queueState.processingDurationMs, failed: queueState.failed,
      rejected: queueState.rejected, dropped: queueState.dropped
    });

    const liveEnabled = process.env.ENABLE_TIKTOK_LIVE === "true";
    centinela.recordCheck("tiktok", !liveEnabled ? "disabled" : tiktokState === "connected" ? "ok" : tiktokState === "connecting" ? "degraded" : "down", {
      mode: tiktokState, liveEnabled
    });
    const origin = allowedOrigins[0];
    if (origin) {
      try {
        const socketProbe = await fetch("http://127.0.0.1:" + port + "/socket.io/?EIO=4&transport=polling", {
          headers: { Origin: origin }, signal: AbortSignal.timeout(4000)
        });
        const allowOrigin = socketProbe.headers.get("access-control-allow-origin");
        centinela.recordCheck("frontend_cors", socketProbe.ok && allowOrigin === origin ? "ok" : "down", {
          socketHttpStatus: socketProbe.status, corsOriginAllowed: allowOrigin === origin
        });
      } catch {
        centinela.recordCheck("frontend_cors", "down", { message: "SOCKET_CORS_PROBE_FAILED" });
      }
    } else {
      centinela.recordCheck("frontend_cors", "not_configured", { message: "FRONTEND_ORIGINS vacío" });
    }
    const alertsConfigured = Boolean(process.env.CENTINELA_ALERT_WEBHOOK_URL) && String(process.env.CENTINELA_ALERT_SECRET || "").length >= 32;
    centinela.recordCheck("alerts", alertsConfigured ? "ok" : "not_configured", {
      configured: alertsConfigured,
      message: alertsConfigured ? "Webhook HTTPS y HMAC configurados" : "Falta URL HTTPS o secreto HMAC de 32 caracteres"
    });
    centinela.recordCheck("socket_io", "ok", { connectedClients: io.engine.clientsCount });

    if (centinelaStore?.ready && Date.now() - lastPruneAt >= 24 * 60 * 60_000) {
      lastPruneAt = Date.now();
      await centinela.prune();
    }
  } catch (error) {
    centinela.addIncident("centinela", "health_cycle_error", String(error?.code || error?.name || "HEALTH_CYCLE_ERROR"), "critical");
  } finally {
    healthCycleRunning = false;
  }
}

let persistenceRecoveryRunning = false;
let persistenceRetryTimer = null;
async function initializePersistence(reconnect = false) {
  if (!centinelaStore || persistenceRecoveryRunning) return;
  persistenceRecoveryRunning = true;
  try {
    if (reconnect) {
      await centinelaStore.reconnect();
      await centinela.hydrateFromStore();
      centinela.persistence = { status: "ok", lastError: null, lastWriteAt: null, pending: centinela.pendingEvents.length, dropped: centinela.persistenceDropped };
      centinela.emit("info", "database", "persistence_recovered", {});
    } else {
      await centinela.initialize();
    }
    if (centinelaStore.ready) {
      const pruned = await centinelaStore.prune(Number(process.env.CENTINELA_RETENTION_DAYS || 30));
      centinela.emit("info", "centinela33", "retention_pruned", pruned);
    }
  } catch (error) {
    console.warn("[centinela] Persistencia no disponible; el servidor continúa y reintentará:", String(error?.code || error?.name || "DATABASE_ERROR"));
  } finally {
    persistenceRecoveryRunning = false;
    if (!centinelaStore.ready && !persistenceRetryTimer) {
      persistenceRetryTimer = setTimeout(() => {
        persistenceRetryTimer = null;
        void initializePersistence(true);
      }, Math.max(15000, Number(process.env.DATABASE_RETRY_INTERVAL_MS || 30000)));
      persistenceRetryTimer.unref?.();
    }
  }
}

server.listen(port, "0.0.0.0", () => {
  console.log("[server] ARCHIVO 33 escuchando en puerto " + port);
  void initializePersistence().finally(() => {
    lastSearchProbeAt = Date.now();
    void runCentinelaHealthCycle();
  });
  void connectTikTok();
});
const healthTimer = setInterval(() => void runCentinelaHealthCycle(), 60_000);
healthTimer.unref?.();

async function shutdown(signal) {
  console.log("[server] Cerrando por " + signal);
  clearInterval(healthTimer);
  if (persistenceRetryTimer) clearTimeout(persistenceRetryTimer);
  server.close(async () => {
    try { await centinelaStore?.close(); } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref?.();
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
