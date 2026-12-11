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
  "Groq no respondió. La versión oficial también debe investigarse: contrasta archivos, fechas y testimonios antes de sacar conclusiones."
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
    if (type === "follow" || type === "gift") return sanitizeSpeech(this.randomCase());
    if (!this.client) return sanitizeSpeech(this.fallback());

    try {
      const completion = await this.client.chat.completions.create({
        model: this.model,
        temperature: 0.75,
        max_tokens: 100,
        messages: [
          {
            role: "system",
            content: "Eres ARCHIVO 33, una voz de investigación crítica sobre misterios, poder y anomalías. Responde en español, en dos frases breves y máximo 220 caracteres. Tono enigmático y analítico. Separa hechos de hipótesis. No presentes rumores como hechos ni inventes fuentes. Sin emojis ni símbolos decorativos."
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
        console.warn("[groq] Cuota o límite alcanzado; usando respuesta local.");
      } else {
        console.warn("[groq] Error de generación; usando respuesta local:", message);
      }
      return sanitizeSpeech(this.fallback());
    }
  }
}
