import type { FastifyReply } from 'fastify';
import { z, type ZodType } from 'zod';

/** An error with an HTTP status and a stable code, shown to the user as-is. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new HttpError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Please log in first.') =>
  new HttpError(401, 'unauthorized', message);
export const forbidden = (message = "You don't have permission to do that.") =>
  new HttpError(403, 'forbidden', message);
export const notFound = (message = 'Not found.') => new HttpError(404, 'not_found', message);
export const conflict = (message: string) => new HttpError(409, 'conflict', message);

/** Validates `input` with a zod schema, throwing a 400 with readable details on failure. */
export function parse<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    const first = issues[0];
    throw badRequest(
      first ? `${first.path ? `${first.path}: ` : ''}${first.message}` : 'Invalid request.',
      issues,
    );
  }
  return result.data;
}

export function sendError(reply: FastifyReply, error: HttpError): FastifyReply {
  return reply.status(error.status).send({
    error: {
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    },
  });
}

export const uuidParam = z.object({ id: z.uuid() });
