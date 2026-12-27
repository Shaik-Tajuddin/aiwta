import { createHash, randomUUID } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import {
  EVIDENCE_TEXT_LIMITS,
  INTERACTIVE_STEP_KINDS,
  LANDMARK_ROLES,
  PageObservationSchema,
  ScenarioGenerationResponseSchema,
  clip,
  ScenarioPrioritySchema,
  TestScenarioSchema,
  isAssertableText,
  isExecutableScenario,
  type PageObservation,
  type ScenarioStep,
  type TestScenario,
  type ViewportProjectId,
} from '@aiwta/contracts';

export class ScenarioValidationError extends Error {
  readonly code = 'SCENARIO_EVIDENCE_INVALID';
  constructor(message: string) {
    super(message);
    this.name = 'ScenarioValidationError';
  }
}

function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'observed-state'
  );
}

type Kind = ScenarioStep['kind'];

type Fact = {
  kind: Kind;
  expected: string;
  value?: string;
  evidenceId: string;
  elementId?: string;
  viewportProjectId: ViewportProjectId;
  level?: number;
  matchCount?: number | undefined;
};

const FORM_TYPES = ['input', 'textarea', 'select', 'checkbox', 'radio'];

/** The path for a link to the page's own site, otherwise origin and path. */
function linkTarget(href: string | undefined, pageUrl: string): string | undefined {
  if (!href || href.length >= 2048 || href.includes('[redacted-')) return undefined;
  try {
    const url = new URL(href);
    if (!['http:', 'https:'].includes(url.protocol)) return undefined;
    return url.origin === new URL(pageUrl).origin ? url.pathname : url.origin + url.pathname;
  } catch {
    return undefined;
  }
}

/** Exported tests accept any number in place of a number, so names that differ only there are the same. */
const maskNumbers = (text: string) => text.trim().replace(/\d+/g, '#');

/** Everything one observation proves. The builder and the validator both read only this. */
function observationFacts(observation: PageObservation): Fact[] {
  const { viewportProjectId, elements } = observation;
  const facts: Fact[] = [];
  const add = (
    kind: Kind,
    text: string | null | undefined,
    evidenceId: string | undefined,
    extra: Pick<Fact, 'value' | 'elementId' | 'level' | 'matchCount'> = {},
    limit: number = EVIDENCE_TEXT_LIMITS.name,
  ) => {
    if (!text || !evidenceId || !isAssertableText(text, limit)) return;
    // A clock or countdown: "2 days 04:59" is "1 day 03:10" tomorrow.
    if (/\b\d{1,2}:\d{2}\b/.test(text)) return;
    facts.push({ kind, expected: text.trim(), evidenceId, viewportProjectId, ...extra });
  };

  add(
    'title_visible',
    observation.title,
    observation.titleEvidenceId,
    {},
    EVIDENCE_TEXT_LIMITS.title,
  );
  for (const heading of observation.headings)
    if (heading.locatorVerified !== false)
      add(
        'heading_visible',
        heading.text,
        heading.evidenceId,
        { level: heading.level, matchCount: heading.matchCount },
        EVIDENCE_TEXT_LIMITS.heading,
      );
  for (const { role, label, locatorVerified, evidenceId } of observation.landmarks)
    if (locatorVerified !== false && LANDMARK_ROLES.includes(role))
      add('landmark_visible', label || role, evidenceId, { value: role });
  for (const image of observation.images)
    if (image.locatorVerified !== false) add('image_visible', image.alt, image.evidenceId);

  const nameOf = (element: PageObservation['elements'][number]) =>
    (element.accessibleName || element.label || '').trim();
  for (const element of elements) {
    if (!element.visible) continue;
    const name = nameOf(element);
    const sameName = (other: typeof element) => maskNumbers(nameOf(other)) === maskNumbers(name);
    const extra = { elementId: element.id };
    const counted = { ...extra, matchCount: element.matchCount };
    if (element.locatorVerified === false) continue;
    if (element.behavior === 'toggles') add('disclosure_toggles', name, element.evidenceId, extra);
    const isForm = FORM_TYPES.includes(element.type);
    if (element.type === 'button') add('button_visible', name, element.evidenceId, counted);
    if (isForm) {
      add('form_control_visible', name, element.evidenceId, counted);
      // The test reads the first match, so every control with this name has to be required.
      if (elements.every((e) => !FORM_TYPES.includes(e.type) || !sameName(e) || e.required))
        add('field_required', name, element.evidenceId, extra);
    }
    if (element.type !== 'link') continue;
    add('link_visible', name, element.evidenceId, counted);
    const targets = new Set(
      elements
        .filter((e) => e.type === 'link' && sameName(e))
        .map((e) => linkTarget(e.href, observation.finalUrl)),
    );
    const [target] = targets;
    if (targets.size === 1 && target)
      add('link_target', name, element.evidenceId, { ...extra, value: target });
    if (element.behavior === 'scrolls_to_anchor' && element.anchor?.startsWith('#'))
      add('anchor_scrolls', name, element.evidenceId, { ...extra, value: element.anchor });
  }

  if (observation.scriptErrorCount === 0 && observation.pageStatus === 'loaded')
    add('no_script_errors', 'No script errors', `${viewportProjectId}-script-errors`);
  const { language, metaDescription } = observation;
  add('page_language', language, `${viewportProjectId}-language`);
  add(
    'meta_description',
    metaDescription,
    `${viewportProjectId}-meta-description`,
    {},
    EVIDENCE_TEXT_LIMITS.title,
  );
  return facts;
}

const factKey = (item: { kind: Kind; expected: string; value?: string | undefined }) =>
  JSON.stringify([item.kind, maskNumbers(item.expected), item.value ?? '']);

/** In order of importance. A cap is a kind's guaranteed share of the 40; spare places are shared out. */
const RULES = (
  [
    ['title_visible', 1, 'smoke', 'critical', 'Page title is', 'is the page title'],
    ['no_script_errors', 1, 'smoke', 'high', 'Page loads with', 'happened while the page loaded'],
    ['heading_visible', 8, 'smoke', 'medium', 'Heading is visible:', 'is visible'],
    ['landmark_visible', 4, 'accessibility', 'medium', 'Landmark is visible:', 'is visible'],
    ['disclosure_toggles', 3, 'functional', 'high', 'Opens and closes:', 'opens and closes'],
    ['anchor_scrolls', 3, 'functional', 'high', 'Jumps to section:', 'scrolls to its section'],
    ['button_visible', 4, 'functional', 'medium', 'Button is visible:', 'is visible'],
    ['link_visible', 4, 'functional', 'medium', 'Link is visible:', 'is visible'],
    ['link_target', 4, 'functional', 'medium', 'Link destination:', 'leads to'],
    ['form_control_visible', 3, 'functional', 'medium', 'Form control is visible:', 'is visible'],
    ['field_required', 2, 'negative', 'medium', 'Field is required:', 'is marked required'],
    ['image_visible', 2, 'accessibility', 'low', 'Image is visible:', 'is visible'],
    ['page_language', 1, 'accessibility', 'medium', 'Page language is', 'is the page language'],
    ['meta_description', 1, 'smoke', 'low', 'Meta description is', 'is the meta description'],
  ] as const
).map(([kind, cap, category, priority, title, result]) => ({
  kind,
  cap,
  category,
  priority,
  title,
  result,
}));

const RESPONSIVE_KINDS: Kind[] = ['button_visible', 'link_visible', 'form_control_visible'];

/** Merges the same fact from several browser profiles. */
function groupFacts(facts: Fact[]) {
  const groups = new Map<
    string,
    { fact: Fact; ids: Set<ViewportProjectId>; fewestMatches: number }
  >();
  for (const fact of facts) {
    const key = factKey(fact);
    const group = groups.get(key) ?? {
      fact,
      ids: new Set<ViewportProjectId>(),
      fewestMatches: Infinity,
    };
    group.ids.add(fact.viewportProjectId);
    group.fewestMatches = Math.min(group.fewestMatches, fact.matchCount ?? 1);
    groups.set(key, group);
  }
  return groups;
}

/** Half of what the scan saw, so that a sold-out product does not fail the test but a broken list does. */
const minCountOf = ({ fewestMatches }: { fewestMatches: number }) =>
  fewestMatches > 2 ? { minCount: Math.ceil(fewestMatches / 2) } : {};

export function buildEngineScenarios(input: { observations: PageObservation[] }): TestScenario[] {
  const viewports = new Set(input.observations.map((item) => item.viewportProjectId));
  const groups = groupFacts(input.observations.flatMap(observationFacts));
  // Destination and jump tests also prove that their link is visible.
  const provenLinks = new Set(
    [...groups.values()]
      .filter(({ fact }) => ['link_target', 'anchor_scrolls'].includes(fact.kind))
      .flatMap(({ fact, ids }) =>
        [...ids].map((id) => `${id}:${factKey({ kind: 'link_visible', expected: fact.expected })}`),
      ),
  );
  for (const [key, { fact, ids, fewestMatches }] of groups)
    if (
      fact.kind === 'link_visible' &&
      fewestMatches <= 2 &&
      [...ids].every((id) => provenLinks.has(`${id}:${key}`))
    )
      groups.delete(key);

  const picked = RULES.flatMap((rule) =>
    [...groups]
      .filter(([, group]) => group.fact.kind === rule.kind)
      .sort(([, a], [, b]) => (a.fact.level ?? 0) - (b.fact.level ?? 0))
      .map(([key, group], index) => ({ rule, key, group, turn: index < rule.cap ? 0 : index })),
  )
    .sort((a, b) => a.turn - b.turn)
    .slice(0, 40);

  const scenarios = picked.map(({ rule, key, group }): TestScenario => {
    const { fact, ids } = group;
    const { kind, expected, value, evidenceId, elementId, level } = fact;
    const interactive = INTERACTIVE_STEP_KINDS.includes(kind);
    const shown = value && kind !== 'landmark_visible' ? ` ${value}` : '';
    const main = level === 1 || value === 'main';
    return {
      id: randomUUID(),
      scenarioKey: `${kind}:${slug(expected)}:${createHash('sha1').update(key).digest('hex').slice(0, 8)}`,
      title: `${rule.title} “${clip(expected, 80)}”`,
      description: `Verify the observed ${kind.replaceAll('_', ' ')} state.`,
      category:
        RESPONSIVE_KINDS.includes(kind) && ids.size < viewports.size ? 'responsive' : rule.category,
      priority: main ? 'critical' : rule.priority,
      steps: [
        {
          kind,
          expected,
          ...(value ? { value } : {}),
          ...minCountOf(group),
          evidenceId,
          ...(elementId ? { elementId } : {}),
          viewportProjectIds: [...ids],
        },
      ],
      expectedResults: [clip(`“${expected}” ${rule.result}${shown}.`, 300)],
      evidenceIds: [evidenceId],
      evidenceClass: interactive ? 'transition_verified' : 'observed',
      confidence: 1,
      reviewStatus: 'ready',
      risk: interactive ? 'reversible' : 'read_only',
    };
  });
  return scenarios
    .filter((scenario) => TestScenarioSchema.safeParse(scenario).success)
    .sort(
      (a, b) =>
        ScenarioPrioritySchema.options.indexOf(a.priority) -
        ScenarioPrioritySchema.options.indexOf(b.priority),
    );
}

export function validateGeneratedScenarios(
  raw: unknown,
  observationsInput: PageObservation[],
  requirements = '',
): TestScenario[] {
  const parsed = ScenarioGenerationResponseSchema.safeParse(raw);
  if (!parsed.success)
    throw new ScenarioValidationError(
      `AI scenario output failed schema validation: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
    );
  const facts = observationsInput
    .map((item) => PageObservationSchema.parse(item))
    .flatMap(observationFacts);
  const groups = groupFacts(facts);
  const knownIds = new Set(facts.map((fact) => fact.evidenceId));
  const output: TestScenario[] = [];
  const dedupe = new Set<string>();

  for (const candidate of parsed.data.scenarios) {
    const steps = candidate.steps.flatMap((step) => {
      const source = facts.find(
        (fact) =>
          fact.evidenceId === step.evidenceId &&
          fact.kind === step.kind &&
          fact.value === step.value &&
          fact.expected.toLowerCase() === step.expected.trim().toLowerCase() &&
          (!step.elementId || step.elementId === fact.elementId),
      );
      if (!source) return [];
      // Only assert in the browser profiles where this exact fact was observed.
      const group = groups.get(factKey(source))!;
      const observedIn = group.ids;
      const { minCount: _claimed, ...claims } = step;
      const supported = step.viewportProjectIds.filter((id) => observedIn.has(id));
      return [
        {
          ...claims,
          ...minCountOf(group),
          expected: source.expected,
          viewportProjectIds: supported.length ? supported : [source.viewportProjectId],
        },
      ];
    });
    if (steps.length === 0) continue;
    const evidenceIds = [...new Set(steps.map((step) => step.evidenceId))];
    const hasUnsupported =
      steps.length !== candidate.steps.length ||
      evidenceIds.length !== candidate.evidenceIds.filter((id) => knownIds.has(id)).length;
    const requirementBacked =
      candidate.evidenceClass === 'specification_backed' && requirements.trim().length > 0;
    const evidenceClass =
      candidate.evidenceClass === 'specification_backed' && !requirementBacked
        ? 'inferred'
        : candidate.evidenceClass;
    const canExecute =
      !hasUnsupported && isExecutableScenario({ risk: candidate.risk, evidenceClass, steps });
    const key = candidate.scenarioKey.toLowerCase();
    if (dedupe.has(key)) continue;
    dedupe.add(key);
    const scenario: TestScenario = {
      ...candidate,
      id: randomUUID(),
      steps,
      evidenceIds,
      evidenceClass,
      reviewStatus: canExecute ? 'ready' : 'needs_review',
      ...(requirementBacked ? { requirementRef: 'user-requirements' } : {}),
    };
    const valid = TestScenarioSchema.safeParse(scenario);
    if (valid.success) output.push(valid.data);
  }
  return output.slice(0, 40);
}

export function explicitAssertionTimeoutMs(rawMessage: string): number | null {
  const message = stripVTControlCharacters(rawMessage);
  if (
    !/expect\((?:locator|page)\)\.(?:tobevisible|tohavetitle|tohavetext)\s*\([^)]*\)/i.test(message)
  )
    return null;
  const normalized = message.replaceAll(',', '');
  const match = normalized.match(/(?:^|\n)\s*timeout(?:\s+|:\s*)(\d+)\s*ms\b/i);
  if (!match) return null;
  const timeout = Number(match[1]);
  return Number.isInteger(timeout) && timeout > 0 ? timeout : null;
}

export function classifyExecutionFailure(
  message: string,
): import('@aiwta/contracts').FailureCategory {
  const value = stripVTControlCharacters(message).toLowerCase();
  // First, because the page's own error text may look like any other category.
  if (value.includes('the page threw an uncaught script error')) return 'APPLICATION_ERROR';
  if (
    /blockedbyclient|target policy|network blocked|net::err_|econnrefused|ehostunreach|enotfound/.test(
      value,
    )
  )
    return 'NETWORK_BLOCKED';
  if (
    /authentication expired|auth expired|sign[ -]?in required|redirected to.*login|unauthorized|http 401|http 403/.test(
      value,
    )
  )
    return 'AUTH_EXPIRED';
  if (/strict mode violation|strictmode|resolved to \d+ elements|matched \d+ elements/.test(value))
    return 'LOCATOR_AMBIGUOUS';
  if (
    /typeerror|referenceerror|syntaxerror|cannot find module|tsc .*error|failed to compile|did not typecheck|typescript|bounded repair rerun|no tests found/.test(
      value,
    )
  )
    return 'TEST_CODE_ERROR';
  if (/application error|uncaught exception|pageerror|console error/.test(value))
    return 'APPLICATION_ERROR';
  if (/flaky|inconsistent result|passed on retry/.test(value)) return 'FLAKY';
  // The element was there with another value, so waiting longer cannot help.
  if (/expected[^\n]*:[^\n]*\n\s*received[^\n]*:\s*(?:"[^"\n]+"|\d|true\b|false\b)/.test(value))
    return 'ASSERTION_MISMATCH';
  if (/timeout|timed out|exceeded \d+ms/.test(value)) {
    if (
      /getbyrole|getbylabel|getbytext|locator\(|tobevisible|tohavetitle|tohavetext|waiting for locator/.test(
        value,
      )
    )
      return 'LOCATOR_NOT_FOUND';
    if (/navigat|page\.goto|domcontentloaded|load state/.test(value)) return 'NAVIGATION_TIMEOUT';
    return 'UNKNOWN';
  }
  if (/assertion|expected .* received|tohave|tobevisible|tohavetitle|tohavetext/.test(value))
    return 'ASSERTION_MISMATCH';
  return 'UNKNOWN';
}
