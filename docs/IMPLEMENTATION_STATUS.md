# Implementation status

Updated: 2026-12-27

## Confirmed scope

- Windows-native local MVP with Docker Desktop; no WSL2 requirement in the runbook.
- Next.js dashboard + NestJS API, PostgreSQL/Prisma, Redis/BullMQ, separate Docker browser and test-runner workers.
- Three browser projects: desktop Chromium, mobile Chromium emulation, and mobile WebKit emulation.
- One authorized public/test/staging URL per scan; no product login, target login, imported storage state, crawling, form submission, or external side effects.
- Controlled golden-site fixtures are the primary benchmark. No blanket 100% accuracy claim.
- OpenAI-compatible provider values remain backend-only in `.env`; the built-in test engine is the default and needs no AI.

## Implemented

- pnpm monorepo manifests/lockfile, Windows runbook, Docker Compose services, and a controlled responsive fixture.
- Initial Prisma schema and checked-in PostgreSQL migration for scans, observations, scenarios, artifacts, projects, test runs/results, agent usage, and bounded repair history.
- API endpoints for scan lifecycle, human scenario review, artifact/project/report downloads, test execution, and repair proposal review/rerun.
- Dashboard for scan submission, evidence and responsive findings, scenario approval, project export, execution summary, report download, and repair review.
- Target URL/DNS policy with an exact `host:port` fixture allowlist; browser request routing rechecks redirects and subresources.
- Scenario generation by the built-in engine or an OpenAI-compatible provider, evidence validation, deterministic Playwright project generation, and ZIP export.
- Isolated runner with package/script allowlists, disabled install scripts, per-project results, HTML/JSON reports, screenshots/traces, and downloadable execution-report ZIP.
- Conservative failure classification and an explicit-review repair path. Only eligible evidence-linked locator timeouts can propose increasing the Playwright assertion wait (5 seconds at a time, capped at 15 seconds and two attempts). The expected value/assertion is never changed; an approved repair creates a new project version and reruns only the affected scenario/profile. Other failures remain for human review.

## Validation completed on Windows 11 with Docker Desktop

- `pnpm test`, `pnpm build` and `pnpm lint` pass, including tests that drive real Chromium and WebKit browsers.
- All images build, and the checked-in migration applies to a clean PostgreSQL 18 database.
- Golden fixture through the running app with the built-in engine, no AI, and all three profiles: 27 scenarios; 71 tests passed, 10 skipped because the check does not apply to that profile, 0 failed. An earlier run, before the last changes, had one WebKit click timeout while the machine was also compiling; the rerun passed. The screenshot, project ZIP and report downloads work.
- Repair on a page with a delayed heading: failure, diagnosis, approval and a scoped rerun that ended as `VERIFIED`.
- A real, animation-heavy marketing site with all three profiles: complete screenshots, and 106 tests passed, 14 skipped, 0 failed in about 2 minutes.
- API tests against a real PostgreSQL database: ordering, bulk approval, simultaneous exports and reviews, deleting during a run, and Redis outage.
- Failure cases: HTTP 503 page, deleting a scan while it is inspected, redirect to an internal address, cancelling a running scan, Redis outage, and abandoned runs.

## Not validated

- A real AI provider request. All runs used the built-in engine.
- The ZIP extracted and run by hand on Windows, as in the README checklist. The runner installs and runs the same files in a Linux container.
- A Linux host, a TLS reverse proxy, and the CI workflow on GitHub.

See [CODE_REVIEW.md](CODE_REVIEW.md) for the fixed issues and [IMPROVEMENTS.md](IMPROVEMENTS.md) for what remains.
