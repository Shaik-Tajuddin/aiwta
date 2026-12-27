# Duplicate Dependency Report

Date: 2026-12-10  
Method: `pnpm-lock.yaml` importer scan + `pnpm list -r` + source import grep.

## Direct dependencies — version consistency

Shared direct deps are already single-version across workspaces:

| Package                        | Version              | Workspaces                           |
| ------------------------------ | -------------------- | ------------------------------------ |
| `bullmq`                       | 5.61.0               | api, browser-worker, test-runner     |
| `zod`                          | 3.25.76              | contracts (+ unused decls elsewhere) |
| `typescript`                   | 5.9.3                | root + all TS packages               |
| `tsx`                          | 4.20.6               | packages + workers                   |
| `@types/node`                  | 20.17.30             | root/api/workers/code-gen/storage    |
| `@nestjs/*`                    | 11.1.6 (cli 11.0.24) | api                                  |
| `next` / `react` / `react-dom` | 15.5.29 / 19.1.1     | web only                             |
| `playwright`                   | 1.65.2               | browser-worker only                  |
| `@prisma/client` / `prisma`    | 6.18.0               | database                             |

**No conflicting direct versions of the same library across apps.** That is the important consolidation target; it is already met.

## Duplicate declarations (same version, many package.json files)

These are intentional for package isolation but add install/link noise:

| Package       | Declared in N package.json files | Notes                                  |
| ------------- | -------------------------------- | -------------------------------------- |
| `typescript`  | ~12                              | Candidate: pnpm `catalog` or root-only |
| `tsx`         | ~9                               | Same                                   |
| `@types/node` | ~6                               | Same                                   |

Consolidation via `pnpm-workspace.yaml` `catalog:` + `catalog:` refs would shrink manifests without changing resolved versions.

## Unused direct dependencies (verified)

| Package | Declared                 | Import sites                        | Action |
| ------- | ------------------------ | ----------------------------------- | ------ |
| `zod`   | `@aiwta/ai-provider`     | none (uses `@aiwta/contracts` only) | Remove |
| `zod`   | `@aiwta/scenario-engine` | none (uses contracts schemas)       | Remove |

`zod` remains required on `@aiwta/contracts`.

## Transitive multi-version packages (lockfile)

~39 packages appear with more than one version. Top examples:

| Package             | Versions seen          | Likely parents               |
| ------------------- | ---------------------- | ---------------------------- |
| `minimatch`         | 3.x / 5.x / 9.x / 10.x | Nest CLI, glob tooling       |
| `ajv`               | 6.x / 8.x              | schema-utils / nest          |
| `@angular-devkit/*` | 19.2.24 / 19.2.27      | `@nestjs/cli`                |
| `rxjs`              | 7.8.1 / 7.8.2          | nest vs direct api dep       |
| `ipaddr.js`         | 1.9.1 / 2.2.0          | express vs `@aiwta/security` |
| `glob`              | 10.x / 13.x            | tooling                      |

### Override guidance

- **Do not** force-unify `minimatch` / `ajv` / Angular-devkit without Nest CLI smoke tests.
- Optional low-risk: pin `rxjs` to `7.8.2` via override if lockfile still pulls 7.8.1.
- Prefer removing unused top-level deps and narrowing Docker install filters over broad overrides.

## Misattribution notes

`pnpm why archiver` can appear to attribute `archiver` under `@aiwta/storage` when walking dependents. Lockfile importers show:

- `archiver@7.0.1` is a **direct** dependency of `@aiwta/code-generator` only
- `@aiwta/storage` has **no** `archiver` dependency
- Source import of `archiver` exists only in `packages/code-generator/src/index.ts`

## Frontend / backend boundary check

No `playwright`, `@nestjs/*`, `bullmq`, or `@prisma/client` imports under `apps/web`. Keep it that way.

## Next actions

1. Remove unused `zod` from ai-provider + scenario-engine; refresh lockfile.
2. Consider pnpm catalogs for `typescript` / `tsx` / `@types/node` (cosmetic + consistency).
3. Defer transitive overrides until after Docker/worker wins are measured.
