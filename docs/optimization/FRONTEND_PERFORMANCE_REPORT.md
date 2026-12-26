# Frontend Performance Report

Date: 2026-12-10  
Status: baseline + backlog (no UI rewrite yet)

## Baseline

| Signal                 | Value                                                 |
| ---------------------- | ----------------------------------------------------- |
| `/workspace` warm HTML | ~181 ms, ~19 KB body                                  |
| `workspace/page.tsx`   | ~65.5 KB source (single client surface)               |
| `globals.css`          | ~53.9 KB                                              |
| Dev `main-app.js`      | ~7.6 MB (not production)                              |
| Web deps               | `next`, `react`, `react-dom`, `@aiwta/contracts` only |

## Findings

1. Dependency graph for the browser is already minimal — biggest FE wins are **code organization** and **production build measurement**, not removing libraries.
2. Workspace UI is one large client component with polling and multi-view state — candidate for route/view-level splits + `dynamic()` for rarely opened panels.
3. Two Google fonts (IBM Plex Sans + JetBrains Mono) with multiple weights — acceptable; avoid adding more families.

## Not done yet

- Production `next build` + `.next/analyze` / First Load JS table
- Splitting workspace page (behavior-sensitive; needs manual QA)

## Guardrails

- Keep Playwright / Nest / Prisma out of the web bundle
- Do not introduce UI component libraries for this MVP
