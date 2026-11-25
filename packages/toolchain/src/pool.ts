import { Worker } from 'node:worker_threads';
import type { BuildInput, BuildResult } from './build.js';
import type { WorkerRequest, WorkerResponse } from './worker.js';

export interface BuildPoolOptions {
  /** Number of builds that may run at once (one worker thread each). Default 1. */
  size?: number;
  /** A build that takes longer than this is stopped. Default 3 minutes. */
  timeoutMs?: number;
  /** Builds waiting beyond this are refused with {@link QueueFullError}. Default 20. */
  maxQueue?: number;
}

export class QueueFullError extends Error {
  constructor() {
    super('The build queue is full. Try again in a minute.');
    this.name = 'QueueFullError';
  }
}

interface Job {
  id: number;
  input: BuildInput;
  resolve: (result: BuildResult) => void;
  started?: number;
}

class Slot {
  worker: Worker | null = null;
  job: Job | null = null;
  timer: NodeJS.Timeout | null = null;
}

/**
 * Runs builds on a small pool of long-lived worker threads. Workers stay warm between
 * builds (WebAssembly modules are compiled once), and a crashed or stuck worker is
 * replaced automatically.
 */
export class BuildPool {
  private readonly slots: Slot[];
  private readonly queue: Job[] = [];
  private readonly timeoutMs: number;
  private readonly maxQueue: number;
  private nextId = 1;
  private closed = false;

  constructor(options: BuildPoolOptions = {}) {
    const size = Math.max(1, options.size ?? 1);
    this.timeoutMs = options.timeoutMs ?? 180_000;
    this.maxQueue = options.maxQueue ?? 20;
    this.slots = Array.from({ length: size }, () => new Slot());
  }

  get stats(): { running: number; queued: number; size: number } {
    return {
      running: this.slots.filter((s) => s.job).length,
      queued: this.queue.length,
      size: this.slots.length,
    };
  }

  /** Queues a build. Resolves with the result (builds never reject; failures are results). */
  submit(input: BuildInput): Promise<BuildResult> {
    if (this.closed) return Promise.reject(new Error('BuildPool is closed'));
    if (this.queue.length >= this.maxQueue) return Promise.reject(new QueueFullError());
    return new Promise((resolve) => {
      this.queue.push({ id: this.nextId++, input, resolve });
      this.pump();
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const job of this.queue.splice(0)) job.resolve(this.failure('The server is shutting down.', job));
    await Promise.all(
      this.slots.map(async (slot) => {
        if (slot.timer) clearTimeout(slot.timer);
        if (slot.job) slot.job.resolve(this.failure('The server is shutting down.', slot.job));
        slot.job = null;
        await slot.worker?.terminate();
        slot.worker = null;
      }),
    );
  }

  private failure(error: string, job: Job): BuildResult {
    return { ok: false, error, log: '', durationMs: job.started ? Date.now() - job.started : 0 };
  }

  private spawn(slot: Slot): Worker {
    const worker = new Worker(new URL('./worker.js', import.meta.url));
    worker.on('message', (message: WorkerResponse) => {
      if (slot.job?.id !== message.id) return;
      this.finish(slot, message.result);
    });
    worker.on('error', (error) => this.crash(slot, worker, `The build worker crashed: ${error.message}`));
    worker.on('exit', (code) => {
      if (slot.worker === worker) this.crash(slot, worker, `The build worker stopped (exit code ${code}).`);
    });
    worker.unref();
    return worker;
  }

  private crash(slot: Slot, worker: Worker, error: string): void {
    if (slot.worker !== worker) return;
    slot.worker = null;
    void worker.terminate();
    if (slot.job) this.finish(slot, this.failure(error, slot.job));
  }

  private finish(slot: Slot, result: BuildResult): void {
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = null;
    const job = slot.job;
    slot.job = null;
    job?.resolve(result);
    this.pump();
  }

  private pump(): void {
    if (this.closed) return;
    for (const slot of this.slots) {
      if (slot.job) continue;
      const job = this.queue.shift();
      if (!job) return;
      slot.job = job;
      job.started = Date.now();
      slot.worker ??= this.spawn(slot);
      const worker = slot.worker;
      slot.timer = setTimeout(() => {
        slot.worker = null;
        void worker.terminate();
        this.finish(slot, this.failure(`The build took longer than ${Math.round(this.timeoutMs / 1000)} seconds and was stopped.`, job));
      }, this.timeoutMs);
      worker.postMessage({ id: job.id, input: job.input } satisfies WorkerRequest);
    }
  }
}
