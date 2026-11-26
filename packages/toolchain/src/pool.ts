import { Worker } from 'node:worker_threads';
import type { AnalyzeInput, AnalyzeResult } from './analyze.js';
import type { BuildInput, BuildResult } from './build.js';
import type { WorkerRequest, WorkerResponse, WorkerTask } from './worker.js';

export interface BuildPoolOptions {
  /** Number of builds that may run at once (one worker thread each). Default 1. */
  size?: number;
  /** A build that takes longer than this is stopped. Default 3 minutes. */
  timeoutMs?: number;
  /** Builds waiting beyond this are refused with {@link QueueFullError}. Default 20. */
  maxQueue?: number;
  /**
   * A worker with nothing to do for this long is stopped, which gives its memory (about
   * 1.3 GB after an iCE40 build) back to the system. The next build starts a fresh worker,
   * which adds a few seconds. Default 1 minute; 0 keeps workers forever.
   */
  idleTimeoutMs?: number;
}

export class QueueFullError extends Error {
  constructor() {
    super('The build queue is full. Try again in a minute.');
    this.name = 'QueueFullError';
  }
}

type TaskResult = BuildResult | AnalyzeResult;

interface Job {
  id: number;
  task: WorkerTask;
  resolve: (result: TaskResult) => void;
  started?: number;
  /** Already retried once after a crash. */
  retried?: boolean;
}

class Slot {
  worker: Worker | null = null;
  job: Job | null = null;
  timer: NodeJS.Timeout | null = null;
  idleTimer: NodeJS.Timeout | null = null;
}

/**
 * Runs builds on a small pool of worker threads. Workers stay warm between back-to-back
 * builds (WebAssembly modules are compiled once) and are stopped after a quiet period to
 * free their memory. A crashed or stuck worker is replaced automatically.
 */
export class BuildPool {
  private readonly slots: Slot[];
  private readonly queue: Job[] = [];
  private readonly timeoutMs: number;
  private readonly maxQueue: number;
  private readonly idleTimeoutMs: number;
  private nextId = 1;
  private closed = false;

  constructor(options: BuildPoolOptions = {}) {
    const size = Math.max(1, options.size ?? 1);
    this.timeoutMs = options.timeoutMs ?? 180_000;
    this.maxQueue = options.maxQueue ?? 20;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 60_000;
    this.slots = Array.from({ length: size }, () => new Slot());
  }

  get stats(): { running: number; queued: number; size: number; workers: number } {
    return {
      running: this.slots.filter((s) => s.job).length,
      queued: this.queue.length,
      size: this.slots.length,
      workers: this.slots.filter((s) => s.worker).length,
    };
  }

  /** Queues a build. Resolves with the result (builds never reject; failures are results). */
  submit(input: BuildInput): Promise<BuildResult> {
    return this.enqueue({ kind: 'build', input }) as Promise<BuildResult>;
  }

  /** Queues an HDL analysis (Yosys elaboration to a netlist). Never rejects except when full. */
  analyze(input: AnalyzeInput): Promise<AnalyzeResult> {
    return this.enqueue({ kind: 'analyze', input }) as Promise<AnalyzeResult>;
  }

  private enqueue(task: WorkerTask): Promise<TaskResult> {
    if (this.closed) return Promise.reject(new Error('BuildPool is closed'));
    if (this.queue.length >= this.maxQueue) return Promise.reject(new QueueFullError());
    return new Promise((resolve) => {
      this.queue.push({ id: this.nextId++, task, resolve });
      this.pump();
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const job of this.queue.splice(0))
      job.resolve(this.failure('The server is shutting down.', job));
    await Promise.all(
      this.slots.map(async (slot) => {
        if (slot.timer) clearTimeout(slot.timer);
        if (slot.idleTimer) clearTimeout(slot.idleTimer);
        if (slot.job) slot.job.resolve(this.failure('The server is shutting down.', slot.job));
        slot.job = null;
        await slot.worker?.terminate();
        slot.worker = null;
      }),
    );
  }

  private failure(error: string, job: Job, crashed = false): TaskResult {
    return {
      ok: false,
      error,
      log: '',
      messages: [],
      durationMs: job.started ? Date.now() - job.started : 0,
      ...(crashed ? { crashed: true } : {}),
    };
  }

  private spawn(slot: Slot): Worker {
    const worker = new Worker(new URL('./worker.js', import.meta.url));
    worker.on('message', (message: WorkerResponse) => {
      if (slot.job?.id !== message.id) return;
      this.finish(slot, message.result);
    });
    worker.on('error', (error) =>
      this.crash(slot, worker, `The build worker crashed: ${error.message}`),
    );
    worker.on('exit', (code) => {
      if (slot.worker === worker)
        this.crash(slot, worker, `The build worker stopped (exit code ${code}).`);
    });
    worker.unref();
    return worker;
  }

  private crash(slot: Slot, worker: Worker, error: string): void {
    if (slot.worker !== worker) return;
    slot.worker = null;
    void worker.terminate();
    if (slot.job) this.finish(slot, this.failure(error, slot.job, true));
  }

  private finish(slot: Slot, result: TaskResult): void {
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = null;
    const job = slot.job;
    slot.job = null;
    if (job && !result.ok && result.crashed && !job.retried && !this.closed) {
      // A crash can leave the worker in a bad state (e.g. out of WebAssembly memory). Start a
      // fresh worker and try once more before giving up.
      const worker = slot.worker;
      slot.worker = null;
      void worker?.terminate();
      job.retried = true;
      this.queue.unshift(job);
      this.pump();
      return;
    }
    job?.resolve(result);
    this.pump();
    if (!slot.job) this.scheduleIdleStop(slot);
  }

  private scheduleIdleStop(slot: Slot): void {
    if (this.idleTimeoutMs <= 0 || !slot.worker || this.closed) return;
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
    slot.idleTimer = setTimeout(() => {
      slot.idleTimer = null;
      if (slot.job || !slot.worker) return;
      const worker = slot.worker;
      slot.worker = null;
      void worker.terminate();
    }, this.idleTimeoutMs);
    slot.idleTimer.unref();
  }

  private pump(): void {
    if (this.closed) return;
    for (const slot of this.slots) {
      if (slot.job) continue;
      const job = this.queue.shift();
      if (!job) return;
      slot.job = job;
      job.started = Date.now();
      if (slot.idleTimer) clearTimeout(slot.idleTimer);
      slot.idleTimer = null;
      slot.worker ??= this.spawn(slot);
      const worker = slot.worker;
      slot.timer = setTimeout(() => {
        slot.worker = null;
        void worker.terminate();
        this.finish(
          slot,
          this.failure(
            `The build took longer than ${Math.round(this.timeoutMs / 1000)} seconds and was stopped.`,
            job,
          ),
        );
      }, this.timeoutMs);
      worker.postMessage({ id: job.id, task: job.task } satisfies WorkerRequest);
    }
  }
}
