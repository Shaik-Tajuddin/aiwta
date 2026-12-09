# Implementation status

Updated: 2026-12-09

## Confirmed scope

- Windows-native local MVP with Docker Desktop; no WSL2 requirement in the runbook.
- Next.js dashboard + NestJS API, PostgreSQL/Prisma, Redis/BullMQ, separate Docker browser and test-runner workers.
- Three browser projects: desktop Chromium, mobile Chromium emulation, and mobile WebKit emulation.
- One authorized public/test/staging URL per scan; no product login, target login, imported storage state, crawling, form submission, or external side effects.
- Controlled golden-site fixtures are the primary benchmark. No blanket 100% accuracy claim.
- OpenAI-compatible provider values remain backend-only in `.env`; the deterministic mock is the safe default.

## Implemented

- pnpm monorepo manifests/lockfile, Windows runbook, Docker Compose services, and a controlled responsive fixture.
- Initial Prisma schema and checked-in PostgreSQL migration for scans, observations, scenarios, artifacts, projects, test runs/results, agent usage, and bounded repair history.
- API endpoints for scan lifecycle, human scenario review, artifact/project/report downloads, test execution, and repair proposal review/rerun.
- Dashboard for scan submission, evidence and responsive findings, scenario approval, project export, execution summary, report download, and repair review.
- Target URL/DNS policy with an exact `host:port` fixture allowlist; browser request routing rechecks redirects and subresources.
- Sanitized evidence-first mock/OpenAI-compatible scenario generation, evidence validation, read-only deterministic Playwright project generation, and ZIP export.
- Isolated runner with package/script allowlists, disabled install scripts, per-project results, HTML/JSON reports, screenshots/traces, and downloadable execution-report ZIP.
- Conservative failure classification and an explicit-review repair path. Only eligible evidence-linked locator timeouts can propose increasing the Playwright assertion wait (5 seconds at a time, capped at 15 seconds and two attempts). The expected value/assertion is never changed; an approved repair creates a new project version and reruns only the affected scenario/profile. Other failures remain for human review.

## Validation completed in the workspace

- `corepack pnpm install --frozen-lockfile` succeeded; the lockfile is current.
- Prisma schema validation and Prisma Client generation passed with a local placeholder `DATABASE_URL`.
- `prisma migrate diff --from-empty --to-schema-datamodel` matches the checked-in initial migration. The migration has **not** been applied to a database.
- `corepack pnpm typecheck` passed for all packages and apps.
- `corepack pnpm test` passed: 19 unit tests across contracts, security, storage, scenario-engine, code-generator, and AI-provider packages. Tests include relative artifact-root resolution, explicit assertion-timeout parsing, ZIP entries, and storage-boundary checks.
- `corepack pnpm build` passed, including NestJS, both workers, and the Next.js production build.
- `corepack pnpm lint` passed (TypeScript no-emit checks).

## Still required on the owner's Windows/Docker Desktop machine

The execution environment used for this build has no Docker CLI, PostgreSQL, Redis, or installed browser binaries. Therefore these are **not yet validated**:

- Docker Compose health and worker image builds.
- Applying the checked-in migration to PostgreSQL 18 and seeding a clean database.
- Golden-site browser capture through all three projects.
- Full test-runner job, HTML/JSON report collection, screenshot/trace ZIP download, and bounded repair rerun.
- A clean-room extraction/install/Playwright execution of the exported ZIP.
- A real provider request (provider endpoint/model/key are intentionally unset).

Use the PowerShell acceptance flow in `README.md`; keep `AI_PROVIDER=mock` for the first end-to-end fixture run. The real provider call can be validated later after the owner supplies local `.env` values. The MVP should not be marked end-to-end complete until the Docker golden-fixture flow and clean-room ZIP run pass.
