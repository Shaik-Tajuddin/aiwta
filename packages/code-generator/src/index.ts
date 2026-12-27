import { randomUUID } from 'node:crypto';
import { createWriteStream, promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import archiver from 'archiver';
import { TestScenarioSchema, type TestScenario } from '@aiwta/contracts';
import { localRoot, projectPath, resolveInside } from '@aiwta/storage';

export const GENERATOR_VERSION = '0.6.0';

/** Compiled modules copied into the project, so it enforces the same network policy and runs the same checks as the scan. */
function sharedModule(name: string, compiled: string): Record<string, string> {
  return {
    [`tests/${name}.js`]: readFileSync(compiled, 'utf8').replace(
      /\n\/\/# sourceMappingURL=.*\s*$/,
      '\n',
    ),
    [`tests/${name}.d.ts`]: readFileSync(compiled.replace(/\.js$/, '.d.ts'), 'utf8'),
  };
}

function safeProjectName(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'generated-playwright-project'
  );
}

function scenarioSource(scenarios: TestScenario[]): string {
  return JSON.stringify(
    scenarios.map(({ id, title, scenarioKey, steps }) => ({
      id,
      title,
      scenarioKey,
      steps,
      viewportProjectIds: [...new Set(steps.flatMap((step) => step.viewportProjectIds))],
    })),
    null,
    2,
  );
}

function generatedSpec(): string {
  return `import type { Locator, Page } from '@playwright/test';
import { test, expect, open } from './fixtures';
import { byRole, cutNetwork, formControl, pattern, scrollsToAnchor, textMatcher, toggles, visible, type Role } from './page-checks';
import scenarios from './scenarios.json';

type Step = { kind: string; expected: string; value?: string; minCount?: number; evidenceId: string; elementId?: string; viewportProjectIds: string[] };
type Scenario = { id: string; title: string; scenarioKey: string; steps: Step[]; viewportProjectIds: string[] };
const squash = (text: string | null) => (text ?? '').replace(/\\s+/g, ' ').trim();
const shows = (locator: Locator) => expect(locator).toBeVisible();
const showsEnough = async (locator: Locator, step: Step) => {
  await shows(visible(locator));
  if (step.minCount) await expect.poll(() => locator.filter({ visible: true }).count(), 'Most of the repeated elements are gone.').toBeGreaterThanOrEqual(step.minCount);
};
const CLICK_MS = 5000;

const checks: Record<string, (page: Page, step: Step, proxy: { pause: () => void }, scriptErrors: string[]) => Promise<unknown>> = {
  title_visible: (page, step) => expect(page).toHaveTitle(textMatcher(step.expected)),
  heading_visible: (page, step) => showsEnough(byRole(page, 'heading', step.expected), step),
  button_visible: (page, step) => showsEnough(byRole(page, 'button', step.expected), step),
  link_visible: (page, step) => showsEnough(byRole(page, 'link', step.expected), step),
  form_control_visible: (page, step) => showsEnough(formControl(page, step.expected), step),
  no_script_errors: async (page, step, proxy, scriptErrors) => expect(scriptErrors, 'The page threw an uncaught script error.').toEqual([]),
  // An unlabelled landmark is stored with its role as the expected text.
  landmark_visible: (page, step) => shows(visible(byRole(page, step.value as Role, step.expected === step.value ? undefined : step.expected))),
  image_visible: (page, step) => shows(visible(byRole(page, 'img', step.expected))),
  link_target: async (page, step) => {
    const link = visible(byRole(page, 'link', step.expected));
    await shows(link);
    await expect.poll(() => link.evaluate((node) => {
      const url = new URL(node.getAttribute('href') ?? '', node.baseURI);
      return url.origin === location.origin ? url.pathname : url.origin + url.pathname;
    })).toBe(step.value);
  },
  field_required: async (page, step) => {
    const field = visible(formControl(page, step.expected));
    await shows(field);
    await expect(field).toHaveJSProperty('required', true);
  },
  page_language: (page, step) => expect(page.locator('html')).toHaveAttribute('lang', step.expected),
  meta_description: (page, step) => expect.poll(async () => squash(await page.locator('meta[name="description"]').first().getAttribute('content'))).toMatch(pattern(step.expected)),
  disclosure_toggles: async (page, step, proxy) => {
    await cutNetwork(page, proxy);
    expect(await toggles(page, step.expected, CLICK_MS), 'The control should open and close again.').toBe(true);
  },
  anchor_scrolls: async (page, step, proxy) => {
    await cutNetwork(page, proxy);
    expect(await scrollsToAnchor(page, step.expected, step.value!, CLICK_MS), 'The link should scroll to its section.').toBe(true);
  },
};

const CLICKS = ['disclosure_toggles', 'anchor_scrolls'];

for (const scenario of scenarios as Scenario[]) {
  const title = \`\${scenario.title} [\${scenario.id}]\`;
  const run = async (page: Page, proxy: { pause: () => void }, scriptErrors: string[]) => {
    for (const step of scenario.steps) {
      if (!step.viewportProjectIds.includes(test.info().project.name)) continue;
      const check = checks[step.kind];
      if (!check) throw new Error(\`Unsupported step kind: \${step.kind}\`);
      await check(page, step, proxy, scriptErrors);
    }
  };
  const skipOthers = () => test.skip(!scenario.viewportProjectIds.includes(test.info().project.name), 'Scenario is not scoped to this browser project.');
  if (scenario.steps.some((step) => CLICKS.includes(step.kind)))
    // A click changes the page and cuts its network, so it gets a page and a proxy of its own.
    test(title, async ({ page, clickProxy }) => {
      skipOthers();
      await run(page, clickProxy, await open(page));
    });
  else
    test(title, async ({ loaded, egressProxy }) => {
      skipOthers();
      await run(loaded.page, egressProxy, loaded.scriptErrors);
    });
}
`;
}

function generatedFixtures(): string {
  return `import { test as base, expect, type Page } from '@playwright/test';
import { startEgressProxy, type EgressProxy } from './network-policy';
import { blockWebRtc, isScriptError, settle } from './page-checks';

/** Opens the page, waits for it to settle and returns the script errors seen until then. */
export async function open(page: Page): Promise<string[]> {
  const baseUrl = process.env.BASE_URL;
  if (!baseUrl) throw new Error('Set BASE_URL to the authorized page you want to test.');
  const scriptErrors: string[] = [];
  page.on('pageerror', (error) => { if (isScriptError(error.message)) scriptErrors.push(error.message); });
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page);
  return [...scriptErrors];
}

// Every browser connection, including redirects, goes through a proxy that refuses private addresses.
export const test = base.extend<{ clickProxy: EgressProxy }, { egressProxy: EgressProxy; loaded: { page: Page; scriptErrors: string[] } }>({
  egressProxy: [async ({}, use) => {
    const proxy = await startEgressProxy();
    await use(proxy);
    await proxy.close();
  }, { scope: 'worker' }],
  launchOptions: [async ({ launchOptions, egressProxy }, use) => {
    await use({ ...launchOptions, proxy: { server: egressProxy.url } });
  }, { scope: 'worker' }],
  // Checks that only read share one loaded page, because heavy pages take many seconds to load.
  loaded: [async ({ browser }, use, workerInfo) => {
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = workerInfo.project.use;
    const context = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, serviceWorkers: 'block' });
    await blockWebRtc(context);
    const page = await context.newPage();
    await use({ page, scriptErrors: await open(page) });
    await context.close();
  }, { scope: 'worker', timeout: 90000 }],
  clickProxy: async ({}, use) => {
    const proxy = await startEgressProxy();
    await use(proxy);
    await proxy.close();
  },
  proxy: async ({ clickProxy }, use) => use({ server: clickProxy.url }),
  context: async ({ context }, use) => {
    await blockWebRtc(context);
    await use(context);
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
  workers: 2,
  forbidOnly: true,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'reports/results.json' }], ['html', { outputFolder: 'reports/html', open: 'never' }]],
  outputDir: 'test-results',
  // Click tests load the page themselves, which takes a while on heavy pages.
  timeout: 120000,
  expect: { timeout: 5000 },
  use: { actionTimeout: 10000, navigationTimeout: 30000, serviceWorkers: 'block', screenshot: 'only-on-failure', trace: 'retain-on-failure', video: 'retain-on-failure' },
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
    'tests/scenarios.json': scenarioSource(checked) + '\n',
    ...sharedModule('network-policy', require.resolve('@aiwta/security')),
    ...sharedModule('page-checks', path.join(__dirname, '../dist/page-checks.js')),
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

The generated project does not load \`.env\` automatically; set variables in the shell or use a dotenv loader you trust. These tests use visible browser evidence from one scan. Some checks click disclosure buttons and in-page links that were tried and undone during the scan. They do not assert hidden business rules. Review each scenario and its evidence before using it against a live system. No credentials, cookies, or live auth state are included. All browser traffic goes through a local proxy (\`tests/network-policy.js\`) that refuses private addresses, including after redirects; set \`DEV_TARGET_ALLOWLIST\` only for exact local targets you control.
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
