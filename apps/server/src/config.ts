import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** PostgreSQL connection string. When unset, an embedded database (PGlite) is stored in DATA_DIR. */
  DATABASE_URL: z.string().optional(),
  DATABASE_SSL: bool.optional(),
  DATA_DIR: z.string().default('.data'),
  /** Run database migrations when the server starts. */
  MIGRATE_ON_START: bool.default(true),
  /** Extra origins allowed to make state-changing requests (comma-separated). The server's own origin is always allowed. */
  ALLOWED_ORIGINS: z.string().default(''),
  /** Mark cookies Secure. Defaults to true in production. */
  COOKIE_SECURE: bool.optional(),
  /** Trust X-Forwarded-* headers (set when running behind a load balancer such as Render's). */
  TRUST_PROXY: bool.default(false),
  /** Directory with the built web app (apps/web/dist). */
  WEB_DIST: z.string().optional(),
  BUILDS_ENABLED: bool.default(true),
  BUILD_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(1),
  BUILD_TIMEOUT_MS: z.coerce.number().int().min(1000).default(180_000),
  BUILD_QUEUE: z.coerce.number().int().min(0).default(20),
  /** Stop an idle build worker after this long to free its memory (0 = never). */
  BUILD_IDLE_TIMEOUT_MS: z.coerce.number().int().min(0).default(60_000),
  BUILDS_PER_MINUTE: z.coerce.number().int().min(1).default(6),
  SESSION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
});

export type Config = z.infer<typeof envSchema> & {
  cookieSecure: boolean;
  allowedOrigins: string[];
  webDist: string;
};

const here = fileURLToPath(new URL('.', import.meta.url));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment variables:\n${problems}`);
  }
  const c = parsed.data;
  return {
    ...c,
    cookieSecure: c.COOKIE_SECURE ?? c.NODE_ENV === 'production',
    allowedOrigins: c.ALLOWED_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    // src/ and dist/ both sit next to each other inside apps/server, so ../../web/dist works for both.
    webDist: resolve(c.WEB_DIST ?? resolve(here, '../../web/dist')),
  };
}
