import test from "node:test";
import assert from "node:assert/strict";
import { parseCentinelaTargets, probeCentinelaTarget } from "../centinelaTargets.js";

test("Centinela accepts only HTTPS Render health targets", () => {
  const parsed = parseCentinelaTargets(JSON.stringify([
    { name: "archivo33_primary", url: "https://archivo-33-1.onrender.com/health" },
    { name: "archivo33_backup", url: "https://archivo-33.onrender.com/health" }
  ]));
  assert.equal(parsed.error, null);
  assert.equal(parsed.targets.length, 2);
  assert.equal(parseCentinelaTargets('[{"name":"bad","url":"http://127.0.0.1/health"}]').error, "CENTINELA_TARGET_URL_NOT_ALLOWED");
  assert.equal(parseCentinelaTargets("not-json").error, "CENTINELA_TARGETS_INVALID_JSON");
});

test("Centinela target probe distinguishes healthy and degraded services", async () => {
  const healthy = await probeCentinelaTarget(
    { name: "primary", url: "https://archivo-33-1.onrender.com/health" },
    { fetchImpl: async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 }) }
  );
  const degraded = await probeCentinelaTarget(
    { name: "backup", url: "https://archivo-33.onrender.com/health" },
    { fetchImpl: async () => new Response(JSON.stringify({ status: "error" }), { status: 503 }) }
  );
  assert.equal(healthy.status, "ok");
  assert.equal(healthy.httpStatus, 200);
  assert.equal(degraded.status, "degraded");
  assert.equal(degraded.httpStatus, 503);
});
