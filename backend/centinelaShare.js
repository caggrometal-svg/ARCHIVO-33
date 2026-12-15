import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function secretKey() {
  const key = String(process.env.CENTINELA_SHARE_SECRET || process.env.CONTROL_TOKEN || "");
  if (key.length < 32) throw new Error("CENTINELA_SHARE_SECRET_REQUIRED");
  return key;
}

export function createCentinelaShareToken(ttlSeconds = 900) {
  const now = Math.floor(Date.now() / 1000);
  const ttl = Math.max(60, Math.min(900, Number(ttlSeconds) || 900));
  const payload = {
    v: 1,
    scope: "centinela:read",
    iat: now,
    exp: now + ttl,
    nonce: randomBytes(18).toString("base64url")
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", secretKey()).update(encoded).digest("base64url");
  return { token: encoded + "." + signature, expiresAt: new Date(payload.exp * 1000).toISOString() };
}

export function verifyCentinelaShareToken(token) {
  try {
    const [encoded, signature, extra] = String(token || "").split(".");
    if (!encoded || !signature || extra) return false;
    const expected = createHmac("sha256", secretKey()).update(encoded).digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    return payload.v === 1 && payload.scope === "centinela:read" && Number(payload.exp) > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}
