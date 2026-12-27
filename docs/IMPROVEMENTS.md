# Improvements and path to production

Updated: 2026-12-27

This lists what the app still needs, in order of importance. The bugs from the code review are tracked separately in [CODE_REVIEW.md](CODE_REVIEW.md).

## Is it ready to deploy?

| Use                                       | Ready?      | What it takes                                                              |
| ----------------------------------------- | ----------- | -------------------------------------------------------------------------- |
| One person, on their own machine          | Yes         | `pnpm app:up`; see the [README](../README.md)                              |
| A small trusted team, on a private server | After setup | Set `APP_PASSWORD` and `APP_URL`, put TLS in front, and do P1 items 1 to 3 |
| Customers or the public internet          | **No**      | All of P1 and P2, plus an external security test                           |

The app opens web pages that other people control. That makes network isolation (P1 item 1) the most important remaining gap.

## Added in this round

| Improvement                                                                                                                | Where                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The whole app runs in containers, with migrations applied automatically                                                    | [docker-compose.yml](../docker-compose.yml), [app.Dockerfile](../infrastructure/docker/app.Dockerfile) |
| Optional shared password; a published port without one refuses every request                                               | [middleware.ts](../apps/web/middleware.ts)                                                             |
| Writes from other websites are refused                                                                                     | [main.ts](../apps/api/src/main.ts)                                                                     |
| All browser traffic passes through a proxy that blocks private addresses                                                   | [security/src/index.ts](../packages/security/src/index.ts)                                             |
| Every offered check has already passed against the live page during the scan                                               | [inspect.ts](../apps/browser-worker/src/inspect.ts)                                                    |
| Runs whose worker died or whose job was lost are closed automatically                                                      | [test-runner/src/main.ts](../apps/test-runner/src/main.ts)                                             |
| A page stuck in a script can no longer hold the scan worker                                                                | [inspect.ts](../apps/browser-worker/src/inspect.ts)                                                    |
| A built-in [test engine](TEST_ENGINE.md) that needs no AI                                                                  | [scenario-engine](../packages/scenario-engine/src/index.ts)                                            |
| Images less than half their former size                                                                                    | [DOCKER_OPTIMIZATION_REPORT.md](optimization/DOCKER_OPTIMIZATION_REPORT.md)                            |
| Host ports are configurable, so the app can run next to other projects                                                     | [.env.example](../.env.example)                                                                        |
| Approve all ready scenarios at once, undo a review, and see link targets and browser profiles                              | [workspace/page.tsx](../apps/web/app/workspace/page.tsx)                                               |
| WebRTC is removed from scanned and tested pages, because it bypassed the network cut                                       | [page-checks.ts](../packages/code-generator/src/page-checks.ts)                                        |
| Requests no longer hang when Redis is down                                                                                 | [queue.service.ts](../apps/api/src/queue.service.ts)                                                   |
| Exported tests accept changed numbers, count repeated controls, and notice script crashes and menus that do not open       | [TEST_ENGINE.md](TEST_ENGINE.md)                                                                       |
| Scans whose job was lost are closed automatically                                                                          | [scan-status.ts](../apps/browser-worker/src/scan-status.ts)                                            |
| AI request parameters that a model rejects are replaced and the request is sent again (tested with a stand-in server only) | [ai-provider](../packages/ai-provider/src/index.ts)                                                    |
| Tests that use real browsers, and a CI workflow (not yet run on GitHub)                                                    | [ci.yml](../.github/workflows/ci.yml)                                                                  |

## P1: before a shared server

1. **Isolate the workers' network.** The workers share a network with PostgreSQL and a Redis that has no password. A browser exploit would reach both, because the proxy only controls the browser. Put the workers behind an egress firewall, and give Redis a password.
2. **Add TLS and login limits.** `APP_PASSWORD` is one shared secret with no rate limit. Put a reverse proxy with TLS and rate limiting in front, or use single sign-on there.
3. **Back up the data.** Nothing backs up PostgreSQL or `.local`. Schedule both, and test a restore.
4. **Set a retention period.** Scans can be deleted by hand in the dashboard, but nothing is deleted automatically, and screenshots can contain personal data.
5. **Install test dependencies once.** Every run downloads packages with `npm install` and no lockfile. It needs the npm registry, takes time, and indirect versions can change. Build them into the runner image.

## P2: before customers

1. **User accounts and roles**, with each scan owned by a workspace, and a log of who approved what.
2. **Proof that a target may be tested.** A checkbox is the only control today. Verify the domain with a DNS record or a file.
3. **Limits per user** on scans, runs and AI spending.
4. **Monitoring.** Logs are JSON lines on standard output. Add metrics for queue length, scan duration and failure rate, plus alerts and error tracking.
5. **Worker health checks.** The API and dashboard have them; the workers do not.
6. **Dependency and image scanning** in CI, and a CI job that builds the images and runs a golden-site scan.
7. **Privacy terms for the AI provider.** Redaction is best effort and does not catch names or addresses.

## Product gaps

| Gap                                                                | Why it matters                                                                                                     |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Interaction checks cover only menus, FAQ entries and in-page links | Forms, filters, carts and multi-step flows are not tested. They need a test environment where changes are allowed. |
| No login to the target site                                        | Most staging sites need it                                                                                         |
| One page per scan                                                  | A site needs many scans                                                                                            |
| No visual comparison or accessibility checks                       | Both are common reasons to buy a tool like this                                                                    |
| No scheduled runs or CI trigger                                    | Regression tests are most useful when they run by themselves                                                       |
| Titles and descriptions cannot be edited in the dashboard          | The API already supports it                                                                                        |

## Smaller fixes and optimisations

- **Scan speed:** browser profiles are inspected one after another. Running them in parallel would shorten scans but needs more memory.
- **Unused columns:** `TestRun.baseUrlHash` is never used, and `logPath`, `projectPath` and `screenshotKey` look write-only. Drop them in a migration.
- **Dashboard code:** [workspace/page.tsx](../apps/web/app/workspace/page.tsx) holds the whole interface in one file. Split it before adding features.
- **Status values:** statuses are free text in the database. Use enums.
- **Lint:** `pnpm lint` only runs the type checker. Add ESLint.
- **Stopping a worker while Redis is down** takes until its grace period ends (up to 10 minutes), because the queue waits for Redis.
- **Cancelling a test run:** only scans can be cancelled. A test run always finishes, which can take several minutes.
- **Test time:** a full run of the demo page (81 tests, including the install) took just under 3 minutes. Leave out the tests that do not apply to a profile instead of skipping them, and raise the worker count on larger machines.
