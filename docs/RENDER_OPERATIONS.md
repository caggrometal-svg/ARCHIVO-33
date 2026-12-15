# ARCHIVO 33 — Render operations

**Updated:** 2026-12-15  
**Policy:** free-tier only; no paid upgrades, paid add-ons, or keep-alive traffic.

## Production

| Role | Service | URL | Source |
|---|---|---|---|
| Static UI | `archivo-33-frontend` | https://archivo-33-frontend.onrender.com | ARCHIVO-33 repository |
| Primary API | `ARCHIVO-33-1` | https://archivo-33-1.onrender.com | `main`, root `backend/` |
| Secondary API | `ARCHIVO-33` | https://archivo-33.onrender.com | `main`, root `backend/` |

The primary and secondary APIs currently deploy automatically from `main`. Their build commands differ: primary uses `yarn`; secondary uses `npm install`. Normalize this only after confirming the lockfile and a staging build.

The static UI still watches a legacy Render branch alias. Its current commit is behind `main`; after the consolidated PR merges, advance the alias to the new `main` commit or change the Render service branch to `main`. Do not delete the alias until the Render service setting has been changed.

## Staging

| Service | Current branch | State |
|---|---|---|
| `archivo-33-staging` | `fix/live-readiness-diagnostics-131226` | Live |
| `archivo-33-staging-ui` | `staging/directo33-integration-141226` | Active |
| `archivo-33-tor-staging` | `feat/archive33-internet-tor` | Suspended |

Do not promote a staging branch to production by changing its ref. Validate it first, then merge the reviewed PR to `main`.

## Environment-variable inventory

Only names were inspected; secret values were not read.

- Primary API: `CONTROL_TOKEN`, `CENTINELA_DATABASE_URL`, `CENTINELA_PUBLIC_BASE_URL`, `CENTINELA_TARGETS`, `ENABLE_TIKTOK_LIVE`, `TOR_PUBLIC_FETCH_ENABLED`, `ENABLE_SIMULATION`, `FRONTEND_ORIGINS`, `GROQ_API_KEY`, `GROQ_MODEL`, `GROQ_TIMEOUT_MS`, `PUBLIC_LIVE_ENABLED`, `TIKTOK_USERNAME`.
- Secondary API: `CENTINELA_DATABASE_URL`, `CENTINELA_PUBLIC_BASE_URL`, `CENTINELA_TARGETS`, `ENABLE_TIKTOK_LIVE`, `TOR_PUBLIC_FETCH_ENABLED`, `FRONTEND_ORIGINS`, `GROQ_API_KEY`. It currently has no `CONTROL_TOKEN`; use the primary API for the protected operator dashboard.
- Backend staging: `CONTROL_TOKEN`, `CONTROL_TOKEN_OPTIONAL`, `DEAD_AIR_COOLDOWN_MS`, `DEAD_AIR_INTERVAL_MS`, `ENABLE_SIMULATION`, `ENABLE_SIMULATION_ENDPOINT`, `FRONTEND_ORIGINS`, `LIVE_AUDIO_OUTPUT_VERIFIED`, `PUBLIC_LIVE_ENABLED`, `TIKTOK_USERNAME`.
- Tor staging: `CENTINELA_ALERT_SECRET`, `CENTINELA_DATABASE_URL`, `CENTINELA_PUBLIC_BASE_URL`, `CENTINELA_TARGETS`, `CONTROL_TOKEN`, `ENABLE_TIKTOK_LIVE`, `FRONTEND_ORIGINS`, `TIKTOK_USERNAME`, `TOR_PUBLIC_FETCH_ENABLED`.

Never copy values into GitHub, documentation, logs, or chat. Production and staging use separate Neon databases (`archivo33_prod` and `archivo33`) within the existing free Neon project. Confirm required keys by name before a deployment; verify values only inside Render. Optional `BRAVE_SEARCH_API_KEY` and `TAVILY_API_KEY` remain unset unless explicitly provisioned. External alert delivery remains inactive until both `CENTINELA_ALERT_WEBHOOK_URL` and `CENTINELA_ALERT_SECRET` are configured. The backup API does not yet have the primary service's `CONTROL_TOKEN`, so its protected dashboard is not an operator failover surface.

## Free-tier operating rules

- All ARCHIVO 33 services inspected here use the Free plan.
- Free web services may sleep after inactivity. A wake-up delay is expected and is not, by itself, an application failure.
- Do not add periodic pings to keep services awake.
- Avoid unnecessary redeploys. Auto-deploy services deploy from Git pushes; do not also trigger a manual deploy for the same commit.
- Do not create replacement services to work around a configuration limitation.
- Preserve primary/secondary roles until failover behavior is measured. Do not suspend or delete either production API as a cost-saving shortcut.

## Release checklist

1. Confirm the PR is based on current `main` and has no merge conflicts.
2. Confirm GitHub Actions pass.
3. Deploy to the intended staging service only.
4. Verify `/health` and `/ready` separately; liveness is not readiness.
5. Verify browser CORS and Socket.IO from the deployed UI origin.
6. Send one controlled question and confirm the API response, source metadata, queue delivery, and browser audio.
7. Check Render deploy events and application logs for errors.
8. Promote through a reviewed PR; allow Render auto-deploy to run once.
9. Verify the production deploy commit and health again.
10. Record any unavailable provider as degraded; never fabricate successful connectivity.

## Known operational blockers

- The consolidated C33 implementation is in PR #39; do not merge the historical PR #34 separately.
- The Tor/C33 staging service is suspended; resume only for a controlled validation, then suspend again to preserve free instance hours.
- The separate `c33-backend` service references repository `C-33`, which could not be inspected with the current GitHub access. Its last five recorded deploy attempts failed; metrics returned no data for the inspected 14–15 December window. Do not delete or suspend it until its role and consumers are verified.
- The Render connector available in this session can inspect services and deploys but does not expose an update-service-settings operation. Therefore the production static site's branch name cannot be changed from this control surface; the branch ref has been aligned to the latest `main` commit as a safe interim measure.


## Current verified blockers — 2026-12-15

The following snapshot supersedes any earlier statement that the production services were healthy. External HTTP checks observed:

- https://archivo-33-1.onrender.com/health → HTTP 503.
- https://archivo-33-1.onrender.com/ready → HTTP 503.
- https://archivo-33.onrender.com/health → HTTP 503.
- https://archivo-33.onrender.com/ready → HTTP 503.
- https://archivo-33-frontend.onrender.com/ served the UI, but the UI displayed CONECTANDO.

The production GitHub smoke workflow also recorded NON_JSON_RESPONSE /ready: HTTP 404 on an earlier check. The differing 404 and 503 responses mean the cause is not yet established. Do not label either backend healthy based on an older deploy record or unit tests.

### PostgreSQL evidence

Render has no managed PostgreSQL instance listed in the inspected workspace. The application persistence is external to Render and uses Neon. Read-only inspection found centinela_events in both archivo33 and archivo33_prod databases under the Neon project labelled archivo33-observability; aggregate event counts were 350 and 60 respectively. The archivo33 database contained three completed D33 requests, all with sources, with recorded mean duration 364.7 ms and maximum 522 ms. The archivo33_prod database contained no recorded D33 request completion in the queried window. A separate Neon project labelled archivo33-observability-prod had no centinela_events table in its inspected archivo33 database. Do not migrate or delete either Neon project until the Render secret-to-database mapping is confirmed privately in Render.

### Provider evidence

The archivo33_prod event history recorded GROQ_HTTP_401 at 2026-12-15T07:19:41Z. The configured Groq credential was rejected by that probe. Update the credential privately in Render and then verify the provider status; never paste the secret into GitHub, logs, or chat. Search provider telemetry at the time of inspection recorded Bing, Google News, Wikipedia ES/EN, and Wikidata results; DuckDuckGo timed out and Mojeek returned 403. A GitHub Actions public-search smoke pass only establishes connectivity from the GitHub runner, not from Render.

### GitHub and deployment controls

- The main tree contains no Vercel-named files. The repository GitHub homepage metadata still points to the former Vercel URL and requires a repository-settings edit that is not available through the current connector.
- main is not protected (protected: false). The available connection cannot create branch protection rules; configure required PR reviews/checks and block force-push/deletion in GitHub settings.
- The duplicate backend test workflow is being separated in PR #42. Its CI and public-search smoke checks passed, but it has not been merged. Do not merge it until the production deploy risk is planned, because both production APIs auto-deploy from main.
- No package-lock.json, npm-shrinkwrap.json, or yarn.lock is present in the inspected main tree. The primary and secondary services currently use different install commands. Generate and commit a lockfile and validate the matching install command on staging before changing production build settings.
- No Render service deletion, environment-variable modification, manual deployment, or paid resource creation was performed during this inspection.


## Render service settings rechecked — 2026-12-15

The current Render service API snapshot confirms the following settings:

- `ARCHIVO-33-1` (`srv-dcdnk8ou01pc73b3apq0`): Free web service, `main`, root `backend/`, build `yarn`, start `node server.js`, auto-deploy on commit, no Render health-check path configured, not suspended.
- `ARCHIVO-33` (`srv-dcdnfl3ncjis73d5hh3g`): Free web service, `main`, root `backend/`, build `npm install`, start `node server.js`, auto-deploy on commit, no Render health-check path configured, not suspended.
- `archivo-33-frontend` (`srv-dcgdhc4ipgvc73f8q1ig`): Free static site, branch `chore/remove-vercel-migrate-render-static`, publish path `frontend`, auto-deploy on commit, not suspended.
- `archivo-33-staging` (`srv-dcf59sdg1s2s739geci0`): Free web service on `fix/live-readiness-diagnostics-131226`, build `cd backend && yarn`, start `cd backend && node server.js`, not suspended.
- `archivo-33-tor-staging` (`srv-dcfijpdg1s2s73anecog`): Free Docker web service on `feat/archive33-internet-tor`, Docker context `backend`, Dockerfile `backend/Dockerfile`, not suspended at the latest service inspection.
- `archivo-33-staging-ui` (`srv-dcftd7bncjis73eo2ucg`) and `archivo-33-preview` (`srv-dcfilkc0916s73b62ee0`) are Free static sites and were not suspended in the latest service inspection.

Both production APIs currently have an empty Render `healthCheckPath`; this is a service-setting issue separate from the application's `/health` route. Do not change it until the endpoints return stable, verified JSON responses. Render metrics for the inspected window returned no usable usage series, so current consumed free hours cannot be quantified from this connection.

This current service snapshot supersedes older statements in this document that describe the Tor staging service as suspended. The C-33 service remains separately unresolved and is not included in the service IDs above.
