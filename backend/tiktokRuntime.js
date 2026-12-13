const USERNAME_PATTERN = /^[A-Za-z0-9._]{2,24}$/;

export function normalizeTikTokUsername(value) {
  const raw = String(value ?? "").trim().replace(/^@+/, "");
  if (!raw) return "";
  return USERNAME_PATTERN.test(raw) ? raw : null;
}

export function shouldProcessTikTokEvent(source, publicLiveEnabled) {
  return source !== "tiktok_live" || publicLiveEnabled === true;
}

export function shouldRespondToChat(value) {
  const text = String(value ?? "").normalize("NFKC").trim();
  if (text.length < 4) return false;
  return /[¿?]/.test(text) ||
    /\b(?:qué|que|cómo|como|cuándo|cuando|dónde|donde|por qué|por que|cuál|cual|quién|quien)\b/i.test(text) ||
    /\b(?:es cierto|es verdad|hay evidencia|existe|qué opinas|que opinas|qué piensas|que piensas|puedes explicar|podrías explicar|podrias explicar|analiza|investiga|explica|cuéntanos|cuentanos)\b/i.test(text) ||
    /\b(?:archivo\s*33|archivo33|expediente\s*c?33|inteligencia artificial)\b/i.test(text);
}

export function normalizeTikTokEvent(type, data = {}) {
  if (!["chat", "gift", "follow"].includes(type)) return null;
  const text = String(
    data.comment ??
    data.text ??
    data.giftName ??
    data.gift?.name ??
    data.giftDetails?.giftName ??
    (type === "follow" ? "Nuevo seguidor" : type === "gift" ? "Regalo recibido" : "")
  ).slice(0, 1200);
  const username = String(
    data.user?.nickname ??
    data.nickname ??
    data.user?.uniqueId ??
    data.uniqueId ??
    data.username ??
    "Anónimo"
  ).slice(0, 80);
  return { type, text, username };
}

export function enqueueTikTokEvent({ type, data, queue, io, respond, rejectChat = () => null }) {
  const normalized = normalizeTikTokEvent(type, data);
  if (!normalized || !queue || typeof queue.enqueue !== "function" || typeof respond !== "function") return false;
  if (type === "chat") {
    const rejection = rejectChat(normalized.text, normalized.username);
    if (rejection) {
      io?.emit?.("filtered_event", { type, reason: rejection });
      return false;
    }
  }
  return queue.enqueue({
    ...normalized,
    respond: () => respond(normalized)
  });
}

function redact(value, secrets) {
  let safe = String(value ?? "");
  for (const secret of secrets) {
    if (secret && String(secret).length >= 6) safe = safe.split(String(secret)).join("[REDACTED]");
  }
  return safe
    .replace(/Bearer\s+[^\s]+/gi, "Bearer [REDACTED]")
    .replace(/(token|cookie|authorization|api[_-]?key)(\s*[:=]\s*)[^\s,;]+/gi, "$1$2[REDACTED]")
    .slice(0, 240);
}

export function safeTikTokErrorDetails(input, secrets = []) {
  const wrapper = input && typeof input === "object" ? input : {};
  const error = wrapper.exception && typeof wrapper.exception === "object"
    ? wrapper.exception
    : wrapper;
  const cause = error.cause;
  const code = error.code ?? wrapper.code ?? null;
  const statusCode = error.statusCode ?? error.status ?? error.response?.statusCode ?? error.response?.status ?? wrapper.statusCode ?? null;
  return {
    info: redact(wrapper.info ?? "", secrets),
    name: String(error.name || (input instanceof Error ? input.name : "Error")).slice(0, 60),
    message: redact(error.message ?? wrapper.reason ?? (typeof input === "string" ? input : "Error sin mensaje"), secrets),
    code: code === null ? null : redact(code, secrets),
    statusCode: statusCode === null ? null : Number.isFinite(Number(statusCode)) ? Number(statusCode) : redact(statusCode, secrets),
    websocketCode: wrapper.reason !== undefined && wrapper.code !== undefined ? redact(wrapper.code, secrets) : null,
    websocketReason: wrapper.reason ? redact(wrapper.reason, secrets) : null,
    cause: cause ? redact(cause.message ?? cause, secrets) : null
  };
}

export function nextTikTokReconnectDelay(currentDelayMs) {
  const allowed = [15000, 30000, 60000, 120000, 240000, 300000];
  const current = Number(currentDelayMs);
  const index = allowed.indexOf(current);
  if (index < 0) return allowed[0];
  return allowed[Math.min(index + 1, allowed.length - 1)];
}
