import { existsSync } from 'node:fs';
import { join, sep } from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Config } from './config.js';
import type { DatabaseHandle } from './db/index.js';
import type { User } from './db/schema.js';
import { findSessionUser, SESSION_COOKIE } from './auth/sessions.js';
import { HttpError, forbidden, sendError, unauthorized } from './lib/http.js';
import type { BuildService } from './services/builds.js';
import { authRoutes } from './routes/auth.js';
import { buildRoutes } from './routes/build.js';
import { hdlRoutes } from './routes/hdl.js';
import { classRoutes } from './routes/classes.js';
import { galleryRoutes } from './routes/gallery.js';
import { healthRoutes } from './routes/health.js';
import { progressRoutes } from './routes/progress.js';
import { projectRoutes } from './routes/projects.js';

export interface AppDeps {
  config: Config;
  database: DatabaseHandle;
  builds: BuildService;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: AppDeps;
  }
  interface FastifyRequest {
    user: User | null;
    sessionToken: string | null;
  }
}

/** The logged-in user, or a 401 error. */
export function requireUser(request: FastifyRequest): User {
  if (!request.user) throw unauthorized();
  return request.user;
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config } = deps;
  const app = Fastify({
    logger:
      config.LOG_LEVEL === 'silent'
        ? false
        : {
            level: config.LOG_LEVEL,
            redact: [
              'req.headers.cookie',
              'req.headers.authorization',
              'res.headers["set-cookie"]',
            ],
          },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 2 * 1024 * 1024,
  });

  app.decorate('deps', deps);
  app.decorateRequest('user', null);
  app.decorateRequest('sessionToken', null);

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        // Blockly sets inline styles on its SVG elements.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: config.cookieSecure ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
  });
  await app.register(rateLimit, { global: true, max: 600, timeWindow: '1 minute' });

  // Cross-site request forgery protection: state-changing API calls must be JSON from our own origin.
  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/') || !UNSAFE_METHODS.has(request.method)) return;
    const origin = request.headers.origin;
    if (origin) {
      const host = String(request.headers['x-forwarded-host'] ?? request.headers.host ?? '');
      const withoutDefaultPort = (h: string) => h.toLowerCase().replace(/:(80|443)$/, '');
      let allowed = config.allowedOrigins.includes(origin);
      try {
        allowed ||= withoutDefaultPort(new URL(origin).host) === withoutDefaultPort(host);
      } catch {
        allowed = false;
      }
      if (!allowed)
        return sendError(reply, forbidden('Requests from other websites are not allowed.'));
    }
    const type = request.headers['content-type'] ?? '';
    const hasBody =
      request.headers['content-length'] !== undefined && request.headers['content-length'] !== '0';
    if (hasBody && !type.startsWith('application/json')) {
      return sendError(reply, new HttpError(415, 'unsupported_media_type', 'Send JSON.'));
    }
  });

  // Session cookie → request.user
  app.addHook('preHandler', async (request) => {
    if (!request.url.startsWith('/api/')) return;
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return;
    request.sessionToken = token;
    request.user = await findSessionUser(deps.database.db, token);
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) return sendError(reply, error);
    const err = error as { statusCode?: number; code?: string; message?: string };
    if (err.statusCode === 429) {
      return sendError(
        reply,
        new HttpError(
          429,
          'rate_limited',
          'Too many requests. Please slow down and try again soon.',
        ),
      );
    }
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      return sendError(
        reply,
        new HttpError(err.statusCode, err.code ?? 'bad_request', err.message ?? 'Bad request.'),
      );
    }
    request.log.error(error);
    return sendError(
      reply,
      new HttpError(500, 'internal', 'Something went wrong on our side. Please try again.'),
    );
  });

  await app.register(healthRoutes, { prefix: '/api' });
  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(projectRoutes, { prefix: '/api' });
  await app.register(galleryRoutes, { prefix: '/api' });
  await app.register(classRoutes, { prefix: '/api/classes' });
  await app.register(progressRoutes, { prefix: '/api/progress' });
  await app.register(buildRoutes, { prefix: '/api/build' });
  await app.register(hdlRoutes, { prefix: '/api/hdl' });

  // The web app (single-page app): static files, falling back to index.html for client routes.
  const indexHtml = join(config.webDist, 'index.html');
  const hasWeb = existsSync(indexHtml);
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: config.webDist,
      index: ['index.html'],
      setHeaders: (res, path) => {
        if (path.includes(`${sep}assets${sep}`)) {
          res.header('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.header('Cache-Control', 'no-cache');
        }
      },
    });
  }
  app.setNotFoundHandler((request, reply) => {
    // Client-side routes (like /projects/123) get the app; missing files (like /assets/old.js) get a 404.
    const path = request.url.split('?')[0] ?? '';
    const looksLikeFile = /\.[a-z0-9]+$/i.test(path);
    if (request.url.startsWith('/api/') || request.method !== 'GET' || !hasWeb || looksLikeFile) {
      return sendError(reply, new HttpError(404, 'not_found', 'Not found.'));
    }
    reply.header('Cache-Control', 'no-cache');
    return reply.sendFile('index.html');
  });

  return app;
}
