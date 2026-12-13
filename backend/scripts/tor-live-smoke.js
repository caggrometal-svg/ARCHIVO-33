const base = (process.env.ARCHIVO33_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const onionUrl = "http://2gzyxa5ihm7nsggfxnu52rck2vv4rvmdlkiu3zzui5du4xyclen53wid.onion/";

let torStatus = null;
let lastError = "Tor has not bootstrapped";
for (let attempt = 1; attempt <= 18; attempt += 1) {
  try {
    const response = await fetch(base + "/api/tor/status", { signal: AbortSignal.timeout(15_000) });
    torStatus = await response.json();
    if (response.ok && torStatus.isTor === true) break;
    lastError = torStatus.code || "Tor exit not confirmed";
  } catch (error) {
    lastError = error?.message || String(error);
  }
  await new Promise(resolve => setTimeout(resolve, 10_000));
}

if (!torStatus?.isTor) {
  throw new Error("TOR_BOOTSTRAP_FAILED: " + lastError);
}

const response = await fetch(base + "/api/tor/fetch", {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json" },
  body: JSON.stringify({ url: onionUrl }),
  signal: AbortSignal.timeout(35_000)
});
const page = await response.json();
if (!response.ok || page.status !== "ok" || !String(page.text || "").trim()) {
  throw new Error("ONION_FETCH_FAILED: " + JSON.stringify(page).slice(0, 500));
}

console.log(JSON.stringify({
  torConfirmed: torStatus.isTor,
  torExitIpReturned: Boolean(torStatus.exitIp),
  onionHost: new URL(page.url).hostname,
  onionHttpStatus: page.status,
  extractedCharacters: page.text.length,
  sample: page.text.slice(0, 240)
}, null, 2));
