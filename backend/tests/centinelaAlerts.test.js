import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { sendCentinelaAlert } from "../centinelaAlerts.js";

test("Centinela signs alert payloads and suppresses duplicate notifications", async () => {
  const oldUrl = process.env.CENTINELA_ALERT_WEBHOOK_URL;
  const oldSecret = process.env.CENTINELA_ALERT_SECRET;
  const oldFetch = globalThis.fetch;
  const calls = [];
  process.env.CENTINELA_ALERT_WEBHOOK_URL = "https://alerts.example.test/hook";
  process.env.CENTINELA_ALERT_SECRET = "test-secret-that-is-at-least-32-characters";
  globalThis.fetch = async (_url, options) => {
    calls.push(options);
    return new Response("ok", { status: 200 });
  };
  try {
    const incident = { id: "i-1", at: new Date().toISOString(), level: "critical", component: "database", type: "health_down", detail: "DB timeout" };
    assert.deepEqual(await sendCentinelaAlert(incident), { delivered: true });
    const signature = calls[0].headers["x-centinela-signature"];
    const expected = "sha256=" + createHmac("sha256", process.env.CENTINELA_ALERT_SECRET).update(calls[0].body).digest("hex");
    assert.equal(signature, expected);
    assert.deepEqual(await sendCentinelaAlert(incident), { delivered: false, reason: "deduplicated" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body.includes("secret user query"), false);
    const payload = JSON.parse(calls[0].body);
    assert.ok(payload.text.includes("[Centinela33]"));
    assert.ok(payload.content.includes("DB timeout"));
  } finally {
    globalThis.fetch = oldFetch;
    if (oldUrl === undefined) delete process.env.CENTINELA_ALERT_WEBHOOK_URL; else process.env.CENTINELA_ALERT_WEBHOOK_URL = oldUrl;
    if (oldSecret === undefined) delete process.env.CENTINELA_ALERT_SECRET; else process.env.CENTINELA_ALERT_SECRET = oldSecret;
  }
});
