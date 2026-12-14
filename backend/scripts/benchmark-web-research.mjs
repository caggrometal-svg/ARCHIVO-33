import { researchPublicSources, getWebResearchStatus } from "../webResearch.js";

const query = String(process.env.WEB_BENCH_QUERY || process.argv.slice(2).join(" ") || "actualidad científica y noticias recientes Chile").trim();
if (query.length < 5 || query.length > 300) {
  console.error("WEB_BENCH_QUERY must contain 5-300 characters.");
  process.exit(2);
}
const startedAt = Date.now();
let results = [];
try {
  results = await researchPublicSources(query, 12000);
} catch (error) {
  console.error(JSON.stringify({ status: "benchmark_error", category: error?.name || "Error" }));
  process.exit(1);
}
const providers = getWebResearchStatus();
const summary = Object.entries(providers).map(([provider, value]) => ({
  provider,
  status: value.status,
  latencyMs: value.latencyMs,
  resultCount: value.resultCount,
  lastError: value.lastError || null
}));
console.log(JSON.stringify({
  query,
  totalLatencyMs: Date.now() - startedAt,
  validResultCount: results.length,
  providers: summary
}, null, 2));
if (!summary.some(provider => provider.status === "ok" && provider.resultCount > 0)) {
  console.error("No public search provider returned a usable result.");
  process.exitCode = 1;
}
