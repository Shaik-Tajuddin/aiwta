import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { artifactPath } from '@aiwta/storage';
import { zipProject, generateProject } from './index';
import type { TestScenario } from '@aiwta/contracts';

const scenario: TestScenario = {
  id: 'scenario-1',
  scenarioKey: 'welcome-heading',
  title: 'The welcome heading is visible',
  description: '',
  category: 'smoke',
  priority: 'low',
  steps: [
    {
      kind: 'heading_visible',
      expected: 'Welcome to the fixture',
      evidenceId: 'heading-1',
      viewportProjectIds: ['desktop-chromium'],
    },
  ],
  expectedResults: ['The heading Welcome to the fixture is visible.'],
  evidenceIds: ['heading-1'],
  evidenceClass: 'observed',
  confidence: 0.8,
  reviewStatus: 'approved',
  risk: 'read_only',
};

test('the fixture scenario is read-only', () => {
  assert.equal(scenario.risk, 'read_only');
  assert.ok(
    scenario.steps.every((step) =>
      [
        'title_visible',
        'heading_visible',
        'button_visible',
        'link_visible',
        'form_control_visible',
      ].includes(step.kind),
    ),
  );
});

test('generates a self-contained project ZIP only under local artifact storage', async () => {
  const previousRoot = process.env.LOCAL_DATA_ROOT;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aiwta-code-generator-'));
  process.env.LOCAL_DATA_ROOT = root;
  try {
    const generated = await generateProject({
      projectId: 'generator-test-project',
      scanId: 'scan-test',
      name: 'aiwta-test-project',
      scenarios: [scenario],
    });
    const spec = await fs.readFile(
      path.join(generated.directory, 'tests', 'generated.spec.ts'),
      'utf8',
    );
    const scenarios = await fs.readFile(
      path.join(generated.directory, 'tests', 'scenarios.json'),
      'utf8',
    );
    const readme = await fs.readFile(path.join(generated.directory, 'README.md'), 'utf8');
    assert.match(spec, /from '\.\/scenarios\.json'/);
    assert.match(spec, /from '\.\/page-checks'/);
    assert.ok(generated.fileList.includes('tests/page-checks.js'));
    assert.match(scenarios, /Welcome to the fixture/);
    assert.ok(generated.fileList.includes('playwright.config.ts'));
    assert.ok(generated.fileList.includes('tests/scenarios.json'));
    assert.ok(generated.fileList.includes('.env.example'));
    assert.match(readme, /does not load `\.env` automatically/);
    assert.match(readme, /127\.0\.0\.1:3010/);

    const archivePath = artifactPath('scan-test/generator-test.zip');
    await zipProject(generated.directory, archivePath);
    const archive = await fs.readFile(archivePath);
    assert.ok(archive.byteLength > 100);
    const names: string[] = [];
    for (let offset = 0; offset + 46 <= archive.length; offset++) {
      if (archive.readUInt32LE(offset) !== 0x02014b50) continue;
      const nameLength = archive.readUInt16LE(offset + 28);
      const extraLength = archive.readUInt16LE(offset + 30);
      const commentLength = archive.readUInt16LE(offset + 32);
      names.push(archive.toString('utf8', offset + 46, offset + 46 + nameLength));
      offset += 45 + nameLength + extraLength + commentLength;
    }
    assert.ok(names.includes('tests/generated.spec.ts'));
    assert.ok(names.includes('package.json'));
    assert.ok(names.includes('.env.example'));
    assert.ok(!names.includes('.env'));
    await assert.rejects(() => zipProject(root, archivePath), /outside generated project storage/);
  } finally {
    if (previousRoot === undefined) delete process.env.LOCAL_DATA_ROOT;
    else process.env.LOCAL_DATA_ROOT = previousRoot;
    await fs.rm(root, { recursive: true, force: true });
  }
});
