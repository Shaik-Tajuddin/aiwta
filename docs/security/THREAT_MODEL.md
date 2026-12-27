# Local MVP threat model

## Assets

- AI API key in backend `.env`.
- Submitted target URL and any page evidence/screenshots.
- PostgreSQL scan records and generated project artifacts.
- Docker host, local network, and developer workstation.

## Trust boundaries

1. Browser page content is untrusted data and may contain prompt injection.
2. The model provider is an external processor when real AI is enabled.
3. The browser worker and test runner execute outside the API process in containers.
4. The generated project is template-controlled; the model cannot produce source code or shell commands.
5. The UI/API are local single-user tools; there is no account authorization boundary in this MVP.

## Controls implemented

- HTTP/HTTPS-only target validation; URL credentials and sensitive query keys are rejected.
- DNS A/AAAA validation blocks loopback, private, link-local, reserved, and non-routable addresses.
- The browser reaches the network only through an in-process proxy. It validates every destination, including redirects and subresources, and connects to the validated address, which closes the DNS-rebinding gap for proxied traffic. The built-in fixture is allowed by one exact host/port.
- WebRTC could send past the proxy, so pages in the scan and in exported tests do not get it.
- An API bound to loopback answers only to loopback host names, so a website cannot read it by pointing its own name at this machine.
- Writes from any origin other than `APP_URL` are refused. Without `APP_PASSWORD`, the dashboard answers only on loopback host names; with it, every page and API call needs the password.
- User must confirm authorization before creating a scan.
- No form submissions, payment/deletion flows, or arbitrary actions are generated or executed. The only clicks are on menus, FAQ entries and in-page links. Before each one, the egress proxy closes every connection, so a click cannot change anything on a server. Submit buttons, form controls and links that leave the page are never clicked.
- Model receives limited normalized observations, not screenshots, cookies, input values, or storage state; common email/phone/secret patterns are redacted.
- AI output passes Zod schema and evidence-reference validation; executable scenarios are read-only, or clicks that the scan proved it could undo, and require human approval. An AI answer cannot claim a click that the scan did not prove.
- API keys are backend environment variables only; logs do not log keys or prompt text.
- Artifact/project paths are checked against their storage roots; generated project package scripts and dependencies are allowlisted.
- Test runner uses `spawn` with `shell:false`, disables install scripts, and runs in a separate Playwright container.
- Repair proposals are deterministic and narrow: explicit approval, evidence-linked timeout-only patches, two-attempt cap, new project version, and affected-test/profile rerun. Expected assertions are never silently weakened.
- Execution-report ZIPs contain local HTML/JSON reports, logs, screenshots, and traces; download endpoints are marked private/no-store.
- Local database/Redis ports bind to loopback; `.env` and `.local/` are gitignored.

## Residual risks / not production-grade

- Code that escapes the browser would bypass it. Compose alone is not an egress firewall; network-level egress control is required before exposing this to other users.
- `APP_PASSWORD` is one shared secret with no rate limiting, accounts or audit trail, and it needs TLS in front.
- A malicious public page can consume resources or attempt browser exploits. Keep worker concurrency/timeouts bounded and update Playwright promptly.
- Redaction is heuristic; arbitrary PII or secrets in page text/screenshots can be missed. Use non-production test data and review provider data handling before enabling real AI.
- Screenshots and HTML artifacts may include sensitive material. They live in `.local/`; no automatic retention cleanup is implemented yet.
- The test-runner must reach the approved staging host. Request-level checks reduce SSRF risk but do not replace container-level network policy.
- Local API binds to loopback, but local malware or another process running as the same user can access its endpoints and `.env`.
- No encryption-at-rest or secure deletion is provided for local artifacts. Do not store production auth state in this MVP.

## Before any hosted release

Add authentication/authorization, tenant isolation, CSRF/rate limiting, a controlled egress proxy, sandbox resource limits, retention/deletion workflows, encrypted secrets, artifact access control, privacy consent and provider policy review, dependency scanning, audit controls, and external security testing.
