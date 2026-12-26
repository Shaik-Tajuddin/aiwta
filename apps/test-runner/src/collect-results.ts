import { stripVTControlCharacters } from 'node:util';
import { redactSensitiveText } from '@aiwta/contracts';

export type CollectedResult = {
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

function pushResult(
  results: CollectedResult[],
  input: {
    testKey: string;
    projectName?: string;
    status?: string;
    duration?: number;
    error?: { message?: string; stack?: string };
  },
) {
  results.push({
    testKey: input.testKey.slice(0, 180),
    projectName: (input.projectName || 'unknown').slice(0, 60),
    outcome: outcomeFromStatus(input.status || 'unknown'),
    durationMs: Math.max(0, Math.round(input.duration || 0)),
    ...(input.error
      ? {
          error: {
            message: cleanError(input.error.message || 'Test failed.').slice(0, 800),
            stack: cleanError(input.error.stack || '').slice(0, 1200),
          },
        }
      : {}),
  });
}

/** Playwright JSON reporter nests cases under suites[].specs[].tests[]. */
export function collectResults(node: unknown, results: CollectedResult[] = []): CollectedResult[] {
  if (!node || typeof node !== 'object') return results;
  const value = node as {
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
    tests?: Array<{
      title?: string;
      projectName?: string;
      results?: Array<{
        status?: string;
        duration?: number;
        error?: { message?: string; stack?: string };
      }>;
    }>;
  };
  for (const spec of value.specs ?? []) {
    for (const testCase of spec.tests ?? []) {
      for (const result of testCase.results ?? []) {
        pushResult(results, {
          testKey: spec.title || 'generated-test',
          ...(testCase.projectName ? { projectName: testCase.projectName } : {}),
          ...(result.status ? { status: result.status } : {}),
          ...(typeof result.duration === 'number' ? { duration: result.duration } : {}),
          ...(result.error ? { error: result.error } : {}),
        });
      }
    }
  }
  for (const testCase of value.tests ?? []) {
    for (const result of testCase.results ?? []) {
      pushResult(results, {
        testKey: testCase.title || 'generated-test',
        ...(testCase.projectName ? { projectName: testCase.projectName } : {}),
        ...(result.status ? { status: result.status } : {}),
        ...(typeof result.duration === 'number' ? { duration: result.duration } : {}),
        ...(result.error ? { error: result.error } : {}),
      });
    }
  }
  for (const suite of value.suites ?? []) collectResults(suite, results);
  return results;
}
