import { BuildPool } from '@fabric/toolchain';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/index.js';
import { deleteExpiredSessions } from './auth/sessions.js';
import { CachedBuildService } from './services/builds.js';

const config = loadConfig();
const database = await openDatabase({
  url: config.DATABASE_URL,
  ssl: config.DATABASE_SSL,
  dataDir: config.DATA_DIR,
});
if (config.MIGRATE_ON_START) await database.migrate();

// The worker pool runs bitstream builds (when enabled) and HDL analysis for the simulator.
const builds = new CachedBuildService(
  new BuildPool({
    size: config.BUILD_CONCURRENCY,
    timeoutMs: config.BUILD_TIMEOUT_MS,
    maxQueue: config.BUILD_QUEUE,
    idleTimeoutMs: config.BUILD_IDLE_TIMEOUT_MS,
  }),
  32,
  config.BUILDS_ENABLED,
);

const app = await buildApp({ config, database, builds });

const cleanup = setInterval(
  () => {
    deleteExpiredSessions(database.db).catch((error) =>
      app.log.error(error, 'session cleanup failed'),
    );
  },
  60 * 60 * 1000,
);
cleanup.unref();

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, 'shutting down');
  clearInterval(cleanup);
  await app.close();
  await builds.close();
  await database.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.HOST, port: config.PORT });
app.log.info(
  { database: database.kind, builds: builds.enabled, web: config.webDist },
  `Fabric is running on http://localhost:${config.PORT}`,
);
