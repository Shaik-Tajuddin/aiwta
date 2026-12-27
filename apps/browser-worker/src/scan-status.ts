import { prisma } from '@aiwta/database';

const ACTIVE = ['QUEUED', 'INSPECTING', 'GENERATING_SCENARIOS'];

export async function recordEvent(
  scanId: string,
  stage: string,
  status: string,
  message: string,
  metadata?: object,
) {
  await prisma.scanStageEvent.create({
    data: { scanId, stage, status, message, ...(metadata ? { metadata } : {}) },
  });
}

/** Changes only a scan in progress: a late failure must not reopen a finished scan and its reviews. */
export async function failScan(scanId: string, code: string, message: string) {
  const failed = await prisma.scan.updateMany({
    where: { id: scanId, status: { in: ACTIVE } },
    data: { status: 'FAILED', currentStage: 'FAILED', errorCode: code, errorMessage: message },
  });
  if (failed.count) await recordEvent(scanId, 'FAILED', 'FAILED', message, { code });
}

/** Closes scans whose job was lost, for example because the database was down when the worker gave up. */
export async function closeAbandonedScans(queue: {
  getJob: (id: string) => Promise<{ finishedOn?: number | undefined } | undefined>;
}) {
  const scans = await prisma.scan.findMany({
    where: { status: { in: ACTIVE }, updatedAt: { lt: new Date(Date.now() - 120000) } },
    select: { id: true },
  });
  for (const { id } of scans) {
    const job = await queue.getJob(`scan-${id}`);
    if (!job || job.finishedOn)
      await failScan(id, 'SCAN_ABANDONED', 'The scan stopped before it finished. Scan again.');
  }
}
