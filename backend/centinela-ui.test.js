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
