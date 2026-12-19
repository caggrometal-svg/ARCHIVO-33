# ARCHIVO 33 — Architecture baseline

**Updated:** 2026-12-15  
**Canonical repository:** `caggrometal-svg/ARCHIVO-33`  
**Production platform:** Render  
**Default branch:** `main`

## 1. Product boundaries

ARCHIVO 33 contains two cooperating roles:

- **Directo33 (D33):** receives audience events and questions, obtains a response, and presents it in the operator interface. The browser owns speech playback.
- **Centinela33 (C33):** observes service health, provider quality, queue state, persistence, and incidents. It reports and recommends bounded recovery; it must not silently change production code or restart remote services.

These roles may share a backend process, but their responsibilities, credentials, routes, and telemetry must remain logically separated.

## 2. Current code in `main`

| Component | Location | Current responsibility |
|---|---|---|
| Operator UI | `frontend/` | Mobile-first control/LIVE interface, Socket.IO client, browser speech |
| HTTP and Socket.IO server | `backend/server.js` | API, event intake, queue, TikTok connector |
| Response engine | `backend/aiEngine.js` | Local dossier and optional AI response |
| Queue | `backend/queueManager.js` | Event ordering and audio acknowledgement |
| Public research | `backend/webResearch.js` | DuckDuckGo, Mojeek, Bing RSS, Google News RSS, Wikipedia, Wikidata, GDELT; optional Brave/Tavily |
| Automated checks | `.github/workflows/` | Backend tests and JavaScript syntax validation |

The C33 supervisor modules, local relevance ranking, authenticated manual question path, and expanded provider stack are part of the consolidated release branch. They become production capabilities only after the reviewed PR is merged, Render deploys the commit, the production database initializes, and `/ready` plus the protected dashboard are verified.

## 3. Centinela33 integration status

The consolidated C33 release contains the supervisor modules and tests, including:

- `backend/centinela.js`, `centinelaStore.js`, `centinelaTargets.js`
- `centinelaAlerts.js`, `centinelaDashboard.js`, `centinelaShare.js`
- protected supervisor routes, health checks, persistence, and incident handling

The earlier PR #34 remains a historical draft and must not be merged separately. The consolidated PR #39 carries the reviewed rebase. GitHub Actions success alone is not approval for production; live staging validation and a production readiness check remain required.

A separate Render service named `c33-backend` points to repository `caggrometal-svg/C-33`. That repository could not be inspected through the current GitHub access path. Treat this service as an unresolved legacy/integration boundary; do not delete, suspend, or merge it into the new design until its code and consumers are reviewed.

## 4. Render service map

| Render service | Role | Branch currently configured | State observed |
|---|---|---|---|
| `archivo-33-frontend` | Production static UI | Legacy Render branch alias | Live; alias must be advanced to the current `main` commit after the consolidated PR merges |
| `ARCHIVO-33-1` | Primary production API | `main` | Free plan; latest deploy succeeded |
| `ARCHIVO-33` | Secondary API | `main` | Free plan; auto-deploy enabled |
| `archivo-33-staging` | Backend staging | `fix/live-readiness-diagnostics-131226` | Free plan; live |
| `archivo-33-staging-ui` | UI staging | `staging/directo33-integration-141226` | Active |
| `archivo-33-tor-staging` | Isolated Tor/C33 validation | `feat/archive33-internet-tor` | Suspended |
| `c33-backend` | Separate C-33 service | `main` | Not suspended; recent recorded deploy attempts failed |

The production UI and API URLs are:

- UI: https://archivo-33-frontend.onrender.com
- Primary API: https://archivo-33-1.onrender.com
- Secondary API: https://archivo-33.onrender.com

The production UI's Render service still watches a branch alias rather than the literal `main` branch. Its branch ref currently points to the same commit as `main`; Render service settings must be changed to `main` when an authorized service-settings editor is available.

## 5. Deployment and safety rules

1. `main` is the only production release source.
2. Feature work uses short-lived branches and pull requests.
3. Deploy a candidate to staging and validate HTTP health, readiness, CORS, Socket.IO, response flow, and browser audio before production.
4. Do not merge a draft PR or a PR with unresolved conflicts.
5. TikTok LIVE must remain disabled until an explicit opt-in guard is present in the deployed code and the operator authorizes a live test.
6. Keep provider keys, control tokens, database URLs, and webhook secrets in Render environment variables only. Never commit their values.
7. Do not add uptime pings or keep-alive jobs that consume free instance hours.
8. Do not create paid Render resources, paid databases, or paid external API dependencies.

## 6. Verified GitHub baseline

At this revision, the current `main` commit's two GitHub Actions workflows completed successfully:

- `ARCHIVO 33 CI`
- `Backend tests`

These checks establish automated test/syntax success only. They do not establish TikTok LIVE connectivity, third-party provider availability, Android speech compatibility, or full production D33↔C33 operation.


## 7. Verified operational correction — 2026-12-15

This section supersedes any older statement above that describes the C33 modules as absent from the current default branch or treats PR #39 as the pending production integration. The inspected main tree at commit 9375e85a3168fa883d315bbd342c7632636dd29a contains centinela.js, centinelaStore.js, centinelaTargets.js, the C33 dashboard/alerts/share modules, and their tests. PR #39 is closed and unmerged; do not merge it or PR #34 as a substitute for the current main tree.

The code being present in main does not establish a healthy production deployment. On 2026-12-15, external HTTP checks returned 503 from both production API hosts on /health and /ready; the static frontend served its page but displayed CONECTANDO. A previous production smoke run also recorded HTTP 404 for /ready. Treat production readiness as unverified until a new, consistent HTTP response and matching Render deploy/log evidence are obtained.

The Render frontend service is configured to a legacy branch alias (chore/remove-vercel-migrate-render-static), not the literal main branch. Keep that alias until the service branch setting is changed and verified; do not delete it as a cleanup shortcut.

A separate Render service named c33-backend points to repository C-33. Its source repository was not accessible through the current GitHub connection. It remains an unresolved boundary and must not be deleted, suspended, or merged without inspecting that repository and its consumers.
