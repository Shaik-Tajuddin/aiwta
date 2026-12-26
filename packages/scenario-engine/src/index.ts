import { randomUUID } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import {
  EVIDENCE_TEXT_LIMITS,
  PageObservationSchema,
  ScenarioGenerationResponseSchema,
  TestScenarioSchema,
  isAssertableText,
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

export function buildMockScenarios(input: {
  observations: PageObservation[];
  requirements?: string;
}): TestScenario[] {
  const observations = input.observations;
  if (observations.length === 0) return [];
  const projectIds = [...new Set(observations.map((item) => item.viewportProjectId))];
  const first = observations[0]!;
  const scenarios: TestScenario[] = [];
  const add = (
    title: string,
    kind: ScenarioStep['kind'],
    expected: string,
    evidenceId: string,
    elementId?: string,
    ids: ViewportProjectId[] = projectIds,
  ) => {
    if (!expected.trim() || !evidenceId) return;
    const step: ScenarioStep = {
      kind,
      expected: expected.trim(),
      evidenceId,
      ...(elementId ? { elementId } : {}),
      viewportProjectIds: ids,
    };
    const key = `${kind}:${slug(expected)}`;
    if (scenarios.some((scenario) => scenario.scenarioKey === key)) return;
    const scenario: TestScenario = {
      id: randomUUID(),
      scenarioKey: key,
      title: title.slice(0, 140),
      description: `Verify the observed ${kind.replaceAll('_', ' ')} state.`,
      category: kind === 'title_visible' || kind === 'heading_visible' ? 'smoke' : 'functional',
      priority: scenarios.length < 2 ? 'high' : 'medium',
      steps: [step],
      expectedResults: [`${expected} is visible or present as observed.`],
      evidenceIds: [evidenceId],
      evidenceClass: 'observed',
      confidence: 1,
      reviewStatus: 'ready',
      risk: 'read_only',
    };
    const parsed = TestScenarioSchema.safeParse(scenario);
    if (parsed.success) scenarios.push(parsed.data);
  };

  const titleObservations = observations.filter(
    (item) =>
      item.title &&
      item.titleEvidenceId &&
      isAssertableText(item.title, EVIDENCE_TEXT_LIMITS.title),
  );
  if (titleObservations.length) {
    const title = titleObservations[0]!.title!;
    const ids = titleObservations
      .filter((item) => item.title === title)
      .map((item) => item.viewportProjectId);
    add(
      'Page title is present',
      'title_visible',
      title,
      titleObservations[0]!.titleEvidenceId!,
      undefined,
      ids,
    );
  }

  const seenHeadings = new Set<string>();
  for (const observation of observations) {
    for (const heading of observation.headings) {
      if (
        heading.locatorVerified === false ||
        !isAssertableText(heading.text, EVIDENCE_TEXT_LIMITS.heading)
      )
        continue;
      const key = `${heading.level}:${heading.text.trim().toLowerCase()}`;
      if (seenHeadings.has(key)) continue;
      seenHeadings.add(key);
      const ids = observations
        .filter((item) =>
          item.headings.some(
            (candidate) =>
              candidate.locatorVerified !== false &&
              candidate.level === heading.level &&
              candidate.text.trim() === heading.text.trim(),
          ),
        )
        .map((item) => item.viewportProjectId);
      add(
        `Heading “${heading.text.slice(0, 70)}” is visible`,
        'heading_visible',
        heading.text,
        heading.evidenceId,
        undefined,
        ids,
      );
      if (scenarios.length >= 8) break;
    }
    if (scenarios.length >= 8) break;
  }

  for (const observation of observations) {
    for (const element of observation.elements) {
      if (
        !element.visible ||
        element.locatorVerified === false ||
        !element.accessibleName ||
        !isAssertableText(element.accessibleName, EVIDENCE_TEXT_LIMITS.name) ||
        scenarios.length >= 12
      )
        continue;
      if (element.type === 'button')
        add(
          `Button “${element.accessibleName.slice(0, 70)}” is visible`,
          'button_visible',
          element.accessibleName,
          element.evidenceId,
          element.id,
          [observation.viewportProjectId],
        );
      if (element.type === 'link')
        add(
          `Link “${element.accessibleName.slice(0, 70)}” is visible`,
          'link_visible',
          element.accessibleName,
          element.evidenceId,
          element.id,
          [observation.viewportProjectId],
        );
      if (['input', 'select', 'textarea', 'checkbox', 'radio'].includes(element.type)) {
        add(
          `Form control “${element.accessibleName.slice(0, 70)}” is visible`,
          'form_control_visible',
          element.accessibleName,
          element.evidenceId,
          element.id,
          [observation.viewportProjectId],
        );
      }
    }
  }
  return scenarios.slice(0, 20);
}

function observationEvidence(observation: PageObservation): Map<
  string,
  {
    kind: ScenarioStep['kind'];
    text: string;
    elementId?: string;
    viewportProjectId: ViewportProjectId;
  }
> {
  const map = new Map<
    string,
    {
      kind: ScenarioStep['kind'];
      text: string;
      elementId?: string;
      viewportProjectId: ViewportProjectId;
    }
  >();
  if (
    observation.title &&
    observation.titleEvidenceId &&
    isAssertableText(observation.title, EVIDENCE_TEXT_LIMITS.title)
  )
    map.set(observation.titleEvidenceId, {
      kind: 'title_visible',
      text: observation.title,
      viewportProjectId: observation.viewportProjectId,
    });
  for (const heading of observation.headings) {
    if (
      heading.locatorVerified === false ||
      !isAssertableText(heading.text, EVIDENCE_TEXT_LIMITS.heading)
    )
      continue;
    map.set(heading.evidenceId, {
      kind: 'heading_visible',
      text: heading.text,
      viewportProjectId: observation.viewportProjectId,
    });
  }
  for (const element of observation.elements) {
    const name = element.accessibleName || element.label;
    if (
      !name ||
      !element.visible ||
      element.locatorVerified === false ||
      !isAssertableText(name, EVIDENCE_TEXT_LIMITS.name)
    )
      continue;
    const kind =
      element.type === 'button'
        ? 'button_visible'
        : element.type === 'link'
          ? 'link_visible'
          : ['input', 'textarea', 'select', 'checkbox', 'radio'].includes(element.type)
            ? 'form_control_visible'
            : null;
    if (kind)
      map.set(element.evidenceId, {
        kind,
        text: name,
        elementId: element.id,
        viewportProjectId: observation.viewportProjectId,
      });
  }
  return map;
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
  const observations = observationsInput.map((item) => PageObservationSchema.parse(item));
  const evidence = new Map<
    string,
    {
      kind: ScenarioStep['kind'];
      text: string;
      elementId?: string;
      viewportProjectId: ViewportProjectId;
    }
  >();
  for (const observation of observations)
    for (const [id, item] of observationEvidence(observation)) evidence.set(id, item);
  const output: TestScenario[] = [];
  const dedupe = new Set<string>();

  for (const candidate of parsed.data.scenarios) {
    const steps = candidate.steps
      .filter((step) => {
        const source = evidence.get(step.evidenceId);
        return Boolean(
          source &&
          source.kind === step.kind &&
          source.text.trim().toLowerCase() === step.expected.trim().toLowerCase() &&
          (!step.elementId || step.elementId === source.elementId),
        );
      })
      .map((step) => {
        // Only assert in the browser profiles where this exact text was observed.
        const source = evidence.get(step.evidenceId)!;
        const observedIn = new Set(
          [...evidence.values()]
            .filter((item) => item.kind === source.kind && item.text.trim() === source.text.trim())
            .map((item) => item.viewportProjectId),
        );
        const supported = step.viewportProjectIds.filter((id) => observedIn.has(id));
        return {
          ...step,
          expected: source.text.trim(),
          viewportProjectIds: supported.length ? supported : [source.viewportProjectId],
        };
      });
    if (steps.length === 0) continue;
    const evidenceIds = [...new Set(steps.map((step) => step.evidenceId))];
    const hasUnsupported =
      steps.length !== candidate.steps.length ||
      evidenceIds.length !== candidate.evidenceIds.filter((id) => evidence.has(id)).length;
    const canExecute =
      !hasUnsupported &&
      candidate.risk === 'read_only' &&
      ['observed', 'transition_verified', 'specification_backed'].includes(candidate.evidenceClass);
    const requirementBacked =
      candidate.evidenceClass === 'specification_backed' && requirements.trim().length > 0;
    const evidenceClass =
      candidate.evidenceClass === 'specification_backed' && !requirementBacked
        ? 'inferred'
        : candidate.evidenceClass;
    const requirementRef = requirementBacked ? 'user-requirements' : undefined;
    const key = candidate.scenarioKey.toLowerCase();
    if (dedupe.has(key)) continue;
    dedupe.add(key);
    const scenario: TestScenario = {
      ...candidate,
      id: randomUUID(),
      steps,
      evidenceIds,
      evidenceClass,
      reviewStatus:
        canExecute && evidenceClass !== 'inferred' && evidenceClass !== 'unknown'
          ? 'ready'
          : 'needs_review',
      risk: candidate.risk === 'read_only' ? 'read_only' : candidate.risk,
      ...(requirementRef ? { requirementRef } : {}),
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
