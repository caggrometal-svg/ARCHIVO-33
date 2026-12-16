# ARCHIVO 33 — Render operations

**Updated:** 2026-12-15  
**Policy:** free-tier only; no paid upgrades, paid add-ons, or keep-alive traffic.

## Production services

| Role | Service | URL | Source |
|---|---|---|---|
| Static UI | `archivo-33-frontend` | https://archivo-33-frontend.onrender.com | ARCHIVO-33 repository |
| Primary API | `ARCHIVO-33-1` | https://archivo-33-1.onrender.com | `main`, root `backend/` |
| Secondary API | `ARCHIVO-33` | https://archivo-33.onrender.com | `main`, root `backend/` |

The primary and secondary APIs deploy automatically from `main`. Their install commands still differ (`yarn` versus `npm install`). This PR adds `backend/package-lock.json` (lockfile v3); the target shared build command is `npm ci --no-audit --no-fund` and start command is `node server.js`. Change both Render build settings only after staging validation.

## Readiness behavior

- `/health` is liveness only and returns HTTP 200 while the server process is responding.
- `/ready` depends on Neon persistence and returns HTTP 503 until the database is ready.
- The server binds to `process.env.PORT` before initializing persistence.
- Failed Neon initialization is retried in the background; HTTP startup is not blocked.
- A Render Free service may sleep after inactivity. Do not add keep-alive pings.

## Neon mapping

Target assignment (values must be verified privately in Render):
- `ARCHIVO-33-1` → Neon database `archivo33_prod`, variable `CENTINELA_DATABASE_URL`.
- `ARCHIVO-33` → Neon database `archivo33`, variable `CENTINELA_DATABASE_URL`.

Each Render service has its own value. Never copy or expose connection strings.

## Remaining Render settings

The current Render connector can inspect services, environment-variable names, deploys and logs, but does not expose an update-service-settings action. It cannot set `healthCheckPath` or build/start commands.

For both API services:
1. Render Dashboard → `ARCHIVO-33-1` → Settings → Health Check Path → `/health` → Save.
2. Repeat for `ARCHIVO-33`.
3. Do not set `/ready` as the Render health check.
4. On `ARCHIVO-33` → Environment, add `CONTROL_TOKEN` with a private random value of at least 32 characters.
5. Verify `CENTINELA_DATABASE_URL` maps to the intended Neon database in each service without copying values into chat.

## Current code changes on feature branch

Branch: `fix/backend-readiness-groq-provider-hardening-151226`.

- Groq key normalization trims whitespace and removes an accidental `Bearer ` prefix before constructing the Authorization header.
- A Groq 401 is recorded once per rejected key, further calls with that key are suppressed, and D33 uses its local fallback.
- DuckDuckGo and Mojeek have independent provider abort signals and timeouts. Existing Centinela cooldowns provide a circuit breaker after repeated failures.
- `qe` is normalized to `que` as a whole word only; regression tests check that it does not create a false dossier match.
- Neon reconnection is covered by a simulated PostgreSQL outage test.
- CI and staging validation remain release gates. Do not merge while checks are pending or failing.

## GitHub controls not available through the connector

- Repository homepage metadata (old Vercel URL) requires GitHub repository Settings → General → Website.
- Branch protection requires Settings → Rules → Rulesets. Require pull requests, one approval, required status checks `ARCHIVO 33 CI / backend-tests`, `Public search connectivity smoke / public-search`, and `ARCHIVO 33 Tor live smoke / docker-tor-live`, block force pushes, and block branch deletion for `main`.
- Historical closed PRs cannot be erased; they remain as audit history. Remove obsolete Vercel branches only after verifying no Render service still points to them.

## Vercel residue — exact remaining dependencies

- GitHub code search on the default branch returned zero Vercel matches.
- Repository homepage metadata still points to the old Vercel URL. The GitHub connector in this session has no repository-metadata update action.
- The only branch returned by the Vercel branch search is `chore/remove-vercel-migrate-render-static`. Render static site `archivo-33-frontend` still uses that branch. Do not delete it until the Render service branch is changed to `main` and the site is verified from the new branch.
- Historical PRs and closed refs are retained by GitHub as audit history. PR #42 was closed as superseded by PR #44; no historical PR or branch was deleted.
