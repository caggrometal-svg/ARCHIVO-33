import test from "node:test";
import assert from "node:assert/strict";
import { researchPublicSources } from "../webResearch.js";

test("provider circuit breaker skips providers in cooldown without making network requests", async () => {
  const observations = [];
  const results = await researchPublicSources(
    "consulta de prueba para verificar proveedores",
    1000,
    observation => observations.push(observation),
    () => true
  );
  assert.deepEqual(results, []);
  assert.equal(observations.length, 6);
  assert.ok(observations.every(item => item.outcome === "skipped"));
});
