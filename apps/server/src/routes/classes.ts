import { randomInt, randomUUID } from 'node:crypto';
import { and, count, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser } from '../app.js';
import type { Database } from '../db/index.js';
import {
  classes,
  classMembers,
  projects,
  tutorialProgress,
  users,
  type ClassRow,
  type User,
} from '../db/schema.js';
import { hashPassword } from '../auth/password.js';
import { deleteUserSessions } from '../auth/sessions.js';
import { generatePassword, usernameBase } from '../lib/credentials.js';
import { badRequest, conflict, forbidden, notFound, parse, uuidParam } from '../lib/http.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const newJoinCode = () =>
  Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

const createBody = z.object({ name: z.string().trim().min(1, 'Give the class a name.').max(80) });
const joinBody = z.object({
  joinCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{8}$/, 'Class codes have 8 letters and numbers.'),
});
const memberParams = z.object({ id: z.uuid(), userId: z.uuid() });
const createStudentsBody = z.object({
  students: z
    .array(z.object({ displayName: z.string().trim().min(1).max(40) }))
    .min(1, 'Add at least one student.')
    .max(60, 'Add at most 60 students at a time.'),
});

async function loadClass(db: Database, id: string): Promise<ClassRow> {
  const [row] = await db.select().from(classes).where(eq(classes.id, id)).limit(1);
  if (!row) throw notFound('That class does not exist.');
  return row;
}

async function isMember(db: Database, classId: string, userId: string): Promise<boolean> {
  const rows = await db
    .select({ userId: classMembers.userId })
    .from(classMembers)
    .where(and(eq(classMembers.classId, classId), eq(classMembers.userId, userId)))
    .limit(1);
  return rows.length > 0;
}

function requireTeacher(user: User): void {
  if (user.role !== 'teacher') throw forbidden('Only teacher accounts can do this.');
}

export async function classRoutes(app: FastifyInstance) {
  const { db } = app.deps.database;

  app.post('/', async (request, reply) => {
    const me = requireUser(request);
    requireTeacher(me);
    const { name } = parse(createBody, request.body);
    for (let attempt = 0; attempt < 5; attempt++) {
      const joinCode = newJoinCode();
      const taken = await db
        .select({ id: classes.id })
        .from(classes)
        .where(eq(classes.joinCode, joinCode))
        .limit(1);
      if (taken.length > 0) continue;
      const [row] = await db
        .insert(classes)
        .values({ id: randomUUID(), teacherId: me.id, name, joinCode })
        .returning();
      return reply.status(201).send({
        class: {
          id: row!.id,
          name: row!.name,
          joinCode: row!.joinCode,
          memberCount: 0,
          createdAt: row!.createdAt.toISOString(),
        },
      });
    }
    throw conflict('Could not create a class code. Please try again.');
  });

  app.get('/', async (request) => {
    const me = requireUser(request);
    const teaching =
      me.role === 'teacher'
        ? await db
            .select({
              id: classes.id,
              name: classes.name,
              joinCode: classes.joinCode,
              createdAt: classes.createdAt,
              memberCount: count(classMembers.userId),
            })
            .from(classes)
            .leftJoin(classMembers, eq(classMembers.classId, classes.id))
            .where(eq(classes.teacherId, me.id))
            .groupBy(classes.id)
            .orderBy(desc(classes.createdAt))
        : [];
    const enrolled = await db
      .select({
        id: classes.id,
        name: classes.name,
        teacher: users.displayName,
        joinedAt: classMembers.joinedAt,
      })
      .from(classMembers)
      .innerJoin(classes, eq(classes.id, classMembers.classId))
      .innerJoin(users, eq(users.id, classes.teacherId))
      .where(eq(classMembers.userId, me.id))
      .orderBy(desc(classMembers.joinedAt));
    return {
      teaching: teaching.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
      enrolled: enrolled.map((c) => ({ ...c, joinedAt: c.joinedAt.toISOString() })),
    };
  });

  app.post(
    '/join',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request) => {
      const me = requireUser(request);
      const { joinCode } = parse(joinBody, request.body);
      const [row] = await db.select().from(classes).where(eq(classes.joinCode, joinCode)).limit(1);
      if (!row) throw notFound('No class has that code. Check it with your teacher.');
      if (row.teacherId === me.id)
        throw badRequest("You teach this class, so you don't need to join it.");
      await db
        .insert(classMembers)
        .values({ classId: row.id, userId: me.id })
        .onConflictDoNothing();
      const [teacher] = await db
        .select({ displayName: users.displayName })
        .from(users)
        .where(eq(users.id, row.teacherId));
      return { class: { id: row.id, name: row.name, teacher: teacher?.displayName ?? '' } };
    },
  );

  app.get('/:id', async (request) => {
    const me = requireUser(request);
    const { id } = parse(uuidParam, request.params);
    const row = await loadClass(db, id);
    const [teacher] = await db
      .select({ displayName: users.displayName })
      .from(users)
      .where(eq(users.id, row.teacherId));
    const summary = { id: row.id, name: row.name, teacher: teacher?.displayName ?? '' };

    if (row.teacherId !== me.id) {
      if (!(await isMember(db, id, me.id))) throw notFound('That class does not exist.');
      return { class: summary, role: 'student' as const };
    }

    const members = await db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        managedById: users.managedById,
        joinedAt: classMembers.joinedAt,
      })
      .from(classMembers)
      .innerJoin(users, eq(users.id, classMembers.userId))
      .where(eq(classMembers.classId, id))
      .orderBy(users.displayName);
    const ids = members.map((m) => m.id);
    const progress = ids.length
      ? await db
          .select({ userId: tutorialProgress.userId, tutorialId: tutorialProgress.tutorialId })
          .from(tutorialProgress)
          .where(inArray(tutorialProgress.userId, ids))
      : [];
    const projectCounts = ids.length
      ? await db
          .select({ ownerId: projects.ownerId, n: count(projects.id) })
          .from(projects)
          .where(inArray(projects.ownerId, ids))
          .groupBy(projects.ownerId)
      : [];
    return {
      class: { ...summary, joinCode: row.joinCode, createdAt: row.createdAt.toISOString() },
      role: 'teacher' as const,
      members: members.map(({ managedById, ...m }) => ({
        ...m,
        /** The teacher created this account, so they may reset its password. */
        managed: managedById === me.id,
        joinedAt: m.joinedAt.toISOString(),
        completedTutorials: progress.filter((p) => p.userId === m.id).map((p) => p.tutorialId),
        projectCount: projectCounts.find((c) => c.ownerId === m.id)?.n ?? 0,
      })),
    };
  });

  app.get('/:id/members/:userId/projects', async (request) => {
    const me = requireUser(request);
    const { id, userId } = parse(memberParams, request.params);
    const row = await loadClass(db, id);
    if (row.teacherId !== me.id) throw notFound('That class does not exist.');
    if (!(await isMember(db, id, userId))) throw notFound('That student is not in this class.');
    const rows = await db
      .select({
        id: projects.id,
        title: projects.title,
        board: projects.board,
        isPublic: projects.isPublic,
        updatedAt: projects.updatedAt,
      })
      .from(projects)
      .where(eq(projects.ownerId, userId))
      .orderBy(desc(projects.updatedAt));
    return { items: rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() })) };
  });

  /** Teachers create student accounts in bulk (students without email, like Scratch classes). */
  app.post(
    '/:id/students',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const me = requireUser(request);
      requireTeacher(me);
      const { id } = parse(uuidParam, request.params);
      const row = await loadClass(db, id);
      if (row.teacherId !== me.id) throw forbidden('Only the class teacher can add students.');
      const { students } = parse(createStudentsBody, request.body);
      const created: { id: string; username: string; displayName: string; password: string }[] = [];
      for (const student of students) {
        const base = usernameBase(student.displayName);
        let username = '';
        for (let attempt = 0; attempt < 20 && !username; attempt++) {
          const candidate = `${base}${randomInt(10, attempt < 10 ? 100 : 10000)}`;
          const taken = await db
            .select({ id: users.id })
            .from(users)
            .where(eq(users.username, candidate))
            .limit(1);
          if (taken.length === 0) username = candidate;
        }
        if (!username) throw conflict('Could not find a free username. Try again.');
        const password = generatePassword();
        const userId = randomUUID();
        await db.insert(users).values({
          id: userId,
          username,
          displayName: student.displayName,
          passwordHash: await hashPassword(password),
          role: 'student',
          managedById: me.id,
        });
        await db.insert(classMembers).values({ classId: id, userId });
        created.push({ id: userId, username, displayName: student.displayName, password });
      }
      return reply.status(201).send({ students: created });
    },
  );

  /** Resets the password of a student account this teacher created. */
  app.post(
    '/:id/members/:userId/password',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request) => {
      const me = requireUser(request);
      const { id, userId } = parse(memberParams, request.params);
      const row = await loadClass(db, id);
      if (row.teacherId !== me.id) throw forbidden();
      if (!(await isMember(db, id, userId))) throw notFound('That student is not in this class.');
      const [student] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!student || student.managedById !== me.id)
        throw forbidden(
          'You can only reset passwords for student accounts you created. Students who signed up themselves can change their password in Settings.',
        );
      const password = generatePassword();
      await db
        .update(users)
        .set({ passwordHash: await hashPassword(password) })
        .where(eq(users.id, userId));
      await deleteUserSessions(db, userId);
      return { username: student.username, password };
    },
  );

  app.delete('/:id/members/:userId', async (request, reply) => {
    const me = requireUser(request);
    const { id, userId } = parse(memberParams, request.params);
    const row = await loadClass(db, id);
    if (row.teacherId !== me.id && userId !== me.id) throw forbidden();
    await db
      .delete(classMembers)
      .where(and(eq(classMembers.classId, id), eq(classMembers.userId, userId)));
    return reply.status(204).send();
  });

  app.delete('/:id', async (request, reply) => {
    const me = requireUser(request);
    const { id } = parse(uuidParam, request.params);
    const row = await loadClass(db, id);
    if (row.teacherId !== me.id) throw forbidden('Only the class teacher can delete it.');
    await db.delete(classes).where(eq(classes.id, id));
    return reply.status(204).send();
  });
}
