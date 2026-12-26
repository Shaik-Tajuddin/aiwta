import { stripVTControlCharacters } from 'node:util';
import { redactSensitiveText } from '@aiwta/contracts';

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

/** Playwright JSON reporter nests cases under suites[].specs[].tests[]. */
export function collectResults(node: unknown, results: CollectedResult[] = []): CollectedResult[] {
  if (!node || typeof node !== 'object') return results;
  const value = node as Report;
  for (const spec of value.specs ?? []) {
    for (const testCase of spec.tests ?? []) {
      for (const result of testCase.results ?? []) {
        results.push({
          testKey: (spec.title || 'generated-test').slice(0, 180),
          projectName: (testCase.projectName || 'unknown').slice(0, 60),
          outcome: outcomeFromStatus(result.status || 'unknown'),
          durationMs: Math.max(0, Math.round(result.duration || 0)),
          ...(result.error
            ? {
                error: {
                  message: cleanError(result.error.message || 'Test failed.').slice(0, 800),
                  stack: cleanError(result.error.stack || '').slice(0, 1200),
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
