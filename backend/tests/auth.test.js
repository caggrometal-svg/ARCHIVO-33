import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

async function freePort() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  return port;
}

test("control token protects responder and simulation routes; readiness keeps LIVE gated", async () => {
  const port = await freePort();
  const token = "test-control-token-".padEnd(64, "x");
  const backendDir = fileURLToPath(new URL("../", import.meta.url));
  const serverPath = fileURLToPath(new URL("../server.js", import.meta.url));
  const child = spawn(process.execPath, [serverPath], {
    cwd: backendDir,
    env: {
      ...process.env,
      PORT: String(port),
      CONTROL_TOKEN: token,
      FRONTEND_ORIGINS: "https://archivo-33.vercel.app",
      TIKTOK_USERNAME: "",
      GROQ_API_KEY: "",
      PUBLIC_LIVE_ENABLED: "false",
      ENABLE_SIMULATION_ENDPOINT: "false",
      LIVE_AUDIO_OUTPUT_VERIFIED: "false"
    },
    stdio: ["ignore", "ignore", "pipe"]
  });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += chunk.toString(); });

  try {
    const base = "http://127.0.0.1:" + port;
    const deadline = Date.now() + 8000;
    let started = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error("Server exited: " + stderr.slice(0, 1200));
      try {
        const response = await fetch(base + "/health", { signal: AbortSignal.timeout(700) });
        if (response.status === 200) { started = true; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(started, true, "server did not start");

    const headers = { "Content-Type": "application/json", Origin: "https://archivo-33.vercel.app" };
    const body = JSON.stringify({ query: "¿Qué sabemos de Roswell?" });

    const missing = await fetch(base + "/api/responder", { method: "POST", headers, body });
    assert.equal(missing.status, 401);

    const invalid = await fetch(base + "/api/responder", {
      method: "POST",
      headers: { ...headers, Authorization: "Bearer invalid-token" },
      body
    });
    assert.equal(invalid.status, 401);

    const authorized = await fetch(base + "/api/responder", {
      method: "POST",
      headers: { ...headers, Authorization: "Bearer " + token },
      body
    });
    assert.equal(authorized.status, 200);
    const responseBody = await authorized.json();
    assert.equal(responseBody.status, "ok");
    assert.ok(typeof responseBody.response === "string" && responseBody.response.length > 0);

    const simulationWithoutToken = await fetch(base + "/simulate", {
      method: "POST", headers, body: JSON.stringify({ type: "chat", text: "test" })
    });
    assert.equal(simulationWithoutToken.status, 401);

    const simulationDisabled = await fetch(base + "/simulate", {
      method: "POST",
      headers: { ...headers, Authorization: "Bearer " + token },
      body: JSON.stringify({ type: "chat", text: "test" })
    });
    assert.equal(simulationDisabled.status, 404);

    const ready = await fetch(base + "/ready");
    assert.equal(ready.status, 503);
    const readyBody = await ready.json();
    assert.equal(readyBody.status, "not_ready");
    assert.equal(readyBody.checks.securityConfigured, true);
    assert.equal(readyBody.checks.publicLiveEnabled, false);
  } finally {
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), new Promise(resolve => setTimeout(resolve, 2000))]);
  }
});
