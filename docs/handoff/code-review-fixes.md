# Handoff: review fixes, AI-free test engine and smaller images

Date: 2026-12-27. Branch `fix/code-review-and-deploy-baseline`, PR #1 to `develop`. All six steps are committed and pushed. Plan: none; the first work list was [CODE_REVIEW.md](../CODE_REVIEW.md).

## Goal

The user asked, in this order:

1. Fix all 25 code review issues, record their status, list improvements, and move the app towards a deployable product.
2. Create a test engine that runs without AI and collects all the data needed to build end-to-end tests.
3. Remove unused code and reduce the Docker image sizes.
4. Push the result and update the PR.
5. Improve the app further: bulk approval and undo, API tests, the WebRTC leak, and hangs when Redis is down.
6. Let fresh reviewers find the weakest parts and fix them: test quality, lost scans, run history and dashboard accessibility.

## Where we are

| Step                                     | Status                                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------------------------- |
| 25 review findings and 10 extra problems | Done; see [CODE_REVIEW.md](../CODE_REVIEW.md)                                          |
| Merge with `develop`                     | Done; no conflicts left                                                                |
| Test engine without AI                   | Done and the default; see [TEST_ENGINE.md](../TEST_ENGINE.md)                          |
| Full flow in Docker with AI off          | Passing: 27 scenarios (duplicates are gone), 71 passed, 0 failed, 10 skipped by design |
| Image sizes                              | Worker 5.38 to 2.38 GB, app 1.92 GB to 724 MB plus 249 MB for the dashboard            |
| Unused code                              | Done; there was little of it                                                           |
| Usable on a shared server                | **Needs setup**: P1 in [IMPROVEMENTS.md](../IMPROVEMENTS.md)                           |
| Ready for customers                      | **No**: accounts, limits and monitoring do not exist                                   |
| Real AI provider                         | **Not checked**                                                                        |

## What is done

| Area                                                   | Change                                                                              |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `packages/scenario-engine`                             | The engine's rules, and the validator that also checks AI answers                   |
| `packages/code-generator/src/page-checks.ts`           | Locators and click checks used by both the scan and exported projects               |
| `apps/browser-worker/src/inspect.ts`, `page-script.ts` | Collects the page facts and tries clicks on a throwaway copy of the page            |
| `packages/security`                                    | Egress proxy, with `pause()` to cut the network before a click                      |
| `packages/contracts`                                   | New check kinds and `isExecutableScenario`, the one rule for what may become a test |
| `infrastructure/docker`                                | Multi-stage images; `app.Dockerfile` has the targets `api` and `web`                |
| `apps/web/middleware.ts`, `.github/workflows/ci.yml`   | Password protection and CI                                                          |

Things to know:

- **Never click outside `page-checks.ts`.** It cuts the network first. An earlier version blocked writes only during the scan, so exported tests could have written to a live site.
- **Exported projects contain compiled copies** of the security package and `page-checks`. Build the packages before generating.
- **The Playwright version is written in several places**, including `playwright-worker.Dockerfile`, the package manifests and the project template. Change them together.
- **The repair feature edits `expect: { timeout: N }` by pattern** and reads the scenario ID from the test title. Keep both.
- **Next.js fixes the API address at build time** (`API_INTERNAL_URL` build argument).
- **Projects generated before template 0.6.0** should be generated again: they load the page once per test, which is too slow for heavy sites. Also, older ones fail when a number on the page changes, and those before 0.4.0 let WebRTC past the network cut.
- **API tests are skipped without `TEST_DATABASE_URL`.** Point it at a migrated database they may write to, never at the one in `.env`.
- **The local `.env`** (ignored by Git) uses ports 55432, 56379 and 3100, because the `aem-eds-ai` project uses the usual ones.

## What is next

1. Review and merge the PR.
2. Decide who will use the app: one person, a team, or customers. That decides how much of P1 and P2 is needed.
3. Isolate the worker network and set a Redis password before any shared use (P1 item 1).
4. Run one scan with a real AI provider, if AI is still wanted.

## Checked

- `pnpm test`, `pnpm build` and `pnpm lint` on Windows, including tests in real Chromium and WebKit.
- A click whose handler sends a POST, a GET, a beacon and a delayed POST: nothing reached the server, in the scan and in the exported project.
- In Docker with the new images and AI off: the golden flow, repair to `VERIFIED`, HTTP 503 page, redirect to an internal address, cancel, rescan while stopping, foreign origin, and double start.
- Dashboard before and after the clean-up: 60 screenshots, with differences of at most 23 pixels.

## Not proven

- Linux hosts, a TLS proxy, and a real AI provider.
- One WebKit click timed out in a run on a busy machine; the rerun passed.
- A click handler that loops forever makes the scan time out.
- Finding 24 (old results shown for a new run) was not tested separately.
