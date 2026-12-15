import { buscarExpedientes, compararExpedientes, obtenerExpedientes } from "./buscador_expedientes.js";
import { understandChatMessage } from "./chatUnderstanding.js";
import { needsWebResearch, researchPublicSources, getWebResearchStatus } from "./webResearch.js";

const MAX_CHARS = 420;
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

function readGroqKey() {
  return String(process.env.GROQ_API_KEY || "");
}

function groqKeyFormatValid(key) {
  return Boolean(key) && key === key.trim() && !key.includes(" ") && !key.includes("\n") && !key.includes("\r") && !key.includes("\t") && /^gsk_[A-Za-z0-9_-]{20,}$/.test(key);
}

function classifyGroqError(status, message = "") {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 429) return "rate_limited";
  if (status === 408 || /timeout|abort/i.test(message)) return "timeout";
  if (status >= 500) return "provider_unavailable";
  return "request_failed";
}

export function sanitizeSpeech(value = "") {
  return String(value).normalize("NFKC").replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2000}-\u{2BFF}]/gu, "")
    .replace(/https?:\/\/\S+/gi, "enlace").replace(/[<>{}\[\]_*~|\\]/g, "")
    .replace(/[^\p{L}\p{N}\p{P}\p{Zs}¿¡]/gu, "").replace(/\s+/g, " ").trim().slice(0, MAX_CHARS);
}


export function buildWebFallback(results = []) {
  if (!Array.isArray(results) || results.length === 0) return null;
  const excerpts = results
    .filter(item => item && typeof item.title === "string" && item.title.trim() && typeof item.extract === "string" && item.extract.trim())
    .slice(0, 2);
  if (!excerpts.length) {
    return "Encontré resultados externos, pero no incluyen extractos suficientes para responder con seguridad. No voy a inventar una síntesis.";
  }
  const details = excerpts.map(item => {
    const source = String(item.source || "fuente externa").slice(0, 70);
    const date = item.pubDate ? " Fecha: " + String(item.pubDate).slice(0, 50) + "." : "";
    return item.title + ". Extracto: " + item.extract + ". Fuente: " + source + "." + date;
  }).join(" ");
  return sanitizeSpeech("Encontré información externa relacionada. " + details);
}

function summarize(item) {
  const source = typeof item.fuentes === "string" ? item.fuentes : Array.isArray(item.fuentes) ? item.fuentes.map(x => typeof x === "string" ? x : x?.titulo || x?.nombre || x?.url).filter(Boolean).join(", ") : "";
  return [item.titulo, "Evidencia: " + (item.evidencia || "no detallada"), "Hipótesis: " + (item.hipotesis || "no documentada"), "Especulación: " + (item.especulacion || "no documentada"), "Estado: " + (item.estado || "no evaluado"), "Fuentes: " + (source || "no especificadas")].join(". ");
}

function localAnswer(query) {
  const comparison = compararExpedientes(query);
  const found = comparison.length ? comparison : buscarExpedientes(query, 3);
  if (!found.length) return "No encontré ese tema en la base local. No voy a inventar una respuesta: indica un nombre, lugar o documento más concreto.";
  if (comparison.length > 1) return "Comparación: " + comparison.slice(0, 2).map(x => x.titulo + ": " + x.estado).join(" ");
  return summarize(found[0]);
}

export class AIEngine {
  constructor({ historyLimit = 12 } = {}) {
    this.model = String(process.env.GROQ_MODEL || "").trim() || "llama-3.3-70b-versatile";
    this.historyLimit = historyLimit;
    this.histories = new Map();
    this.deadAirCursor = 0;
    this.groqBlockedUntil = 0;
    this.groqStatus = { configured: Boolean(readGroqKey()), verified: false, status: "unverified", lastCheckedAt: null, error: null };
  }

  sessionKey(entry = {}) {
    const value = String(entry.sessionId || entry.username || "anonimo").normalize("NFKC").trim().toLocaleLowerCase("es");
    return value.slice(0, 96) || "anonimo";
  }

  remember(entry) {
    const key = this.sessionKey(entry);
    const history = this.histories.get(key) || [];
    history.push({ ...entry, sessionId: key, at: Date.now() });
    if (history.length > this.historyLimit) history.splice(0, history.length - this.historyLimit);
    this.histories.delete(key);
    this.histories.set(key, history);
    while (this.histories.size > 2000) this.histories.delete(this.histories.keys().next().value);
  }

  getHistory(sessionId) {
    const key = this.sessionKey({ sessionId });
    return (this.histories.get(key) || []).map(entry => ({ ...entry }));
  }

  getGroqStatus() {
    const key = readGroqKey();
    return {
      configured: Boolean(key.trim()),
      formatValid: groqKeyFormatValid(key),
      model: this.model,
      verified: this.groqStatus.verified,
      status: key.trim() ? this.groqStatus.status : "not_configured",
      lastCheckedAt: this.groqStatus.lastCheckedAt,
      error: this.groqStatus.error,
      providerCode: this.groqStatus.providerCode || null
    };
  }

  async requestGroq(messages, maxTokens = 120) {
    const key = readGroqKey();
    if (!key.trim()) {
      this.groqStatus = { ...this.groqStatus, configured: false, verified: false, status: "not_configured", error: "missing_key" };
      return { ok: false, error: "missing_key" };
    }
    if (!groqKeyFormatValid(key)) {
      this.groqStatus = { ...this.groqStatus, configured: true, verified: false, status: "invalid_format", error: "invalid_key_format" };
      return { ok: false, error: "invalid_key_format" };
    }

    const timeoutMs = Math.max(1000, Math.min(Number(process.env.GROQ_TIMEOUT_MS || 9000), 20000));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(GROQ_URL, {
        method: "POST",
        signal: controller.signal,
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({ model: this.model, temperature: 0.68, max_tokens: maxTokens, messages })
      });
      if (!response.ok) {
        let providerCode = null;
        try {
          const providerBody = await response.json();
          const candidate = providerBody?.error?.code;
          if (typeof candidate === "string" && /^[a-z0-9_.-]{1,60}$/i.test(candidate)) providerCode = candidate;
        } catch { /* El proveedor puede responder sin JSON. */ }
        const error = classifyGroqError(response.status);
        this.groqStatus = { configured: true, verified: false, status: error, lastCheckedAt: new Date().toISOString(), error, providerCode };
        if (response.status === 429 || response.status >= 500) this.groqBlockedUntil = Date.now() + 30000;
        console.warn("[groq] Solicitud rechazada", JSON.stringify({ statusCode: response.status, category: error, providerCode }));
        return { ok: false, error };
      }
      const body = await response.json();
      const content = sanitizeSpeech(body.choices?.[0]?.message?.content || "");
      if (!content && maxTokens > 1) {
        this.groqStatus = { configured: true, verified: false, status: "empty_response", lastCheckedAt: new Date().toISOString(), error: "empty_response" };
        return { ok: false, error: "empty_response" };
      }
      this.groqStatus = { configured: true, verified: true, status: "verified", lastCheckedAt: new Date().toISOString(), error: null };
      console.info("[groq] Solicitud completada", JSON.stringify({ model: this.model, maxTokens }));
      return { ok: true, content };
    } catch (error) {
      const category = classifyGroqError(0, error?.name === "AbortError" ? "timeout" : error?.message);
      this.groqStatus = { configured: true, verified: false, status: category, lastCheckedAt: new Date().toISOString(), error: category };
      this.groqBlockedUntil = Date.now() + 15000;
      console.warn("[groq] Fallo de conexión", JSON.stringify({ category, errorName: String(error?.name || "Error").slice(0, 50) }));
      return { ok: false, error: category };
    } finally {
      clearTimeout(timer);
    }
  }

  async checkGroq() {
    const result = await this.requestGroq([{ role: "user", content: "Responde únicamente: OK" }], 8);
    return { ...this.getGroqStatus(), verified: result.ok };
  }

  async askGroq(query, context, originalQuery = query) {
    if (Date.now() < this.groqBlockedUntil) return null;
    const result = await this.requestGroq([
      { role: "system", content: "Eres ARCHIVO 33. Comprendes español informal de chats y transmisiones en vivo, incluso con faltas de ortografía, abreviaciones, escritura fonética, letras omitidas o intercambiadas, palabras pegadas, ausencia de tildes y puntuación. Interpreta la intención del mensaje original usando el contexto; no confundas errores de escritura con nombres propios, lugares o términos técnicos. Si la intención es ambigua, pide una aclaración breve en vez de adivinar. Responde en español natural de Chile, como co-host analítico y directo. Usa 2 a 4 frases cortas, máximo 60 palabras. Distingue evidencia documentada, hipótesis y especulación. No inventes datos, fuentes ni certezas. Sin listas, markdown, emojis ni introducciones robóticas." },
      { role: "system", content: "Contexto local:\n" + context },
      { role: "user", content: "Mensaje original del público: " + String(originalQuery).slice(0, 1200) + "\nConsulta interpretada para búsqueda: " + query.slice(0, 1200) }
    ]);
    return result.ok ? result.content || null : null;
  }

  async answerWithMetadata({ text = "", type = "chat", username = "Anónimo", sessionId = "", allowWebResearch = true } = {}) {
    const understood = understandChatMessage(text);
    const query = understood.normalized;
    const originalQuery = understood.original;
    if (type !== "chat") return { response: "", provider: "local" };
    if (!query) return { response: "Escribe una consulta para abrir el expediente.", provider: "local" };
    const comparison = compararExpedientes(query);
    const found = comparison.length ? comparison : buscarExpedientes(query, 3);
    let context = found.length ? found.map(summarize).join("\n") : localAnswer(query);
    let webResults = [];
    if (allowWebResearch && needsWebResearch(query)) {
      try {
        webResults = await researchPublicSources(query);
        if (webResults.length) context += "\nFuentes web externas recuperadas; contrasta fechas y no extrapoles:\n" + webResults.slice(0, 8).map((x,i) => "["+(i+1)+"] "+x.title+". "+(x.extract||"Sin extracto.")+". Fuente: "+(x.source||"web")+". Fecha: "+(x.pubDate||"no informada")+". URL: "+x.url).join("\n");
      } catch (error) { console.warn("[web] Investigación no disponible", JSON.stringify({category:error?.name||"error"})); }
    }
    const generated = await this.askGroq(query, context, originalQuery);
    const noEvidence = !found.length && !webResults.length;
    const webFallback = !generated && webResults.length ? buildWebFallback(webResults) : null;
    const response = generated || webFallback || (noEvidence ? "No pude verificar esa consulta: la búsqueda web no entregó fuentes válidas y no hay un expediente local coincidente. No voy a inventar una respuesta." : sanitizeSpeech(localAnswer(query)));
    const provider = generated ? (webResults.length ? "groq+web" : "groq") : webFallback ? "web-fallback" : "local";
    if (!generated) {
      const reason = this.groqStatus.error || (Date.now() < this.groqBlockedUntil ? "temporarily_blocked" : "not_configured");
      console.warn("[ai] Respaldo activado", JSON.stringify({ reason, mode: webFallback ? "web" : "local" }));
    }
    this.remember({ type, username, sessionId: sessionId || username, text: originalQuery, interpretedText: query, response, provider, expedienteIds: found.map(x => x.id) });
    return { response, provider, webResults, searchStatus: getWebResearchStatus() };
  }

  async deadAirObservation() {
    const records = obtenerExpedientes();
    if (!records.length) return "Hay expedientes locales disponibles, pero no hay fichas cargadas para abrir una observación.";
    const item = records[this.deadAirCursor % records.length];
    this.deadAirCursor = (this.deadAirCursor + 1) % records.length;
    const context = summarize(item);
    const query = "Haz una intervención espontánea para un LIVE: una observación concreta, una distinción entre evidencia e hipótesis y una pregunta breve para el público. Máximo tres frases. No inventes datos.";
    const generated = await this.askGroq(query, context);
    const fallback = sanitizeSpeech(item.titulo + ". " + (item.evidencia || "La ficha no aporta evidencia detallada.") + " ¿Qué dato adicional permitiría contrastar esta explicación?");
    const response = generated || fallback;
    this.remember({ type: "dead_air", username: "ARCHIVO 33", sessionId: "archivo33-editorial", text: item.titulo, response, provider: generated ? "groq" : "local", expedienteIds: [item.id] });
    return response;
  }

  async answer(args = {}) {
    const result = await this.answerWithMetadata(args);
    return result.response;
  }
}
