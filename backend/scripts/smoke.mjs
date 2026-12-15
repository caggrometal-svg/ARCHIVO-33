const baseUrl = String(process.env.SMOKE_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");

async function check(path, expectedStatuses) {
  const response = await fetch(baseUrl + path, { headers: { Accept: "application/json" } });
  let body = null;
  try { body = await response.json(); } catch { body = { parseError: true }; }
  const ok = expectedStatuses.includes(response.status);
  console.log(JSON.stringify({ path, statusCode: response.status, result: ok ? "EXPECTED" : "UNEXPECTED", body }));
  if (!ok) process.exitCode = 1;
}

await check("/health", [200]);
await check("/ready", [200, 503]);

if (process.env.SMOKE_GROQ === "true") {
  const response = await fetch(baseUrl + "/api/diagnostics/groq", { method: "POST", headers: { "Content-Type": "application/json", "x-diagnostics-token": String(process.env.DIAGNOSTICS_TOKEN || "") }, body: "{}" });
  let body = null;
  try { body = await response.json(); } catch { body = { parseError: true }; }
  console.log(JSON.stringify({ path: "/api/diagnostics/groq", statusCode: response.status, result: response.status === 200 ? "VERIFIED" : "NOT_VERIFIED", body }));
  if (response.status !== 200) process.exitCode = 1;
}

if (process.exitCode) process.exit(process.exitCode);
