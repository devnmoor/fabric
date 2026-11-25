import { and, desc, eq, ilike, lt, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { projects, users } from '../db/schema.js';
import { badRequest, notFound, parse } from '../lib/http.js';
import { publicUser } from '../lib/users.js';

const galleryQuery = z.object({
  limit: z.coerce.number().int().min(1).max(60).default(24),
  cursor: z.string().max(100).optional(),
  q: z.string().trim().max(80).optional(),
});

const usernameParam = z.object({ username: z.string().trim().toLowerCase().max(40) });

/** Cursor = "<sharedAt ISO>|<id>" of the last item on the previous page. */
function decodeCursor(cursor: string): { sharedAt: Date; id: string } {
  const [time, id] = cursor.split('|');
  const sharedAt = new Date(time ?? '');
  if (!id || Number.isNaN(sharedAt.getTime()) || !z.uuid().safeParse(id).success)
    throw badRequest('Bad cursor.');
  return { sharedAt, id };
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const card = {
  id: projects.id,
  title: projects.title,
  description: projects.description,
  board: projects.board,
  sharedAt: projects.sharedAt,
  author: { username: users.username, displayName: users.displayName },
  remixCount: sql<number>`(select count(*)::int from ${projects} r where r.remix_of_id = ${projects.id})`,
};

type CardRow = { sharedAt: Date | null; description: string } & Record<string, unknown>;
const toCard = (r: CardRow) => ({
  ...r,
  description: r.description.slice(0, 280),
  sharedAt: r.sharedAt?.toISOString() ?? null,
});

export async function galleryRoutes(app: FastifyInstance) {
  const { db } = app.deps.database;

  app.get('/gallery', async (request) => {
    const { limit, cursor, q } = parse(galleryQuery, request.query);
    const filters: SQL[] = [eq(projects.isPublic, true)];
    if (q) filters.push(ilike(projects.title, `%${escapeLike(q)}%`));
    if (cursor) {
      const c = decodeCursor(cursor);
      filters.push(
        or(
          lt(projects.sharedAt, c.sharedAt),
          and(eq(projects.sharedAt, c.sharedAt), lt(projects.id, c.id)),
        )!,
      );
    }
    const rows = await db
      .select(card)
      .from(projects)
      .innerJoin(users, eq(users.id, projects.ownerId))
      .where(and(...filters))
      .orderBy(desc(projects.sharedAt), desc(projects.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map(toCard),
      nextCursor:
        rows.length > limit && last?.sharedAt ? `${last.sharedAt.toISOString()}|${last.id}` : null,
    };
  });

  app.get('/users/:username', async (request) => {
    const { username } = parse(usernameParam, request.params);
    const [user] = await db.select().from(users).where(eq(users.username, username)).limit(1);
    if (!user) throw notFound('No one has that username.');
    const rows = await db
      .select(card)
      .from(projects)
      .innerJoin(users, eq(users.id, projects.ownerId))
      .where(and(eq(projects.ownerId, user.id), eq(projects.isPublic, true)))
      .orderBy(desc(projects.sharedAt))
      .limit(100);
    const { id: _id, ...profile } = publicUser(user);
    return { user: profile, projects: rows.map(toCard) };
  });
}
