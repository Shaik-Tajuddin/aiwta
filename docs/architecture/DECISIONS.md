# MVP architecture decisions

## Confirmed local architecture

- Next.js 15.5.29 dashboard and NestJS 11.1.6 API; TypeScript throughout.
- PostgreSQL 18.7 for records, Redis 7.4.2 + BullMQ for scan/test queues.
- Host-run web/API hot reload; browser inspection and generated-test execution are separate Playwright containers.
- Local filesystem artifacts under `.local/`; PostgreSQL/Redis use named volumes.
- Desktop Chromium, Pixel 7-style Chromium emulation, and iPhone 13-style WebKit emulation.
- A built-in rule engine creates scenarios without AI and is the default. An OpenAI-compatible provider is optional.
- Structured evidence and scenarios are validated with Zod before deterministic code generation.

## Local pilot scope

- One authorized URL per scan; no whole-site crawler.
- Public/controlled staging pages only for the first pilot; no target storage-state import.
- Single local workspace and no product sign-in. No hosted/multi-tenant behavior.
- No automatic form submission, external side effects, or model-generated shell/code execution.
- Human scenario approval before project generation and an explicit run action afterward.
- Failure repair is bounded and reviewed: only evidence-linked assertion timeouts may propose a timeout-only patch, capped at two attempts; the expected assertion is preserved and reruns are scoped.
- Golden fixtures are the initial benchmark; the staging pilot is reviewed by a human.

## Rationale and trade-offs

The owner selected the full local infrastructure baseline so the MVP includes PostgreSQL, Redis, separate browser and test-runner containers, and the export workflow. Account/workspace login and target authentication remain deferred because the first target does not require login and the app is local-only. This resolves the earlier specification's mismatch between “auth required in the MVP” and “auth in Phase 9.”

The AI may interpret redacted, normalized evidence, but does not emit executable TypeScript. The generator uses a versioned template, and the runner verifies the exact package scripts/dependency allowlist before running. This is more deterministic than free-form code generation and limits model output authority.

Repair is deliberately much narrower than a general self-healing agent: deterministic diagnosis can propose only an assertion-timeout increase when an approved, evidence-linked locator timed out. The expected value is never changed. A user must approve the patch, it creates a new project version, and only the affected scenario/browser project is rerun. The default maximum is two attempts; other failure classes remain `needs_review`. This keeps the repair workflow present without allowing the model to silently weaken tests.

The API validates the initial URL. Browsers then reach the network only through an in-process forward proxy (`packages/security`), because Playwright's request routing does not see redirects. The proxy connects to the address it validated, so a second DNS answer cannot redirect it. Exported projects contain the same compiled module, so the two policies cannot drift apart. This MVP is not a safe public service.

The scan runs each generated locator against the live page and offers only checks that already pass. Redacted or truncated text is never used as an expected value.

The engine may click menus, FAQ entries and in-page links. The scan and the exported projects share one compiled module for this (`page-checks.ts`), so a click is always made with the network cut, and a check that passed in the scan is the same check later. The scan clicks a throwaway copy of the page to keep the evidence clean.

The containerised app is single-tenant with one optional shared password. Accounts and roles remain deferred.

## Deferred

- Imported Playwright storage-state profiles and guided login.
- Product accounts, workspaces, and multi-tenancy.
- AI-generated repairs beyond the reviewed, timeout-only patch; changing locators or expected behavior remains manual.
- Real-device mobile execution, full WCAG conformance, and visual-diff testing.
- Cloud hosting, S3, Kubernetes, and production egress controls.
