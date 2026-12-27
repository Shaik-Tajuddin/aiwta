# Dependency Optimization Report

Date: 2026-12-10  
Status: in progress (no commit)

## Changes applied

### Removed unused direct `zod` dependencies

| Package                  | Change                                    | Verification                                         |
| ------------------------ | ----------------------------------------- | ---------------------------------------------------- |
| `@aiwta/ai-provider`     | Removed `zod@3.25.76` from `dependencies` | `pnpm --filter @aiwta/ai-provider test` — 8 pass     |
| `@aiwta/scenario-engine` | Removed `zod@3.25.76` from `dependencies` | `pnpm --filter @aiwta/scenario-engine test` — 5 pass |
| `pnpm-lock.yaml`         | Dropped importer entries for those deps   | `pnpm install` OK                                    |

`zod` remains on `@aiwta/contracts` (sole importer).

## Retained (and why)

| Dependency                         | Why kept                                                               |
| ---------------------------------- | ---------------------------------------------------------------------- |
| `playwright` on browser-worker     | Required for inspection                                                |
| `archiver` on code-generator       | ZIP export                                                             |
| Nest + BullMQ + Prisma             | Core API/queue/DB                                                      |
| Duplicate `typescript`/`tsx` decls | Safe to catalog later; not removed yet to avoid tooling churn mid-pass |

## Deferred

- pnpm `catalog:` for typescript/tsx/@types/node
- Transitive `pnpm.overrides` for minimatch/ajv/rxjs
- Docker image slim experiments (tracked in Docker report)

## Next dependency-adjacent work

Worker Compose currently runs `dev` (`tsx watch`). Switching to compiled `node dist` reduces runtime overhead without removing packages — see Docker / backend startup reports.
