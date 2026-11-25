import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  createEmptyProject,
  migrateProject,
  MAX_PROJECT_BYTES,
  parseProject,
  type FabricProject,
} from '@fabric/core';
import { requireUser } from '../app.js';
import type { Database } from '../db/index.js';
import { projects, users, type Project } from '../db/schema.js';
import { canViewProject } from '../lib/access.js';
import {
  badRequest,
  conflict,
  forbidden,
  HttpError,
  notFound,
  parse,
  uuidParam,
} from '../lib/http.js';

const title = z.string().trim().min(1, 'Give your project a title.').max(80);
const description = z.string().max(2000);

const createBody = z.object({
  title: title.optional(),
  description: description.optional(),
  data: z.unknown().optional(),
});

const updateBody = z.object({
  title: title.optional(),
  description: description.optional(),
  data: z.unknown().optional(),
  isPublic: z.boolean().optional(),
  /**
   * The revision the client's copy is based on. When given, the update only applies if the
   * project hasn't changed since; otherwise the server answers 409 with the current project.
   */
  baseRevision: z.number().int().min(1).optional(),
});

const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(100) });

/** Validates project data from a request: shape and size. */
export function validateProjectData(data: unknown): FabricProject {
  if (JSON.stringify(data ?? null).length > MAX_PROJECT_BYTES) {
    throw new HttpError(413, 'too_large', 'This project is too big to save.');
  }
  try {
    return parseProject(data);
  } catch {
    throw badRequest("This doesn't look like a Fabric project.");
  }
}

export async function loadProject(db: Database, id: string): Promise<Project> {
  const [project] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  if (!project) throw notFound('That project does not exist (or was deleted).');
  return project;
}

const owner = alias(users, 'owner');
const remixOf = alias(projects, 'remix_of');
const remixOwner = alias(users, 'remix_owner');

/** Full project details for the project page and the editor. */
async function projectDetails(db: Database, id: string, viewerId: string | null) {
  const [row] = await db
    .select({
      project: projects,
      owner: { username: owner.username, displayName: owner.displayName },
      remixOf: { id: remixOf.id, title: remixOf.title, isPublic: remixOf.isPublic },
      remixOwner: { username: remixOwner.username },
      remixCount: sql<number>`(select count(*)::int from ${projects} r where r.remix_of_id = ${projects.id})`,
    })
    .from(projects)
    .innerJoin(owner, eq(owner.id, projects.ownerId))
    .leftJoin(remixOf, eq(remixOf.id, projects.remixOfId))
    .leftJoin(remixOwner, eq(remixOwner.id, remixOf.ownerId))
    .where(eq(projects.id, id))
    .limit(1);
  if (!row) throw notFound();
  const p = row.project;
  return {
    id: p.id,
    title: p.title,
    description: p.description,
    board: p.board,
    isPublic: p.isPublic,
    data: migrateProject(p.data),
    revision: p.revision,
    owner: row.owner,
    canEdit: viewerId === p.ownerId,
    remixOf:
      row.remixOf?.id && row.remixOf.isPublic
        ? { id: row.remixOf.id, title: row.remixOf.title, owner: row.remixOwner?.username ?? null }
        : null,
    remixCount: row.remixCount,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    sharedAt: p.sharedAt?.toISOString() ?? null,
  };
}

export async function projectRoutes(app: FastifyInstance) {
  const { db } = app.deps.database;

  app.get('/projects', async (request) => {
    const me = requireUser(request);
    const { limit } = parse(listQuery, request.query);
    const rows = await db
      .select({
        id: projects.id,
        title: projects.title,
        board: projects.board,
        isPublic: projects.isPublic,
        updatedAt: projects.updatedAt,
        createdAt: projects.createdAt,
      })
      .from(projects)
      .where(eq(projects.ownerId, me.id))
      .orderBy(desc(projects.updatedAt))
      .limit(limit);
    return {
      items: rows.map((r) => ({
        ...r,
        updatedAt: r.updatedAt.toISOString(),
        createdAt: r.createdAt.toISOString(),
      })),
    };
  });

  app.post('/projects', async (request, reply) => {
    const me = requireUser(request);
    const body = parse(createBody, request.body);
    const data = body.data === undefined ? createEmptyProject() : validateProjectData(body.data);
    const id = randomUUID();
    await db.insert(projects).values({
      id,
      ownerId: me.id,
      title: body.title ?? 'Untitled project',
      description: body.description ?? '',
      data,
      board: data.board,
    });
    return reply.status(201).send({ project: await projectDetails(db, id, me.id) });
  });

  app.get('/projects/:id', async (request) => {
    const { id } = parse(uuidParam, request.params);
    const project = await loadProject(db, id);
    if (!(await canViewProject(db, request.user, project)))
      throw notFound('That project does not exist (or is private).');
    return { project: await projectDetails(db, id, request.user?.id ?? null) };
  });

  app.patch('/projects/:id', async (request) => {
    const me = requireUser(request);
    const { id } = parse(uuidParam, request.params);
    const body = parse(updateBody, request.body);
    const project = await loadProject(db, id);
    if (project.ownerId !== me.id)
      throw forbidden('Only the owner can change this project. Remix it to make your own copy.');
    const changes: Partial<Omit<typeof projects.$inferInsert, 'revision'>> & {
      revision?: SQL;
    } = { updatedAt: new Date() };
    if (body.title !== undefined) changes.title = body.title;
    if (body.description !== undefined) changes.description = body.description;
    if (body.data !== undefined) {
      const data = validateProjectData(body.data);
      changes.data = data;
      changes.board = data.board;
    }
    if (body.isPublic !== undefined) {
      changes.isPublic = body.isPublic;
      if (body.isPublic && !project.isPublic) changes.sharedAt = new Date();
    }
    const contentChange =
      body.title !== undefined || body.description !== undefined || body.data !== undefined;
    if (contentChange) changes.revision = sql`${projects.revision} + 1`;
    const where =
      contentChange && body.baseRevision !== undefined
        ? and(eq(projects.id, id), eq(projects.revision, body.baseRevision))
        : eq(projects.id, id);
    const updated = await db.update(projects).set(changes).where(where).returning({
      id: projects.id,
    });
    if (updated.length === 0) {
      const current = await projectDetails(db, id, me.id);
      const error = conflict(
        'This project was changed somewhere else (another tab or device) since you opened it.',
      );
      throw new HttpError(error.status, error.code, error.message, { project: current });
    }
    return { project: await projectDetails(db, id, me.id) };
  });

  app.post('/projects/:id/duplicate', async (request, reply) => {
    const me = requireUser(request);
    const { id } = parse(uuidParam, request.params);
    const original = await loadProject(db, id);
    if (original.ownerId !== me.id) throw forbidden('You can only duplicate your own projects.');
    const newId = randomUUID();
    await db.insert(projects).values({
      id: newId,
      ownerId: me.id,
      title: `${original.title} (copy)`.slice(0, 80),
      description: original.description,
      data: original.data,
      board: original.board,
    });
    return reply.status(201).send({ project: await projectDetails(db, newId, me.id) });
  });

  app.delete('/projects/:id', async (request, reply) => {
    const me = requireUser(request);
    const { id } = parse(uuidParam, request.params);
    const project = await loadProject(db, id);
    if (project.ownerId !== me.id) throw forbidden('Only the owner can delete this project.');
    await db.delete(projects).where(and(eq(projects.id, id), eq(projects.ownerId, me.id)));
    return reply.status(204).send();
  });

  app.post('/projects/:id/remix', async (request, reply) => {
    const me = requireUser(request);
    const { id } = parse(uuidParam, request.params);
    const original = await loadProject(db, id);
    if (!(await canViewProject(db, me, original)))
      throw notFound('That project does not exist (or is private).');
    const newId = randomUUID();
    await db.insert(projects).values({
      id: newId,
      ownerId: me.id,
      title: `${original.title} remix`.slice(0, 80),
      description: original.description,
      data: original.data,
      board: original.board,
      remixOfId: original.id,
    });
    return reply.status(201).send({ project: await projectDetails(db, newId, me.id) });
  });
}
