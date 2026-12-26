# Code review findings

- **Date:** 2026-12-27
- **Scope:** the whole initial commit (`f069a87` on `main`)
- **Result:** 25 findings, 3 of them security issues
- **Status on 2026-12-27:** all 25 completed, plus the extra problems listed below. This describes the branch `fix/code-review-and-deploy-baseline`, which starts from `f069a87`. The `develop` branch has moved on separately and still has some of these issues.

The descriptions below explain each original problem. Line numbers refer to `f069a87`, so they no longer match the current code. For remaining work, see [IMPROVEMENTS.md](IMPROVEMENTS.md).

## Summary

| #   | Area           | Problem                                                 | Status    | How it was checked                                                              |
| --- | -------------- | ------------------------------------------------------- | --------- | ------------------------------------------------------------------------------- |
| 1   | Generator      | Generated projects do not compile                       | Completed | Exported project compiled and run in a test, and in Docker                      |
| 2   | Browser worker | Every scan fails while collecting evidence              | Completed | Docker run: scan captured all 3 profiles                                        |
| 3   | Test runner    | Browsers cannot launch in Docker                        | Completed | Docker run: 28 passed, 0 failed                                                 |
| 4   | Test runner    | Test results are never recorded                         | Completed | Test on a real Playwright report, and in Docker                                 |
| 5   | API            | Screenshot, ZIP and report downloads return 404         | Completed | Docker run: screenshot, ZIP and report downloaded                               |
| 6   | Tooling        | Shared packages are not built on Windows                | Completed | Root scripts run on Windows                                                     |
| 7   | API            | API fails to start on the second run                    | Completed | API built and checked twice in a row, then started                              |
| 8   | **Security**   | Redirects bypass the private-address policy             | Completed | Real-browser test in Chromium and WebKit, and in Docker                         |
| 9   | **Security**   | Unauthenticated API is reachable from the local network | Completed | Address in the start scripts; password guard probed in Docker                   |
| 10  | **Security**   | CORS trusts any hyphenated `*.e2b.app` origin           | Completed | Docker run: foreign origin gets 403                                             |
| 11  | Dashboard      | Older scans cannot be kept open                         | Completed | Checked in a browser on the running app                                         |
| 12  | API            | Cancelling a running scan returns 500                   | Completed | Docker run: scan stayed cancelled after the worker finished                     |
| 13  | Browser worker | One long link or label fails the scan                   | Completed | Real-browser test                                                               |
| 14  | AI provider    | Large pages fail with a real provider                   | Completed | Unit test                                                                       |
| 15  | AI provider    | Prompt omits fields the schema requires                 | Completed | **Not tested with a real AI provider**; unit test covers partly invalid answers |
| 16  | Repair         | Generated tests carry unknown scenario IDs              | Completed | Docker run: repair proposed for the right scenario                              |
| 17  | Repair         | Real Playwright timeouts are not recognised             | Completed | Test on real Playwright errors, and in Docker                                   |
| 18  | Contracts      | Logs are cut to 500 characters                          | Completed | Unit test on a log of over 1 MB                                                 |
| 19  | Generator      | Steps run on the wrong browser profile                  | Completed | Exported-project test                                                           |
| 20  | Generator      | Duplicate elements fail strict mode                     | Completed | Exported-project test                                                           |
| 21  | Generator      | Placeholder-only fields are never found                 | Completed | Real-browser and exported-project tests                                         |
| 22  | Browser worker | Redacted text becomes the expected value                | Completed | Unit and real-browser tests                                                     |
| 23  | Browser worker | Error pages are scanned as real pages                   | Completed | Real-browser test, and in Docker                                                |
| 24  | Test runner    | A run can show the previous run's results               | Completed | **Fixed, not tested separately**                                                |
| 25  | Test runner    | A late error leaves a project stuck                     | Completed | Docker run: stuck and lost runs closed, project usable again                    |

## Extra problems found while fixing

| Problem                                                                                       | Status    | How it was checked                                     |
| --------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------ |
| Worker images could not be built, because the Playwright image has no `corepack`              | Completed | Images built                                           |
| The limit of 256 processes made WebKit crash during test runs                                 | Completed | Peak was 329 with the limit at 1024; no crash          |
| The API and workers used different users, so shared files could be unwritable on Linux        | Completed | Runs in Docker Desktop; **not tested on a Linux host** |
| Other websites could trigger actions such as "cancel", because such requests skip CORS checks | Completed | Foreign origin gets 403                                |
| A page stuck in a script blocked the scan worker                                              | Completed | Real-browser test                                      |
| Two quick clicks could start two runs in one folder                                           | Completed | Second request refused                                 |
| Starting a run while Redis was down could hang                                                | Completed | Clear error after 5 seconds                            |
| A repeated scan job could erase reviewed scenarios                                            | Completed | **Not tested separately**                              |
| Headings in non-Latin scripts were merged into one scenario                                   | Completed | Unit test                                              |
| Fixed ports clashed with other local projects                                                 | Completed | Ran next to another project                            |

## Main flow blockers

### 1. Generated projects do not compile

**Where:** [packages/code-generator/src/index.ts:112](../packages/code-generator/src/index.ts#L112) (reproduced)

The generator writes `scenarios.json` to the project root, but `tests/generated.spec.ts` imports `./scenarios.json`, which resolves to `tests/scenarios.json`.

**Effect:** type-checking fails with "Cannot find module", so no test runs in the app or in the downloaded ZIP.

**Fix:** write the file as `tests/scenarios.json`, or import `../scenarios.json`. If the file moves, update the unit test that asserts the root location.

### 2. Every scan fails while collecting evidence

**Where:** [apps/browser-worker/src/main.ts:43](../apps/browser-worker/src/main.ts#L43)

The worker runs under `tsx`, which wraps the inner functions `visible` and `nameOf` in a `__name` helper that exists only in Node. `page.evaluate` sends that code to the browser.

**Effect:** the browser throws `ReferenceError: __name is not defined`, and the scan is marked FAILED with no observations.

**Fix:** run the compiled `tsc` output instead of `tsx`, pass the extraction code as a string, or define `__name` in the page first.

### 3. Browsers cannot launch in the Docker test runner

**Where:** [apps/test-runner/src/main.ts:103](../apps/test-runner/src/main.ts#L103)

The child environment omits `PLAYWRIGHT_BROWSERS_PATH`, which the Playwright base image sets to `/ms-playwright`.

**Effect:** Playwright looks in an empty cache folder, and every test fails with "Executable doesn't exist".

**Fix:** pass `PLAYWRIGHT_BROWSERS_PATH` through when it is set.

### 4. Test results are never recorded

**Where:** [apps/test-runner/src/main.ts:45](../apps/test-runner/src/main.ts#L45) (reproduced)

`collectResults` reads `suite.tests`, but Playwright's JSON report nests tests under `suite.specs[].tests[]` and puts the title on the spec.

**Effect:** passing runs show 0/0, failing runs show one generic error, and every repair rerun fails with "expected exactly one test result, received 0".

**Fix:** iterate `suite.specs`, take the title from `spec.title`, and add a test that uses a real report.

### 5. Downloads return 404 with the default settings

**Where:** [apps/api/src/artifacts.controller.ts:21](../apps/api/src/artifacts.controller.ts#L21), and [projects.controller.ts](../apps/api/src/projects.controller.ts) lines 18 and 27

Express ignores dotfiles by default, and the absolute path contains the `.local` directory.

**Effect:** screenshots, project ZIPs and execution reports return 404 even though the files exist.

**Fix:** pass `{ dotfiles: 'allow' }`, or a `root` option with a relative path, in all three places.

### 6. Shared packages are not built on Windows

**Where:** [package.json:14](../package.json#L14)

The scripts wrap pnpm filters in single quotes, which `cmd.exe` passes through literally, so `'./packages/**'` matches nothing. `build`, `lint`, `typecheck` and `test` are affected too.

**Effect:** on a clean Windows checkout, `pnpm dev` creates no `packages/*/dist`, so the API cannot resolve the shared packages. `pnpm test` runs no package tests.

**Fix:** use escaped double quotes around every filter.

### 7. The API fails to start on the second run

**Where:** [apps/api/tsconfig.build.json:11](../apps/api/tsconfig.build.json#L11)

`incremental: true` writes its build-info file outside `dist`, while Nest's `deleteOutDir` removes only `dist`.

**Effect:** on the next run TypeScript sees no changes and emits nothing, and Node fails because `dist/main` does not exist.

**Fix:** set `incremental` to `false`, or point `tsBuildInfoFile` inside `dist`.

## Security

### 8. Redirects bypass the private-address policy

**Where:** [apps/browser-worker/src/main.ts:107](../apps/browser-worker/src/main.ts#L107), and the generated fixture in [code-generator/src/index.ts:69](../packages/code-generator/src/index.ts#L69)

Playwright calls the `context.route` handler only for the first URL of a request, not for the redirects that follow. The threat model says redirects are re-checked.

**Effect:** a public page can redirect the scanner to an internal address such as `169.254.169.254` or `postgres:5432`. The response is saved as evidence and may be sent to the AI provider.

**Fix:** follow redirects manually and validate each hop (for example `route.fetch({ maxRedirects: 0 })`), or enforce the policy in an egress proxy. Block service workers as well.

### 9. The unauthenticated API is reachable from the local network

**Where:** [apps/web/package.json:6](../apps/web/package.json#L6)

The dashboard listens on `0.0.0.0` and proxies `/api/*` to the loopback-only API, although the docs say the API is local only.

**Effect:** another device on the same network can read scans and evidence, create scans, approve scenarios and start test runs.

**Fix:** bind the dashboard to `127.0.0.1` in both `dev` and `start`.

### 10. CORS trusts any hyphenated `*.e2b.app` origin

**Where:** [apps/api/src/main.ts:28](../apps/api/src/main.ts#L28)

E2B sandbox hostnames are available to any E2B customer.

**Effect:** if a developer running the API visits a hostile E2B page, its script can read scan data and trigger actions, unless the browser blocks local-network requests.

**Fix:** remove the pattern, or allow one exact origin from an environment variable.

## Scan and dashboard reliability

### 11. Older scans cannot be kept open

**Where:** [apps/web/app/page.tsx:66](../apps/web/app/page.tsx#L66)

`refresh` depends on `selectedId`, so each selection re-runs the effect, which calls `refresh(null)` and selects the newest scan.

**Effect:** clicking an older scan jumps back to the newest one. "New scan" is undone the same way.

**Fix:** auto-select the newest scan only once on mount, and have the effect refresh the current selection.

### 12. Cancelling a running scan returns 500

**Where:** [apps/api/src/scans.service.ts:171](../apps/api/src/scans.service.ts#L171)

BullMQ's `job.remove()` throws when a worker holds the job lock, so the CANCELLED update never runs.

**Effect:** the dashboard shows an unexpected error and the scan runs to completion.

**Fix:** set CANCELLED first and tolerate a locked job. Make the worker's later status updates conditional on the scan not being cancelled.

### 13. One long link, button or label fails the scan

**Where:** [apps/browser-worker/src/main.ts:77](../apps/browser-worker/src/main.ts#L77)

Names and labels are trimmed to 300 characters, but the schema allows 200. Page titles are trimmed to 500, but the schema allows 300.

**Effect:** a card-style link with more than 200 characters of text marks the scan FAILED with a raw validation error.

**Fix:** trim to the schema limits before parsing, ideally with shared constants.

### 14. Large pages fail with a real AI provider

**Where:** [packages/ai-provider/src/index.ts:67](../packages/ai-provider/src/index.ts#L67)

Evidence over the character limit is cut mid-JSON and then passed to `JSON.parse`.

**Effect:** the scan fails before any request is sent. About 100 controls across two or three viewports can be enough.

**Fix:** drop headings and controls until the serialized evidence fits.

### 15. The AI prompt omits fields the schema requires

**Where:** [packages/ai-provider/src/index.ts:108](../packages/ai-provider/src/index.ts#L108)

The prompt describes the output only as `{"scenarios":[...]}`. The strict schema also requires `id`, `scenarioKey`, `category`, `priority`, `expectedResults` and more.

**Effect:** sensible model answers are likely to be rejected with `AI_OUTPUT_SCHEMA_INVALID`.

**Fix:** list every field and its allowed values in the prompt, or send a JSON schema as the response format.

### 23. Error pages are scanned as real pages

**Where:** [apps/browser-worker/src/main.ts:121](../apps/browser-worker/src/main.ts#L121)

The `page.goto` response is ignored, and Playwright does not throw for HTTP 404 or 500.

**Effect:** a scan during an outage offers tests that pass while the site is down and fail once it recovers.

**Fix:** check `response.ok()`, then fail the scan or generate no scenarios from that observation.

## Generated test accuracy

### 19. Steps run on the wrong browser profile

**Where:** [packages/code-generator/src/index.ts:38](../packages/code-generator/src/index.ts#L38)

The step loop checks the scenario's combined viewport list instead of the step's own list.

**Effect:** desktop runs look for mobile-only elements and the reverse, so correct pages fail.

**Fix:** check `step.viewportProjectIds.includes(testInfo.project.name)`.

### 20. Duplicate elements fail strict mode

**Where:** [packages/code-generator/src/index.ts:42](../packages/code-generator/src/index.ts#L42)

Locators match by role and name only, and the scan does not flag duplicates.

**Effect:** a "Home" link in both header and footer fails with a strict mode violation.

**Fix:** detect duplicate names per viewport and skip or disambiguate them, or assert that at least one match is visible.

### 21. Placeholder-only fields are never found

**Where:** [packages/code-generator/src/index.ts:43](../packages/code-generator/src/index.ts#L43)

The worker records a placeholder or `title` as the field's name, but the test uses `getByLabel`.

**Effect:** the test for `<input placeholder="Email">` always times out.

**Fix:** record where the name came from and generate a matching locator, such as `getByPlaceholder`.

### 22. Redacted text becomes the expected value

**Where:** [apps/browser-worker/src/main.ts:79](../apps/browser-worker/src/main.ts#L79), also lines 81, 86 and 87

Emails, phone numbers and some date ranges are redacted before storage, and the placeholder is then used in the assertion.

**Effect:** a test expects text such as `[redacted-email]` and fails on every run.

**Fix:** do not create executable scenarios from text that redaction changed.

## Test runs and repair

### 16. Generated tests carry unknown scenario IDs

**Where:** [apps/api/src/scans.service.ts:113](../apps/api/src/scans.service.ts#L113)

Re-validating approved scenarios gives each one a new ID, and those IDs go into the test titles.

**Effect:** failure diagnosis cannot find the scenario, so it never proposes a patch.

**Fix:** keep the stored ID, for example by mapping it back by `scenarioKey`.

### 17. Real Playwright timeouts are not recognised

**Where:** [packages/scenario-engine/src/index.ts:129](../packages/scenario-engine/src/index.ts#L129)

Playwright's error text contains terminal colour codes, and title failures print `toHaveTitle(expected)`. The pattern expects plain text and empty parentheses.

**Effect:** proposals stay at NEEDS_REVIEW with no patch.

**Fix:** strip ANSI codes, allow an argument in the parentheses, and test with captured Playwright errors.

### 18. Logs are cut to 500 characters

**Where:** [packages/contracts/src/index.ts:122](../packages/contracts/src/index.ts#L122)

`redactSensitiveText` always ends with `.slice(0, 500)`, and callers use it for whole logs, stack traces and repair error text.

**Effect:** the saved log usually stops before the actual failure.

**Fix:** remove the slice and let each caller apply its own limit. Check every caller, because some rely on it to satisfy schema or column limits.

### 24. A run can show the previous run's results

**Where:** [apps/test-runner/src/main.ts:126](../apps/test-runner/src/main.ts#L126)

Runs share one project directory, and old reports are not deleted first.

**Effect:** if a run is killed before writing its report, the previous run's results are stored under the new run.

**Fix:** delete `reports` and `test-results` before each run, and treat a missing results file as a failure.

### 25. A late error leaves a project stuck

**Where:** [apps/test-runner/src/main.ts:156](../apps/test-runner/src/main.ts#L156)

Writing the log and the final status happens outside any `try/catch`, and the job has only one attempt.

**Effect:** a full disk or database error leaves the run at RUNNING forever, and later attempts return `PROJECT_NOT_READY`.

**Fix:** wrap the whole run so any error marks the run and project FAILED, and reconcile stale RUNNING rows when the worker starts.
