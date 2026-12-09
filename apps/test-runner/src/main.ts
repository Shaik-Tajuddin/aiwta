import { Worker } from 'bullmq';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { prisma } from '@aiwta/database';
import { validateTargetUrl } from '@aiwta/security';
import { zipProject } from '@aiwta/code-generator';
import { artifactPath, writeArtifact, projectPath } from '@aiwta/storage';
import { redactSensitiveText } from '@aiwta/contracts';

const queueName = 'test-execution';
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function redisConnection() {
  const url = new URL(process.env.REDIS_URL || 'redis://redis:6379');
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
    maxRetriesPerRequest: null as null,
  };
}

function runCommand(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<{ code: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const append = (chunk: Buffer) => {
      output = `${output}${chunk.toString('utf8')}`.slice(-1200000);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 3000).unref();
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, output });
    });
  });
}

function assertGeneratedPackage(raw: string) {
  const pkg = JSON.parse(raw) as {
    name?: string;
    scripts?: Record<string, string>;
    devDependencies?: Record<string, string>;
    dependencies?: Record<string, string>;
  };
  if (pkg.name && !/^aiwta-[a-z0-9-]+$/.test(pkg.name))
    throw new Error('Generated package name failed the allowlist.');
  if (pkg.dependencies && Object.keys(pkg.dependencies).length)
    throw new Error('Generated project has unexpected runtime dependencies.');
  if (
    JSON.stringify(pkg.devDependencies) !==
    JSON.stringify({
      '@playwright/test': '1.65.2',
      typescript: '5.9.3',
      'ipaddr.js': '2.2.0',
      '@types/node': '20.17.30',
    })
  )
    throw new Error('Generated project dependencies differ from the validated template.');
  const allowedScripts = {
    test: 'playwright test',
    'test:list': 'playwright test --list',
    typecheck: 'tsc --noEmit',
  };
  if (JSON.stringify(pkg.scripts) !== JSON.stringify(allowedScripts))
    throw new Error('Generated package scripts differ from the validated allowlist.');
}

function collectResults(
  node: unknown,
  results: Array<{
    testKey: string;
    projectName: string;
    outcome: string;
    durationMs: number;
    error?: object;
  }> = [],
): typeof results {
  if (!node || typeof node !== 'object') return results;
  const value = node as {
    suites?: unknown[];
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
  for (const testCase of value.tests ?? []) {
    for (const result of testCase.results ?? []) {
      const status = result.status || 'unknown';
      const outcome =
        status === 'passed'
          ? 'passed'
          : status === 'skipped'
            ? 'skipped'
            : status === 'timedOut'
              ? 'failed'
              : status === 'interrupted'
                ? 'failed'
                : 'failed';
      results.push({
        testKey: (testCase.title || 'generated-test').slice(0, 180),
        projectName: (testCase.projectName || 'unknown').slice(0, 60),
        outcome,
        durationMs: Math.max(0, Math.round(result.duration || 0)),
        ...(result.error
          ? {
              error: {
                message: redactSensitiveText(result.error.message || 'Test failed.').slice(0, 800),
                stack: redactSensitiveText(result.error.stack || '').slice(0, 1200),
              },
            }
          : {}),
      });
    }
  }
  for (const suite of value.suites ?? []) collectResults(suite, results);
  return results;
}

async function bundleRunArtifacts(input: {
  directory: string;
  scanId: string;
  projectId: string;
  runId: string;
  output: string;
}): Promise<string> {
  const staging = path.join(input.directory, `.aiwta-run-${input.runId}`);
  await fs.rm(staging, { recursive: true, force: true });
  await fs.mkdir(staging, { recursive: true });
  try {
    for (const name of ['reports', 'test-results']) {
      const source = path.join(input.directory, name);
      const stat = await fs.stat(source).catch(() => undefined);
      if (stat?.isDirectory())
        await fs.cp(source, path.join(staging, name), { recursive: true, force: true });
    }
    await fs.writeFile(
      path.join(staging, 'runner.log'),
      redactSensitiveText(input.output).slice(-1200000),
      'utf8',
    );
    const storageKey = `${input.scanId}/${input.runId}-execution-report.zip`;
    const absolutePath = artifactPath(storageKey);
    await zipProject(staging, absolutePath);
    const bytes = await fs.readFile(absolutePath);
    await prisma.evidenceArtifact.create({
      data: {
        scanId: input.scanId,
        type: 'execution_report_zip',
        storageKey,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        metadata: { runId: input.runId, projectId: input.projectId, bytes: bytes.length },
      },
    });
    return storageKey;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

async function processRun(runId: string) {
  const run = await prisma.testRun.findUnique({
    where: { id: runId },
    include: { project: { include: { scan: true } }, repairProposal: true },
  });
  if (!run) return;
  const {
    project,
    project: { scan },
  } = run;
  const directory = projectPath(project.id);
  const timeout = Number(process.env.BROWSER_JOB_TIMEOUT_MS || 180000);
  await prisma.testRun.update({
    where: { id: runId },
    data: { status: 'RUNNING', startedAt: new Date() },
  });
  await prisma.generatedProject.update({ where: { id: project.id }, data: { status: 'RUNNING' } });
  await prisma.scan.update({
    where: { id: scan.id },
    data: { status: 'EXECUTING_TESTS', currentStage: 'EXECUTING_TESTS' },
  });
  await prisma.scanStageEvent.create({
    data: {
      scanId: scan.id,
      stage: 'EXECUTING_TESTS',
      status: 'RUNNING',
      message: 'Running the reviewed, read-only test project in the isolated runner.',
    },
  });
  let output = '';
  let finalStatus = 'FAILED';
  let summary: Record<string, number | string> = {
    total: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    flaky: 0,
  };
  let failureMessage = '';
  try {
    const target = await validateTargetUrl(scan.requestedUrl);
    await fs.access(path.join(directory, 'package.json'));
    const packageText = await fs.readFile(path.join(directory, 'package.json'), 'utf8');
    assertGeneratedPackage(packageText);
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      CI: '1',
      BASE_URL: target.toString(),
      DEV_TARGET_ALLOWLIST: process.env.DEV_TARGET_ALLOWLIST || 'golden-site:8080',
      NODE_ENV: 'test',
    };
    const install = await runCommand(
      npmCommand,
      ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false'],
      directory,
      env,
      Math.min(timeout, 120000),
    );
    output += install.output;
    if (install.code !== 0)
      throw new Error('Dependency installation failed in the isolated runner.');
    const typecheck = await runCommand(
      npmCommand,
      ['run', 'typecheck'],
      directory,
      env,
      Math.min(timeout, 60000),
    );
    output += typecheck.output;
    if (typecheck.code !== 0) throw new Error('Generated TypeScript did not typecheck.');
    const testArgs = ['test'];
    if (run.testFilter) testArgs.push('--', '--grep', run.testFilter);
    if (run.projectFilter) {
      if (!run.testFilter) testArgs.push('--');
      testArgs.push('--project', run.projectFilter);
    }
    const execution = await runCommand(npmCommand, testArgs, directory, env, timeout);
    output += execution.output;
    const jsonPath = path.join(directory, 'reports', 'results.json');
    const json = await fs
      .readFile(jsonPath, 'utf8')
      .then((value) => JSON.parse(value) as unknown)
      .catch(() => null);
    const results = collectResults(json);
    if (run.testFilter && results.length !== 1)
      throw new Error(
        `Bounded repair rerun expected exactly one test result, received ${results.length}.`,
      );
    const passed = results.filter((item) => item.outcome === 'passed').length;
    const failed = results.filter((item) => item.outcome === 'failed').length;
    const skipped = results.filter((item) => item.outcome === 'skipped').length;
    summary = {
      total: results.length,
      passed,
      failed: failed || (execution.code === 0 ? 0 : 1),
      skipped,
      flaky: 0,
    };
    await prisma.testResult.deleteMany({ where: { testRunId: runId } });
    for (const result of results)
      await prisma.testResult.create({
        data: {
          testRunId: runId,
          testKey: result.testKey,
          projectName: result.projectName,
          outcome: result.outcome,
          durationMs: result.durationMs,
          ...(result.error ? { error: result.error } : {}),
        },
      });
    finalStatus = execution.code === 0 && failed === 0 ? 'COMPLETED' : 'COMPLETED_WITH_ISSUES';
    if (finalStatus !== 'COMPLETED')
      failureMessage = `Execution finished with ${summary.failed} failed test result(s).`;
  } catch (error) {
    failureMessage =
      error instanceof Error
        ? redactSensitiveText(error.message).slice(0, 500)
        : 'Test execution failed.';
    output += `\n${failureMessage}\n`;
    finalStatus = 'FAILED';
  }
  if (finalStatus === 'FAILED' && Number(summary.failed) === 0)
    summary = { ...summary, total: 1, failed: 1 };
  if (
    Number(summary.failed) > 0 &&
    (await prisma.testResult.count({ where: { testRunId: runId } })) === 0
  ) {
    await prisma.testResult.create({
      data: {
        testRunId: runId,
        testKey: 'runner-generated-error',
        projectName: run.projectFilter || 'runner',
        outcome: 'failed',
        durationMs: 0,
        error: {
          message: failureMessage || 'The runner failed before producing individual test results.',
        },
      },
    });
  }
  let reportPath: string | null = null;
  try {
    reportPath = await bundleRunArtifacts({
      directory,
      scanId: scan.id,
      projectId: project.id,
      runId,
      output,
    });
  } catch (error) {
    output += `\nReport bundle could not be saved: ${redactSensitiveText(error instanceof Error ? error.message : 'Unknown report error.')}\n`;
    if (finalStatus === 'COMPLETED') finalStatus = 'COMPLETED_WITH_ISSUES';
    if (!failureMessage)
      failureMessage = 'Execution finished, but the report bundle could not be saved.';
  }
  const logArtifact = await writeArtifact(
    scan.id,
    `testrun-${runId.slice(0, 8)}`,
    '.log',
    redactSensitiveText(output).slice(-1200000),
  );
  await prisma.evidenceArtifact.create({
    data: {
      id: logArtifact.id,
      scanId: scan.id,
      type: 'test_log',
      storageKey: logArtifact.storageKey,
      sha256: logArtifact.sha256,
      metadata: { runId },
    },
  });
  const jsonSummary = {
    ...summary,
    ...(failureMessage ? { failureMessage } : {}),
    targetUrlHash: createHash('sha256').update(scan.requestedUrl).digest('hex'),
  };
  await prisma.testRun.update({
    where: { id: runId },
    data: {
      status: finalStatus,
      summary: jsonSummary,
      completedAt: new Date(),
      logPath: logArtifact.storageKey,
      reportPath,
    },
  });
  if (run.repairProposal) {
    const verified =
      Number(summary.total) === 1 && Number(summary.passed) === 1 && Number(summary.failed) === 0;
    await prisma.repairProposal.update({
      where: { id: run.repairProposal.id },
      data: { status: verified ? 'VERIFIED' : 'UNRESOLVED', rerunCompletedAt: new Date() },
    });
  }
  await prisma.generatedProject.update({
    where: { id: project.id },
    data: { status: finalStatus },
  });
  await prisma.scan.update({
    where: { id: scan.id },
    data: {
      status: finalStatus === 'COMPLETED' ? 'COMPLETED' : 'COMPLETED_WITH_ISSUES',
      currentStage: finalStatus,
    },
  });
  await prisma.scanStageEvent.create({
    data: {
      scanId: scan.id,
      stage: finalStatus,
      status: finalStatus === 'COMPLETED' ? 'COMPLETED' : 'INFO',
      message:
        finalStatus === 'COMPLETED'
          ? `Test execution completed: ${summary.passed}/${summary.total} passed.`
          : failureMessage || 'Test execution completed with failures.',
      metadata: jsonSummary,
    },
  });
  log(`Run ${runId} ended as ${finalStatus}.`);
}

const log = (message: string) =>
  console.log(
    JSON.stringify({ level: 'info', at: new Date().toISOString(), worker: 'test-runner', message }),
  );

void (async () => {
  const worker = new Worker(
    queueName,
    async (job) => {
      const runId = typeof job.data?.runId === 'string' ? job.data.runId : '';
      if (!runId) throw new Error('Queue job is missing runId.');
      await processRun(runId);
    },
    {
      connection: redisConnection(),
      concurrency: 1,
      lockDuration: Number(process.env.BROWSER_JOB_TIMEOUT_MS || 180000) + 30000,
    },
  );
  worker.on('ready', () => log('Connected to Redis and listening for test-execution jobs.'));
  worker.on('failed', (job, error) =>
    log(`Job ${job?.id ?? 'unknown'} failed: ${redactSensitiveText(error.message)}`),
  );
  process.on('SIGTERM', () => {
    void worker.close().finally(() => prisma.$disconnect());
  });
  process.on('SIGINT', () => {
    void worker.close().finally(() => prisma.$disconnect());
  });
})().catch((error) => {
  console.error('Test runner startup failed:', error);
  process.exitCode = 1;
});
