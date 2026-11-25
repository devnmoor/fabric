import type { FastifyInstance } from 'fastify';

const VERSION = process.env.npm_package_version ?? '0.1.0';

export async function healthRoutes(app: FastifyInstance) {
  app.get('/health', { config: { rateLimit: false } }, async (_request, reply) => {
    let database = false;
    try {
      database = await app.deps.database.ping();
    } catch (error) {
      app.log.error(error, 'database health check failed');
    }
    return reply.status(database ? 200 : 503).send({
      ok: database,
      version: VERSION,
      database: { ok: database, kind: app.deps.database.kind },
      builds: app.deps.builds.stats(),
    });
  });
}
