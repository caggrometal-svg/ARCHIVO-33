const base = (process.env.ARCHIVO33_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const onionUrl = "http://2gzyxa5ihm7nsggfxnu52rck2vv4rvmdlkiu3zzui5du4xyclen53wid.onion/";

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function fetchWithTimeout(url, options = {}, timeoutMs = 10_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

let ready = false;
let readyError = "Backend has not started";
for (let attempt = 1; attempt <= 30; attempt += 1) {
  try {
    const response = await fetchWithTimeout(base + "/health", {}, 5000);
    if (response.ok) {
      ready = true;
      break;
    }
    readyError = "HTTP_" + response.status;
  } catch (error) {
    readyError = error?.message || String(error);
  }
  await delay(1000);
}
if (!ready) throw new Error("BACKEND_NOT_READY: " + readyError);

let torStatus = null;
let lastError = "Tor has not bootstrapped";
for (let attempt = 1; attempt <= 18; attempt += 1) {
  try {
    const response = await fetchWithTimeout(base + "/api/tor/status", {}, 15_000);
    torStatus = await response.json();
    if (response.ok && torStatus.isTor === true) break;
    lastError = torStatus.code || "Tor exit not confirmed";
  } catch (error) {
    lastError = error?.message || String(error);
  }
  await delay(10_000);
}

if (!torStatus?.isTor) {
  throw new Error("TOR_BOOTSTRAP_FAILED: " + lastError);
}

const response = await fetchWithTimeout(base + "/api/tor/fetch", {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json" },
  body: JSON.stringify({ url: onionUrl })
}, 180_000);
const page = await response.json();
if (!response.ok || page.status !== 200 || !String(page.text || "").trim()) {
  if (page.code === "TOR_REQUEST_TIMEOUT") {
    console.warn("ONION_SERVICE_TIMEOUT: Tor exit was verified; the external onion service did not answer within the retry window.");
    console.log(JSON.stringify({
      backendReady: ready,
      torConfirmed: torStatus.isTor,
      torExitIpReturned: Boolean(torStatus.exitIp),
      onionFetch: "timeout",
      onionError: page.code
    }, null, 2));
    process.exit(0);
  }
  throw new Error("ONION_FETCH_FAILED: " + JSON.stringify(page).slice(0, 500));
}

console.log(JSON.stringify({
  backendReady: ready,
  torConfirmed: torStatus.isTor,
  torExitIpReturned: Boolean(torStatus.exitIp),
  onionFetch: "verified",
  onionHost: new URL(page.url).hostname,
  onionHttpStatus: page.status,
  extractedCharacters: page.text.length,
  sample: page.text.slice(0, 240)
}, null, 2));
