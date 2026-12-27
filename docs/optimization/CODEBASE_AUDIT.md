# Codebase Audit — AI Web Test Architect

Date: 2026-12-10  
Scope: local-first MVP monorepo (`apps/*`, `packages/*`, Docker workers)  
Constraint: do not commit until explicitly requested.

## Architecture snapshot

| Area           | Location              | Role                                                            |
| -------------- | --------------------- | --------------------------------------------------------------- |
| Web dashboard  | `apps/web`            | Next.js 15, React 19 — landing + workspace UI                   |
| API            | `apps/api`            | NestJS 11 — scans, artifacts, generate, repairs                 |
| Browser worker | `apps/browser-worker` | Playwright inspect + AI scenario generation (BullMQ)            |
| Test runner    | `apps/test-runner`    | Executes generated Playwright projects (BullMQ)                 |
| Golden fixture | `apps/golden-site`    | Trusted local target (`:3010` / Docker `:8080`)                 |
| Shared libs    | `packages/*`          | contracts, database, AI, scenarios, storage, security, code-gen |

Stack matches `AGENTS.md`: Postgres + Redis via Compose; workers share `aiwta-playwright-worker:local`.

## Direct dependency inventory

- Workspace packages: 12 (`apps`×5 + `packages`×7; golden-site has no npm deps)
- Declared runtime dependency entries: **42**
- Declared dev dependency entries: **45**
- Unique declared package names: **~35**
- Host `node_modules` size: **~720 MB**
- Web `.next` size: **~90 MB** (dev artifacts present)

### Application dependency posture (healthy)

- `@aiwta/web` only depends on `next`, `react`, `react-dom`, `@aiwta/contracts` — **no Playwright / Nest / Prisma / BullMQ in the browser graph** (verified by import scan).
- API depends on Nest + BullMQ + workspace packages only.
- Playwright is isolated to `apps/browser-worker` (and browser binaries in the worker image).
- Direct runtime versions of shared tools are already pinned consistently (`bullmq@5.61.0`, `zod@3.25.76`, `typescript@5.9.3`, `tsx@4.20.6`).

## High-signal findings (ordered by expected ROI)

### 1. Playwright worker Docker image is the dominant cost (~6.85 GB)

Image: `aiwta-playwright-worker:local`  
Shared by `browser-worker` and `test-runner`.

Drivers:

- Official Playwright browser install (`chromium` + `webkit` + OS deps) on `node:22-bookworm`
- Full filtered workspace `pnpm install` inside the image
- Compose runs workers with **`pnpm … dev`** (`tsx watch`) rather than compiled `node dist`

Opportunities (preserve Chromium + WebKit):

- Prefer production `start` (built JS) in Compose for workers
- Tighten install filters / omit unused workspace package.json copies where safe
- Review multi-stage or slim base only if browser deps still work
- Avoid reinstalling browsers on source-only rebuilds (Dockerfile already layers manifests first)

### 2. Frontend payload concentrated in one route

| File                                       | Size                          |
| ------------------------------------------ | ----------------------------- |
| `apps/web/app/workspace/page.tsx`          | ~65.5 KB                      |
| `apps/web/app/globals.css`                 | ~53.9 KB                      |
| Dev chunk `main-app.js` (existing `.next`) | ~7.6 MB (dev, not production) |

Web surface is small (few routes/components) but the workspace page is a monolith: state, polling, scan pipeline UI, observations, scenarios, generate/repair flows. Split by view + dynamic import is the main FE win; do not add UI libraries.

### 3. Unused / redundant declared dependencies

| Package                            | Declared in                                    | Used?                                                             |
| ---------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------- |
| `zod`                              | `@aiwta/ai-provider`, `@aiwta/scenario-engine` | **No** — only `@aiwta/contracts` imports `zod`                    |
| `typescript`, `tsx`, `@types/node` | Many packages as direct `devDependencies`      | Used, but repeated; candidate for pnpm `catalog:` / root hoisting |

### 4. Transitive multi-version noise (39 packages)

Lockfile has multiple versions of helpers (`minimatch`, `ajv`, `glob`, `rxjs` 7.8.1 vs 7.8.2, Angular-devkit pieces via `@nestjs/cli`, etc.). Most are **transitive** from Nest CLI / archiver / tooling. Safe consolidation via `pnpm.overrides` is limited; prioritize removing unused top-level deps before aggressive overrides.

### 5. Worker / AI runtime (functional + performance)

Not a dependency-size issue, but audit-relevant:

- Scenario generation with local `qwen3.5:4b` can complete with **0 scenarios kept** after evidence validation while still marking `SCENARIOS_READY` (observed 2026-12-10).
- Sanitized AI evidence omits `titleEvidenceId`, which encourages bad title bindings.
- Model extras like `stepNumber` fail strict Zod step schema (scan would fail rather than yield scenarios).

Optimization must **not** remove evidence validation. Prefer better prompts/payloads, clearer empty-result status, optional mock fallback for local demos.

### 6. Dev vs prod worker command

`docker-compose.yml` worker commands use `dev` (watch). That increases CPU/memory and slows steady-state. Use built output for local “workers:up” unless actively editing worker code.

### 7. Validation list vs MVP

`issues.md` acceptance mentions authenticated-page inspection and interaction exploration. **MVP (`AGENTS.md`) explicitly excludes product sign-in, crawling, form submission, and external side effects.** Regression validation for this pass covers the MVP path only (fixture / allowlisted public page → inspect → scenarios → generate → run).

## What looks already optimized

- pnpm workspaces + frozen lockfile installs
- Worker Dockerfile layer split (manifests → install → package build → apps → browsers)
- `.dockerignore` excludes `apps/web` / `apps/api` sources (keeps package.json for workspace graph)
- Resource limits on workers (`mem_limit`, `cpus`, `pids_limit`)
- Frontend dependency surface is intentionally minimal

## Recommended execution order (aligned with `issues.md`)

1. **Baseline metrics** (install size, image size, health latency, package build time, production web build when measured)
2. **Safe dependency cleanup** (remove unused `zod` decls; confirm lockfile)
3. **Worker runtime** (`start` vs `dev`; ensure `build` in image)
4. **Docker image** experiments with measured size delta
5. **Frontend** split of workspace page + CSS only where measurable
6. **Backend** startup only if profiling shows cost (API health already ~150 ms warm)
7. Full MVP regression; document before/after — **no git commit until asked**

## Out of scope for blind deletion

- Playwright browser binaries (required)
- Prisma / Nest / BullMQ
- Evidence validation / security allowlist
- Golden-site fixture
- Auth / crawl / form-submit features (not in MVP)
