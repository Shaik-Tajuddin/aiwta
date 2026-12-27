import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { redactSensitiveText } from '@aiwta/contracts';
import { buildEngineScenarios } from '@aiwta/scenario-engine';
import {
  assertSafeBaseUrl,
  AiProviderError,
  composeScenarioPrompt,
  DEFAULT_SCENARIO_SYSTEM_PROMPT,
  generateScenarios,
  parseScenarios,
  pickAssistantText,
  resolveReasoningEffort,
  resolveSystemPrompt,
  summarizeProviderErrorBody,
  toSanitizedEvidence,
} from './index';
import type { PageObservation } from '@aiwta/contracts';

const observation: PageObservation = {
  id: 'obs',
  scanId: 's',
  viewportProjectId: 'desktop-chromium',
  requestedUrl: 'https://example.test/account?token=abc',
  finalUrl: 'https://example.test/account?token=abc',
  title: 'Contact jane@example.com',
  titleEvidenceId: 't',
  capturedAt: new Date().toISOString(),
  viewport: { width: 1440, height: 900, isMobile: false },
  pageStatus: 'loaded',
  headings: [],
  landmarks: [],
  images: [],
  elements: [
    {
      id: 'e',
      type: 'input',
      label: 'Phone',
      placeholder: '555-555-5555',
      visible: true,
      enabled: true,
      evidenceId: 'e1',
    },
  ],
  consoleIssues: [],
};

test('sanitizes user-visible evidence before it is sent to a provider', () => {
  const output = toSanitizedEvidence([observation]);
  assert.ok(!output.includes('jane@example.com'));
  assert.ok(!output.includes('555-555-5555'));
  assert.ok(!output.includes('token=abc'));
  assert.ok(output.includes('[redacted-email]'));
});

test('redacts likely secrets from text', () => {
  const clean = redactSensitiveText('Bearer abcdefghijklmnopqrstuvwxyz and user@example.org');
  assert.ok(!clean.includes('user@example.org'));
  assert.ok(!clean.includes('abcdefghijklmnopqrstuvwxyz'));
});

test('oversized evidence stays valid JSON within the limit', () => {
  const elements = Array.from({ length: 200 }, (_, index) => ({
    id: `e${index}`,
    type: 'link' as const,
    accessibleName: `Product link ${index}`,
    visible: true,
    enabled: true,
    evidenceId: `ev${index}`,
  }));
  const output = toSanitizedEvidence(
    [
      { ...observation, elements },
      { ...observation, elements },
    ],
    8000,
  );
  assert.ok(output.length <= 8000);
  assert.ok(JSON.parse(output)[0].controls.length > 0);
});

test('keeps valid scenarios and rejects an answer with none', () => {
  const [valid] = buildEngineScenarios({ observations: [{ ...observation, title: 'Shop' }] });
  assert.equal(parseScenarios({ scenarios: [valid, { title: 'incomplete' }] }).length, 1);
  assert.throws(
    () => parseScenarios({ scenarios: [{ title: 'incomplete' }] }),
    /scenario contract/,
  );
});

test('resolveSystemPrompt prefers override, then env, then built-in default', () => {
  const previous = process.env.AI_SYSTEM_PROMPT;
  try {
    assert.equal(resolveSystemPrompt('  custom override  '), 'custom override');
    delete process.env.AI_SYSTEM_PROMPT;
    assert.equal(resolveSystemPrompt(''), DEFAULT_SCENARIO_SYSTEM_PROMPT);
    process.env.AI_SYSTEM_PROMPT = ' from-env ';
    assert.equal(resolveSystemPrompt(undefined), 'from-env');
  } finally {
    if (previous === undefined) delete process.env.AI_SYSTEM_PROMPT;
    else process.env.AI_SYSTEM_PROMPT = previous;
  }
});

test('composeScenarioPrompt appends operator intent only when present', () => {
  assert.equal(
    composeScenarioPrompt('', DEFAULT_SCENARIO_SYSTEM_PROMPT),
    DEFAULT_SCENARIO_SYSTEM_PROMPT,
  );
  const composed = composeScenarioPrompt('Check the 404 heading', 'Base rules.');
  assert.match(composed, /^Base rules\./);
  assert.match(composed, /Scenario focus from the operator/);
  assert.match(composed, /Check the 404 heading/);
});

test('assertSafeBaseUrl allows local Ollama via host.docker.internal over HTTP', () => {
  assert.equal(
    assertSafeBaseUrl('http://host.docker.internal:11434/v1'),
    'http://host.docker.internal:11434/v1',
  );
  assert.equal(assertSafeBaseUrl('http://127.0.0.1:11434/v1'), 'http://127.0.0.1:11434/v1');
  assert.throws(
    () => assertSafeBaseUrl('http://example.com/v1'),
    (error: unknown) => error instanceof AiProviderError && error.code === 'AI_CONFIG_INVALID',
  );
});

test('pickAssistantText prefers content and falls back to reasoning fields', () => {
  assert.equal(pickAssistantText({ content: ' {"ok":true} ' }), '{"ok":true}');
  assert.equal(pickAssistantText({ content: '', reasoning: '{"a":1}' }), '{"a":1}');
  assert.equal(pickAssistantText({ content: '   ', reasoning_content: '{"b":2}' }), '{"b":2}');
  assert.throws(
    () => pickAssistantText({ content: '' }),
    (error: unknown) => error instanceof AiProviderError && error.code === 'AI_OUTPUT_EMPTY',
  );
});

test('resolveReasoningEffort omits empty or explicit omit values', () => {
  assert.equal(resolveReasoningEffort(undefined), undefined);
  assert.equal(resolveReasoningEffort(''), undefined);
  assert.equal(resolveReasoningEffort('  '), undefined);
  assert.equal(resolveReasoningEffort('omit'), undefined);
  assert.equal(resolveReasoningEffort('OMIT'), undefined);
  assert.equal(resolveReasoningEffort('none'), 'none');
  assert.equal(resolveReasoningEffort(' low '), 'low');
});

test('summarizeProviderErrorBody extracts provider message safely', () => {
  assert.equal(
    summarizeProviderErrorBody('{"error":{"message":"unsupported reasoning_effort"}}'),
    'unsupported reasoning_effort',
  );
  assert.equal(summarizeProviderErrorBody('{"message":"bad request"}'), 'bad request');
  assert.equal(summarizeProviderErrorBody('plain failure text'), 'plain failure text');
  assert.equal(summarizeProviderErrorBody(''), '');
});

test('the engine is the default provider and mock is its old name', async () => {
  const previous = process.env.AI_PROVIDER;
  delete process.env.AI_PROVIDER;
  try {
    for (const input of [{}, { provider: 'mock' }]) {
      const result = await generateScenarios({ observations: [observation], ...input });
      assert.deepEqual([result.provider, result.model], ['engine', 'rule-engine']);
    }
  } finally {
    if (previous !== undefined) process.env.AI_PROVIDER = previous;
  }
});

test('retries without the parameters that newer models reject', async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const server = http.createServer((request, response) => {
    let text = '';
    request.on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      const body = JSON.parse(text) as Record<string, unknown>;
      bodies.push(body);
      const rejected = ['max_tokens', 'temperature'].find((name) => name in body);
      response
        .writeHead(rejected ? 400 : 200, { 'content-type': 'application/json' })
        .end(
          JSON.stringify(
            rejected
              ? { error: { message: `Unsupported parameter: '${rejected}'.`, param: rejected } }
              : { choices: [{ message: { content: '{"scenarios":[]}' } }] },
          ),
        );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const input = {
    observations: [],
    provider: 'openai-compatible',
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    model: 'new-model',
    apiKey: 'test',
    maxOutputTokens: 77,
  };
  try {
    assert.deepEqual((await generateScenarios(input)).scenarios, []);
    assert.equal(bodies.length, 3);
    assert.equal(bodies[2]!.max_completion_tokens, 77);
  } finally {
    server.close();
  }
});
