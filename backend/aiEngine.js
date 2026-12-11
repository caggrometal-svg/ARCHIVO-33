import Groq from "@groq/sdk";

const CASES = [
  "EXPEDIENTE 001: El incidente de Tunguska sigue planteando preguntas sobre la naturaleza de la explosión. La hipótesis científica principal es un objeto cósmico que estalló en la atmósfera.",
  "EXPEDIENTE 002: Las señales Wow! fueron una detección de radio inusual en 1977. Nunca se confirmó un origen extraterrestre.",
  "EXPEDIENTE 003: El manuscrito Voynich contiene una escritura aún no descifrada. Su origen y propósito siguen en debate.",
  "EXPEDIENTE 004: Las luces de Hessdalen son observaciones luminosas recurrentes. Existen mediciones, pero no una explicación única.",
  "EXPEDIENTE 005: El caso del paso Dyatlov generó numerosas teorías. Las investigaciones recientes favorecen una combinación de factores naturales.",
  "EXPEDIENTE 006: La señal BLC1 parecía prometedora, pero el análisis apuntó a interferencia terrestre.",
  "EXPEDIENTE 007: Las estructuras de Göbekli Tepe cambiaron ideas sobre las sociedades prehistóricas. Su interpretación continúa evolucionando.",
  "EXPEDIENTE 008: Los sonidos de baja frecuencia pueden generar sensaciones extrañas. Identificar su fuente requiere mediciones acústicas.",
  "EXPEDIENTE 009: Los mapas antiguos a veces muestran costas y tierras con gran precisión, pero sus interpretaciones populares suelen exagerarse.",
  "EXPEDIENTE 010: Los avistamientos UAP son reportes de fenómenos no identificados; esa etiqueta no demuestra un origen no humano.",
  "EXPEDIENTE 011: Las cámaras de Hessdalen registraron fenómenos luminosos. La evidencia instrumental es más útil que los relatos aislados.",
  "EXPEDIENTE 012: Las líneas de Nazca son geoglifos reales. Su función se estudia desde la arqueología y la historia cultural.",
  "EXPEDIENTE 013: Los pulsos rápidos de radio llegan desde galaxias lejanas. Algunos se asocian a magnetares, aunque no todos están resueltos.",
  "EXPEDIENTE 014: La Antártida alberga lagos subglaciales y ecosistemas extremos. Los hallazgos reales son extraordinarios sin necesidad de añadir rumores.",
  "EXPEDIENTE 015: Los archivos desclasificados documentan programas y operaciones reales; cada documento debe evaluarse por fecha, contexto y autenticidad."
];

export function sanitizeSpeech(value = "") {
  return String(value)
    .normalize("NFKC")
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/[<>{}\[\]_*~`|\\]/g, "")
    .replace(/https?:\/\/\S+/gi, "enlace")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

export class AIEngine {
  constructor() {
    this.client = process.env.GROQ_API_KEY ? new Groq({ apiKey: process.env.GROQ_API_KEY }) : null;
  }

  randomCase() {
    return CASES[Math.floor(Math.random() * CASES.length)];
  }

  async answer({ text = "", type = "chat" }) {
    if (type === "follow" || type === "gift") return sanitizeSpeech(this.randomCase());
    if (!this.client) return sanitizeSpeech("Expediente abierto. La conexión de inteligencia artificial no está configurada; revisemos primero los hechos verificables.");
    try {
      const completion = await this.client.chat.completions.create({
        model: "llama-3.3-70b-versatile",
        temperature: 0.65,
        max_tokens: 100,
        messages: [
          { role: "system", content: "Eres ARCHIVO 33, una voz de investigación sobre misterios y anomalías. Responde en español, en 2 o 3 frases breves y máximo 220 caracteres. Tono enigmático pero analítico. Separa hechos de hipótesis. No presentes rumores como hechos ni inventes fuentes." },
          { role: "user", content: String(text).slice(0, 1200) }
        ]
      });
      return sanitizeSpeech(completion.choices?.[0]?.message?.content || "Expediente sin conclusión. Faltan datos verificables.");
    } catch (error) {
      console.error("[groq]", error.message);
      return sanitizeSpeech("La síntesis no está disponible. El expediente queda abierto hasta verificar más datos.");
    }
  }
}
