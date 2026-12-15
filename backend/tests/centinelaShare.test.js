import test from "node:test";
import assert from "node:assert/strict";
import { createCentinelaShareToken, verifyCentinelaShareToken } from "../centinelaShare.js";

test("Centinela creates short-lived signed read-only share tokens", () => {
  const oldToken = process.env.CONTROL_TOKEN;
  process.env.CONTROL_TOKEN = "test-control-token-that-is-longer-than-32-characters";
  try {
    const created = createCentinelaShareToken(900);
    assert.equal(verifyCentinelaShareToken(created.token), true);
    assert.equal(verifyCentinelaShareToken(created.token + "tampered"), false);
    assert.ok(new Date(created.expiresAt).getTime() > Date.now());
  } finally {
    if (oldToken === undefined) delete process.env.CONTROL_TOKEN; else process.env.CONTROL_TOKEN = oldToken;
  }
});
