# Unused Code Report

Date: 2026-12-10  
Status: initial pass (no mass deletion yet)

## Verified unused / redundant

| Item                                          | Evidence                                 | Action                          |
| --------------------------------------------- | ---------------------------------------- | ------------------------------- |
| Direct `zod` on ai-provider / scenario-engine | No `import from 'zod'` outside contracts | **Removed**                     |
| Worker `*.test.ts` emitted into `dist/`       | `tsc` include was `src/**/*.ts`          | **Excluded** from app tsconfigs |

## Candidates (not deleted yet)

| Item                                         | Why caution                                                 |
| -------------------------------------------- | ----------------------------------------------------------- |
| Monolithic `apps/web/app/workspace/page.tsx` | Live product UI; split carefully with behavior tests        |
| Large `globals.css`                          | Visual regression risk; trim unused rules after usage audit |
| Nest schematics CLI deps                     | Needed for `nest build` / local API DX                      |

## Dynamic / config references checked

- Docker Compose profile `workers` references both worker apps
- `scripts/start-local.mjs` / `ensure-local-data.mjs` are entrypoints — keep
- Prisma schema + migrations — keep
- Golden-site static assets — keep

## Rule

Do not delete files solely because IDE “unused” markers appear. Confirm no dynamic import, Compose, Dockerfile, or script reference.
