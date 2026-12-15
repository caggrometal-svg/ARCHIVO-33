import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("Directo33 frontend JavaScript parses", () => {
  const result = spawnSync(process.execPath, ["--check", resolve(root, "frontend/app.js")], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout || "frontend/app.js syntax check failed");
});
