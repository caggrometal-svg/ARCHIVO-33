import test from "node:test";
import assert from "node:assert/strict";
import { validateDirecto33ApiKey } from "../directo33Auth.js";
import { isDirecto33TransitionAllowed } from "../centinelaStore.js";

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
