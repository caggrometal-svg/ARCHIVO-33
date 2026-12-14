import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

for (const path of ["../frontend/app.js", "../frontend/centinela.js"]) {
  test("JavaScript válido: " + path, () => {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.doesNotThrow(() => new Script(source));
  });
}

test("Directo33 presenta el estado de CENTINELA durante el LIVE", () => {
  const app = readFileSync(new URL("../frontend/app.js", import.meta.url), "utf8");
  const html = readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8");
  assert.ok(app.includes("/api/sentinel/status"));
  assert.ok(app.includes("/api/sentinel/status"));
  assert.match(html, /id="sentinelMini"/);
});
