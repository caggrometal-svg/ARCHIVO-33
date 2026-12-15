import { createHmac } from "node:crypto";

const recent = new Map();

export async function sendCentinelaAlert(incident) {
  const endpoint = String(process.env.CENTINELA_ALERT_WEBHOOK_URL || "").trim();
  if (!endpoint) return { delivered: false, reason: "not_configured" };
  let target;
  try { target = new URL(endpoint); } catch { return { delivered: false, reason: "invalid_url" }; }
  if (target.protocol !== "https:" || target.username || target.password) {
    return { delivered: false, reason: "https_required" };
  }

  const fingerprint = String(incident.component) + ":" + String(incident.type);
  const now = Date.now();
  if (now - (recent.get(fingerprint) || 0) < 60_000) return { delivered: false, reason: "deduplicated" };
  recent.set(fingerprint, now);
  for (const [key, at] of recent) if (now - at > 10 * 60_000) recent.delete(key);

  const detail = String(incident.detail || "").slice(0, 300);
  const message = "[Centinela33] " + String(incident.level || "warning").toUpperCase() +
    " · " + String(incident.component || "system") + " · " + String(incident.type || "incident") + " · " + detail;
  const payload = {
    text: message,
    content: message,
    source: "Centinela33",
    service: "ARCHIVO 33",
    incident: {
      id: incident.id,
      at: incident.at,
      level: incident.level,
      component: incident.component,
      type: incident.type,
      detail
    },
    policy: "No query text, usernames, URLs, credentials or tokens are transmitted."
  };
  const body = JSON.stringify(payload);
  const secret = String(process.env.CENTINELA_ALERT_SECRET || "");
  if (secret.length < 32) return { delivered: false, reason: "hmac_secret_required" };
  const signature = createHmac("sha256", secret).update(body).digest("hex");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(target, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(signature ? { "x-centinela-signature": "sha256=" + signature } : {})
      },
      body,
      signal: controller.signal
    });
    if (!response.ok) throw new Error("ALERT_WEBHOOK_HTTP_" + response.status);
    return { delivered: true };
  } catch (error) {
    recent.delete(fingerprint);
    return { delivered: false, reason: String(error?.message || "ALERT_DELIVERY_FAILED").slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}
