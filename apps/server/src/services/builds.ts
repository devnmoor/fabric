import { createHash } from 'node:crypto';
import type { BuildInput, BuildResult } from '@fabric/toolchain';

export interface BuildService {
  readonly enabled: boolean;
  build(input: BuildInput): Promise<BuildResult>;
  stats(): { enabled: boolean; running: number; queued: number; workers: number };
  close(): Promise<void>;
}

export interface PoolLike {
  submit(input: BuildInput): Promise<BuildResult>;
  readonly stats: { running: number; queued: number; size: number };
  close(): Promise<void>;
}

/** Wraps a build pool with a small cache, so building the same design twice is instant. */
export class CachedBuildService implements BuildService {
  private readonly cache = new Map<string, BuildResult>();
  private readonly inFlight = new Map<string, Promise<BuildResult>>();

  constructor(
    private readonly pool: PoolLike,
    private readonly maxEntries = 32,
  ) {}

  readonly enabled = true;

  async build(input: BuildInput): Promise<BuildResult> {
    const key = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached); // most recently used
      return cached;
    }
    const running = this.inFlight.get(key);
    if (running) return running;
    const promise = this.pool.submit(input).then((result) => {
      if (result.ok) {
        this.cache.set(key, result);
        while (this.cache.size > this.maxEntries)
          this.cache.delete(this.cache.keys().next().value!);
      }
      return result;
    });
    this.inFlight.set(key, promise);
    try {
      return await promise;
    } finally {
      this.inFlight.delete(key);
    }
  }

  stats() {
    const s = this.pool.stats;
    return { enabled: true, running: s.running, queued: s.queued, workers: s.size };
  }

  close(): Promise<void> {
    return this.pool.close();
  }
}

export class DisabledBuildService implements BuildService {
  readonly enabled = false;
  build(): Promise<BuildResult> {
    return Promise.resolve({
      ok: false,
      error: 'Hardware builds are turned off on this server.',
      log: '',
      durationMs: 0,
    });
  }
  stats() {
    return { enabled: false, running: 0, queued: 0, workers: 0 };
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}
