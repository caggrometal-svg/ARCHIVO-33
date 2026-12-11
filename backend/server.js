import "dotenv/config";
import express from "express";
import cors from "cors";
import http from "node:http";
import { Server } from "socket.io";
import { TikTokLiveConnection, WebcastEvent } from "tiktok-live-connector";
import { QueueManager } from "./queueManager.js";
import { AIEngine } from "./aiEngine.js";

const app = express();
const server = http.createServer(app);
const allowedOrigins = (process.env.FRONTEND_ORIGINS || "")
  .split(",").map(value => value.trim()).filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error("Origen no permitido por FRONTEND_ORIGINS"));
  }
}));
app.use(express.json({ limit: "32kb" }));

const io = new Server(server, {
  cors: { origin: allowedOrigins.length ? allowedOrigins : "*", methods: ["GET", "POST"] }
});
const queue = new QueueManager(io);
const ai = new AIEngine();

let tiktokConnection = null;
let tiktokState = "simulation";
let tiktokConnectStarted = false;
let tiktokDisconnectHandled = false;

app.get("/", (_req, res) => res.json({ name: "ARCHIVO 33", status: "ok", mode: tiktokState }));

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

function emitStatus() {
  io.emit("connection_status", {
    status: tiktokState,
    username: process.env.TIKTOK_USERNAME || null
  });
}

function queueEvent(type, data = {}) {
  try {
    const text = String(data.comment || data.text || "").slice(0, 1200);
    return queue.enqueue({
      type,
      text,
      username: data.user?.nickname || data.nickname || data.user?.uniqueId || data.uniqueId || data.username || "Anónimo",
      respond: () => ai.answer({ text, type })
    });
  } catch (error) {
    console.warn("[events] Evento descartado:", error?.message || error);
    return false;
  }
}

function handleTikTokUnavailable(reason = "conexión no disponible") {
  if (tiktokDisconnectHandled) return;
  tiktokDisconnectHandled = true;
  tiktokState = "simulation";
  console.warn("[tiktok] " + reason + "; se mantiene el modo simulación.");
  emitStatus();
  const connection = tiktokConnection;
  tiktokConnection = null;
  if (connection) {
    Promise.resolve().then(() => connection.disconnect()).catch(error => {
      console.warn("[tiktok] Error al cerrar conexión:", error?.message || error);
    });
  }
}

async function connectTikTok() {
  const username = (process.env.TIKTOK_USERNAME || "").replace(/^@/, "").trim();
  if (!username) {
    tiktokState = "simulation";
    emitStatus();
    console.log("[tiktok] TIKTOK_USERNAME vacío; modo simulación activo.");
    return;
  }
  if (tiktokConnectStarted) return;
  tiktokConnectStarted = true;
  tiktokState = "connecting";
  emitStatus();

  try {
    const connection = new TikTokLiveConnection(username);
    tiktokConnection = connection;
    connection.on(WebcastEvent.CHAT, data => queueEvent("chat", data));
    connection.on(WebcastEvent.GIFT, data => queueEvent("gift", data));
    connection.on(WebcastEvent.FOLLOW, data => queueEvent("follow", data));
    connection.on("disconnected", () => handleTikTokUnavailable("TikTok LIVE se desconectó"));
    connection.on("error", error => {
      console.warn("[tiktok] Error del conector:", error?.message || error);
      handleTikTokUnavailable("error del conector");
    });

    let timeoutId;
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error("Tiempo de espera agotado al conectar con TikTok LIVE")), 12000);
      timeoutId.unref?.();
    });
    try {
      await Promise.race([connection.connect(), timeout]);
    } finally {
      clearTimeout(timeoutId);
    }
    if (!tiktokDisconnectHandled) {
      tiktokState = "connected";
      console.log("[tiktok] Conectado a @" + username);
      emitStatus();
    }
  } catch (error) {
    console.warn("[tiktok] No hay LIVE activo o no se pudo conectar:", error?.message || error);
    handleTikTokUnavailable("TikTok LIVE no disponible");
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
  return res.status(accepted ? 202 : 429).json({ status: accepted ? "queued" : "queue_full", type });
});

io.on("connection", socket => {
  socket.emit("connection_status", {
    status: tiktokState,
    username: process.env.TIKTOK_USERNAME || null
  });
  socket.on("simulate_event", ({ type, text } = {}) => {
    const safeType = normalizeSimulationType(type);
    if (!safeType) return;
    queueEvent(safeType, {
      text: String(text || "Evento de prueba").slice(0, 300),
      nickname: "Prueba Android"
    });
  });
  socket.on("audio_finished", () => io.emit("audio_finished"));
});

const port = Number(process.env.PORT || 3000);
server.listen(port, "0.0.0.0", () => {
  console.log("[server] ARCHIVO 33 escuchando en puerto " + port);
  void connectTikTok();
});
