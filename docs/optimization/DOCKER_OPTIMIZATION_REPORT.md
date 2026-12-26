# Docker Optimization Report

Date: 2026-12-10  
Status: in progress (no commit)

## Baseline

| Image                               | Size    |
| ----------------------------------- | ------- |
| `aiwta-playwright-worker:local`     | 6.85 GB |
| `ai-web-test-architect-golden-site` | 226 MB  |
| `postgres:18.7-bookworm`            | 656 MB  |
| `redis:7.4.2-alpine`                | 61 MB   |

## Changes applied

### Workers run compiled JS instead of `tsx watch`

| File                                                 | Change                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------ |
| `apps/browser-worker/package.json`                   | `start` → `node dist/main.js` (`dev` still uses `tsx watch`) |
| `apps/test-runner/package.json`                      | same                                                         |
| `infrastructure/docker/playwright-worker.Dockerfile` | build both worker apps; default CMD uses `start`             |
| `docker-compose.yml`                                 | browser-worker + test-runner commands use `start`            |

Rationale: Compose previously ran `dev` (file watcher) inside containers, adding CPU/memory overhead for steady-state local runs. Compiled entrypoints match how API already runs (`node dist/main.js`).

## Already good (unchanged)

- Manifest-first COPY + filtered `pnpm install` for workers
- Chromium + WebKit only (no Firefox)
- `.dockerignore` excludes web/api sources and `.env`
- Non-root `pwuser`, `cap_drop: ALL`, `no-new-privileges`
- Memory/CPU/pids limits on worker services

## Deferred (measure before applying)

1. Rebuild worker image and record new size / cold start time (`pnpm workers:build`)
2. Multi-stage image separating build tools from runtime (risky with Playwright OS deps)
3. Dropping unused workspace package.json copies from the install context if filters already exclude them safely

## Rebuild note

Image rebuild is heavy (~multi-GB). Run explicitly when ready:

```powershell
corepack pnpm workers:build
```

Then re-check `docker images aiwta-playwright-worker:local` and worker logs for a clean `start`.
