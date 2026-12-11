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
  "La cuota de análisis está limitada. El expediente sigue abierto: una anomalía merece pruebas, no conclusiones apresuradas.",
  "La conexión de inteligencia no respondió. Contrasta el registro original antes de aceptar cualquier explicación.",
  "El análisis automático está temporalmente fuera de servicio. Se conserva la pregunta; la hipótesis todavía no es un hecho."
];

export function sanitizeSpeech(value = "") {
  return String(value)
    .normalize("NFKC")
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/https?:\/\/\S+/gi, "enlace")
    .replace(/[<>{}\[\]_*~`|\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

export class AIEngine {
  constructor() {
    this.client = process.env.GROQ_API_KEY
      ? new Groq({ apiKey: process.env.GROQ_API_KEY })
      : null;
    this.model = "llama-3.3-70b-versatile";
  }

  randomCase() {
    return CASES[Math.floor(Math.random() * CASES.length)];
  }

  fallback() {
    return FALLBACKS[Math.floor(Math.random() * FALLBACKS.length)];
  }

  async answer({ text = "", type = "chat" } = {}) {
    if (type === "follow" || type === "gift") {
      return sanitizeSpeech(this.randomCase());
    }
    if (!this.client) {
      return sanitizeSpeech("Expediente abierto. Groq no está configurado; revisemos primero los hechos verificables.");
    }

    try {
      const completion = await this.client.chat.completions.create({
        model: this.model,
        temperature: 0.65,
        max_tokens: 100,
        messages: [
          {
            role: "system",
            content: "Eres ARCHIVO 33, una voz de investigación sobre misterios y anomalías. Responde en español, en dos o tres frases breves y máximo 220 caracteres. Tono enigmático y analítico. Separa hechos de hipótesis. No presentes rumores como hechos ni inventes fuentes. Sin emojis."
          },
          { role: "user", content: String(text).slice(0, 1200) }
        ]
      });
      const answer = completion.choices?.[0]?.message?.content;
      return sanitizeSpeech(answer || this.fallback());
    } catch (error) {
      const status = error?.status || error?.statusCode;
      const message = error?.message || "error desconocido";
      if (status === 429 || /rate.?limit|quota|billing|insufficient_quota/i.test(message)) {
        console.warn("[groq] Límite de cuota o velocidad alcanzado; usando respuesta local.");
      } else {
        console.error("[groq] Falló la generación; usando respuesta local:", message);
      }
      return sanitizeSpeech(this.fallback());
    }
  }
}
