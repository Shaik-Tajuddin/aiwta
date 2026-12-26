---
name: aiwta-project
description: >-
  AI Web Test Architect (AIWTA) project conventions for this monorepo. Use when
  working on scans, scenarios, Playwright project generation, workers, API, or
  the dashboard in ai-web-test-architect.
---

# AIWTA project skill

## When to use

Any change inside this repository that touches product behavior, workers, AI provider, artifacts, or local runbook.

## Operating rules

1. Read `AGENTS.md` at the repo root, then open any other skill listed there that matches the task.
2. Prefer thin, evidence-backed changes. Do not expand MVP scope (no login import, crawling, form submission, or external side effects).
3. Keep AI keys and secrets in backend `.env` only.
4. For browser automation and Playwright CLI work, follow `.agents/skills/playwright-cli/SKILL.md`.
5. For tests, follow `test-driven-development`. For multi-file features, follow `incremental-implementation`.

## Layout reminders

- `apps/web` — Next.js dashboard
- `apps/api` — NestJS API
- `apps/browser-worker` / `apps/test-runner` — Playwright workers (Docker)
- `packages/*` — shared libraries (e.g. AI provider, database)
- `.local/artifacts` — local run artifacts (gitignored); do not commit

## Verification

After meaningful changes, run the narrowest relevant check (`typecheck` / package tests / golden fixture flow) before claiming done.
