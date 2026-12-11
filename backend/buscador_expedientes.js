import base from "./expedientes_base.json" with { type: "json" };

const normalizar = value => String(value ?? "")
  .normalize("NFD").replace(/[\\u0300-\\u036f]/g, "")
  .toLowerCase().replace(/[^\\p{L}\\p{N}]+/gu, " ").trim();

const stop = new Set(["que","como","cual","cuando","donde","para","sobre","entre","esta","este","esto","una","uno","los","las","del","con","por","hay","fue","son","the","and","vs","contra","comparar","comparacion","comparación","diferencia","relacion","relación"]);
const tokens = value => normalizar(value).split(/\\s+/).filter(t => t.length > 2 && !stop.has(t));

export function buscarExpedientes(query, limit = 5) {
  const q = normalizar(query);
  if (!q) return [];
  const terms = tokens(q);
  return base.expedientes.map(item => {
    const fields = [item.titulo,item.categoria,item.ubicacion,item.evidencia,item.hipotesis,item.especulacion,...item.palabras_clave].map(normalizar);
    let score = 0;
    if (normalizar(item.titulo) && q.includes(normalizar(item.titulo))) score += 12;
    for (const term of terms) {
      if (normalizar(item.titulo).split(" ").includes(term)) score += 5;
      if (item.palabras_clave.some(k => normalizar(k).includes(term))) score += 4;
      if (fields.some(f => f.includes(term))) score += 1;
    }
    return { ...item, score };
  }).filter(x => x.score > 0).sort((a,b) => b.score-a.score).slice(0,Math.max(1,Math.min(10,limit)));
}

export function compararExpedientes(query, limit = 4) {
  const parts = String(query).split(/\\s+(?:vs\\.?|versus|contra|comparar|comparacion|comparación|diferencia entre|relacion entre|relación entre)\\s+/i);
  if (parts.length < 2) return [];
  const left = buscarExpedientes(parts[0], 2);
  const right = buscarExpedientes(parts.slice(1).join(" "), 2);
  const selected = [...left.slice(0,1), ...right.slice(0,1)];
  return selected.slice(0,limit);
}

export function obtenerBaseExpedientes() {
  return { version: base.version, total: base.expedientes.length };
}

export async function fetchExternalContext(_query, { enabled = false, timeoutMs = 1800, provider } = {}) {
  if (!enabled || typeof provider !== "function") return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(100, Math.min(timeoutMs, 5000)));
  try { return await provider(_query, { signal: controller.signal }); }
  catch { return null; }
  finally { clearTimeout(timer); }
}
