const WIKIPEDIA_ENDPOINTS = [
  ["wikipedia-es", "https://es.wikipedia.org/w/api.php"],
  ["wikipedia-en", "https://en.wikipedia.org/w/api.php"]
];

const CURRENT_INTENT = /\b(hoy|actual|actualidad|últim[oa]s?|noticia|noticias|ahora|reciente|fecha|cuándo|cuanto|cuánt[oa]s?|cifra|precio|cotización|presidente|elección|resultado|verifica|confirm[ao]|202[5-9]|20[3-9][0-9])\b/i;
const SMALL_TALK = /^¿?(hola|buenas|buenos días|buenas tardes|buenas noches|cómo estás|como estas|qué tal|que tal|gracias|muchas gracias|jaja+|jeje+|xd+|ok|vale|sí|no|adiós|chao)[.!?\s¿]*$/i;

export function needsWebResearch(question = "") {
  const query = String(question).trim();
  return query.length >= 4 && !SMALL_TALK.test(query);
}

function clean(value, max = 700) {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

async function searchWikipedia(provider, endpoint, query, signal) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    action: "query", generator: "search", gsrsearch: query.slice(0, 180),
    gsrlimit: "4", prop: "extracts", exintro: "1", explaintext: "1",
    exsentences: "3", format: "json", origin: "*"
  }).toString();
  const response = await fetch(url, {
    headers: { "user-agent": "ARCHIVO33/1.1 (public research helper)" }, signal
  });
  if (!response.ok) throw new Error(provider + " HTTP " + response.status);
  const payload = await response.json();
  return Object.values(payload?.query?.pages || {}).filter(page => page?.title && page?.extract)
    .slice(0, 4).map(page => ({
      provider, title: clean(page.title, 180), extract: clean(page.extract, 700),
      url: "https://" + (provider === "wikipedia-es" ? "es" : "en") +
        ".wikipedia.org/wiki/" + encodeURIComponent(page.title.replace(/ /g, "_"))
    }));
}

async function searchWikidata(query, signal) {
  const url = new URL("https://www.wikidata.org/w/api.php");
  url.search = new URLSearchParams({
    action: "wbsearchentities", search: query.slice(0, 160), language: "es",
    uselang: "es", type: "item", limit: "5", format: "json", origin: "*"
  }).toString();
  const response = await fetch(url, {
    headers: { "user-agent": "ARCHIVO33/1.1 (public research helper)" }, signal
  });
  if (!response.ok) throw new Error("Wikidata HTTP " + response.status);
  const payload = await response.json();
  return (payload?.search || []).slice(0, 5).filter(item => item?.id && item?.label)
    .map(item => ({
      provider: "wikidata", title: clean(item.label, 180),
      extract: clean(item.description || "Entidad registrada en Wikidata.", 500),
      url: "https://www.wikidata.org/wiki/" + encodeURIComponent(item.id)
    }));
}

export function getResearchProviderStatus() {
  return {
    wikipedia: true,
    wikidata: true,
    gdelt: true,
    brave: Boolean(process.env.BRAVE_SEARCH_API_KEY),
    tavily: Boolean(process.env.TAVILY_API_KEY)
  };
}

async function searchGdelt(query, signal) {
  const url = new URL("https://api.gdeltproject.org/api/v2/doc/doc");
  url.search = new URLSearchParams({
    query: query.slice(0, 160), mode: "ArtList", format: "json",
    maxrecords: "5", sort: "HybridRel"
  }).toString();
  const response = await fetch(url, { headers: { "user-agent": "ARCHIVO33/1.1" }, signal });
  if (!response.ok) throw new Error("GDELT HTTP " + response.status);
  const payload = await response.json();
  return (payload?.articles || []).slice(0, 5).filter(item => item?.url && item?.title)
    .map(item => ({
      provider: "gdelt", title: clean(item.title, 180),
      extract: clean(item.seendate ? "Publicado/observado: " + item.seendate : "", 180),
      url: item.url, domain: clean(item.domain || "", 100)
    }));
}

async function searchBrave(query, signal) {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  if (!key) return [];
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.search = new URLSearchParams({ q: query.slice(0, 180), count: "5" }).toString();
  const response = await fetch(url, {
    headers: { "X-Subscription-Token": key, Accept: "application/json" }, signal
  });
  if (!response.ok) throw new Error("Brave HTTP " + response.status);
  const payload = await response.json();
  return (payload?.web?.results || []).slice(0, 5).filter(item => item?.url && item?.title)
    .map(item => ({
      provider: "brave", title: clean(item.title, 180),
      extract: clean(item.description, 700), url: item.url
    }));
}

async function searchTavily(query, signal) {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return [];
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST", signal, headers: { "content-type": "application/json" },
    body: JSON.stringify({
      api_key: key, query: query.slice(0, 180), search_depth: "basic",
      max_results: 5, include_answer: false, include_raw_content: false
    })
  });
  if (!response.ok) throw new Error("Tavily HTTP " + response.status);
  const payload = await response.json();
  return (payload?.results || []).slice(0, 5).filter(item => item?.url && item?.title)
    .map(item => ({
      provider: "tavily", title: clean(item.title, 180),
      extract: clean(item.content, 700), url: item.url
    }));
}

export async function researchPublicSources(question, timeoutMs = 4500) {
  const query = String(question).trim();
  if (!needsWebResearch(query)) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, Math.min(timeoutMs, 7000)));
  const tasks = [
    ...WIKIPEDIA_ENDPOINTS.map(([provider, endpoint]) =>
      searchWikipedia(provider, endpoint, query, controller.signal)),
    searchWikidata(query, controller.signal),
    searchBrave(query, controller.signal),
    searchTavily(query, controller.signal)
  ];
  if (CURRENT_INTENT.test(query)) tasks.push(searchGdelt(query, controller.signal));
  try {
    const settled = await Promise.allSettled(tasks);
    const unique = new Map();
    for (const item of settled) {
      if (item.status !== "fulfilled") continue;
      for (const result of item.value) {
        if (!unique.has(result.url)) unique.set(result.url, result);
      }
    }
    return [...unique.values()].slice(0, 8);
  } finally {
    clearTimeout(timer);
  }
}
