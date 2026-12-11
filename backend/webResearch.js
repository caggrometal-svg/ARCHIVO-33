const WIKI_ENDPOINTS = [
  "https://es.wikipedia.org/w/api.php",
  "https://en.wikipedia.org/w/api.php"
];

const CURRENT_INTENT = /\b(hoy|actual|actualidad|últim[oa]s?|noticia|noticias|ahora|reciente|fecha|cuándo|cuanto|cuánt[oa]s?|cifra|precio|cotización|presidente|elección|resultado|verifica|confirm[ao]|202[5-9]|20[3-9][0-9])\b/i;

export function needsWebResearch(question = "") {
  return CURRENT_INTENT.test(String(question));
}

async function searchWikipedia(endpoint, query, signal) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: query.slice(0, 180),
    gsrlimit: "3",
    prop: "extracts",
    exintro: "1",
    explaintext: "1",
    exsentences: "2",
    format: "json",
    origin: "*"
  }).toString();
  const response = await fetch(url, {
    headers: { "user-agent": "ARCHIVO33/1.0 (public research helper)" },
    signal
  });
  if (!response.ok) throw new Error("Wikipedia HTTP " + response.status);
  const payload = await response.json();
  return Object.values(payload?.query?.pages || {})
    .filter(page => page?.title && page?.extract)
    .slice(0, 3)
    .map(page => ({ title: page.title, extract: String(page.extract).slice(0, 420), url: "https://" + (endpoint.includes("es.wikipedia.org") ? "es" : "en") + ".wikipedia.org/wiki/" + encodeURIComponent(page.title.replace(/ /g, "_")) }));
}

export async function researchPublicSources(question, timeoutMs = 2500) {
  if (!needsWebResearch(question)) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (const endpoint of WIKI_ENDPOINTS) {
      try {
        const results = await searchWikipedia(endpoint, question, controller.signal);
        if (results.length) return results;
      } catch (error) {
        if (controller.signal.aborted) break;
      }
    }
    return [];
  } finally {
    clearTimeout(timer);
  }
}
