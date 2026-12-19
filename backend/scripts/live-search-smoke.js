import { researchPublicSources } from "../webResearch.js";

const query = process.env.ARCHIVO33_SMOKE_QUERY || "investiga fuentes sobre el programa Artemis de NASA";
const results = await researchPublicSources(query, 15_000);
const providers = [...new Set(results.map(result => result.source.split(" · ")[0]))];
console.log(JSON.stringify({
  query,
  resultCount: results.length,
  providers,
  sample: results.slice(0, 5).map(({ title, source, url }) => ({ title, source, url }))
}, null, 2));
if (results.length === 0) {
  console.error("LIVE_SEARCH_FAILED: no public provider returned a result");
  process.exitCode = 1;
}
