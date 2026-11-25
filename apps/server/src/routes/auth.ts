import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireUser } from '../app.js';
import { DUMMY_HASH_PROMISE, hashPassword, verifyPassword } from '../auth/password.js';
import {
  createSession,
  deleteSession,
  deleteUserSessions,
  SESSION_COOKIE,
} from '../auth/sessions.js';
import { ROLES, users } from '../db/schema.js';
import { badRequest, conflict, HttpError, parse } from '../lib/http.js';
import { publicUser } from '../lib/users.js';

const username = z
  .string()
  .trim()
  .min(3, 'Usernames need at least 3 characters.')
  .max(20, 'Usernames can have at most 20 characters.')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Usernames can only use letters, numbers, - and _.')
  .transform((v) => v.toLowerCase());
const password = z.string().min(8, 'Passwords need at least 8 characters.').max(200);
const displayName = z.string().trim().min(1).max(40);

const signupBody = z.object({
  username,
  password,
  displayName: displayName.optional(),
  role: z.enum(ROLES).default('student'),
  email: z.email().max(254).optional(),
});

const loginBody = z.object({
  username: z.string().trim().toLowerCase().max(40),
  password: z.string().max(200),
});

const updateBody = z
  .object({
    displayName: displayName.optional(),
    currentPassword: z.string().max(200).optional(),
    newPassword: password.optional(),
  })
  .refine((b) => !b.newPassword || b.currentPassword, {
    message: 'Enter your current password to change it.',
  });

const deleteBody = z.object({ password: z.string().max(200) });

const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

export async function authRoutes(app: FastifyInstance) {
  const { db } = app.deps.database;
  const { config } = app.deps;

  async function startSession(reply: FastifyReply, userId: string) {
    const { token, expiresAt } = await createSession(db, userId, config.SESSION_DAYS);
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.cookieSecure,
      path: '/',
      expires: expiresAt,
    });
  }

  app.post('/signup', authLimit, async (request, reply) => {
    const body = parse(signupBody, request.body);
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, body.username))
      .limit(1);
    if (existing.length > 0) throw conflict('That username is taken. Try another one.');
    if (body.email) {
      const email = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, body.email.toLowerCase()))
        .limit(1);
      if (email.length > 0) throw conflict('That email already has an account.');
    }
    const [user] = await db
      .insert(users)
      .values({
        id: randomUUID(),
        username: body.username,
        displayName: body.displayName ?? body.username,
        email: body.email?.toLowerCase() ?? null,
        passwordHash: await hashPassword(body.password),
        role: body.role,
      })
      .returning();
    await startSession(reply, user!.id);
    return reply.status(201).send({ user: publicUser(user!) });
  });

  app.post('/login', authLimit, async (request, reply) => {
    const body = parse(loginBody, request.body);
    const [user] = await db.select().from(users).where(eq(users.username, body.username)).limit(1);
    const ok = await verifyPassword(
      body.password,
      user?.passwordHash ?? (await DUMMY_HASH_PROMISE),
    );
    if (!user || !ok) throw new HttpError(401, 'invalid_login', 'Wrong username or password.');
    await startSession(reply, user.id);
    return { user: publicUser(user) };
  });

  app.post('/logout', async (request, reply) => {
    if (request.sessionToken) await deleteSession(db, request.sessionToken);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.status(204).send();
  });

  app.get('/me', async (request) => ({ user: request.user ? publicUser(request.user) : null }));

  app.patch('/me', authLimit, async (request, reply) => {
    const me = requireUser(request);
    const body = parse(updateBody, request.body);
    const changes: Partial<typeof users.$inferInsert> = {};
    if (body.displayName) changes.displayName = body.displayName;
    if (body.newPassword) {
      if (!(await verifyPassword(body.currentPassword ?? '', me.passwordHash))) {
        throw badRequest('Your current password is not right.');
      }
      changes.passwordHash = await hashPassword(body.newPassword);
    }
    if (Object.keys(changes).length === 0) return { user: publicUser(me) };
    const [user] = await db.update(users).set(changes).where(eq(users.id, me.id)).returning();
    if (body.newPassword) {
      // Log out everywhere, then start a fresh session here.
      await deleteUserSessions(db, me.id);
      await startSession(reply, me.id);
    }
    return { user: publicUser(user!) };
  });

  app.delete('/me', authLimit, async (request, reply) => {
    const me = requireUser(request);
    const body = parse(deleteBody, request.body);
    if (!(await verifyPassword(body.password, me.passwordHash)))
      throw badRequest('That password is not right.');
    await db.delete(users).where(eq(users.id, me.id));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.status(204).send();
  });
}
