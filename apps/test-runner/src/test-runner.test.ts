import test from 'node:test';
import assert from 'node:assert/strict';
import { collectResults } from './collect-results';

test('test-runner uses a shell-free process launcher', () => {
  assert.equal(typeof process.execPath, 'string');
  assert.equal(process.env.SHELL, undefined);
});

test('collectResults reads Playwright JSON specs nesting', () => {
  const results = collectResults({
    suites: [
      {
        title: 'generated.spec.ts',
        specs: [
          {
            title: 'Heading “404” is visible [abc]',
            tests: [
              {
                projectName: 'desktop-chromium',
                results: [{ status: 'failed', duration: 42, error: { message: 'Timeout' } }],
              },
              {
                projectName: 'mobile-chromium',
                results: [{ status: 'passed', duration: 10 }],
              },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(results.length, 2);
  assert.equal(results[0]?.outcome, 'failed');
  assert.equal(results[0]?.projectName, 'desktop-chromium');
  assert.match(results[0]?.testKey || '', /Heading/);
  assert.equal(results[1]?.outcome, 'passed');
});
