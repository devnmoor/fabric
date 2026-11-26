import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  HDL_FILE_NAME,
  IDENTIFIER,
  MAX_FILE_BYTES,
  MAX_FILES,
  RESERVED_FILE_NAMES,
  simParams,
} from '@fabric/core';
import { HttpError, parse } from '../lib/http.js';

const analyzeBody = z.object({
  files: z
    .array(
      z.object({
        name: z
          .string()
          .regex(HDL_FILE_NAME, 'File names end in .sv or .v')
          .refine((n) => !RESERVED_FILE_NAMES.includes(n), 'That file name is reserved.'),
        content: z.string().max(MAX_FILE_BYTES),
      }),
    )
    .min(1, 'Add an HDL file first.')
    .max(MAX_FILES + 40),
  top: z.string().regex(IDENTIFIER, 'Pick a top module.'),
});

/**
 * HDL analysis for the browser simulator: Yosys elaborates the files and returns a flattened
 * netlist. Open to visitors without an account (the editor works signed out), rate limited.
 */
export async function hdlRoutes(app: FastifyInstance) {
  const { builds } = app.deps;

  app.post(
    '/analyze',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } }, bodyLimit: 4 * 1024 * 1024 },
    async (request) => {
      const { files, top } = parse(analyzeBody, request.body);
      let result;
      try {
        result = await builds.analyze({
          files: Object.fromEntries(files.map((f) => [f.name, f.content])),
          top,
          params: simParams(files, top),
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'QueueFullError')
          throw new HttpError(503, 'busy', 'The server is busy. Try again in a moment.');
        throw error;
      }
      if (!result.ok) {
        // A design with mistakes is normal; a Yosys crash is worth knowing about.
        if (result.crashed)
          request.log.warn(
            { top, files: files.map((f) => f.name), log: result.log.slice(-4000) },
            `HDL analysis crashed: ${result.error}`,
          );
        return {
          ok: false,
          error: result.error,
          messages: result.messages,
          durationMs: result.durationMs,
          // The end of the Yosys log, so a crash can be reported with details.
          ...(result.crashed ? { log: result.log.slice(-3000) } : {}),
        };
      }
      return {
        ok: true,
        netlist: result.netlist,
        messages: result.messages,
        durationMs: result.durationMs,
      };
    },
  );
}
