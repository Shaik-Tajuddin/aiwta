# Agent guide

See **[AGENTS.md](./AGENTS.md)** for project context and skill usage.

**Always use skills for best practices.** Read the matching `SKILL.md` before coding, testing, reviewing, designing UI, or driving the browser. Prefer a skill over improvising when one applies.

## Skills to reference

### Project skills (`.agents/skills/`)

| Skill                           | Use when                                                             |
| ------------------------------- | -------------------------------------------------------------------- |
| `find-skills`                   | Unsure which skill applies — discover and install more               |
| `using-agent-skills`            | Starting any non-trivial engineering task                            |
| `aiwta-project`                 | Working in this monorepo (scans, workers, API, dashboard)            |
| `playwright-cli`                | Browser automation / Playwright CLI workflows                        |
| `agent-browser`                 | Navigating pages, forms, screenshots, scraping, QA in a real browser |
| `browser-testing-with-devtools` | Debugging browser behavior with DevTools                             |
| `test-driven-development`       | Writing or fixing tests                                              |
| `frontend-ui-engineering`       | Building or adjusting UI                                             |
| `api-and-interface-design`      | API / package boundary changes                                       |
| `incremental-implementation`    | Multi-file feature work                                              |
| `debugging-and-error-recovery`  | Something broke                                                      |
| `code-review-and-quality`       | Reviewing code                                                       |
| `security-and-hardening`        | Security-sensitive changes                                           |
| `git-workflow-and-versioning`   | Committing or branching                                              |

Entrypoint: `.agents/skills/<skill-name>/SKILL.md`

### Global Cursor UI/UX skills (`~/.cursor/skills/`)

Installed via `uipro init --ai cursor --global`. Use for design and frontend visual work:

| Skill           | Use when                                             |
| --------------- | ---------------------------------------------------- |
| `ui-ux-pro-max` | UI/UX design systems, layouts, product UI patterns   |
| `design`        | Design routing, logos, icons, CIP-style deliverables |
| `design-system` | Tokens, components, design-system structure          |
| `ui-styling`    | Styling, visual polish, CSS/Tailwind presentation    |
| `brand`         | Brand guidelines, voice, color, typography           |
| `banner-design` | Marketing/banner creative sizes and styles           |
| `slides`        | Slide / presentation layouts                         |

Entrypoint: `~/.cursor/skills/<skill-name>/SKILL.md` (Windows: `%USERPROFILE%\.cursor\skills\`)

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:

- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:

- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:

- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:

- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:

```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

## 5. Use Available Tooling

**Reach for MCPs, skills, plugins, and agents whenever the task calls for them — don't work around them manually.**

- Need browser access (navigate, click, fill forms, screenshot, scrape, test a web app)? Follow `agent-browser` / `playwright-cli` and use the browser MCP/plugin — don't simulate it manually.
- UI or visual design work? Load `ui-ux-pro-max`, `design`, `ui-styling`, or `brand` from `~/.cursor/skills/` first.
- Unsure which skill fits? Run `find-skills`, then open the matching `SKILL.md`.
- A plugin or agent is scoped for the task at hand? Use it rather than reimplementing its function by hand.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.
