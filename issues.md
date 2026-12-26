# MASTER PROMPT: Complete Dependency Deduplication, Codebase Cleanup & Application Performance Optimization

Act as a Principal Software Architect, Senior Node.js/TypeScript Engineer, Frontend Performance Engineer, DevOps Engineer, and Application Optimization Specialist.

Your task is to analyze and optimize the existing Playwright AI application codebase to make it **lighter, faster to install, faster to start, faster to load, and more efficient at runtime**, without breaking existing functionality.

This is an existing application. Do not rebuild it from scratch or introduce unnecessary architectural complexity.

## 1. Primary Objectives

Optimize the entire codebase with the following priorities:

1. Identify and eliminate duplicate dependencies.
2. Remove unused and unnecessary dependencies.
3. Consolidate compatible package versions across the monorepo.
4. Remove unused source files, components, utilities, and redundant implementations.
5. Reduce frontend JavaScript bundle size.
6. Improve frontend initial loading and rendering performance.
7. Reduce backend application startup time.
8. Optimize API, database, Redis, and service initialization.
9. Optimize Playwright browser workers and test execution.
10. Reduce Docker image size and build time.
11. Reduce unnecessary memory and CPU consumption.
12. Preserve all existing business functionality and application architecture.

**Overall objective: achieve measurable performance improvements with minimal code and dependency overhead.**

## 2. Analyze the Entire Repository

Before making any changes, inspect the complete repository.

Analyze:

- Root and workspace `package.json` files.
- All application-level package manifests.
- All shared package manifests.
- Dependency lockfiles.
- Source code and imports.
- Static and dynamic imports.
- Exports and re-exports.
- Circular dependencies.
- TypeScript configurations.
- Build and bundler configurations.
- ESLint and Prettier configurations.
- Environment configurations.
- Dockerfiles and Docker Compose.
- Database and Redis integrations.
- API modules and services.
- Frontend components and routes.
- Playwright browser and test-runner implementations.
- AI provider integrations.
- Background jobs and queues.
- Test files and scripts.
- CI/CD workflows.

Do not assume a dependency or file is unused simply because it is not referenced by a straightforward static import.

Check dynamic imports, runtime registration, configuration references, reflection, scripts, framework conventions, and plugin loading.

Create an initial audit report before modifying anything.

## 3. Dependency Deduplication and Consolidation

Inspect the entire dependency tree and identify:

- Duplicate packages installed across multiple workspaces.
- Multiple versions of the same package.
- Different libraries performing identical tasks.
- Unused direct dependencies.
- Unnecessary transitive dependencies where safely avoidable.
- Incorrect dependency classifications.
- Packages that can be replaced by native Node.js or browser APIs.
- Redundant development tools.
- Packages duplicated between frontend and backend unnecessarily.

Implement a consistent dependency management strategy.

Requirements:

- Consolidate compatible dependency versions.
- Use pnpm workspace configuration and overrides where appropriate.
- Centralize shared development tooling.
- Avoid installing the same shared utility independently when a workspace package is more appropriate.
- Preserve necessary peer dependencies.
- Keep runtime dependencies in the applications or packages that require them.
- Remove only verified unused dependencies.
- Avoid unnecessary package replacements.
- Do not perform blind major-version upgrades.
- Preserve lockfile consistency and reproducible installations.

Do not force version consolidation where framework or library compatibility requires different versions.

## 4. Complete Codebase Cleanup

Identify and remove verified redundant code:

- Unused components.
- Unused hooks.
- Unused utility functions.
- Duplicate service implementations.
- Duplicate API clients.
- Redundant interfaces and types.
- Unused constants and configuration files.
- Dead code and unreachable branches.
- Obsolete scripts.
- Duplicate validation logic.
- Unnecessary wrappers and abstractions.
- Unused dependencies and imports.
- Unnecessary generated files.

Consolidate repeated functionality into reusable modules where it improves maintainability.

Do not overengineer simple functionality.

Preserve public APIs, application contracts, database schemas, existing workflows, and required integrations.

## 5. Frontend Performance Optimization

Optimize the Next.js/React frontend.

Inspect and improve:

- Initial JavaScript bundle size.
- Route-level code splitting.
- Dynamic imports.
- Lazy loading.
- Component rendering.
- React state management.
- Unnecessary re-renders.
- Duplicate API requests.
- API response handling.
- Image optimization.
- Font loading.
- Static assets.
- Large third-party dependencies.
- Unnecessary client-side JavaScript.
- Hydration overhead.
- Loading states and error boundaries.

Keep backend-only dependencies, including Playwright, database clients, AI orchestration, and worker libraries, completely out of browser bundles.

Prioritize the critical rendering path.

Ensure the application displays its essential interface quickly without waiting for unnecessary services.

## 6. Backend and API Startup Optimization

Optimize NestJS, Node.js, and backend services.

Inspect:

- Application bootstrap.
- Module initialization.
- Dependency injection.
- Service instantiation.
- Circular dependencies.
- Database connections.
- Redis connections.
- AI provider initialization.
- Queue initialization.
- Background workers.
- API middleware.
- Configuration loading.
- Logging and telemetry.

Requirements:

- Avoid loading expensive modules unnecessarily.
- Use lazy initialization for optional integrations.
- Initialize AI providers only when required.
- Avoid external API calls during application bootstrap.
- Reuse database and Redis connection pools.
- Avoid duplicate service instances.
- Avoid blocking API startup with background tasks.
- Remove redundant middleware and interceptors.
- Optimize database queries and eliminate unnecessary N+1 queries.
- Add indexes only when justified by actual query patterns.

Keep startup predictable, observable, and reliable.

## 7. Playwright and Browser Worker Optimization

Optimize browser discovery, scenario generation, and test execution.

Inspect:

- Browser launch frequency.
- Browser context creation.
- Browser session lifecycle.
- DOM extraction.
- Accessibility inspection.
- Screenshot generation.
- Network monitoring.
- Locator generation.
- Interaction exploration.
- Test execution.
- Trace and video recording.
- Browser cleanup.

Requirements:

- Reuse browser processes safely.
- Maintain independent browser contexts for isolation.
- Avoid redundant page inspections.
- Avoid unnecessary screenshots and DOM snapshots.
- Use Playwright auto-waiting.
- Avoid fixed timeouts where condition-based waits are appropriate.
- Run independent tasks concurrently within resource limits.
- Avoid duplicate Playwright installations and browser binaries.
- Keep browser dependencies isolated from frontend and API bundles.
- Preserve Chromium, WebKit, desktop, and mobile capabilities.

Do not sacrifice test reliability for execution speed.

## 8. AI Agent and Orchestration Optimization

Optimize the AI workflow without reducing its intelligence or functional capabilities.

Inspect:

- Agent initialization.
- LLM provider initialization.
- Prompt loading.
- Context construction.
- Repeated DOM data.
- Token consumption.
- Duplicate LLM requests.
- Sequential tasks that can safely execute in parallel.
- Unnecessary agent handoffs.
- Repeated validation.
- Retry and repair mechanisms.

Requirements:

- Initialize AI clients only when needed.
- Reuse provider connections where appropriate.
- Avoid sending duplicate page observations to agents.
- Share normalized page observations between workflow stages.
- Parallelize independent analysis tasks.
- Keep dependent workflow stages sequential.
- Cache only stable, reusable results.
- Avoid caching authenticated or user-specific data without appropriate isolation.
- Apply bounded retries.
- Preserve evidence-based test generation.
- Never remove validation simply to reduce execution time.

## 9. Database, Redis, and Storage Optimization

Optimize PostgreSQL, Redis, and artifact storage.

Inspect:

- Duplicate database connections.
- Connection pool configuration.
- Repeated queries.
- Unnecessary database reads.
- N+1 queries.
- Missing or redundant indexes.
- Redis connection management.
- Duplicate cache operations.
- Large database payloads.
- Artifact storage operations.
- Unnecessary data retention.

Preserve data integrity, tenant isolation, authentication, and existing migrations.

Do not introduce Redis caching everywhere. Use it only where it provides measurable value.

## 10. Docker and Infrastructure Optimization

Review the existing Docker environment.

Optimize:

- Dockerfiles.
- Docker Compose.
- Multi-stage builds.
- Dependency installation.
- Docker layer caching.
- Build contexts.
- `.dockerignore`.
- Runtime images.
- Production dependencies.
- Browser worker images.
- Container startup.
- Health checks.
- Resource limits.

Requirements:

- Avoid unnecessary dependencies in production images.
- Avoid reinstalling the same dependencies unnecessarily.
- Keep browser binaries in appropriate worker images.
- Use reproducible lockfile-based installation.
- Use non-root containers.
- Keep secrets outside images.
- Preserve the existing PostgreSQL and Redis Docker setup.
- Do not introduce Kubernetes or additional infrastructure unless explicitly required.

## 11. Performance Measurement

Capture baseline measurements before making changes.

Measure the following:

| Metric                        | Before | After |
| ----------------------------- | ------ | ----- |
| Total direct dependencies     |        |       |
| Duplicate dependency versions |        |       |
| Installed package size        |        |       |
| Frontend initial bundle       |        |       |
| Frontend initial load time    |        |       |
| Frontend build time           |        |       |
| API startup time              |        |       |
| Orchestrator startup time     |        |       |
| Browser worker startup time   |        |       |
| Docker image size             |        |       |
| Docker build time             |        |       |
| API response latency          |        |       |
| Memory consumption            |        |       |
| Playwright execution duration |        |       |

Use consistent measurement conditions.

Do not invent metrics or claim improvements without evidence.

## 12. Mandatory Validation

After every meaningful cleanup batch, validate the affected applications.

Run:

1. Dependency installation.
2. Dependency consistency checks.
3. TypeScript compilation.
4. Lint checks.
5. Unit tests.
6. Integration tests.
7. Frontend production build.
8. Backend production builds.
9. Docker image builds.
10. Docker Compose startup.
11. Database connectivity.
12. Redis connectivity.
13. API health checks.
14. Frontend accessibility.
15. Complete Playwright generation and execution workflow.

Verify that all existing features remain functional:

- URL submission.
- Public-page inspection.
- Authenticated-page inspection.
- Desktop inspection.
- Mobile inspection.
- DOM and element discovery.
- Interaction exploration.
- AI scenario generation.
- Playwright TypeScript generation.
- Test execution.
- Failure diagnosis.
- Controlled repair.
- HTML report generation.
- ZIP project export.

Do not mark a feature as validated unless it has actually been tested.

## 13. Documentation and Reports

Create the following documentation:

`docs/optimization/`

- `CODEBASE_AUDIT.md`
- `DUPLICATE_DEPENDENCY_REPORT.md`
- `UNUSED_CODE_REPORT.md`
- `DEPENDENCY_OPTIMIZATION_REPORT.md`
- `FRONTEND_PERFORMANCE_REPORT.md`
- `BACKEND_STARTUP_REPORT.md`
- `DOCKER_OPTIMIZATION_REPORT.md`
- `FINAL_PERFORMANCE_COMPARISON.md`

Include:

- Problems identified.
- Dependencies removed.
- Dependencies consolidated.
- Dependencies retained and why.
- Files and modules removed.
- Files and modules refactored.
- Performance improvements.
- Before-and-after measurements.
- Tests executed.
- Failed validations.
- Remaining optimization opportunities.

## 14. Strict Engineering Rules

1. Audit before changing anything.
2. Establish performance baselines.
3. Do not rebuild the project.
4. Do not change business logic unnecessarily.
5. Do not remove security-related functionality.
6. Do not remove tests to make builds pass.
7. Do not disable TypeScript, lint, or validation checks.
8. Do not blindly delete dependencies.
9. Do not blindly upgrade packages.
10. Do not introduce unnecessary libraries.
11. Do not overengineer.
12. Preserve application architecture and package boundaries.
13. Make incremental and reversible changes.
14. Verify every meaningful change.
15. Do not claim success without test evidence.

If a change could break existing functionality, document the risk and do not apply it without a verified safe alternative.

## 15. Execution Strategy

Execute the work in this order:

**Phase 1 — Repository Audit**
Inspect the entire repository and create the audit documentation.

**Phase 2 — Baseline Measurement**
Capture installation, startup, bundle, build, Docker, and runtime metrics.

**Phase 3 — Dependency Optimization**
Identify duplicates, consolidate compatible versions, and remove verified unused dependencies.

**Phase 4 — Codebase Cleanup**
Remove redundant code and consolidate duplicate implementations.

**Phase 5 — Frontend Optimization**
Reduce bundle size, improve lazy loading, and optimize rendering.

**Phase 6 — Backend and AI Optimization**
Reduce startup overhead, unnecessary initialization, repeated processing, and redundant calls.

**Phase 7 — Browser and Infrastructure Optimization**
Optimize Playwright workers, PostgreSQL, Redis, Docker, and artifact handling.

**Phase 8 — Regression Validation**
Execute the full validation suite and verify all application workflows.

**Phase 9 — Final Comparison**
Compare baseline and final metrics and produce the optimization reports.

## Final Acceptance Criteria

The optimization is complete only when:

- Duplicate dependencies are reduced.
- Unused dependencies and code are safely removed.
- Dependency versions are consistent where compatible.
- Frontend initial bundle is optimized.
- Application startup time is measurably improved where possible.
- Backend services initialize efficiently.
- Browser workers use resources efficiently.
- Docker images and builds are optimized.
- All existing functionality remains operational.
- All required regression checks pass.
- Before-and-after results are documented.

**Final instruction: Think like an engineer optimizing a production application, not an engineer trying to delete as much code as possible. Every removal, consolidation, and performance change must have a technical justification and measurable or verifiable benefit. Start with the audit and baseline, then execute the optimization incrementally.**

dont not commit the chnages until i ask for it
