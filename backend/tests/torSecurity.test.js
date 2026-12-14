import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateTorSocksUrl } from "../torResearch.js";

test("Tor proxy accepts only a complete socks5h URL", () => {
  assert.equal(validateTorSocksUrl("socks5h://127.0.0.1:9050"), "socks5h://127.0.0.1:9050/");
});

test("Tor proxy rejects socks5 without remote DNS and all non-SOCKS schemes", () => {
  assert.throws(() => validateTorSocksUrl("socks5://127.0.0.1:9050"), /TOR_SOCKS5H_REQUIRED/);
  assert.throws(() => validateTorSocksUrl("http://127.0.0.1:9050"), /TOR_SOCKS5H_REQUIRED/);
  assert.throws(() => validateTorSocksUrl("socks5h://:9050"), /TOR_SOCKS_URL_INVALID|TOR_SOCKS5H_REQUIRED/);
});

test("Tor HTTP endpoints require control authentication before accessing Tor", async () => {
  const server = await readFile(new URL("../server.js", import.meta.url), "utf8");
  assert.match(server, /app\.get\(["']\/api\/tor\/status["'],\s*torStatusRateLimit,\s*requireControl,/);
  assert.match(server, /app\.post\(["']\/api\/tor\/fetch["'],\s*torFetchRateLimit,\s*requireControl,/);
});
