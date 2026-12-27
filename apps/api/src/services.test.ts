import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PageObservationSchema } from '@aiwta/contracts';
import { buildEngineScenarios } from '@aiwta/scenario-engine';
import type { QueueService as Queues } from './queue.service';

// Never the database from .env: these tests write to it.
const databaseUrl = process.env.TEST_DATABASE_URL;
const options = {
  skip: !databaseUrl && 'set TEST_DATABASE_URL to a migrated, disposable database',
};

let root: string;
let prisma: typeof import('@aiwta/database').prisma;
let scans: InstanceType<typeof import('./scans.service').ScansService>;
let repairs: InstanceType<typeof import('./repairs.service').RepairsService>;
let redisDown = false;

before(async () => {
  if (!databaseUrl) return;
  process.env.DATABASE_URL = databaseUrl;
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'aiwta-api-'));
  process.env.LOCAL_DATA_ROOT = root;
  const answer = async () => {
    if (redisDown) throw new Error('Redis did not respond.');
    return true;
  };
  const queues = {
    enqueueScan: answer,
    enqueueTestRun: answer,
    removeScan: answer,
  } as unknown as Queues;
  ({ prisma } = await import('@aiwta/database'));
  scans = new (await import('./scans.service')).ScansService(queues);
  repairs = new (await import('./repairs.service')).RepairsService(queues);
});
after(async () => {
  if (!databaseUrl) return;
  await prisma.$disconnect();
  await fs.rm(root, { recursive: true, force: true });
});

const code = (expected: string) => (error: unknown) =>
  (error as { getResponse?: () => { code?: string } }).getResponse?.().code === expected;

/** A scan with one real engine scenario for each kind of fact on the page. */
async function reviewedScan(status = 'SCENARIOS_READY') {
  const scan = await prisma.scan.create({
    data: { requestedUrl: 'https://example.com/', displayUrl: 'https://example.com/', status },
  });
  const observation = PageObservationSchema.parse({
    id: randomUUID(),
    scanId: scan.id,
    viewportProjectId: 'desktop-chromium',
    requestedUrl: 'https://example.com/',
    finalUrl: 'https://example.com/',
    title: 'Shop',
    titleEvidenceId: 'title',
    capturedAt: new Date().toISOString(),
    viewport: { width: 1440, height: 900, isMobile: false },
    pageStatus: 'loaded',
    headings: [{ level: 2, text: 'Offers', evidenceId: 'heading' }],
    landmarks: [],
    images: [{ alt: 'Tent', evidenceId: 'image' }],
    elements: [
      {
        id: 'menu',
        type: 'button',
        accessibleName: 'Menu',
        visible: true,
        enabled: true,
        behavior: 'toggles',
        evidenceId: 'menu',
      },
    ],
  });
  await prisma.pageObservation.create({
    data: { scanId: scan.id, viewportProjectId: 'desktop-chromium', pageModel: observation },
  });
  const save = (item: ReturnType<typeof buildEngineScenarios>[number]) =>
    prisma.testScenario.create({ data: { ...item, scanId: scan.id } as never });
  // Stored in reverse, so that a correct order cannot come from the insertion order.
  const scenarios = buildEngineScenarios({ observations: [observation] }).reverse();
  for (const scenario of scenarios) await save(scenario);
  return { scanId: scan.id, scenarios, save };
}

async function runOf(projectId: string, status: string) {
  return prisma.testRun.create({ data: { projectId, status, startedAt: new Date() } });
}

test('scenarios and findings are listed by importance, not by the alphabet', options, async () => {
  const { scanId } = await reviewedScan();
  for (const severity of ['info', 'low'])
    await prisma.responsiveFinding.create({
      data: { scanId, findingKey: severity, type: 't', severity, details: {}, evidenceIds: [] },
    });
  const detail = await scans.getScan(scanId);
  assert.deepEqual(
    [...new Set(detail.scenarios.map((item) => item.priority))],
    ['critical', 'high', 'medium', 'low'],
  );
  assert.deepEqual(
    detail.responsiveFindings.map((item) => item.severity),
    ['low', 'info'],
  );
});

test('approving all ready scenarios leaves the ones that need review', options, async () => {
  const { scanId, scenarios, save } = await reviewedScan();
  const inferred = await save({
    ...scenarios[0]!,
    id: randomUUID(),
    scenarioKey: 'inferred',
    evidenceClass: 'inferred',
    reviewStatus: 'needs_review',
  });
  await scans.reviewScenario(scanId, scenarios[0]!.id, { reviewStatus: 'excluded' });
  const { approvedCount } = await scans.approveReady(scanId);
  assert.equal(approvedCount, scenarios.length - 1);
  const statuses = new Map(
    (await scans.getScan(scanId)).scenarios.map((item) => [item.id, item.reviewStatus]),
  );
  assert.equal(statuses.get(inferred.id), 'needs_review');
  assert.equal(statuses.get(scenarios[0]!.id), 'excluded');
  // It could never become a test, so saying "approved" would be untrue.
  await assert.rejects(
    scans.reviewScenario(scanId, inferred.id, { reviewStatus: 'approved' }),
    code('SCENARIO_NOT_EXECUTABLE'),
  );
});

test('two simultaneous exports leave no files without a project', options, async () => {
  const { scanId } = await reviewedScan();
  await scans.approveReady(scanId);
  const results = await Promise.allSettled([
    scans.generateProject(scanId),
    scans.generateProject(scanId),
  ]);
  const created = results.filter((item) => item.status === 'fulfilled').length;
  assert.ok(created >= 1);
  for (const item of results)
    if (item.status === 'rejected') assert.ok(code('PROJECT_VERSION_CONFLICT')(item.reason));
  const zips = await fs.readdir(path.join(root, 'artifacts', scanId));
  assert.equal(zips.length, created);
  assert.equal(await prisma.evidenceArtifact.count({ where: { scanId } }), created);
});

test('a scan cannot be deleted while its tests run', options, async () => {
  const { scanId } = await reviewedScan();
  await scans.approveReady(scanId);
  const { projectId } = await scans.generateProject(scanId);
  const run = await runOf(projectId, 'RUNNING');
  await assert.rejects(scans.deleteScan(scanId), code('SCAN_RUNNING_TESTS'));
  await prisma.testRun.update({ where: { id: run.id }, data: { status: 'COMPLETED' } });
  await scans.deleteScan(scanId);
  assert.equal(await prisma.scan.count({ where: { id: scanId } }), 0);
  await assert.rejects(fs.access(path.join(root, 'projects', projectId)));
});

test('a scan stays when its files cannot be removed', options, async (context) => {
  const { scanId } = await reviewedScan();
  const rm = context.mock.method(fs, 'rm', async () => {
    throw new Error('EACCES');
  });
  await assert.rejects(scans.deleteScan(scanId), code('SCAN_FILES_LOCKED'));
  rm.mock.restore();
  assert.equal(await prisma.scan.count({ where: { id: scanId } }), 1);
  await scans.deleteScan(scanId);
  assert.equal(await prisma.scan.count({ where: { id: scanId } }), 0);
});

test('a repair can be applied only once, and its history holds the patch', options, async () => {
  const { scanId } = await reviewedScan();
  await scans.approveReady(scanId);
  const { projectId } = await scans.generateProject(scanId);
  const run = await runOf(projectId, 'COMPLETED_WITH_ISSUES');
  const heading = (await scans.getScan(scanId)).scenarios.find((item) =>
    item.scenarioKey.startsWith('heading'),
  )!;
  await prisma.testResult.create({
    data: {
      testRunId: run.id,
      testKey: `${heading.title} [${heading.id}]`,
      projectName: 'desktop-chromium',
      outcome: 'failed',
      error: {
        message:
          'Error: expect(locator).toBeVisible() failed\n\nLocator: getByRole(...)\nExpected: visible\nTimeout: 5000ms\nError: element(s) not found',
      },
    },
  });
  const [proposal] = await repairs.analyzeExecution(run.id);
  assert.equal(proposal!.status, 'PROPOSED');
  const reviews = await Promise.allSettled([
    repairs.reviewProposal(proposal!.id, 'approve'),
    repairs.reviewProposal(proposal!.id, 'approve'),
    repairs.reviewProposal(proposal!.id, 'reject'),
  ]);
  assert.equal(reviews.filter((item) => item.status === 'fulfilled').length, 1);
  for (const item of reviews)
    if (item.status === 'rejected')
      assert.ok(code('REPAIR_PROPOSAL_NOT_REVIEWABLE')(item.reason), String(item.reason));

  if (reviews[2].status === 'rejected') {
    const [repaired] = await prisma.generatedProject.findMany({
      where: { scanId },
      orderBy: { version: 'desc' },
    });
    const { repairHistory } = repaired!.manifest as { repairHistory: Array<{ patch: unknown }> };
    assert.deepEqual(repairHistory[0]!.patch, {
      type: 'increase_assertion_timeout',
      fromMs: 5000,
      toMs: 10000,
    });
  }
});

test('cancelling and deleting still work while Redis is down', options, async () => {
  const { scanId } = await reviewedScan('INSPECTING');
  redisDown = true;
  try {
    assert.equal((await scans.cancelScan(scanId)).status, 'CANCELLED');
    await assert.rejects(scans.rescanScan(scanId), code('QUEUE_UNAVAILABLE'));
    // Refused before anything was removed.
    assert.equal(await prisma.pageObservation.count({ where: { scanId } }), 1);
    assert.equal((await scans.deleteScan(scanId)).deleted, true);
  } finally {
    redisDown = false;
  }
});

test('the queue answers within seconds when Redis is unreachable', async () => {
  const previous = process.env.REDIS_URL;
  // Port 1 is never a Redis server.
  process.env.REDIS_URL = 'redis://127.0.0.1:1';
  const { QueueService } = await import('./queue.service');
  const queues = new QueueService();
  try {
    await Promise.all([
      assert.rejects(queues.health(), /did not respond/),
      assert.rejects(queues.removeScan(randomUUID()), /did not respond/),
      assert.rejects(queues.enqueueScan(randomUUID()), /did not respond/),
    ]);
  } finally {
    if (previous === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previous;
    await queues.onModuleDestroy();
  }
});
