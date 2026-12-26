# Agent guide — AI Web Test Architect

This repo is a local-first MVP for inspecting one authorized webpage at a time, reviewing evidence-backed scenarios, and generating a standalone Playwright TypeScript project.

## Use skills for best practices

Before implementing, debugging, reviewing, or changing browser/test workflows, **read and follow the relevant skill** under `.agents/skills/`. Skills encode preferred workflows; do not improvise past them when a matching skill exists.

| When you are…                           | Prefer this skill                                                                      |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| Starting any non-trivial task           | `using-agent-skills`                                                                   |
| Unsure which skill applies              | `find-skills`                                                                          |
| Automating or inspecting a browser      | `playwright-cli`, `agent-browser`, `browser-testing-with-devtools`                     |
| Writing or fixing tests                 | `test-driven-development`                                                              |
| Changing APIs or package boundaries     | `api-and-interface-design`                                                             |
| Building or adjusting UI                | `frontend-ui-engineering`                                                              |
| Planning a feature or multi-file change | `planning-and-task-breakdown`, `incremental-implementation`, `spec-driven-development` |
| Something broke                         | `debugging-and-error-recovery`                                                         |
| Reviewing code                          | `code-review-and-quality`, `security-and-hardening`                                    |
| Committing or branching                 | `git-workflow-and-versioning`                                                          |

Skill entrypoints are `.agents/skills/<skill-name>/SKILL.md`. Open that file first, then any linked references.

## Project constraints (MVP)

- One URL per scan; public/controlled staging only — no product sign-in, crawling, form submission, or external side effects in this cut.
- Evidence + human approval gate executable generation; do not claim 100% accuracy from a rendered page alone.
- Keep secrets in backend `.env` only; never put API keys in the browser or commit them.
- Prefer `AI_PROVIDER=engine` (built in, no AI) for local acceptance unless a real provider call is required.
- Clicks are allowed only through `packages/code-generator/src/page-checks.ts`, which cuts the network first.
- Stack: Next.js web, NestJS API, PostgreSQL, Redis/BullMQ, Playwright browser-worker and test-runner via Docker Compose.

## Local commands (PowerShell)

One-shot (creates `.env` from example if missing, then infra → migrate/seed → workers → web+API):

```powershell
corepack pnpm start
```

Or step by step:

```powershell
corepack pnpm infra:up
corepack pnpm db:generate
corepack pnpm db:migrate
corepack pnpm db:seed
corepack pnpm workers:up
corepack pnpm dev
```

Landing: http://localhost:3000 — workspace: http://localhost:3000/workspace — golden fixture via **Use fixture** / http://localhost:3010.
