import test from "node:test";
import assert from "node:assert/strict";
import { validateDirecto33ApiKey } from "../directo33Auth.js";
import { isDirecto33TransitionAllowed, CentinelaStore } from "../centinelaStore.js";

test("history API authentication distinguishes missing configuration from invalid credentials", () => {
  const key = "k".repeat(64);
  assert.equal(validateDirecto33ApiKey("anything", ""), "unconfigured");
  assert.equal(validateDirecto33ApiKey("short", "short"), "unconfigured");
  assert.equal(validateDirecto33ApiKey("wrong", key), "invalid");
  assert.equal(validateDirecto33ApiKey(key, key), "valid");
  assert.equal(validateDirecto33ApiKey(key + "x", key), "invalid");
});

test("Directo33 lifecycle permits only forward transitions and immutable terminal states", () => {
  assert.equal(isDirecto33TransitionAllowed("received", "generated"), true);
  assert.equal(isDirecto33TransitionAllowed("received", "failed"), true);
  assert.equal(isDirecto33TransitionAllowed("generated", "sent"), true);
  assert.equal(isDirecto33TransitionAllowed("generated", "not_played"), true);
  assert.equal(isDirecto33TransitionAllowed("sent", "played"), true);
  assert.equal(isDirecto33TransitionAllowed("sent", "not_played"), true);
  assert.equal(isDirecto33TransitionAllowed("played", "sent"), false);
  assert.equal(isDirecto33TransitionAllowed("played", "failed"), false);
  assert.equal(isDirecto33TransitionAllowed("not_played", "played"), false);
  assert.equal(isDirecto33TransitionAllowed("failed", "generated"), false);
  assert.equal(isDirecto33TransitionAllowed("received", "played"), false);
});

test("staging can isolate Centinela and Directo33 tables in a schema on the existing PostgreSQL database", () => {
  const previous = process.env.CENTINELA_SCHEMA;
  class FakePool { constructor(config) { this.config = config; } }
  try {
    process.env.CENTINELA_SCHEMA = "archivo33_staging";
    const store = new CentinelaStore("postgres://user:pass@localhost:5432/archive", { PoolClass: FakePool });
    assert.match(store.connectionString, /search_path=archivo33_staging%2Cpublic|search_path=archivo33_staging,public/);
    assert.equal(store.schema, "archivo33_staging");
    assert.throws(() => {
      process.env.CENTINELA_SCHEMA = "bad;drop_schema";
      return new CentinelaStore("postgres://user:pass@localhost:5432/archive", { PoolClass: FakePool });
    }, /CENTINELA_SCHEMA_INVALID/);
  } finally {
    if (previous === undefined) delete process.env.CENTINELA_SCHEMA;
    else process.env.CENTINELA_SCHEMA = previous;
  }
});
