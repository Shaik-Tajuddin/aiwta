# Built-in test engine

The engine turns a scanned page into end-to-end tests without any AI. It needs no API key, sends no page content to an AI provider, and gives the same checks for the same page. It is the default (`AI_PROVIDER=engine`; the old value `mock` still works).

## How it works

1. **Collect.** The browser worker opens the page in each selected browser profile and records headings, controls, links, form fields, landmarks, images, the page language and the meta description.
2. **Prove.** Each check is tried on the live page during the scan. A check that does not already pass is not offered.
3. **Build.** Fixed rules turn the proven facts into at most 40 scenarios, with the most important first.
4. **Approve and export.** You approve scenarios, and the generator writes a standalone Playwright project.

## What it can test

| Check                                                            | Example                                       |
| ---------------------------------------------------------------- | --------------------------------------------- |
| Page title, headings, buttons, links and form fields are visible | The heading "Questions, answered." is visible |
| Landmarks and images are present                                 | The main navigation is visible                |
| A link leads to the right address                                | "Pricing" points to `/pricing`                |
| A field is marked required                                       | "Email" is required                           |
| Page language and meta description                               | The page language is `en`                     |
| The page loads without uncaught script errors                    | Offered only when the scan saw none           |
| A menu or FAQ entry opens and closes                             | "Menu" opens and closes again                 |
| An in-page link scrolls to its section                           | "FAQ" jumps to `#faq`                         |

Controls that appear only in some browser profiles become responsive checks for those profiles.

## What makes a check stable, and strict

- **Numbers may change.** "Cart (3)" also matches "Cart (5)". Texts with a clock time, such as a countdown, are not checked. Words around a number must stay the same, so "1 day" does not match "2 days".
- **Numbered names count as one.** "Section 1" to "Section 9" become one check, because they cannot be told apart from counters such as "52 reviews".
- **Repeated controls are counted.** If the scan saw "Add to cart" nine times, the test needs at least five. This applies from three matches up.
- **Open means shown.** If a menu button names its panel with `aria-controls`, the panel must be visible after the click.
- **No duplicates.** A link whose destination or jump is tested gets no separate visibility test.

## Screenshots

The scan photographs the page one screen at a time while scrolling, and joins the pictures, because many sites show a section only while it is in view. Fixed headers and cookie bars therefore appear once per screen.

## Speed

Checks that only read the page share one page load per browser, so a slow page is loaded a few times and not once per test. Click tests load the page for themselves. When a run reaches its time limit, the finished results are kept and the rest is counted as not run.

## Safety of clicks

Only the menu, FAQ and in-page link checks click anything. The same rules apply in the scan and in every exported test, because both run the same code ([page-checks.ts](../packages/code-generator/src/page-checks.ts)):

- **The network is cut before the first click.** Requests, form posts, beacons, WebSockets and WebRTC cannot reach any server, so a click cannot save, buy or delete anything.
- **Risky controls are never clicked:** submit buttons, anything inside a form, links that leave the page, and controls that contain another control.
- **The scan clicks a throwaway copy of the page**, so the screenshot and recorded evidence are not affected.

As a result, a menu that must load its content from a server before it opens is not offered as a check.

## Engine or AI?

|                                       | Engine           | AI provider                                             |
| ------------------------------------- | ---------------- | ------------------------------------------------------- |
| Cost and API key                      | None             | Yes                                                     |
| Page content leaves the machine       | No               | Yes, after redaction                                    |
| Same result every time                | Yes              | No                                                      |
| Uses your written acceptance criteria | No               | Yes                                                     |
| Kinds of checks                       | All of the above | Visible title, headings, buttons, links and form fields |

Both need your approval before a scenario becomes a test.

## Limits

- One page per scan, without signing in.
- It does not notice missing paragraphs or images without a text alternative.
- Content that a timer adds more than about half a second after loading is not seen.
- It does not know your business rules. It checks that what was on the page still works, not that the page is right.
- It does not submit forms or follow links to other pages.
