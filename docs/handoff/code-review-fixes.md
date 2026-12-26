# Handoff: code review fixes and deployable baseline

Date: 2026-12-27. Branch `fix/code-review-and-deploy-baseline`, committed, with a draft PR to `develop`. Plan: none; the work list was [CODE_REVIEW.md](../CODE_REVIEW.md).

## Goal

The request was to fix all 25 code review issues, record in that file whether each is completed, list further improvements in a new file, and move the app towards a production-grade product that is ready to deploy and use.

## Where we are

| Step                                          | Status                                                                             |
| --------------------------------------------- | ---------------------------------------------------------------------------------- |
| 25 review findings                            | Done; how each was checked is in [CODE_REVIEW.md](../CODE_REVIEW.md)               |
| 10 extra problems found on the way            | Done; listed in the same file                                                      |
| Full flow in Docker with the mock AI provider | Passing: 28 passed, 8 skipped by design, 0 failed                                  |
| Improvements list                             | Done: [IMPROVEMENTS.md](../IMPROVEMENTS.md)                                        |
| Usable on one machine                         | Done: `pnpm app:up`                                                                |
| Usable on a shared server                     | **Needs setup**: TLS, password, network isolation, backups (P1 in IMPROVEMENTS.md) |
| Ready for customers                           | **No**: accounts, limits and monitoring do not exist (P2)                          |
| Real AI provider                              | **Not checked**                                                                    |
| Merge into `develop`                          | **Blocked**: conflicts in 28 files                                                 |

## What is done

| Area                                                               | Change                                                                                               |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `packages/security/src/index.ts`                                   | `startEgressProxy`: all browser traffic goes through it, and private addresses are refused           |
| `apps/browser-worker/src/inspect.ts` (new)                         | Page inspection, moved out of `main.ts`. Runs each future test locator during the scan               |
| `apps/test-runner/src/results.ts` (new)                            | Reads Playwright's JSON report                                                                       |
| `apps/test-runner/src/main.ts`                                     | Clean start for each run, process-group kill, closing of abandoned runs                              |
| `packages/code-generator`                                          | Template 0.2.0. Exported projects contain the compiled security package as `tests/network-policy.js` |
| `apps/api`, `apps/web/app/page.tsx`                                | Cancel, downloads, run claims, origin check, scan selection                                          |
| `apps/web/middleware.ts` (new)                                     | `APP_PASSWORD` protection                                                                            |
| `docker-compose.yml`, `infrastructure/docker/app.Dockerfile` (new) | `app` profile: migrations, API and dashboard                                                         |
| `.github/workflows/ci.yml` (new)                                   | Type check, test and build; runs on the first push                                                   |

Things to know:

- **Locators exist twice.** `evidenceLocator` in `inspect.ts` and the spec template in the code generator must stay identical.
- **The repair feature edits `expect: { timeout: N }` by pattern.** Keep that text in the generated config.
- **Next.js fixes the API address at build time.** Change `API_INTERNAL_URL` as a build argument, not at start.
- **Workers run compiled code, not `tsx`.** `tsx` breaks the code that is sent into the browser.
- **Projects generated before this change do not work.** Generate them again.
- **A local `.env` was created** (ignored by Git) with a random database password and ports 55432, 56379 and 3100, because the `aem-eds-ai` project uses 5432, 6379 and 3000.
- Test containers, their volumes and test data were removed. The built images remain.

## What is next

1. Resolve the conflicts with `develop`. It gained 10 commits after `f069a87`, including a new workspace page, a shared worker image and its own fixes for some findings. Port the missing fixes onto `develop`'s code instead of picking one side per file, then repeat the Docker checks.
2. Decide who will use the app: one person, a team, or customers. That decides how much of P1 and P2 is needed.
3. Run one scan with a real AI provider. Set the `AI_*` values in `.env` and check that scenarios are accepted; findings 14 and 15 are only covered by unit tests.
4. Isolate the worker network and set a Redis password (P1 item 1) before any shared use.
5. Decide whether to delete `apps/browser-worker/src/tsconfig.json`, an incomplete duplicate that nothing uses.

## Checked

- `pnpm test` (37 passed, 0 failed), `pnpm build` and `pnpm lint` on Windows.
- `pnpm dev`: the dashboard loads, and a scan can be created through it.
- In Docker: the golden flow, repair to `VERIFIED`, HTTP 503 page, redirect to `postgres:5432`, cancel during a scan, foreign origin, double start, Redis outage, abandoned runs.
- Password guard: 403 with a published port and no password, 401 with a wrong password, 200 with the right one.

## Not proven

- Linux hosts, a TLS proxy, and the CI workflow on GitHub.
- Findings 24 (old results shown for a new run) and the repeated-scan-job fix were not tested separately.
- The limit of 1024 processes was enough for one run at a time (peak 329). Other loads were not measured.
