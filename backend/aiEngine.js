import Groq from "groq-sdk";
import { needsWebResearch, researchPublicSources } from "./webResearch.js";

const CASES = [
  "Expediente 001. Tunguska dejó evidencia de una explosión aérea en 1908. La explicación más respaldada es un objeto cósmico que estalló en la atmósfera.",
  "Expediente 002. La señal Wow fue una detección de radio inusual en 1977. Su origen nunca se confirmó como extraterrestre.",
  "Expediente 003. El manuscrito Voynich conserva una escritura sin descifrar. Su autoría y propósito siguen abiertos a investigación.",
  "Expediente 004. Las luces de Hessdalen han sido observadas y medidas. No existe una explicación única aceptada para todos los casos.",
  "Expediente 005. El paso Dyatlov generó numerosas teorías. Las investigaciones recientes consideran plausibles factores naturales combinados.",
  "Expediente 006. La señal BLC1 pareció prometedora, pero el análisis científico apuntó a interferencia terrestre.",
  "Expediente 007. Gobekli Tepe modificó ideas sobre sociedades prehistóricas. Su función se estudia con evidencia arqueológica.",
  "Expediente 008. Los sonidos de baja frecuencia pueden causar sensaciones extrañas. Identificar su fuente requiere mediciones.",
  "Expediente 009. Los mapas antiguos deben analizarse en su contexto histórico. Una semejanza visual no demuestra tecnología perdida.",
  "Expediente 010. UAP significa fenómeno anómalo no identificado. La etiqueta describe una falta de identificación, no un origen.",
  "Expediente 011. Las luces de Hessdalen cuentan con registros instrumentales. Los datos medidos valen más que una interpretación viral.",
  "Expediente 012. Las líneas de Nazca son geoglifos reales. Su función se investiga desde la arqueología y la historia cultural.",
  "Expediente 013. Los estallidos rápidos de radio llegan desde galaxias lejanas. Algunos se asocian a magnetares, pero no todos están resueltos.",
  "Expediente 014. La Antártida alberga lagos bajo el hielo. Los hallazgos científicos son extraordinarios sin añadir rumores.",
  "Expediente 015. Los archivos desclasificados documentan operaciones reales. Cada documento exige fecha, contexto y autenticación."
];
const FALLBACKS = [
  "Expediente abierto: contrasta documentos originales, fechas y testimonios. Una hipótesis no equivale a una prueba.",
  "El análisis automático no está disponible. Conserva la pregunta y exige registros verificables antes de aceptar una respuesta.",
  "No fue posible completar la consulta. Separa los hechos confirmados de las interpretaciones y los rumores.",
  "La respuesta requiere más evidencia. Busca fuentes primarias y compara versiones independientes."
];

export function sanitizeSpeech(value = "") {
  return String(value).normalize("NFKC")
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2000}-\u{2BFF}]/gu, "")
    .replace(/https?:\/\/\S+/gi, "enlace")
    .replace(/[<>{}\[\]_*~`|\\]/g, "")
    .replace(/[^\p{L}\p{N}\p{P}\p{Zs}¿¡]/gu, "")
    .replace(/\s+/g, " ").trim().slice(0, 220);
}

function santiagoClock() {
  const now = new Date();
  const date = new Intl.DateTimeFormat("es-CL", {
    timeZone: "America/Santiago", dateStyle: "full"
  }).format(now);
  const time = new Intl.DateTimeFormat("es-CL", {
    timeZone: "America/Santiago", timeStyle: "medium", hour12: false
  }).format(now);
  return date + ", " + time + " (America/Santiago).";
}

export class AIEngine {
  constructor({ historyLimit = 12, webResearch = researchPublicSources } = {}) {
    this.client = process.env.GROQ_API_KEY ? new Groq({
      apiKey: process.env.GROQ_API_KEY, timeout: 12000, maxRetries: 0
    }) : null;
    this.model = "llama-3.3-70b-versatile";
    this.historyLimit = historyLimit;
    this.history = [];
    this.lastCaseIndex = -1;
    this.lastFallbackIndex = -1;
    this.groqBlockedUntil = 0;
    this.webResearch = webResearch;
  }
  remember(entry) {
    this.history.push({ ...entry, at: Date.now() });
    if (this.history.length > this.historyLimit) this.history.shift();
  }
  recentContext() {
    return this.history.slice(-5).map(item =>
      item.type + " | mensaje: " + String(item.text || "").slice(0, 90) +
      " | respuesta: " + String(item.response || "").slice(0, 110)
    ).join("\n");
  }
  nextIndex(length, previous) {
    if (length < 2) return 0;
    let index = Math.floor(Math.random() * length);
    while (index === previous) index = (index + 1) % length;
    return index;
  }
  expediente({ type, username, text }) {
    const index = this.nextIndex(CASES.length, this.lastCaseIndex);
    this.lastCaseIndex = index;
    const response = sanitizeSpeech(CASES[index]);
    this.remember({ type, username, text, response, expediente: index + 1 });
    return response;
  }
  fallback({ type, username, text }) {
    const index = this.nextIndex(FALLBACKS.length, this.lastFallbackIndex);
    this.lastFallbackIndex = index;
    const response = sanitizeSpeech(FALLBACKS[index]);
    this.remember({ type, username, text, response });
    return response;
  }
  async answer({ text = "", type = "chat", username = "Anónimo" } = {}) {
    const cleanText = String(text).trim();
    if (type === "follow" || type === "gift") {
      return this.expediente({ type, username, text: cleanText });
    }
    if (!cleanText || !this.client || Date.now() < this.groqBlockedUntil) {
      return this.fallback({ type, username, text: cleanText });
    }
    const context = this.recentContext();
    let research = [];
    if (needsWebResearch(cleanText)) {
      try { research = await this.webResearch(cleanText, 2500); }
      catch { research = []; }
    }
    const sourceContext = research.length
      ? "Resultados públicos consultados (Wikipedia; orientativos, verifica la fuente original):\n" +
        research.map(item => item.title + ": " + item.extract).join("\n").slice(0, 1500)
      : "No se obtuvieron resultados externos verificables en el tiempo disponible. No afirmes que hubo búsqueda exitosa.";
    try {
      const completion = await this.client.chat.completions.create({
        model: this.model, temperature: 0.65, max_tokens: 110,
        messages: [
          { role: "system", content:
            "Eres ARCHIVO 33, una voz de investigación crítica. Responde en español chileno natural, máximo dos frases breves y 220 caracteres. " +
            "Distingue hechos, hipótesis y especulación. No inventes fuentes, fechas ni cifras. Si el contexto web no contiene respuesta, dilo con claridad. " +
            "No uses emojis, markdown ni URLs. Hora de referencia: " + santiagoClock() },
          ...(context ? [{ role: "assistant", content: "Contexto reciente; evita repetirlo:\n" + context }] : []),
          { role: "assistant", content: sourceContext },
          { role: "user", content: cleanText.slice(0, 1200) }
        ]
      });
      const answer = sanitizeSpeech(completion.choices?.[0]?.message?.content || "");
      const previous = this.history.at(-1)?.response;
      if (!answer || answer === previous) return this.fallback({ type, username, text: cleanText });
      this.remember({ type, username, text: cleanText, response: answer });
      return answer;
    } catch (error) {
      const status = error?.status || error?.statusCode;
      const message = error?.message || "error desconocido";
      this.groqBlockedUntil = Date.now() + (status === 429 || /rate.?limit|quota|billing|insufficient_quota/i.test(message) ? 60000 : 15000);
      console.warn("[groq] Respaldo local activado:", String(message).slice(0, 160));
      return this.fallback({ type, username, text: cleanText });
    }
  }
}
