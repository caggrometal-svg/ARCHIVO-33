const WIKI_ENDPOINTS = [
  "https://es.wikipedia.org/w/api.php",
  "https://en.wikipedia.org/w/api.php"
];
const SEARCH_ENDPOINT = "https://html.duckduckgo.com/html/";
const CONVERSATIONAL = /^(hola|buenas|buenos días|buenas tardes|buenas noches|gracias|ok|vale|sí|no|jaja+|jeje+|cómo estás|qué tal)(?:[,.!?\\s].*)?$/i;

export function needsWebResearch(question = "") {
  const query = String(question).trim();
  return query.length >= 5 && !CONVERSATIONAL.test(query);
}

function decodeHtml(value = "") {
  return String(value)
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n) || 32))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16) || 32));
}

function cleanText(value = "") {
  return decodeHtml(String(value).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).trim();
}

async function searchDuckDuckGo(query, signal) {
  const url = new URL(SEARCH_ENDPOINT);
  url.searchParams.set("q", query.slice(0, 180));
  const response = await fetch(url, {
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; ARCHIVO33/1.0; +https://archivo-33.vercel.app)",
      "accept": "text/html"
    },
    signal
  });
  if (!response.ok) throw new Error("DuckDuckGo HTTP " + response.status);
  const html = await response.text();
  const blocks = html.match(/<div class="result[^"]*"[^>]*>[\s\S]*?(?=<div class="result[^"]*"|<\/body>)/gi) || [];
  const results = [];
  for (const block of blocks) {
    const anchor = block.match(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!anchor) continue;
    let href = decodeHtml(anchor[1]);
    try {
      const parsed = new URL(href, SEARCH_ENDPOINT);
      if (parsed.hostname.endsWith("duckduckgo.com") && parsed.pathname === "/l/") {
        href = parsed.searchParams.get("uddg") || href;
      }
      const target = new URL(href);
      if (!["http:", "https:"].includes(target.protocol)) continue;
      const snippetMatch = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/[^>]+>/i);
      results.push({
        title: cleanText(anchor[2]).slice(0, 180),
        extract: cleanText(snippetMatch?.[1] || "").slice(0, 500),
        url: target.href,
        source: "DuckDuckGo"
      });
    } catch {}
    if (results.length >= 5) break;
  }
  return results;
}

async function searchWikipedia(endpoint, query, signal) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    action: "query", generator: "search", gsrsearch: query.slice(0, 180),
    gsrlimit: "3", prop: "extracts", exintro: "1", explaintext: "1",
    exsentences: "2", format: "json", origin: "*"
  }).toString();
  const response = await fetch(url, {
    headers: { "user-agent": "ARCHIVO33/1.1 (public research helper)" },
    signal
  });
  if (!response.ok) throw new Error("Wikipedia HTTP " + response.status);
  const payload = await response.json();
  return Object.values(payload?.query?.pages || {})
    .filter(page => page?.title && page?.extract)
    .slice(0, 3)
    .map(page => ({
      title: page.title,
      extract: String(page.extract).slice(0, 420),
      url: "https://" + (endpoint.includes("es.wikipedia.org") ? "es" : "en") +
        ".wikipedia.org/wiki/" + encodeURIComponent(page.title.replace(/ /g, "_")),
      source: "Wikipedia"
    }));
}

export async function researchPublicSources(question, timeoutMs = 7500) {
  if (!needsWebResearch(question)) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const tasks = [
      searchDuckDuckGo(question, controller.signal),
      searchWikipedia(WIKI_ENDPOINTS[0], question, controller.signal),
      searchWikipedia(WIKI_ENDPOINTS[1], question, controller.signal)
    ];
    const settled = await Promise.allSettled(tasks);
    const merged = settled.flatMap(item => item.status === "fulfilled" ? item.value : []);
    const seen = new Set();
    return merged.filter(item => {
      if (!item.url || seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    }).slice(0, 7);
  } finally {
    clearTimeout(timer);
  }
}
