# AI Web Test Architect — local MVP

A local-first app for inspecting **one authorized webpage at a time**, reviewing evidence-backed scenarios, and generating a standalone Playwright TypeScript project. For development, the UI and API run on your machine and everything else runs in Docker. You can also run the whole app in containers; see [Run everything in containers](#run-everything-in-containers).

> **Accuracy:** No claim of 100% accuracy is made. A rendered page cannot reveal hidden product rules. The MVP gates executable checks on browser evidence and human approval, and uses controlled golden fixtures to measure reliability.

## Current MVP scope

- Next.js dashboard + NestJS API.
- PostgreSQL 18 and Redis/BullMQ via Docker Compose.
- Separate Playwright browser and test-runner containers.
- Desktop Chromium, Android-style Chromium, and iOS-style WebKit emulation.
- One URL per scan; public/controlled staging targets only. No product sign-in, target login import, crawling, form submission, or external side effects in this first local cut.
- Optional user-provided acceptance criteria; AI-generated structured scenarios are matched back to captured evidence.
- A built-in [test engine](docs/TEST_ENGINE.md) that creates the scenarios without AI, or an optional OpenAI-compatible provider. API keys stay in backend `.env`.
- Human approval before project generation; explicit action before test execution.
- Independent ZIP project with Playwright config, reports, and a local proxy that refuses private addresses.

## Prerequisites (Windows native)

- Windows 11 with Docker Desktop installed and running. WSL2 is **not** required by this MVP's runbook.
- Node.js 22 LTS or newer (the code supports Node 20.9+; use a currently patched supported release).
- Corepack + pnpm 9.15.9.
- Git and PowerShell.

The uploaded blueprint assumes Windows 11 + WSL2. This implementation instead uses a Windows-native Node workflow because that is the environment selected for the local pilot. Docker Desktop still provides the database and isolated browser/test workers.

## First run (PowerShell)

From the repository root:

```powershell
corepack enable
corepack prepare pnpm@9.15.9 --activate
corepack pnpm install
Copy-Item .env.example .env
New-Item -ItemType Directory -Force .local | Out-Null
# Or: corepack pnpm ensure:local-data  (also grants Windows ACLs for Docker workers)
```

Edit `.env` before starting services:

1. Replace `POSTGRES_PASSWORD` with a unique local password.
2. Put the same password in both `DATABASE_URL` and `DATABASE_URL_DOCKER`.
3. For a real AI call, set `AI_PROVIDER=openai-compatible`, `AI_BASE_URL` to the provider's API root, `AI_MODEL` to the exact model ID, and `AI_API_KEY` to your key. **Do not put the key in the browser or commit `.env`.**
4. Leave `AI_PROVIDER=engine` to use the built-in test engine, which needs no key and makes no AI calls.
5. Edit `AI_SYSTEM_PROMPT` in `.env` to change the default scenario-generation system prompt. On **New scan**, use **Your intent** → **Prompt** to compose an editable per-scan override; leave the prompt field blank to keep the `.env` default.

Start the local infrastructure and prepare the database:

```powershell
# One-shot: .env (if missing) → infra → migrate/seed → workers → web+API
corepack pnpm start

# Or the same steps individually:
corepack pnpm infra:up
corepack pnpm db:generate
corepack pnpm db:migrate
corepack pnpm db:seed
corepack pnpm workers:up
corepack pnpm dev
```

Open **http://localhost:3000**. The UI proxies `/api/*` to the local API; browser code does not call a hard-coded localhost API port.

If a port is already used by another project, change `POSTGRES_PORT`, `REDIS_PORT` or `PORT` in `.env`, and update the same port in `DATABASE_URL`, `REDIS_URL` or `APP_URL`.

### Run everything in containers

After creating `.env` as above:

```powershell
corepack pnpm app:up      # builds images, applies migrations, starts all services
corepack pnpm app:down    # stops them; keeps the data
```

Open the address in `APP_URL` (default http://localhost:3000). To open the app from any other address, first:

1. Set `APP_PASSWORD` to a long random value. The browser asks for it; any user name works. If `WEB_BIND` is not a loopback address and there is no password, the dashboard refuses every request.
2. Set `APP_URL` to the exact `https://` address users open. Writes from any other origin are refused.
3. Put a reverse proxy with TLS in front of the dashboard. Basic authentication without TLS exposes the password.

Read [docs/IMPROVEMENTS.md](docs/IMPROVEMENTS.md) before exposing the app beyond your own machine.

### Built-in golden fixture

- Open **http://localhost:3010** in your browser to view the fixture.
- In the dashboard, click **Use fixture**. It submits `http://golden-site:8080`, the Compose service name reachable from the browser worker. This exact host/port is pre-allowlisted for the fixture only.
- The fixture is intentionally controlled and includes responsive navigation, headings, links, a reversible `<details>` FAQ, and a responsive layout. It performs no purchases, sends, or form submissions. The dashboard defaults to all three browser profiles; leave Desktop, Mobile Android, and Mobile iOS selected for the golden acceptance run.

For an owned public/staging page, enter its HTTPS URL and confirm authorization.

### Windows acceptance checklist

Keep `AI_PROVIDER=engine` for this pass so no provider request is made.

1. Confirm PostgreSQL, Redis, and the fixture are healthy, then apply and check the migration/seed:
   ```powershell
   docker compose ps
   corepack pnpm db:migrate
   corepack pnpm db:seed
   corepack pnpm workers:up
   docker compose --profile workers ps
   ```
   The browser and test-runner workers should remain running. If a service is unhealthy, inspect `corepack pnpm docker:logs` before continuing.
2. Open the dashboard, keep all three profiles selected, submit the built-in fixture, review the captured observations and scenarios, approve at least one evidence-backed scenario, and generate the project.
3. Download the generated project ZIP from the dashboard. Start a test run and wait for it to finish. Download the execution-report ZIP and verify it contains `runner.log`, `reports/results.json`, and the HTML report under `reports/html/`. Screenshots/traces are included when the run produced them.
4. Clean-room check the exported project using the ZIP downloaded in step 3. The fixture is exposed to the host at `127.0.0.1:3010`:
   ```powershell
   $projectZip = Read-Host "Path to the downloaded project ZIP"
   $cleanRoom = Join-Path $env:TEMP ("aiwta-clean-" + [guid]::NewGuid().ToString("N"))
   Expand-Archive -LiteralPath $projectZip -DestinationPath $cleanRoom
   Push-Location $cleanRoom
   $env:BASE_URL = "http://127.0.0.1:3010"
   $env:DEV_TARGET_ALLOWLIST = "127.0.0.1:3010"
   npm install --ignore-scripts --no-audit --no-fund
   npx playwright install chromium webkit
   npm run typecheck
   npm test
   Pop-Location
   ```
   The generated ZIP's README also explains the required environment variables. The project does not load `.env` automatically.
5. Validate repair separately only with an authorized, controlled page that produces a reproducible timeout for an approved evidence-backed assertion. Diagnosis must propose only a bounded timeout increase; after approval, verify the original project is unchanged and the rerun contains exactly the affected scenario/profile. If no eligible timeout occurs, record repair runtime acceptance as pending—do not change the expected assertion to manufacture a pass.

A clean-room ZIP run, report download, and repair rerun are separate acceptance checks; passing typecheck/tests/build alone does not complete them. Private, loopback, link-local, reserved, and metadata IPs are blocked by default. Do not add arbitrary hosts to `DEV_TARGET_ALLOWLIST`.

## Workflow

1. Submit a URL, optional acceptance criteria, selected browser profiles, and the authorization confirmation.
2. The isolated browser worker captures title, visible headings/controls, screenshots, console errors, viewport dimensions, and a basic overflow heuristic. Each viewport gets a fresh context.
3. The configured provider creates a small set of conservative structured scenarios from redacted observations. The server validates schema and evidence references; unsupported assertions are dropped or marked for review.
4. Review each scenario: its result, link destination and browser profiles. Approve the checks you want, or approve every scenario marked ready at once and undo the ones you do not want. Scenarios without full evidence cannot be approved.
5. Generate the project ZIP. The generator uses a versioned deterministic template; the model does not emit executable source code.
6. Optionally run the reviewed tests in the isolated test-runner container. Results are stored per browser project and run; download the execution-report ZIP for the HTML/JSON report, logs, screenshots, and traces.
7. If tests fail, request a failure diagnosis. Only an evidence-linked assertion timeout increase (5-second steps, capped at 15 seconds and two attempts) can be proposed automatically. You must approve it; the original project remains unchanged and the rerun is scoped to the affected scenario and browser profile. Other failures remain `needs_review`. The default budget is two attempts; set `MAX_REPAIR_ATTEMPTS=0` in `.env` to disable proposals.

## Useful commands

```powershell
corepack pnpm start                   # Full local bootstrap + web/API
corepack pnpm dev                     # Web + API only (infra/workers already up)
corepack pnpm dev:web                 # Dashboard only
corepack pnpm dev:api                 # API only; requires PostgreSQL and Redis
corepack pnpm infra:up                # PostgreSQL, Redis, and golden fixture
corepack pnpm workers:up              # Start/recreate workers (reuses image; picks up .env)
corepack pnpm workers:build           # Rebuild worker image (deps/Playwright/packages changed)
corepack pnpm workers:down
corepack pnpm docker:logs
corepack pnpm typecheck
corepack pnpm test                    # First run: pnpm --filter @aiwta/browser-worker exec playwright install chromium webkit
                                      # API tests need TEST_DATABASE_URL: a migrated database they may write to
corepack pnpm build
corepack pnpm infra:down              # Stop services; keeps database volumes
```

Remove local database/Redis volumes **only if you intend to delete their data**:

```powershell
docker compose down -v
```

## Local AI configuration

`.env.example` is safe to commit and contains placeholders only. To use an OpenAI-compatible provider:

```dotenv
AI_PROVIDER=openai-compatible
AI_BASE_URL=https://your-provider.example/v1
AI_MODEL=your-exact-model-id
AI_API_KEY=your-secret-key
```

For a local HTTP model endpoint (for example Ollama), HTTP is allowed only for loopback (`localhost`, `127.0.0.1`, `::1`) and Docker Desktop’s host gateway (`host.docker.internal`). Scenario generation runs inside the browser-worker container, so point `AI_BASE_URL` at the host from Docker:

```dotenv
AI_PROVIDER=openai-compatible
AI_BASE_URL=http://host.docker.internal:11434/v1
AI_MODEL=qwen3.5:2b
AI_API_KEY=ollama
AI_REQUEST_TIMEOUT_MS=180000
AI_REASONING_EFFORT=none
```

Pull the model with `ollama pull qwen3.5:2b`, keep Ollama running on the host, then recreate workers (`corepack pnpm workers:up`) so they pick up `.env`. `AI_API_KEY` is still required; any non-empty dummy value works for Ollama. Set `AI_REASONING_EFFORT=none` for Qwen3.5 so thinking is off and the answer lands in `message.content` (leave it unset for providers that reject that field with HTTP 400). After any AI_* change in `.env`, recreate workers — running containers keep the old env. The API key is read only by the backend worker. The app records provider/model and token usage when returned, never the key or prompt contents.

Only sanitized page observations and your optional requirements are sent to the AI provider. Email-like strings, phone-like strings, long numbers, likely bearer/API secrets, query strings, field values, cookies, and storage state are excluded or redacted. This is best-effort redaction—not a guarantee that all personal data can be identified. Use test/staging content, not customer data.

## Security notes and current limitations

- The user must affirm ownership/authorization. Forms are never submitted. The scan and the exported tests may open menus and FAQ entries and follow in-page links, but only after the page is cut off from the network.
- The dashboard, API, PostgreSQL and Redis bind to loopback by default. There are no user accounts; an optional shared password (`APP_PASSWORD`) protects the containerised app.
- All HTTP(S) and WebSocket traffic from the browser goes through an in-process proxy that validates every destination, including redirects, and connects only to the address it validated. WebRTC is removed from the pages because it would bypass that proxy. There is no network-level egress firewall; never expose this local worker to untrusted users.
- Docker Compose is for local development, not a production network firewall. No cloud hosting is included.
- API and browser logs redact common sensitive patterns, but screenshots can still contain sensitive content. Use staging data and delete `.local/` when finished.
- Test code is created from validated, approved scenario data and executed in a separate container; package install scripts are disabled. Bounded repair only adjusts the Playwright assertion wait and never changes the expected value; each patch is reviewed and versioned. Do not manually add arbitrary code/dependencies to `.local/projects` and run them through the worker.
- Imported target authentication, multi-user accounts, repair agents, real-device testing, full accessibility conformance, and visual-diff testing remain deferred.

## Troubleshooting

- **`docker compose` is unavailable:** Start Docker Desktop, wait for its engine, then retry `corepack pnpm infra:up`.
- **API says PostgreSQL is unavailable:** Check `docker compose ps` and `docker compose logs postgres`; verify the two database URLs and password match.
- **Scan remains queued:** Check `docker compose logs browser-worker`; confirm `corepack pnpm workers:up` started successfully and Redis is healthy.
- **`EACCES: permission denied, mkdir '/workspace/.local/...'`:** Docker workers run as `pwuser` (uid 999) against a Windows bind mount. Stop workers (`corepack pnpm workers:down`), run `corepack pnpm ensure:local-data`, recreate the top-level dirs if they are still locked (`artifacts` / `projects` / `private` under `.local`), then `corepack pnpm workers:up`.
- **Scan reports a blocked URL:** Use an HTTPS public/staging host. Local/private hosts are blocked unless one exact host:port is deliberately added to `DEV_TARGET_ALLOWLIST`.
- **AI reports a missing model/key:** Set `AI_PROVIDER=openai-compatible`, `AI_BASE_URL`, `AI_MODEL`, and `AI_API_KEY` in `.env`, then restart the worker with `corepack pnpm workers:up`.
- **The model returns invalid output:** The scenario contract rejects it; no tests are generated from unvalidated output. Check provider compatibility and worker logs, not the API key value.
- **A scan cannot be deleted on Linux with `pnpm start`:** the workers run as user 1001. Set `APP_UID` in `.env` to the output of `id -u` and recreate the workers.
- **Browser descriptor error:** Both workers share `aiwta-playwright-worker:local` (Playwright 1.65.2, Chromium + WebKit only — no Firefox). Rebuild with `corepack pnpm workers:build` after dependency changes.
- **`workers:up` feels slow / reinstalls deps:** That only happens on image rebuild. Use `workers:up` for env/restart (no rebuild). Use `workers:build` when lockfile, Dockerfile, packages, or worker source need a new image.

## Project status

See [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md) for implemented features, validation run, and environment blockers. See [`docs/architecture/DECISIONS.md`](docs/architecture/DECISIONS.md) and [`docs/security/THREAT_MODEL.md`](docs/security/THREAT_MODEL.md) for the updated MVP decisions and risks.
