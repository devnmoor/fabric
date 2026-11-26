import { createHash } from 'node:crypto';
import type { AnalyzeInput, AnalyzeResult, BuildInput, BuildResult } from '@fabric/toolchain';

export interface BuildService {
  /** Whether bitstream builds are on (HDL analysis is always available when a pool exists). */
  readonly enabled: boolean;
  build(input: BuildInput): Promise<BuildResult>;
  analyze(input: AnalyzeInput): Promise<AnalyzeResult>;
  stats(): { enabled: boolean; running: number; queued: number; workers: number };
  close(): Promise<void>;
}

export interface PoolLike {
  submit(input: BuildInput): Promise<BuildResult>;
  analyze(input: AnalyzeInput): Promise<AnalyzeResult>;
  readonly stats: { running: number; queued: number; size: number };
  close(): Promise<void>;
}

/** Wraps a build pool with a small cache, so building the same design twice is instant. */
export class CachedBuildService implements BuildService {
  private readonly cache = new Map<string, BuildResult>();
  private readonly inFlight = new Map<string, Promise<BuildResult>>();
  private readonly analyses = new LruCache<AnalyzeResult>(32);
  private readonly analysesInFlight = new Map<string, Promise<AnalyzeResult>>();

  constructor(
    private readonly pool: PoolLike,
    private readonly maxEntries = 32,
    readonly enabled = true,
  ) {}

  async analyze(input: AnalyzeInput): Promise<AnalyzeResult> {
    const key = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const cached = this.analyses.get(key);
    if (cached) return cached;
    const running = this.analysesInFlight.get(key);
    if (running) return running;
    const promise = this.pool.analyze(input).then((result) => {
      this.analyses.set(key, result);
      return result;
    });
    this.analysesInFlight.set(key, promise);
    try {
      return await promise;
    } finally {
      this.analysesInFlight.delete(key);
    }
  }

  async build(input: BuildInput): Promise<BuildResult> {
    if (!this.enabled)
      return {
        ok: false,
        error: 'Hardware builds are turned off on this server.',
        log: '',
        durationMs: 0,
      };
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
    return { enabled: this.enabled, running: s.running, queued: s.queued, workers: s.size };
  }

  close(): Promise<void> {
    return this.pool.close();
  }
}

class LruCache<T> {
  private readonly map = new Map<string, T>();
  constructor(private readonly max: number) {}
  get(key: string): T | undefined {
    const value = this.map.get(key);
    if (value === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }
  set(key: string, value: T): void {
    this.map.set(key, value);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }
}

/** No worker pool at all (tests, or a server with no toolchain). */
export class DisabledBuildService implements BuildService {
  readonly enabled = false;
  analyze(): Promise<AnalyzeResult> {
    return Promise.resolve({
      ok: false,
      error: 'HDL analysis is not available on this server.',
      messages: [],
      log: '',
      durationMs: 0,
    });
  }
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
