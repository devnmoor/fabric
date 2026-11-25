import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { checkTutorial, getTutorial } from '@fabric/core';
import { requireUser } from '../app.js';
import { tutorialProgress } from '../db/schema.js';
import { notFound, parse } from '../lib/http.js';
import { validateProjectData } from './projects.js';

const params = z.object({ tutorialId: z.string().max(60) });
const body = z.object({ project: z.unknown(), projectId: z.uuid().optional() });

export async function progressRoutes(app: FastifyInstance) {
  const { db } = app.deps.database;

  app.get('/', async (request) => {
    const me = requireUser(request);
    const rows = await db.select().from(tutorialProgress).where(eq(tutorialProgress.userId, me.id));
    return {
      items: rows.map((r) => ({
        tutorialId: r.tutorialId,
        completedAt: r.completedAt.toISOString(),
      })),
    };
  });

  /** Checks a tutorial attempt on the server (in the simulator) and records it when it passes. */
  app.post(
    '/:tutorialId',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request) => {
      const me = requireUser(request);
      const { tutorialId } = parse(params, request.params);
      const tutorial = getTutorial(tutorialId);
      if (!tutorial) throw notFound('No tutorial has that name.');
      const { project, projectId } = parse(body, request.body);
      const result = checkTutorial(tutorial, validateProjectData(project));
      if (result.passed) {
        await db
          .insert(tutorialProgress)
          .values({ userId: me.id, tutorialId, projectId: projectId ?? null })
          .onConflictDoNothing();
      }
      return result;
    },
  );
}
