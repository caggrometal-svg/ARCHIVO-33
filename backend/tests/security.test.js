import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import { io as socketClient } from "socket.io-client";
import { fileURLToPath } from "node:url";

const serverFile = fileURLToPath(new URL("../server.js", import.meta.url));
const cwd = fileURLToPath(new URL("../", import.meta.url));
const token = "a".repeat(64);
let child;
let baseUrl;

async function reservePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => listener.listen(0, "127.0.0.1", resolve).once("error", reject));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  return port;
}
async function waitForServer() {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(baseUrl + "/health");
      if (response.status === 200) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("server did not become healthy");
}
async function post(path, { auth = true, body = { query: "Gobekli Tepe" }, origin } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = "Bearer " + token;
  if (origin) headers.Origin = origin;
  return fetch(baseUrl + path, { method: "POST", headers, body: JSON.stringify(body) });
}

before(async () => {
  const port = await reservePort();
  baseUrl = "http://127.0.0.1:" + port;
  child = spawn(process.execPath, [serverFile], {
    cwd,
    env: {
      ...process.env,
      PORT: String(port),
      CONTROL_TOKEN: token,
      CONTROL_TOKEN_OPTIONAL: "false",
      FRONTEND_ORIGINS: "https://panel.example",
      TIKTOK_USERNAME: "",
      GROQ_API_KEY: "",
      DATABASE_URL: "",
      PUBLIC_LIVE_ENABLED: "false",
      ENABLE_SIMULATION: "false"
    },
    stdio: "ignore"
  });
  await waitForServer();
});

after(() => {
  if (child && child.exitCode === null) child.kill("SIGTERM");
});

test("health is liveness and readiness remains closed", async () => {
  const health = await fetch(baseUrl + "/health");
  const ready = await fetch(baseUrl + "/ready");
  assert.equal(health.status, 200);
  assert.equal(ready.status, 503);
  const body = await ready.json();
  assert.equal(body.ready, false);
  assert.equal(body.publicLiveEnabled, false);
  assert.equal(body.checks?.tiktok?.connected, false);
  assert.equal("stack" in (body.lastTikTokError || {}), false);
});

test("public control endpoints reject missing credentials", async () => {
  const response = await post("/api/responder", { auth: false });
  assert.equal(response.status, 401);
});

test("control endpoint accepts valid token and returns sanitized local answer", async () => {
  const response = await post("/api/responder");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, "ok");
  assert.ok(body.response.length <= 420);
  assert.equal(body.response.includes("**"), false);
});

test("CORS rejects an origin outside the allowlist", async () => {
  const response = await fetch(baseUrl + "/health", { headers: { Origin: "https://attacker.example" } });
  assert.equal(response.status, 403);
});

test("simulation stays disabled even for an authenticated operator", async () => {
  const response = await post("/simulate", { body: { type: "chat", text: "test" } });
  assert.equal(response.status, 404);
});

test("API rate limit returns 429 after six requests per minute", async () => {
  const responses = [];
  for (let i = 0; i < 4; i += 1) responses.push(await post("/api/responder"));
  const limited = await post("/api/responder");
  assert.ok(responses.every(response => response.status === 200));
  assert.equal(limited.status, 429);
});

test("Centinela endpoints reject missing credentials and allow a valid operator token", async () => {
  const deniedStatus = await fetch(baseUrl + "/api/sentinel/status");
  const deniedHistory = await fetch(baseUrl + "/api/sentinel/incidents");
  assert.equal(deniedStatus.status, 401);
  assert.equal(deniedHistory.status, 401);

  const headers = { Authorization: "Bearer " + token };
  const status = await fetch(baseUrl + "/api/sentinel/status", { headers });
  const history = await fetch(baseUrl + "/api/sentinel/incidents", { headers });
  assert.equal(status.status, 200);
  assert.equal(history.status, 200);
  const statusBody = await status.json();
  const historyBody = await history.json();
  assert.equal(statusBody.persistent, false);
  assert.equal(historyBody.persistent, false);
  assert.equal(historyBody.mode, "degraded_memory_only");
});

test("Socket.IO rejects unauthenticated clients and accepts a valid operator token", async () => {
  const denied = socketClient(baseUrl, {
    auth: {}, transports: ["websocket"], reconnection: false,
    extraHeaders: { Origin: "https://panel.example" }
  });
  const deniedError = await new Promise(resolve => denied.once("connect_error", resolve));
  assert.equal(deniedError.message, "UNAUTHORIZED");
  denied.close();

  const accepted = socketClient(baseUrl, {
    auth: { token }, transports: ["websocket"], reconnection: false,
    extraHeaders: { Origin: "https://panel.example" }
  });
  await new Promise((resolve, reject) => {
    accepted.once("connect", resolve);
    accepted.once("connect_error", reject);
  });
  assert.equal(accepted.connected, true);
  accepted.disconnect();
});

test("all Centinela protected routes reject invalid tokens", async () => {
  const headers = { Authorization: "Bearer invalid-operator-token" };
  const requests = [
    fetch(baseUrl + "/api/sentinel/status", { headers }),
    fetch(baseUrl + "/api/sentinel/incidents", { headers }),
    fetch(baseUrl + "/api/sentinel/analyze", { method: "POST", headers }),
    fetch(baseUrl + "/api/sentinel/actions/reconnect-tiktok", { method: "POST", headers })
  ];
  const responses = await Promise.all(requests);
  assert.deepEqual(responses.map(response => response.status), [401, 401, 401, 401]);
});

test("Centinela analysis uses safe local fallback and reconnect stays blocked while LIVE gate is closed", async () => {
  const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
  const analysis = await fetch(baseUrl + "/api/sentinel/analyze", { method: "POST", headers, body: "{}" });
  assert.equal(analysis.status, 200);
  const body = await analysis.json();
  assert.equal(body.provider, "local");
  assert.ok(body.snapshot);
  assert.equal(body.snapshot.persistent, false);

  const reconnect = await fetch(baseUrl + "/api/sentinel/actions/reconnect-tiktok", { method: "POST", headers });
  assert.equal(reconnect.status, 409);
  const reconnectBody = await reconnect.json();
  assert.equal(reconnectBody.status, "blocked");
});
