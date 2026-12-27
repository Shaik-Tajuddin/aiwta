import { z } from 'zod';

export const viewportProjectIds = ['desktop-chromium', 'mobile-chromium', 'mobile-webkit'] as const;
export const ViewportProjectIdSchema = z.enum(viewportProjectIds);
export type ViewportProjectId = z.infer<typeof ViewportProjectIdSchema>;

export const ScanStatusSchema = z.enum([
  'CREATED',
  'VALIDATING_TARGET',
  'QUEUED',
  'INSPECTING',
  'GENERATING_SCENARIOS',
  'SCENARIOS_READY',
  'GENERATING_PROJECT',
  'PROJECT_READY',
  'EXECUTING_TESTS',
  'COMPLETED',
  'COMPLETED_WITH_ISSUES',
  'FAILED',
  'CANCELLED',
]);
export type ScanStatus = z.infer<typeof ScanStatusSchema>;

export const CreateScanSchema = z
  .object({
    url: z
      .string()
      .trim()
      .min(8)
      .max(2048)
      .url()
      .refine((value) => {
        try {
          const parsed = new URL(value);
          return (
            ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
          );
        } catch {
          return false;
        }
      }, 'Enter an absolute HTTP or HTTPS URL without embedded credentials.'),
    requirements: z.string().trim().max(3000).optional().default(''),
    scenarioPrompt: z.string().trim().max(8000).optional().default(''),
    authorizedToTest: z.literal(true, {
      errorMap: () => ({ message: 'Confirm you own or are authorized to test this target.' }),
    }),
    viewportProjectIds: z
      .array(ViewportProjectIdSchema)
      .min(1)
      .max(3)
      .default(['desktop-chromium', 'mobile-chromium']),
  })
  .strict();
export type CreateScanInput = z.infer<typeof CreateScanSchema>;

export const ComposePromptSchema = z
  .object({
    intent: z.string().trim().max(3000).optional().default(''),
  })
  .strict();
export type ComposePromptInput = z.infer<typeof ComposePromptSchema>;

export const EvidenceClassSchema = z.enum([
  'observed',
  'transition_verified',
  'specification_backed',
  'inferred',
  'unknown',
]);
export const ReviewStatusSchema = z.enum([
  'ready',
  'needs_review',
  'approved',
  'excluded',
  'blocked',
]);
export const FailureCategorySchema = z.enum([
  'LOCATOR_NOT_FOUND',
  'LOCATOR_AMBIGUOUS',
  'ASSERTION_MISMATCH',
  'APPLICATION_ERROR',
  'NAVIGATION_TIMEOUT',
  'AUTH_EXPIRED',
  'NETWORK_BLOCKED',
  'FLAKY',
  'TEST_CODE_ERROR',
  'UNKNOWN',
]);
export type FailureCategory = z.infer<typeof FailureCategorySchema>;
export const RepairPatchSchema = z
  .object({
    type: z.literal('increase_assertion_timeout'),
    fromMs: z.number().int().min(1000).max(15000),
    toMs: z.number().int().min(1000).max(15000),
  })
  .strict();
export type RepairPatch = z.infer<typeof RepairPatchSchema>;
export const ScenarioCategorySchema = z.enum([
  'smoke',
  'functional',
  'responsive',
  'accessibility',
  'negative',
]);
export const ScenarioPrioritySchema = z.enum(['critical', 'high', 'medium', 'low']);

export const EVIDENCE_TEXT_LIMITS = {
  title: 300,
  heading: 300,
  name: 200,
  consoleIssue: 500,
} as const;

/** Shortens text for storage. A cut through an emoji leaves half a character, which PostgreSQL refuses, like NUL. */
export function clip(text: string, limit: number): string {
  return text
    .slice(0, limit)
    .replace(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|\0/g,
      '\uFFFD',
    );
}

/** Redacted or possibly truncated text can never equal what the page shows, so it must not become an assertion. */
export function isAssertableText(text: string, limit: number): boolean {
  return text.trim().length > 0 && text.length < limit && !text.includes('[redacted-');
}

/** The landmark roles that a scan records and the engine tests. */
export const LANDMARK_ROLES = ['main', 'navigation', 'banner', 'contentinfo', 'complementary'];

export const ObservationElementSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['button', 'link', 'input', 'textarea', 'select', 'checkbox', 'radio', 'other']),
  role: z.string().optional(),
  accessibleName: z.string().max(EVIDENCE_TEXT_LIMITS.name).optional(),
  label: z.string().max(EVIDENCE_TEXT_LIMITS.name).optional(),
  placeholder: z.string().max(200).optional(),
  href: z.string().max(2048).optional(),
  inputType: z.string().max(30).optional(),
  visible: z.boolean(),
  enabled: z.boolean(),
  required: z.boolean().optional(),
  /** False when the locator a generated test would use did not find this element during the scan. */
  locatorVerified: z.boolean().optional(),
  /** How many visible elements that locator found, when more than one. */
  matchCount: z.number().int().positive().optional(),
  /** What clicking this control did during the scan. Set only when the click was tried and undone. */
  behavior: z.enum(['toggles', 'scrolls_to_anchor']).optional(),
  /** The `#id` that a `scrolls_to_anchor` link points to. */
  anchor: z.string().max(200).optional(),
  evidenceId: z.string().min(1),
});
export type ObservationElement = z.infer<typeof ObservationElementSchema>;

export const PageObservationSchema = z.object({
  id: z.string().min(1),
  scanId: z.string().min(1),
  viewportProjectId: ViewportProjectIdSchema,
  requestedUrl: z.string().url(),
  finalUrl: z.string().url(),
  title: z.string().max(EVIDENCE_TEXT_LIMITS.title).nullable(),
  titleEvidenceId: z.string().optional(),
  capturedAt: z.string().datetime(),
  viewport: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    isMobile: z.boolean(),
  }),
  pageStatus: z.enum(['loaded', 'partial', 'failed']),
  headings: z
    .array(
      z.object({
        level: z.number().int().min(1).max(6),
        text: z.string().min(1).max(EVIDENCE_TEXT_LIMITS.heading),
        locatorVerified: z.boolean().optional(),
        matchCount: z.number().int().positive().optional(),
        evidenceId: z.string().min(1),
      }),
    )
    .max(100),
  landmarks: z
    .array(
      z.object({
        role: z.string(),
        label: z.string().optional(),
        locatorVerified: z.boolean().optional(),
        evidenceId: z.string(),
      }),
    )
    .max(50),
  images: z
    .array(
      z.object({
        alt: z.string().min(1).max(EVIDENCE_TEXT_LIMITS.name),
        locatorVerified: z.boolean().optional(),
        evidenceId: z.string(),
      }),
    )
    .max(50)
    .default([]),
  /** Facts from the document itself, such as `<html lang>` and the meta description. */
  language: z.string().max(35).optional(),
  metaDescription: z.string().max(EVIDENCE_TEXT_LIMITS.title).optional(),
  elements: z.array(ObservationElementSchema).max(200),
  documentOverflow: z.boolean().optional(),
  /** Uncaught exceptions while the page loaded. Missing in scans from before this was recorded. */
  scriptErrorCount: z.number().int().nonnegative().optional(),
  consoleIssues: z.array(z.string().max(EVIDENCE_TEXT_LIMITS.consoleIssue)).max(30).default([]),
  screenshotArtifactId: z.string().optional(),
  evidenceArtifactId: z.string().optional(),
});
export type PageObservation = z.infer<typeof PageObservationSchema>;

export const ScenarioStepSchema = z
  .object({
    kind: z.enum([
      'title_visible',
      'heading_visible',
      'button_visible',
      'link_visible',
      'form_control_visible',
      'landmark_visible',
      'image_visible',
      'link_target',
      'field_required',
      'page_language',
      'meta_description',
      'disclosure_toggles',
      'anchor_scrolls',
      'no_script_errors',
    ]),
    expected: z.string().min(1).max(300),
    /**
     * The second half of a check. link_target: a path for the same site, otherwise origin and path.
     * landmark_visible: the ARIA role. anchor_scrolls: the `#id`.
     */
    value: z.string().min(1).max(2048).optional(),
    /** For repeated controls, such as "Add to cart": half as many as the scan saw, because lists change. */
    minCount: z.number().int().min(2).optional(),
    evidenceId: z.string().min(1),
    elementId: z.string().optional(),
    viewportProjectIds: z
      .array(ViewportProjectIdSchema)
      .min(1)
      .max(3)
      .default(['desktop-chromium']),
  })
  .strict();
export type ScenarioStep = z.infer<typeof ScenarioStepSchema>;

/** Checks that click something. Each click was tried and undone during the scan. */
export const INTERACTIVE_STEP_KINDS: readonly ScenarioStep['kind'][] = [
  'disclosure_toggles',
  'anchor_scrolls',
];

/** The only scenarios that may become executable tests, once a person has approved them. */
export function isExecutableScenario(
  scenario: Pick<z.infer<typeof TestScenarioSchema>, 'risk' | 'evidenceClass' | 'steps'>,
): boolean {
  if (scenario.steps.some((step) => INTERACTIVE_STEP_KINDS.includes(step.kind)))
    return scenario.risk === 'reversible' && scenario.evidenceClass === 'transition_verified';
  return (
    scenario.risk === 'read_only' &&
    ['observed', 'transition_verified', 'specification_backed'].includes(scenario.evidenceClass)
  );
}

export const TestScenarioSchema = z
  .object({
    id: z.string().min(1),
    scenarioKey: z.string().min(1).max(160),
    title: z.string().min(3).max(140),
    description: z.string().max(600).default(''),
    category: ScenarioCategorySchema,
    priority: ScenarioPrioritySchema,
    steps: z.array(ScenarioStepSchema).min(1).max(8),
    expectedResults: z.array(z.string().min(1).max(300)).min(1).max(8),
    evidenceIds: z.array(z.string().min(1)).min(1).max(30),
    evidenceClass: EvidenceClassSchema,
    confidence: z.number().min(0).max(1),
    reviewStatus: ReviewStatusSchema,
    risk: z.enum(['read_only', 'reversible', 'state_changing', 'external_side_effect', 'unknown']),
    requirementRef: z.string().optional(),
  })
  .strict();
export type TestScenario = z.infer<typeof TestScenarioSchema>;

export const ScenarioListSchema = z.array(TestScenarioSchema).max(60);
export const ScenarioGenerationResponseSchema = z
  .object({ scenarios: ScenarioListSchema })
  .strict();

export const ReviewScenarioSchema = z
  .object({
    reviewStatus: z.enum(['approved', 'excluded', 'needs_review']),
    title: z.string().min(3).max(140).optional(),
    description: z.string().max(600).optional(),
  })
  .strict();

export interface StageEventDto {
  id: string;
  stage: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'INFO';
  message: string;
  createdAt: string;
}

/** Does not shorten the text: callers with a storage limit must slice the result. */
export function redactSensitiveText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,255}\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/\b(?:\+?\d[\d\s().-]{8,40}\d)\b/g, (match) =>
      /^\d{4}-\d{2}-\d{2}$/.test(match) ? match : '[redacted-phone]',
    )
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, '[redacted-number]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._~+/-]+=*)\b/gi, '[redacted-secret]')
    .replace(
      /([?&](?:token|key|secret|auth|session|code|password|credential|signature|api[_-]?key|access[_-]?token|refresh[_-]?token)[A-Za-z0-9_.-]*)=([^&#\s]*)/gi,
      (_match, prefix: string) => `${prefix}=[redacted-query]`,
    );
}
