# Performance Comparison (baseline — before optimization)

Date: 2026-12-10  
Environment: Windows host, local `pnpm start` stack, Docker workers image `aiwta-playwright-worker:local`.

| Metric                                         | Before           | After | Notes                                                         |
| ---------------------------------------------- | ---------------- | ----- | ------------------------------------------------------------- |
| Total direct dependency declarations (runtime) | 42               |       | Count of `dependencies` entries across workspace package.json |
| Unique declared package names                  | ~35              |       |                                                               |
| Duplicate _direct_ version conflicts           | 0                |       | Already clean                                                 |
| Transitive multi-version packages              | ~39              |       | Lockfile                                                      |
| Host `node_modules` size                       | ~720 MB          |       |                                                               |
| Frontend `.next` (dev present)                 | ~90 MB           |       | Includes cache                                                |
| Dev chunk `main-app.js`                        | ~7.6 MB          |       | Dev only; re-measure with `next build`                        |
| Workspace page source                          | ~65.5 KB         |       | `apps/web/app/workspace/page.tsx`                             |
| Global CSS                                     | ~53.9 KB         |       |                                                               |
| API `/api/v1/health` (warm)                    | ~157 ms          |       | Single request                                                |
| Web `/workspace` HTML (warm)                   | ~181 ms / ~19 KB |       |                                                               |
| `pnpm build:packages`                          | ~11 s            |       | After warm cache                                              |
| Playwright worker image                        | **6.85 GB**      |       | Primary target                                                |
| Golden-site image                              | 226 MB           |       |                                                               |
| Postgres image                                 | 656 MB           |       | Upstream                                                      |
| Redis image                                    | 61 MB            |       | Upstream                                                      |

After changes land, fill **After** column with the same measurement method and update sibling reports.
