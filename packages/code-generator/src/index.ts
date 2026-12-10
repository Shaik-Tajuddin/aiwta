import { randomUUID } from 'node:crypto';
import { createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import archiver from 'archiver';
import { TestScenarioSchema, type TestScenario, type ViewportProjectId } from '@aiwta/contracts';
import { localRoot, projectPath, resolveInside } from '@aiwta/storage';

export const GENERATOR_VERSION = '0.1.1';

function safeProjectName(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'generated-playwright-project'
  );
}

const VIEWPORT_PROJECT_IDS = ['desktop-chromium', 'mobile-chromium', 'mobile-webkit'] as const;

// The evidence ID prefix names the viewport the element was observed in. Trust it over
// the model-supplied viewportProjectIds, which can disagree with the evidence.
function stepViewportProjectIds(step: TestScenario['steps'][number]): ViewportProjectId[] {
  const observed = VIEWPORT_PROJECT_IDS.find((id) => step.evidenceId.startsWith(`${id}-`));
  return observed ? [observed] : (step.viewportProjectIds as ViewportProjectId[]);
}

function scenarioSource(scenarios: TestScenario[]): string {
  return JSON.stringify(
    scenarios.map((scenario) => {
      const steps = scenario.steps.map((step) => ({
        ...step,
        viewportProjectIds: stepViewportProjectIds(step),
      }));
      return {
        id: scenario.id,
        title: scenario.title,
        scenarioKey: scenario.scenarioKey,
        steps,
        viewportProjectIds: [
          ...new Set(steps.flatMap((step) => step.viewportProjectIds)),
        ] as ViewportProjectId[],
      };
    }),
    null,
    2,
  );
}

function generatedSpec(): string {
  return `import { test, expect } from './fixtures';
import scenarios from './scenarios.json';

type Step = { kind: 'title_visible' | 'heading_visible' | 'button_visible' | 'link_visible' | 'form_control_visible'; expected: string; evidenceId: string; elementId?: string; viewportProjectIds: string[] };
type Scenario = { id: string; title: string; scenarioKey: string; steps: Step[]; viewportProjectIds: string[] };

for (const scenario of scenarios as Scenario[]) {
  test(\`\${scenario.title} [\${scenario.id}]\`, async ({ page }, testInfo) => {
    if (!scenario.viewportProjectIds.includes(testInfo.project.name)) test.skip(true, 'Scenario is not scoped to this browser project.');
    const baseUrl = process.env.BASE_URL;
    if (!baseUrl) throw new Error('Set BASE_URL to the authorized page you want to test.');
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    for (const step of scenario.steps) {
      if (!scenario.viewportProjectIds.includes(testInfo.project.name)) continue;
      if (step.kind === 'title_visible') await expect(page).toHaveTitle(step.expected);
      else if (step.kind === 'heading_visible') await expect(page.getByRole('heading', { name: step.expected, exact: true })).toBeVisible();
      else if (step.kind === 'button_visible') await expect(page.getByRole('button', { name: step.expected, exact: true })).toBeVisible();
      else if (step.kind === 'link_visible') await expect(page.getByRole('link', { name: step.expected, exact: true })).toBeVisible();
      else if (step.kind === 'form_control_visible') await expect(page.getByLabel(step.expected, { exact: true })).toBeVisible();
    }
  });
}
`;
}

function generatedFixtures(): string {
  return `import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { test as base, expect } from '@playwright/test';

const allowlist = new Set((process.env.DEV_TARGET_ALLOWLIST || '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean));
async function assertPublicRequest(value: string) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Blocked unsupported or credential-bearing URL.');
  const host = url.hostname.replace(/^\\[|\\]$/g, '').toLowerCase();
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  if (allowlist.has(\`\${host}:\${port}\`)) return;
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (!addresses.length || addresses.some(({ address }) => ipaddr.parse(address).range() !== 'unicast')) throw new Error('Blocked private, reserved, or unresolved target. Add an exact host:port only for a system you control.');
}

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.route('**/*', async (route) => {
      const value = route.request().url();
      if (/^(data|blob|about):/i.test(value)) { await route.continue(); return; }
      try { await assertPublicRequest(value); await route.continue(); }
      catch { await route.abort('blockedbyclient'); }
    });
    await use(page);
  }
});
export { expect };
`;
}

function generatedConfig(): string {
  return `import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'reports/results.json' }], ['html', { outputFolder: 'reports/html', open: 'never' }]],
  outputDir: 'test-results',
  timeout: 30000,
  expect: { timeout: 5000 },
  use: { actionTimeout: 10000, navigationTimeout: 30000, screenshot: 'only-on-failure', trace: 'retain-on-failure', video: 'retain-on-failure' },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
    { name: 'mobile-webkit', use: { ...devices['iPhone 13'] } }
  ]
});
`;
}

function projectFiles(projectName: string, scenarios: TestScenario[]): Record<string, string> {
  const checked = scenarios.map((scenario) => TestScenarioSchema.parse(scenario));
  return {
    'package.json':
      JSON.stringify(
        {
          name: safeProjectName(projectName),
          version: '1.0.0',
          private: true,
          scripts: {
            test: 'playwright test',
            'test:list': 'playwright test --list',
            typecheck: 'tsc --noEmit',
          },
          devDependencies: {
            '@playwright/test': '1.65.2',
            typescript: '5.9.3',
            'ipaddr.js': '2.2.0',
            '@types/node': '20.17.30',
          },
        },
        null,
        2,
      ) + '\n',
    'tsconfig.json':
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            module: 'commonjs',
            moduleResolution: 'node',
            strict: true,
            esModuleInterop: true,
            resolveJsonModule: true,
            skipLibCheck: true,
            types: ['node'],
          },
          include: ['playwright.config.ts', 'tests/**/*.ts'],
        },
        null,
        2,
      ) + '\n',
    'playwright.config.ts': generatedConfig(),
    'tests/fixtures.ts': generatedFixtures(),
    'tests/generated.spec.ts': generatedSpec(),
    // Spec imports ./scenarios.json; keep the JSON beside the test file.
    'tests/scenarios.json': scenarioSource(checked) + '\n',
    '.env.example': 'BASE_URL=\nDEV_TARGET_ALLOWLIST=\n',
    '.gitignore':
      'node_modules/\n.env\nplaywright/.auth/\nplaywright-report/\ntest-results/\nreports/\n',
    'README.md': `# ${projectName}

Generated by AI Web Test Architect (template ${GENERATOR_VERSION}).

## Run locally

1. Install Node.js 20.9 or newer.
2. Set \`BASE_URL\` to the authorized staging page and, only for an owned local fixture, set the exact \`DEV_TARGET_ALLOWLIST\` host:port.
3. Install dependencies: \`npm install\`.
4. Install browsers: \`npx playwright install chromium webkit\`.
5. Run checks: \`npm test\`.

PowerShell example for the built-in fixture published on the host at port 3010:
\`\`\`powershell
$env:BASE_URL = "http://127.0.0.1:3010"
$env:DEV_TARGET_ALLOWLIST = "127.0.0.1:3010"
npm test
\`\`\`

The generated project does not load \`.env\` automatically; set variables in the shell or use a dotenv loader you trust. These tests use visible browser evidence from one scan. They do not assert hidden business rules. Review each scenario and its evidence before using it against a live system. No credentials, cookies, or live auth state are included. Browser requests are checked against a private-address policy; set \`DEV_TARGET_ALLOWLIST\` only for exact local targets you control.
`,
    'manifest.json':
      JSON.stringify(
        {
          generatorVersion: GENERATOR_VERSION,
          createdAt: new Date().toISOString(),
          scenarioIds: checked.map((scenario) => scenario.id),
          sourceUrlIncluded: false,
        },
        null,
        2,
      ) + '\n',
  };
}

export async function generateProject(input: {
  projectId?: string;
  scanId: string;
  name: string;
  scenarios: TestScenario[];
}): Promise<{
  projectId: string;
  directory: string;
  fileList: string[];
  manifest: Record<string, unknown>;
}> {
  if (!/^[a-zA-Z0-9_-]+$/.test(input.scanId)) throw new Error('Invalid scan ID.');
  if (input.scenarios.length === 0)
    throw new Error('Approve at least one evidence-backed scenario before generating a project.');
  const projectId = input.projectId ?? randomUUID();
  const directory = projectPath(projectId);
  await fs.rm(directory, { recursive: true, force: true });
  await fs.mkdir(directory, { recursive: true });
  const files = projectFiles(input.name, input.scenarios);
  for (const [relative, content] of Object.entries(files)) {
    const destination = resolveInside(directory, relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, content, 'utf8');
  }
  const manifest = JSON.parse(files['manifest.json']!) as Record<string, unknown>;
  return { projectId, directory, fileList: Object.keys(files), manifest };
}

function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

export async function zipProject(projectDirectory: string, outputPath: string): Promise<void> {
  const resolvedDirectory = path.resolve(projectDirectory);
  const resolvedOutput = path.resolve(outputPath);
  const projectsRoot = path.resolve(localRoot(), 'projects');
  const artifactsRoot = path.resolve(localRoot(), 'artifacts');
  if (!isWithin(projectsRoot, resolvedDirectory))
    throw new Error('Refusing to zip a directory outside generated project storage.');
  if (!isWithin(artifactsRoot, resolvedOutput))
    throw new Error('ZIP output must be inside local artifact storage.');
  if (isWithin(resolvedDirectory, resolvedOutput))
    throw new Error('ZIP output cannot be inside the source project.');
  await fs.mkdir(path.dirname(resolvedOutput), { recursive: true });
  await new Promise<void>((resolve, reject) => {
    const output = createWriteStream(resolvedOutput);
    const archive = archiver('zip', { zlib: { level: 8 } });
    output.on('close', () => resolve());
    output.on('error', reject);
    archive.on('error', reject);
    archive.pipe(output);
    archive.directory(resolvedDirectory, false);
    void archive.finalize();
  });
}
