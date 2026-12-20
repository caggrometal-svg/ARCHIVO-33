const WIKI_ENDPOINTS = [
  "https://es.wikipedia.org/w/api.php",
  "https://en.wikipedia.org/w/api.php"
];
const SEARCH_ENDPOINT = "https://html.duckduckgo.com/html/";
const CURRENT_INTENT = /\b(hoy|actual|actualidad|últim[oa]s?|noticia|noticias|ahora|reciente|fecha|cuándo|cuanto|cuánt[oa]s?|cifra|precio|cotización|presidente|elección|resultado|verifica|confirm[ao]|202[5-9]|20[3-9][0-9])\b/i;
const RSS_ENDPOINTS = [
  { name: "Bing", url: "https://www.bing.com/search", params: query => ({ q: query, format: "rss" }) },
  { name: "Google News", url: "https://news.google.com/rss/search", params: query => ({ q: query, hl: "es-419", gl: "CL", ceid: "CL:es-419" }) }
];
const CONVERSATIONAL = /^(hola|buenas|buenos días|buenas tardes|buenas noches|gracias|ok|vale|sí|no|jaja+|jeje+|cómo estás|qué tal)(?:[,.!?\\s].*)?$/i;

export function needsWebResearch(question = "") {
  const query = String(question).trim();
  return query.length >= 5 && !CONVERSATIONAL.test(query);
}

export function getResearchProviderStatus(env = process.env) {
  return {
    duckduckgo: true, mojeek: true, bingRss: true, googleNewsRss: true,
    wikipedia: true, wikidata: true, gdelt: true,
    brave: Boolean(env.BRAVE_SEARCH_API_KEY), tavily: Boolean(env.TAVILY_API_KEY)
  };
}

function decodeHtml(value = "") {
  return String(value)
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(0x10ffff, Number(n) || 32)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(Math.min(0x10ffff, parseInt(n, 16) || 32)));
}

function cleanText(value = "") {
  // Decode first, then strip tags; doing this in reverse leaves encoded <a>/<font> markup visible.
  return decodeHtml(value)
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function xmlValue(item, tag) {
  const match = item.match(new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">", "i"));
  if (!match) return "";
  return match[1].replace(/^<!\[CDATA\[|\]\]>$/g, "").trim();
}

async function searchRss(provider, query, signal) {
  const url = new URL(provider.url);
  for (const [key, value] of Object.entries(provider.params(query.slice(0, 180)))) {
    url.searchParams.set(key, value);
  }
  const response = await fetch(url, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; ARCHIVO33/1.0)", accept: "application/rss+xml, application/xml, text/xml" },
    signal
  });
  if (!response.ok) throw new Error(provider.name + " HTTP " + response.status);
  const xml = await response.text();
  const items = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];
  return items.slice(0, 5).flatMap(item => {
    const title = cleanText(xmlValue(item, "title"));
    const link = decodeHtml(xmlValue(item, "link"));
    const description = cleanText(xmlValue(item, "description")).slice(0, 500);
    const publisher = cleanText(xmlValue(item, "source"));
    try {
      const target = new URL(link);
      if (!title || !["http:", "https:"].includes(target.protocol)) return [];
      return [{
        title: title.slice(0, 180),
        extract: description,
        url: target.href,
        source: publisher ? provider.name + " · " + publisher.slice(0, 70) : provider.name
      }];
    } catch {
      return [];
    }
  });
}

async function searchDuckDuckGoLite(query, signal) {
  const response = await fetch("https://lite.duckduckgo.com/lite/", {
    method: "POST",
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; ARCHIVO33/1.0; +https://archivo-33-frontend.onrender.com)",
      "accept": "text/html,application/xhtml+xml",
      "content-type": "application/x-www-form-urlencoded",
      "referer": "https://lite.duckduckgo.com/"
    },
    body: new URLSearchParams({ q: query.slice(0, 180) }).toString(),
    signal
  });
  if (!response.ok) throw new Error("DuckDuckGo Lite HTTP " + response.status);
  const html = await response.text();
  const anchors = html.match(/<a\b[^>]*class=["'][^"']*\bresult-link\b[^"']*["'][^>]*>[\s\S]*?<\/a>/gi) || [];
  const snippets = html.match(/<td\b[^>]*class=["'][^"']*\bresult-snippet\b[^"']*["'][^>]*>[\s\S]*?<\/td>/gi) || [];
  const results = [];
  for (let index = 0; index < anchors.length && results.length < 5; index++) {
    const anchor = anchors[index];
    const attributes = anchor.match(/^<a\b([^>]*)>/i)?.[1] || "";
    const hrefMatch = attributes.match(/\bhref=["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const title = cleanText(anchor.replace(/^<a\b[^>]*>/i, "").replace(/<\/a>$/i, ""));
    if (!title) continue;
    try {
      let target = new URL(decodeHtml(hrefMatch[1]), "https://lite.duckduckgo.com/lite/");
      if ((target.hostname === "duckduckgo.com" || target.hostname.endsWith(".duckduckgo.com")) && target.pathname === "/l/") {
        const destination = target.searchParams.get("uddg");
        if (!destination) continue;
        target = new URL(destination);
      }
      if (!["http:", "https:"].includes(target.protocol)) continue;
      if (target.hostname === "duckduckgo.com" || target.hostname.endsWith(".duckduckgo.com")) continue;
      results.push({
        title: title.slice(0, 180),
        extract: cleanText(snippets[index] || "").slice(0, 500),
        url: target.href,
        source: "DuckDuckGo"
      });
    } catch {}
  }
  return results;
}

async function searchDuckDuckGo(query, signal) {
  const url = new URL(SEARCH_ENDPOINT);
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; ARCHIVO33/1.0; +https://archivo-33-frontend.onrender.com)",
      "accept": "text/html,application/xhtml+xml",
      "content-type": "application/x-www-form-urlencoded",
      "referer": "https://html.duckduckgo.com/"
    },
    body: new URLSearchParams({ q: query.slice(0, 180) }).toString(),
    signal
  });
  if (!response.ok) {
    if (response.status === 403 || response.status === 202) {
      const liteResults = await searchDuckDuckGoLite(query, signal);
      if (liteResults.length) return liteResults;
      throw new Error("DuckDuckGo HTML HTTP " + response.status + "; Lite returned 0 results");
    }
    throw new Error("DuckDuckGo HTTP " + response.status);
  }
  const html = await response.text();
  const blocks = html.match(/<div class="result[^"]*"[^>]*>[\s\S]*?(?=<div class="result[^"]*"|<\/body>)/gi) || [];
  const results = [];
  for (const block of blocks) {
    const anchor = block.match(/<a\b([^>]*)>([\s\S]*?)<\/a>/i);
    if (!anchor) continue;
    const attributes = anchor[1];
    if (!/\bclass=["'][^"']*\bresult__a\b[^"']*["']/i.test(attributes)) continue;
    const hrefMatch = attributes.match(/\bhref=["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    try {
      let target = new URL(decodeHtml(hrefMatch[1]), SEARCH_ENDPOINT);
      if ((target.hostname === "duckduckgo.com" || target.hostname.endsWith(".duckduckgo.com")) && target.pathname === "/l/") {
        const destination = target.searchParams.get("uddg");
        if (!destination) continue;
        target = new URL(destination);
      }
      if (!["http:", "https:"].includes(target.protocol)) continue;
      if (target.hostname === "duckduckgo.com" || target.hostname.endsWith(".duckduckgo.com")) continue;
      const snippetMatch = block.match(/<(div|a|td|span)\b[^>]*class=["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i);
      results.push({
        title: cleanText(anchor[2]).slice(0, 180),
        extract: cleanText(snippetMatch?.[2] || "").slice(0, 500),
        url: target.href,
        source: "DuckDuckGo"
      });
    } catch {}
    if (results.length >= 5) break;
  }
  if (!results.length && /captcha|anomaly|unusual traffic/i.test(html)) {
    throw new Error("DuckDuckGo anti-bot challenge");
  }
  return results;
}

async function searchMojeek(query, signal) {
  const url = new URL("https://www.mojeek.com/search");
  url.searchParams.set("q", query.slice(0, 180));
  const response = await fetch(url, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; ARCHIVO33/1.0)", accept: "text/html,application/xhtml+xml" },
    signal
  });
  if (!response.ok) throw new Error("Mojeek HTTP " + response.status);
  const html = await response.text();
  const anchors = html.match(/<a\b[^>]*href=["'][^"']+["'][^>]*>[\s\S]*?<\/a>/gi) || [];
  const results = [];
  for (const anchor of anchors) {
    const attributes = anchor.match(/^<a\b([^>]*)>/i)?.[1] || "";
    const href = attributes.match(/\bhref=["']([^"']+)["']/i)?.[1];
    const classes = attributes.match(/\bclass=["']([^"']+)["']/i)?.[1] || "";
    if (!href || !/(result|title|ob)/i.test(classes)) continue;
    try {
      const target = new URL(decodeHtml(href), "https://www.mojeek.com/");
      if (!["http:", "https:"].includes(target.protocol) || /(^|\.)mojeek\.com$/i.test(target.hostname)) continue;
      const title = cleanText(anchor.replace(/^<a\b[^>]*>/i, "").replace(/<\/a>$/i, ""));
      if (!title) continue;
      results.push({ title: title.slice(0, 180), extract: "", url: target.href, source: "Mojeek" });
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


async function searchWikidata(query, signal) {
  const url = new URL("https://www.wikidata.org/w/api.php");
  url.search = new URLSearchParams({
    action: "wbsearchentities", search: query.slice(0, 160), language: "es",
    uselang: "es", type: "item", limit: "5", format: "json", origin: "*"
  }).toString();
  const response = await fetch(url, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; ARCHIVO33/1.0; +https://archivo-33-frontend.onrender.com)" },
    signal
  });
  if (!response.ok) throw new Error("Wikidata HTTP " + response.status);
  const payload = await response.json();
  return (payload?.search || []).slice(0, 5).filter(item => item?.id && item?.label).map(item => ({
    title: cleanText(item.label).slice(0, 180),
    extract: cleanText(item.description || "Entidad registrada en Wikidata.").slice(0, 500),
    url: "https://www.wikidata.org/wiki/" + encodeURIComponent(item.id),
    source: "Wikidata"
  }));
}

async function searchGdelt(query, signal) {
  const url = new URL("https://api.gdeltproject.org/api/v2/doc/doc");
  url.search = new URLSearchParams({
    query: query.slice(0, 160), mode: "ArtList", format: "json",
    maxrecords: "5", sort: "HybridRel"
  }).toString();
  const response = await fetch(url, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; ARCHIVO33/1.0; +https://archivo-33-frontend.onrender.com)" },
    signal
  });
  if (!response.ok) throw new Error("GDELT HTTP " + response.status);
  const payload = await response.json();
  return (payload?.articles || []).slice(0, 5).filter(item => item?.url && item?.title).map(item => ({
    title: cleanText(item.title).slice(0, 180),
    extract: cleanText([item.seendate ? "Publicado/observado: " + item.seendate : "", item.domain || ""].filter(Boolean).join(" · ")).slice(0, 180),
    url: item.url,
    source: "GDELT"
  }));
}

async function searchBrave(query, signal) {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  if (!key) return [];
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.search = new URLSearchParams({ q: query.slice(0, 180), count: "5" }).toString();
  const response = await fetch(url, {
    headers: { "X-Subscription-Token": key, Accept: "application/json" },
    signal
  });
  if (!response.ok) throw new Error("Brave HTTP " + response.status);
  const payload = await response.json();
  return (payload?.web?.results || []).slice(0, 5).filter(item => item?.url && item?.title).map(item => ({
    title: cleanText(item.title).slice(0, 180),
    extract: cleanText(item.description).slice(0, 700),
    url: item.url,
    source: "Brave"
  }));
}

async function searchTavily(query, signal) {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return [];
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST", signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      api_key: key, query: query.slice(0, 180), search_depth: "basic",
      max_results: 5, include_answer: false, include_raw_content: false
    })
  });
  if (!response.ok) throw new Error("Tavily HTTP " + response.status);
  const payload = await response.json();
  return (payload?.results || []).slice(0, 5).filter(item => item?.url && item?.title).map(item => ({
    title: cleanText(item.title).slice(0, 180),
    extract: cleanText(item.content).slice(0, 700),
    url: item.url,
    source: "Tavily"
  }));
}


const PAGE_FETCH_TIMEOUT_MS = Number(process.env.PAGE_FETCH_TIMEOUT_MS || 6000);
const PAGE_MAX_BYTES = 512 * 1024;
const PAGE_MAX_CHARS = 4000;
const PAGE_FETCH_TOP_N = Number(process.env.PAGE_FETCH_TOP_N || 3);

function extractPageText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>|<iframe[\s\S]*?<\/iframe>/gi, " ")
    .replace(/<(nav|footer|header|aside|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PAGE_MAX_CHARS);
}

async function fetchPageText(url, signal) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), PAGE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; ARCHIVO33/1.0; +https://archivo-33-frontend.onrender.com)",
        accept: "text/html,application/xhtml+xml"
      },
      signal: controller.signal,
      redirect: "follow"
    });
    if (!response.ok) return null;
    const type = String(response.headers.get("content-type") || "");
    if (!/text\/html|application\/xhtml\+xml/i.test(type)) return null;
    const reader = response.body?.getReader();
    if (!reader) return null;
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > PAGE_MAX_BYTES) { try { await reader.cancel(); } catch {} break; }
      chunks.push(value);
    }
    const html = Buffer.concat(chunks).toString("utf8");
    return extractPageText(html) || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function enrichWithPageText(results) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const top = results.slice(0, PAGE_FETCH_TOP_N);
    const rest = results.slice(PAGE_FETCH_TOP_N);
    const enriched = await Promise.all(top.map(async item => {
      const pageText = await fetchPageText(item.url, controller.signal);
      return pageText ? { ...item, pageText } : item;
    }));
    return [...enriched, ...rest];
  } finally {
    clearTimeout(timer);
  }
}

export async function researchPublicSources(question, timeoutMs = 9000, onProviderResult = null, shouldSkipProvider = null) {
  if (!needsWebResearch(question)) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const providers = [
      { name: "DuckDuckGo", task: signal => searchDuckDuckGo(question, signal) },
      { name: "Mojeek", task: signal => searchMojeek(question, signal) },
      ...RSS_ENDPOINTS.map(provider => ({
        name: provider.name,
        task: signal => searchRss(provider, question, signal)
      })),
      { name: "Wikipedia ES", task: signal => searchWikipedia(WIKI_ENDPOINTS[0], question, signal) },
      { name: "Wikipedia EN", task: signal => searchWikipedia(WIKI_ENDPOINTS[1], question, signal) },
      { name: "Wikidata", task: signal => searchWikidata(question, signal) },
      ...(CURRENT_INTENT.test(question) ? [{ name: "GDELT", task: signal => searchGdelt(question, signal) }] : []),
      ...(process.env.BRAVE_SEARCH_API_KEY ? [{ name: "Brave", task: signal => searchBrave(question, signal) }] : []),
      ...(process.env.TAVILY_API_KEY ? [{ name: "Tavily", task: signal => searchTavily(question, signal) }] : [])
    ];
    const active = providers.filter(provider => {
      let skip = false;
      try { skip = Boolean(shouldSkipProvider?.(provider.name)); } catch {}
      if (skip) {
        try { onProviderResult?.({ provider: provider.name, outcome: "skipped", resultCount: 0 }); } catch {}
      }
      return !skip;
    });
    const settled = await Promise.allSettled(active.map(async provider => {
      const providerController = new AbortController();
      const abortWithParent = () => providerController.abort();
      controller.signal.addEventListener("abort", abortWithParent, { once: true });
      const providerTimeoutMs = Math.max(100, Math.min(Number(process.env.SEARCH_PROVIDER_TIMEOUT_MS || 5000), 10000));
      const providerTimer = setTimeout(() => providerController.abort(), providerTimeoutMs);
      try {
        return await provider.task(providerController.signal);
      } finally {
        clearTimeout(providerTimer);
        controller.signal.removeEventListener("abort", abortWithParent);
      }
    }));
    const merged = [];
    settled.forEach((result, index) => {
      const provider = active[index].name;
      if (result.status === "rejected") {
        const message = String(result.reason?.message || result.reason);
        console.warn("[web] " + provider + " failed: " + message.slice(0, 120));
        try {
          onProviderResult?.({ provider, outcome: "error", resultCount: 0,
            errorCode: message.match(/HTTP \d{3}/)?.[0] || (/abort|timeout/i.test(message) ? "TIMEOUT" : "PROVIDER_ERROR") });
        } catch {}
        return;
      }
      console.log("[web] " + provider + ": " + result.value.length + " result(s).");
      try { onProviderResult?.({ provider, outcome: "ok", resultCount: result.value.length }); } catch {}
      merged.push(...result.value);
    });
    const seen = new Set();
    const deduped = merged.filter(item => {
      if (!item.url || seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    }).map(item => ({
      ...item,
      provider: item.provider || String(item.source || "other").split(" · ")[0].toLowerCase().replace(/[^a-z0-9]+/g, "-")
    })).slice(0, 12);

    const enriched = process.env.ENABLE_PAGE_FETCH === "false"
      ? deduped
      : await enrichWithPageText(deduped);

    return enriched;
  } finally {
    clearTimeout(timer);
  }
}
