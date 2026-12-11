import Groq from "groq-sdk";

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
  "Expediente abierto: el poder controla el relato, pero no puede reemplazar las pruebas. Busca el documento original y cuestiona cada versión.",
  "La cuota de análisis fue limitada. Hay preguntas que incomodan al poder; exige registros verificables antes de aceptar una respuesta.",
  "Groq no respondió. La versión oficial también debe investigarse: contrasta archivos, fechas y testimonios antes de sacar conclusiones.",
  "No hay respuesta automática disponible. Conserva la pregunta, revisa los documentos y no confundas una hipótesis con una prueba."
];

export function sanitizeSpeech(value = "") {
  return String(value)
    .normalize("NFKC")
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2000}-\u{2BFF}]/gu, "")
    .replace(/https?:\/\/\S+/gi, "enlace")
    .replace(/[<>{}\[\]_*~`|\\]/g, "")
    .replace(/[^\p{L}\p{N}\p{P}\p{Zs}¿¡]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

export class AIEngine {
  constructor({ historyLimit = 12 } = {}) {
    this.client = process.env.GROQ_API_KEY ? new Groq({ apiKey: process.env.GROQ_API_KEY, timeout: 12000, maxRetries: 0 }) : null;
    this.model = "llama-3.3-70b-versatile";
    this.historyLimit = historyLimit;
    this.history = [];
    this.lastCaseIndex = -1;
    this.lastFallbackIndex = -1;\n    this.groqBlockedUntil = 0;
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
    try {
      const completion = await this.client.chat.completions.create({
        model: this.model,
        temperature: 0.75,
        max_tokens: 100,
        messages: [
          {
            role: "system",
            content: "Eres ARCHIVO 33, una voz de investigación crítica sobre misterios, poder y anomalías. Responde en español, en dos frases breves y máximo 220 caracteres. Tono enigmático y analítico. Separa hechos de hipótesis. No presentes rumores como hechos ni inventes fuentes. Sin emojis ni símbolos decorativos. No repitas literalmente las respuestas recientes."
          },
          ...(context ? [{ role: "assistant", content: "Contexto breve reciente de la sala; evita repetirlo:\n" + context }] : []),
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
      if (status === 429 || /rate.?limit|quota|billing|insufficient_quota/i.test(message)) {
        this.groqBlockedUntil = Date.now() + 60_000;
        console.warn("[groq] Cuota o límite alcanzado; se pausa Groq durante 60 segundos.");
      } else {
        this.groqBlockedUntil = Date.now() + 15000;
        console.warn("[groq] Error de generación; se pausa Groq durante 15 segundos:", String(message).slice(0, 180));
      }
      return this.fallback({ type, username, text: cleanText });
    }
  }
}
