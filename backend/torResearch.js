import http from "node:http";
import https from "node:https";
import { SocksProxyAgent } from "socks-proxy-agent";

const ONION_HOST = /^[a-z2-7]{56}\.onion$/i;
const DEFAULT_PROXY = "socks5h://127.0.0.1:9050";
const MAX_BYTES = 512 * 1024;

export function validateOnionUrl(value) {
  let url;
  try { url = new URL(String(value)); } catch { throw new Error("TOR_INVALID_URL"); }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("TOR_PROTOCOL_NOT_ALLOWED");
  if (url.username || url.password || url.hash) throw new Error("TOR_URL_COMPONENT_NOT_ALLOWED");
  if (!ONION_HOST.test(url.hostname)) throw new Error("TOR_V3_ONION_REQUIRED");
  if (url.port && !["80", "443"].includes(url.port)) throw new Error("TOR_PORT_NOT_ALLOWED");
  return url;
}

export function extractOnionUrl(text = "") {
  const match = String(text).match(/(?:https?:\/\/)?[a-z2-7]{56}\.onion(?:\/[^\s<>"']*)?/i);
  if (!match) return null;
  const candidate = match[0].replace(/[),.;!?]+$/g, "");
  const normalized = /^https?:\/\//i.test(candidate) ? candidate : "http://" + candidate;
  try { return validateOnionUrl(normalized).href; } catch { return null; }
}

export function validateTorSocksUrl(value = process.env.TOR_SOCKS_URL || DEFAULT_PROXY) {
  let proxy;
  try { proxy = new URL(String(value)); } catch { throw new Error("TOR_SOCKS_URL_INVALID"); }
  if (proxy.protocol !== "socks5h:" || !proxy.hostname || !proxy.port || proxy.username ||
      proxy.password || proxy.search || proxy.hash || (proxy.pathname && proxy.pathname !== "/")) {
    throw new Error("TOR_SOCKS5H_REQUIRED");
  }
  const port = Number(proxy.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("TOR_SOCKS_URL_INVALID");
  return proxy.href;
}

function requestThroughTor(url, timeoutMs = 20000) {
  const proxy = validateTorSocksUrl();
  const agent = new SocksProxyAgent(proxy);
  const transport = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    let timeout;
    const req = transport.get(url, {
      agent,
      headers: {
        "user-agent": "ARCHIVO33/1.0 (Tor research client)",
        "accept": "text/html,text/plain,application/xhtml+xml,application/json"
      }
    }, response => {
      const chunks = [];
      let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          req.destroy(new Error("TOR_RESPONSE_TOO_LARGE"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        clearTimeout(timeout);
        resolve({
          status: response.statusCode || 0,
          headers: response.headers,
          body: Buffer.concat(chunks).toString("utf8")
        });
      });
      response.on("error", error => {
        clearTimeout(timeout);
        reject(error);
      });
    });
    timeout = setTimeout(() => req.destroy(new Error("TOR_REQUEST_TIMEOUT")), timeoutMs);
    req.on("close", () => clearTimeout(timeout));
    req.on("error", error => {
      clearTimeout(timeout);
      reject(error);
    });
  });
}

function isTransientTorError(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || error);
  return ["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"].includes(code)
    || /proxy connection timed out|TOR_REQUEST_TIMEOUT|socket hang up|timed out/i.test(message);
}

async function requestThroughTorWithRetry(url, timeoutMs = 20000) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await requestThroughTor(url, timeoutMs);
    } catch (error) {
      if (attempt === 1 || !isTransientTorError(error)) throw error;
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  }
  throw new Error("TOR_REQUEST_RETRIES_EXHAUSTED");
}

function extractText(body, contentType = "") {
  if (/application\/json/i.test(contentType)) return body.slice(0, MAX_BYTES);
  return body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/\s+/g, " ").trim().slice(0, 12000);
}

export async function torStatus() {
  if (!process.env.TOR_SOCKS_URL) {
    const err = new Error("TOR_NOT_CONFIGURED");
    err.code = "TOR_NOT_CONFIGURED";
    throw err;
  }
  const url = new URL("https://check.torproject.org/api/ip");
  let response;
  try {
    response = await requestThroughTor(url, 12000);
  } catch (error) {
    const msg = String(error?.message || error);
    if (/ECONNREFUSED|ENOTFOUND|SOCKS|proxy connection/i.test(msg)) {
      const err = new Error("TOR_NOT_CONFIGURED");
      err.code = "TOR_NOT_CONFIGURED";
      throw err;
    }
    throw error;
  }
  if (response.status !== 200) throw new Error("TOR_CHECK_HTTP_" + response.status);
  const data = JSON.parse(response.body);
  return { configured: true, isTor: data.IsTor === true };
}

export async function fetchOnionPage(value) {
  let url = validateOnionUrl(value);
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await requestThroughTorWithRetry(url);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.location;
      if (!location) throw new Error("TOR_REDIRECT_WITHOUT_LOCATION");
      url = validateOnionUrl(new URL(location, url).href);
      continue;
    }
    if (response.status < 200 || response.status >= 300) throw new Error("TOR_HTTP_" + response.status);
    const contentType = String(response.headers["content-type"] || "");
    if (!/text\/html|text\/plain|application\/xhtml\+xml|application\/json/i.test(contentType)) {
      throw new Error("TOR_CONTENT_TYPE_NOT_ALLOWED");
    }
    return { url: url.href, status: response.status, contentType, text: extractText(response.body, contentType) };
  }
  throw new Error("TOR_TOO_MANY_REDIRECTS");
}
