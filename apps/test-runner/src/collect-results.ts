import { stripVTControlCharacters } from 'node:util';
import { clip, redactSensitiveText } from '@aiwta/contracts';

type CollectedResult = {
  testKey: string;
  projectName: string;
  outcome: string;
  durationMs: number;
  error?: object;
};

const cleanError = (value: string) => redactSensitiveText(stripVTControlCharacters(value));

function outcomeFromStatus(status: string): string {
  if (status === 'passed') return 'passed';
  if (status === 'skipped') return 'skipped';
  return 'failed';
}

type Report = {
  suites?: unknown[];
  specs?: Array<{
    title?: string;
    tests?: Array<{
      projectName?: string;
      results?: Array<{
        status?: string;
        duration?: number;
        error?: { message?: string; stack?: string };
      }>;
    }>;
  }>;
};

/** Tests without a result, because the run reached its time limit first. */
export function countUnfinished(node: unknown): number {
  const value = (node ?? {}) as Report;
  const own = (value.specs ?? [])
    .flatMap((spec) => spec.tests ?? [])
    .filter((item) => (item.results ?? []).every((result) => result.status === 'interrupted'));
  return (value.suites ?? []).reduce<number>(
    (sum, suite) => sum + countUnfinished(suite),
    own.length,
  );
}

/** Playwright JSON reporter nests cases under suites[].specs[].tests[]. */
export function collectResults(node: unknown, results: CollectedResult[] = []): CollectedResult[] {
  if (!node || typeof node !== 'object') return results;
  const value = node as Report;
  for (const spec of value.specs ?? []) {
    for (const testCase of spec.tests ?? []) {
      for (const result of testCase.results ?? []) {
        // Cut off by the time limit: that says nothing about the page.
        if (result.status === 'interrupted') continue;
        results.push({
          testKey: clip(spec.title || 'generated-test', 180),
          projectName: (testCase.projectName || 'unknown').slice(0, 60),
          outcome: outcomeFromStatus(result.status || 'unknown'),
          durationMs: Math.max(0, Math.round(result.duration || 0)),
          ...(result.error
            ? {
                error: {
                  message: clip(cleanError(result.error.message || 'Test failed.'), 800),
                  stack: clip(cleanError(result.error.stack || ''), 1200),
                },
              }
            : {}),
        });
      }
    }
  }
  for (const suite of value.suites ?? []) collectResults(suite, results);
  return results;
}
