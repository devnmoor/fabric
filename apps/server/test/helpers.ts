import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import {
  analyzeHdl,
  type AnalyzeInput,
  type BuildInput,
  type BuildResult,
} from '@fabric/toolchain';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDatabase, type DatabaseHandle } from '../src/db/index.js';
import {
  CachedBuildService,
  DisabledBuildService,
  type BuildService,
} from '../src/services/builds.js';

export class FakePool {
  calls: BuildInput[] = [];
  constructor(private readonly result: (input: BuildInput) => BuildResult = okResult) {}
  submit(input: BuildInput) {
    this.calls.push(input);
    return Promise.resolve(this.result(input));
  }
  /** HDL analysis runs the real Yosys (in-process), so route tests see real netlists. */
  analyze(input: AnalyzeInput) {
    return analyzeHdl(input);
  }
  get stats() {
    return { running: 0, queued: 0, size: 1 };
  }
  close() {
    return Promise.resolve();
  }
}

export function okResult(input: BuildInput): BuildResult {
  return {
    ok: true,
    bitstream: new Uint8Array([1, 2, 3, 4]),
    filename: input.bitstreamName,
    logic: { name: 'ICESTORM_LC', used: 42, available: 5280 },
    utilization: [{ name: 'ICESTORM_LC', used: 42, available: 5280 }],
    fmaxMhz: 80,
    timingMet: true,
    warnings: [],
    log: '',
    durationMs: 5,
  };
}

export interface TestApp {
  app: FastifyInstance;
  database: DatabaseHandle;
  pool: FakePool;
  webDist: string;
  close(): Promise<void>;
}

export async function createTestApp(
  options: { builds?: 'fake' | 'disabled'; env?: Record<string, string> } = {},
): Promise<TestApp> {
  const webDist = mkdtempSync(join(tmpdir(), 'fabric-web-'));
  mkdirSync(join(webDist, 'assets'));
  writeFileSync(
    join(webDist, 'index.html'),
    '<!doctype html><title>Fabric</title><div id="root"></div>',
  );
  writeFileSync(join(webDist, 'assets', 'app-123.js'), 'console.log(1)');
  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    WEB_DIST: webDist,
    ...options.env,
  });
  const database = await openDatabase({ url: process.env.TEST_DATABASE_URL });
  await database.migrate();
  if (process.env.TEST_DATABASE_URL) {
    // Shared Postgres: start from empty tables.
    await database.db.execute(
      (await import('drizzle-orm'))
        .sql`truncate users, sessions, projects, classes, class_members, tutorial_progress cascade`,
    );
  }
  const pool = new FakePool();
  const builds: BuildService =
    options.builds === 'disabled' ? new DisabledBuildService() : new CachedBuildService(pool);
  const app = await buildApp({ config, database, builds });
  return {
    app,
    database,
    pool,
    webDist,
    close: async () => {
      await app.close();
      await database.close();
    },
  };
}

/** A tiny HTTP client that keeps the session cookie between requests, like a browser. */
export class Client {
  private cookie = '';
  constructor(private readonly app: FastifyInstance) {}

  async request(
    method: string,
    url: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<LightMyRequestResponse> {
    const res = await this.app.inject({
      method: method as 'GET',
      url,
      headers: {
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      payload: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers['set-cookie'];
    const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
    for (const c of list) {
      const [pair] = c.split(';');
      if (pair?.startsWith('fabric_session=')) this.cookie = pair.endsWith('=') ? '' : pair;
    }
    return res;
  }

  get = (url: string) => this.request('GET', url);
  post = (url: string, body: unknown = {}) => this.request('POST', url, body);
  patch = (url: string, body: unknown) => this.request('PATCH', url, body);
  delete = (url: string, body?: unknown) => this.request('DELETE', url, body);

  async signup(username: string, role: 'student' | 'teacher' = 'student') {
    const res = await this.post('/api/auth/signup', {
      username,
      password: 'correct horse battery',
      role,
    });
    if (res.statusCode !== 201) throw new Error(`signup failed: ${res.body}`);
    return res.json().user as { id: string; username: string };
  }
}
