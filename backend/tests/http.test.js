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

test("HTTP health, readiness and protected diagnostics behave honestly", async () => {
  const port = await freePort();
  const backendDir = fileURLToPath(new URL("../", import.meta.url));
  const serverPath = fileURLToPath(new URL("../server.js", import.meta.url));
  const child = spawn(process.execPath, [serverPath], {
    cwd: backendDir,
    env: { ...process.env, PORT: String(port), TIKTOK_USERNAME: "", GROQ_API_KEY: "", FRONTEND_ORIGINS: "", CONTROL_TOKEN: "", PUBLIC_LIVE_ENABLED: "false" },
    stdio: ["ignore", "ignore", "pipe"]
  });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += chunk.toString(); });

  try {
    const base = "http://127.0.0.1:" + port;
    let health = null;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error("Server exited (code=" + child.exitCode + ", signal=" + child.signalCode + "): " + stderr.slice(0, 1000));
      try {
        health = await fetch(base + "/health", { signal: AbortSignal.timeout(700) });
        break;
      } catch {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    assert.ok(health, "server did not start");
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.status, "ok");

    const ready = await fetch(base + "/ready");
    assert.equal(ready.status, 503);
    const readyBody = await ready.json();
    assert.equal(readyBody.status, "not_ready");
    assert.equal(readyBody.checks.tiktok.connected, false);
    assert.equal(readyBody.checks.groq.verified, false);
    assert.equal(readyBody.checks.audioStreamOutputVerified, false);
    assert.equal(readyBody.checks.securityConfigured, false);
    assert.equal(readyBody.checks.publicLiveEnabled, false);
    assert.equal(readyBody.mode, "simulation");

    const diagnostics = await fetch(base + "/api/diagnostics/groq", { method: "POST" });
    assert.equal(diagnostics.status, 404);
    const simulation = await fetch(base + "/simulate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "chat", text: "test" }) });
    assert.equal(simulation.status, 401);
  } finally {
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), new Promise(resolve => setTimeout(resolve, 2000))]);
  }
});
