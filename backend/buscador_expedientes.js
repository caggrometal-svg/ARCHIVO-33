import { readFileSync } from "node:fs";
const base = JSON.parse(readFileSync(new URL("./expedientes_base.json", import.meta.url), "utf8"));
const normalizar = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const stop = new Set(["que","como","cual","cuando","donde","para","sobre","entre","esta","este","esto","una","uno","los","las","del","con","por","hay","fue","son","the","and","vs","contra","comparar","comparacion","diferencia","relacion"]);
const tokens = value => normalizar(value).split(/\s+/).filter(t => t.length > 2 && !stop.has(t));
export function buscarExpedientes(query, limit = 5) {
  const q = normalizar(query); if (!q) return [];
  const terms = tokens(q);
  return base.expedientes.map(item => {
    const title = normalizar(item.titulo);
    const fields = [item.titulo,item.categoria,item.ubicacion,item.evidencia,item.hipotesis,item.especulacion,...item.palabras_clave].map(normalizar);
    let score = title && q.includes(title) ? 12 : 0;
    for (const term of terms) {
      if (title.split(" ").includes(term)) score += 5;
      if (item.palabras_clave.some(k => normalizar(k).includes(term))) score += 4;
      if (fields.some(f => f.includes(term))) score += 1;
    }
    return { ...item, score };
  }).filter(x => x.score > 0).sort((a,b) => b.score-a.score).slice(0,Math.max(1,Math.min(10,limit)));
}
export function compararExpedientes(query, limit = 4) {
  const value = String(query ?? "").trim();
  const patterns = [
    /^diferencias?\\s+entre\\s+(.+?)\\s+y\\s+(.+)$/i,
    /^relaci[oó]n\\s+entre\\s+(.+?)\\s+y\\s+(.+)$/i,
    /^compar(?:a|ar)\\s+(.+?)\\s+(?:con|y)\\s+(.+)$/i,
    /^(.+?)\\s+(?:vs\\.?|versus|contra)\\s+(.+)$/i
  ];
  let match = null;
  for (const pattern of patterns) {
    match = value.match(pattern);
    if (match) break;
  }
  if (!match) return [];
  const left = buscarExpedientes(match[1], 1);
  const right = buscarExpedientes(match[2], 1);
  if (!left.length || !right.length || left[0].id === right[0].id) return [];
  return [...left, ...right].slice(0, Math.max(2, Math.min(4, limit)));
}
export function obtenerBaseExpedientes() { return { version: base.version, total: base.expedientes.length }; }
export async function fetchExternalContext(query, { enabled = false, timeoutMs = 1800, provider } = {}) {
  if (!enabled || typeof provider !== "function") return null;
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), Math.max(100, Math.min(timeoutMs,5000)));
  try { return await provider(query,{signal:controller.signal}); } catch { return null; } finally { clearTimeout(timer); }
}
