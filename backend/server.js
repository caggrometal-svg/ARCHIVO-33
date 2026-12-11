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
const allowedOrigins = (process.env.FRONTEND_ORIGINS || "").split(",").map(v => v.trim()).filter(Boolean);
app.use(cors({ origin: (origin, callback) => {
  if (!origin || !allowedOrigins.length || allowedOrigins.includes(origin)) return callback(null, true);
  return callback(new Error("Origen no permitido"));
}}));
app.use(express.json({ limit: "32kb" }));

const io = new Server(server, {
  cors: { origin: allowedOrigins.length ? allowedOrigins : "*", methods: ["GET", "POST"] }
});
const queue = new QueueManager(io);
const ai = new AIEngine();
let tiktokConnection = null;
let tiktokState = "simulation";
let connectAttempted = false;

app.get("/", (_req, res) => res.json({ name: "ARCHIVO 33", status: "ok", mode: tiktokState }));
app.get("/health", (_req, res) => res.json({ status: "ok", timestamp: new Date().toISOString(), mode: tiktokState }));

function emitStatus() {
  io.emit("connection_status", { status: tiktokState, username: process.env.TIKTOK_USERNAME || null });
}

function queueEvent(type, data = {}) {
  const text = data.comment || data.text || "";
  queue.enqueue({
    type,
    text,
    username: data.nickname || data.uniqueId || data.username || "Anónimo",
    respond: () => ai.answer({ text, type })
  });
}

async function connectTikTok() {
  const username = (process.env.TIKTOK_USERNAME || "").replace(/^@/, "").trim();
  if (!username) {
    tiktokState = "simulation";
    emitStatus();
    console.log("[tiktok] TIKTOK_USERNAME no configurado; simulación activa.");
    return;
  }
  if (connectAttempted) return;
  connectAttempted = true;
  tiktokState = "reconnecting";
  emitStatus();
  try {
    tiktokConnection = new TikTokLiveConnection(username);
    tiktokConnection.on(WebcastEvent.CHAT, data => queueEvent("chat", data));
    tiktokConnection.on(WebcastEvent.GIFT, data => queueEvent("gift", data));
    tiktokConnection.on(WebcastEvent.FOLLOW, data => queueEvent("follow", data));
    await tiktokConnection.connect();
    tiktokState = "connected";
    console.log("[tiktok] Conectado a @" + username);
  } catch (error) {
    tiktokState = "simulation";
    console.error("[tiktok] Conexión no disponible; simulación activa:", error.message);
    try { await tiktokConnection?.disconnect(); } catch {}
    tiktokConnection = null;
  }
  emitStatus();
}

io.on("connection", socket => {
  socket.emit("connection_status", { status: tiktokState, username: process.env.TIKTOK_USERNAME || null });
  socket.on("simulate_event", ({ type, text } = {}) => {
    if (!["gift", "chat", "follow"].includes(type)) return;
    queueEvent(type, { text: String(text || "Evento de prueba").slice(0, 300), nickname: "Prueba Android" });
  });
});

const port = Number(process.env.PORT || 3000);
server.listen(port, "0.0.0.0", () => {
  console.log("[server] ARCHIVO 33 escuchando en puerto " + port);
  connectTikTok();
});
