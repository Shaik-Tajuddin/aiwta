import { Queue, Worker } from 'bullmq';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { prisma } from '@aiwta/database';
import { validateTargetUrl } from '@aiwta/security';
import { zipProject } from '@aiwta/code-generator';
import { artifactPath, writeArtifact, projectPath } from '@aiwta/storage';
import { redactSensitiveText } from '@aiwta/contracts';
import { collectResults, countUnfinished } from './collect-results';

const queueName = 'test-execution';
const jobTimeoutMs = Number(process.env.BROWSER_JOB_TIMEOUT_MS || 180000);
// The engine can create 40 scenarios for three browser profiles, which takes minutes.
const testTimeoutMs = 3 * jobTimeoutMs;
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
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const append = (chunk: Buffer) => {
      output = `${output}${chunk.toString('utf8')}`.slice(-1200000);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    // Signal the whole process group: browsers left behind by npm would keep the output pipes open.
    const kill = (signal: NodeJS.Signals) => {
      try {
        if (process.platform === 'win32' || !child.pid) child.kill(signal);
        else process.kill(-child.pid, signal);
      } catch {
        /* already gone */
      }
    };
    const timer = setTimeout(() => {
      output += `\nCommand stopped after ${timeoutMs} ms.\n`;
      kill('SIGTERM');
      setTimeout(() => kill('SIGKILL'), 3000).unref();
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

async function failRun(runId: string, message: string) {
  const run = await prisma.testRun.findUnique({
    where: { id: runId },
    include: { project: { select: { scanId: true } }, repairProposal: { select: { id: true } } },
  });
  if (!run) return;
  await prisma.$transaction(async (transaction) => {
    const closed = await transaction.testRun.updateMany({
      where: { id: runId, status: { in: ['QUEUED', 'RUNNING'] } },
      data: {
        status: 'FAILED',
        completedAt: new Date(),
        summary: { total: 0, passed: 0, failed: 0, skipped: 0, flaky: 0, failureMessage: message },
      },
    });
    if (closed.count === 0) return;
    await transaction.generatedProject.updateMany({
      where: { id: run.projectId, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'FAILED' },
    });
    await transaction.scan.updateMany({
      where: { id: run.project.scanId, status: 'EXECUTING_TESTS' },
      data: { status: 'COMPLETED_WITH_ISSUES', currentStage: 'FAILED' },
    });
    if (run.repairProposal)
      await transaction.repairProposal.updateMany({
        where: { id: run.repairProposal.id, status: 'RERUN_QUEUED' },
        // The test never ran, so this says nothing about the repair: let it be rerun.
        data: { status: 'APPLIED', rerunId: null },
      });
    await transaction.scanStageEvent.create({
      data: {
        scanId: run.project.scanId,
        stage: 'FAILED',
        status: 'FAILED',
        message,
        metadata: { runId },
      },
    });
  });
}

/** Closes runs whose worker died or whose job was lost, because their project could never be run again. */
async function closeAbandonedRuns(queue: Queue) {
  // No live run lasts this long, so this is safe with several workers.
  const cutoff = new Date(Date.now() - 4 * jobTimeoutMs - 120000);
  const stale = await prisma.testRun.findMany({
    where: { status: 'RUNNING', startedAt: { lt: cutoff } },
    select: { id: true },
  });
  for (const run of stale)
    await failRun(run.id, 'The test runner stopped before this run finished. Run the tests again.');
  const waiting = await prisma.testRun.findMany({
    where: { status: 'QUEUED', createdAt: { lt: new Date(Date.now() - 120000) } },
    select: { id: true },
  });
  for (const run of waiting) {
    const job = await queue.getJob(`run-${run.id}`);
    if (!job || job.finishedOn)
      await failRun(run.id, 'The queued job was lost before it started. Run the tests again.');
  }
}

async function processRun(runId: string) {
  try {
    await executeRun(runId);
  } catch (error) {
    await failRun(
      runId,
      `The run could not be completed: ${redactSensitiveText(error instanceof Error ? error.message : 'unknown error').slice(0, 400)}`,
    );
    throw error;
  }
}

async function executeRun(runId: string) {
  const run = await prisma.testRun.findUnique({
    where: { id: runId },
    include: { project: { include: { scan: true } }, repairProposal: true },
  });
  // A redelivered job must not start the same run twice.
  if (!run || run.status !== 'QUEUED') return;
  const {
    project,
    project: { scan },
  } = run;
  const directory = projectPath(project.id);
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
      // Official Playwright image browsers live here; omitting this makes launch look in ~/.cache.
      ...(process.env.PLAYWRIGHT_BROWSERS_PATH
        ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }
        : {}),
    };
    for (const name of ['reports', 'test-results'])
      await fs.rm(path.join(directory, name), { recursive: true, force: true });
    const install = await runCommand(
      npmCommand,
      ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false'],
      directory,
      env,
      Math.min(jobTimeoutMs, 120000),
    );
    output += install.output;
    if (install.code !== 0)
      throw new Error('Dependency installation failed in the isolated runner.');
    const typecheck = await runCommand(
      npmCommand,
      ['run', 'typecheck'],
      directory,
      env,
      Math.min(jobTimeoutMs, 60000),
    );
    output += typecheck.output;
    if (typecheck.code !== 0) throw new Error('Generated TypeScript did not typecheck.');
    // Playwright stops by itself first, so that the finished results are still reported.
    const testArgs = ['test', '--', `--global-timeout=${testTimeoutMs - 45000}`];
    if (run.testFilter) testArgs.push('--grep', run.testFilter);
    if (run.projectFilter) testArgs.push('--project', run.projectFilter);
    const execution = await runCommand(npmCommand, testArgs, directory, env, testTimeoutMs);
    output += execution.output;
    const jsonPath = path.join(directory, 'reports', 'results.json');
    const json = await fs
      .readFile(jsonPath, 'utf8')
      .then((value) => JSON.parse(value) as Parameters<typeof collectResults>[0])
      .catch(() => null);
    if (!json)
      throw new Error('The tests stopped before Playwright wrote a report. See runner.log.');
    const results = collectResults(json);
    const notRun = countUnfinished(json);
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
      failed: failed || (execution.code === 0 || notRun ? 0 : 1),
      skipped,
      ...(notRun ? { notRun } : {}),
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
      failureMessage =
        `Execution finished with ${summary.failed} failed test result(s).` +
        (notRun
          ? ` ${notRun} more did not run, because the time limit of ${Math.round(testTimeoutMs / 60000)} minutes was reached. Approve fewer scenarios, or raise BROWSER_JOB_TIMEOUT_MS.`
          : '');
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
  await fs
    .rm(path.join(directory, 'node_modules'), { recursive: true, force: true })
    .catch(() => undefined);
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
  await prisma.$transaction(async (transaction) => {
    await transaction.testRun.update({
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
      await transaction.repairProposal.update({
        where: { id: run.repairProposal.id },
        // FAILED means that there is no test result, for example because npm was unreachable.
        data:
          finalStatus === 'FAILED'
            ? { status: 'APPLIED', rerunId: null }
            : { status: verified ? 'VERIFIED' : 'UNRESOLVED', rerunCompletedAt: new Date() },
      });
    }
    await transaction.generatedProject.update({
      where: { id: project.id },
      data: { status: finalStatus },
    });
    await transaction.scan.update({
      where: { id: scan.id },
      data: {
        status: finalStatus === 'COMPLETED' ? 'COMPLETED' : 'COMPLETED_WITH_ISSUES',
        currentStage: finalStatus,
      },
    });
    await transaction.scanStageEvent.create({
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
    { connection: redisConnection(), concurrency: 1, lockDuration: jobTimeoutMs + 30000 },
  );
  const queue = new Queue(queueName, { connection: redisConnection() });
  const sweep = () => {
    void closeAbandonedRuns(queue).catch((error) =>
      log(`Could not check for abandoned runs: ${redactSensitiveText(String(error))}`),
    );
  };
  sweep();
  setInterval(sweep, 60000).unref();
  worker.on('ready', () => log('Connected to Redis and listening for test-execution jobs.'));
  worker.on('failed', (job, error) =>
    log(`Job ${job?.id ?? 'unknown'} failed: ${redactSensitiveText(error.message)}`),
  );
  process.on('SIGTERM', () => {
    void worker
      .close()
      .finally(() => queue.close())
      .finally(() => prisma.$disconnect());
  });
  process.on('SIGINT', () => {
    void worker
      .close()
      .finally(() => queue.close())
      .finally(() => prisma.$disconnect());
  });
})().catch((error) => {
  console.error('Test runner startup failed:', error);
  process.exitCode = 1;
});
