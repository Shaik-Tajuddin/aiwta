import { stripVTControlCharacters } from 'node:util';
import { redactSensitiveText } from '@aiwta/contracts';

export interface CollectedResult { testKey: string; projectName: string; outcome: 'passed' | 'failed' | 'skipped'; durationMs: number; error?: { message: string; stack: string } }

interface ReportSuite {
  suites?: ReportSuite[];
  specs?: Array<{ title?: string; tests?: Array<{ projectName?: string; results?: Array<{ status?: string; duration?: number; error?: { message?: string; stack?: string } }> }> }>;
}

const cleanError = (value: string, limit: number) => redactSensitiveText(stripVTControlCharacters(value)).slice(0, limit);

/** Reads Playwright's JSON report, where titles sit on specs and outcomes on suites[].specs[].tests[].results[]. */
export function collectResults(suite: ReportSuite): CollectedResult[] {
  const own = (suite.specs ?? []).flatMap((spec) => (spec.tests ?? []).flatMap((test) => (test.results ?? []).map((result): CollectedResult => ({
    testKey: (spec.title || 'generated-test').slice(0, 180),
    projectName: (test.projectName || 'unknown').slice(0, 60),
    outcome: result.status === 'passed' || result.status === 'skipped' ? result.status : 'failed',
    durationMs: Math.max(0, Math.round(result.duration || 0)),
    ...(result.error ? { error: { message: cleanError(result.error.message || 'Test failed.', 800), stack: cleanError(result.error.stack || '', 1200) } } : {})
  }))));
  return [...own, ...(suite.suites ?? []).flatMap(collectResults)];
}
