import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue, type JobsOptions } from 'bullmq';

export const BROWSER_QUEUE = 'browser-inspection';
export const TEST_QUEUE = 'test-execution';

function connectionFromUrl(value: string | undefined) {
  const url = new URL(value || 'redis://127.0.0.1:6379');
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
    maxRetriesPerRequest: null as null
  };
}

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly browserQueue = new Queue(BROWSER_QUEUE, { connection: connectionFromUrl(process.env.REDIS_URL) });
  private readonly testQueue = new Queue(TEST_QUEUE, { connection: connectionFromUrl(process.env.REDIS_URL) });

  // BullMQ waits for Redis indefinitely, which would leave the request hanging.
  private async add(queue: Queue, name: string, data: object, options: JobsOptions): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Redis did not respond.')), 5000); });
    try { await Promise.race([queue.add(name, data, options), timeout]); }
    finally { clearTimeout(timer); }
  }

  async enqueueScan(scanId: string): Promise<void> {
    await this.add(this.browserQueue, 'inspect-and-scenarios', { scanId }, {
      jobId: `scan-${scanId}`, attempts: 2, backoff: { type: 'exponential', delay: 1500 }, removeOnComplete: 100, removeOnFail: 200
    } satisfies JobsOptions);
  }

  async enqueueTestRun(runId: string): Promise<void> {
    await this.add(this.testQueue, 'execute-project', { runId }, {
      jobId: `run-${runId}`, attempts: 1, removeOnComplete: 100, removeOnFail: 200
    } satisfies JobsOptions);
  }

  async health(): Promise<{ browserQueue: string; testQueue: string }> {
    const [browser, tests] = await Promise.all([this.browserQueue.getJobCounts(), this.testQueue.getJobCounts()]);
    return { browserQueue: `ok (${browser.waiting ?? 0} queued)`, testQueue: `ok (${tests.waiting ?? 0} queued)` };
  }

  async removeScan(scanId: string): Promise<void> {
    const job = await this.browserQueue.getJob(`scan-${scanId}`);
    // A running job is locked and cannot be removed; the worker stops when it sees the CANCELLED status.
    await job?.remove().catch(() => undefined);
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([this.browserQueue.close(), this.testQueue.close()]);
  }
}
