import test from 'node:test';
import assert from 'node:assert/strict';

// Never the database from .env: this test writes to it.
const databaseUrl = process.env.TEST_DATABASE_URL;

test(
  'only a scan that nobody works on any more is closed',
  { skip: !databaseUrl && 'set TEST_DATABASE_URL to a migrated, disposable database' },
  async () => {
    process.env.DATABASE_URL = databaseUrl;
    const { prisma } = await import('@aiwta/database');
    const { closeAbandonedScans, failScan } = await import('./scan-status');
    const old = new Date(Date.now() - 600000);
    const create = async (status: string, updatedAt = old) =>
      (
        await prisma.scan.create({
          data: { requestedUrl: 'https://example.com/', displayUrl: 'x', status, updatedAt },
        })
      ).id;
    const ids = {
      lost: await create('INSPECTING'),
      finishedJob: await create('QUEUED'),
      running: await create('INSPECTING'),
      fresh: await create('QUEUED', new Date()),
      done: await create('SCENARIOS_READY'),
    };
    try {
      const jobs = new Map<string, { finishedOn?: number }>([
        [`scan-${ids.finishedJob}`, { finishedOn: 1 }],
        [`scan-${ids.running}`, {}],
      ]);
      await closeAbandonedScans({ getJob: async (id) => jobs.get(id) });
      await failScan(ids.done, 'LATE', 'A late failure event.');
      const status = async (id: string) =>
        (await prisma.scan.findUniqueOrThrow({ where: { id } })).status;
      assert.equal(await status(ids.lost), 'FAILED');
      assert.equal(await status(ids.finishedJob), 'FAILED');
      assert.equal(await status(ids.running), 'INSPECTING');
      assert.equal(await status(ids.fresh), 'QUEUED');
      assert.equal(await status(ids.done), 'SCENARIOS_READY');
    } finally {
      await prisma.scan.deleteMany({ where: { id: { in: Object.values(ids) } } });
      await prisma.$disconnect();
    }
  },
);
