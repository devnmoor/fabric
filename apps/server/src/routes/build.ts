import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { BOARD_IDS, prepareHardware } from '@fabric/core';
import { requireUser } from '../app.js';
import { HttpError, parse } from '../lib/http.js';
import { validateProjectData } from './projects.js';

const body = z.object({ project: z.unknown(), board: z.enum(BOARD_IDS).optional() });

export async function buildRoutes(app: FastifyInstance) {
  const { builds, config } = app.deps;

  app.get('/status', async () => builds.stats());

  app.post(
    '/',
    {
      config: {
        rateLimit: {
          max: config.BUILDS_PER_MINUTE,
          timeWindow: '1 minute',
          keyGenerator: (request) => request.cookies?.fabric_session ?? request.ip,
        },
      },
    },
    async (request, reply) => {
      requireUser(request);
      if (!builds.enabled)
        throw new HttpError(
          503,
          'builds_disabled',
          'Hardware builds are turned off on this server.',
        );
      const input = parse(body, request.body);
      const project = validateProjectData(input.project);
      const hw = prepareHardware(project, input.board ?? project.board);
      if (!hw.files) {
        return reply.status(422).send({
          error: { code: 'project_errors', message: 'Fix the problems in your blocks first.' },
          diagnostics: hw.diagnostics,
        });
      }
      const { board } = hw;
      let result;
      try {
        result = await builds.build({
          family: board.family,
          verilog: { 'fabric_core.v': hw.files['fabric_core.v'], 'fabric_board.v': hw.files['fabric_board.v'] },
          constraints: hw.files.constraints,
          nextpnrArgs: board.nextpnrArgs,
          packDevice: board.packDevice,
          clockHz: board.clockHz,
          bitstreamName: `fabric${board.bitstreamExtension}`,
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'QueueFullError') {
          throw new HttpError(503, 'busy', error.message);
        }
        throw error;
      }
      if (!result.ok) {
        return {
          ok: false,
          board: board.id,
          error: result.error,
          log: result.log,
          diagnostics: hw.diagnostics,
        };
      }
      return {
        ok: true,
        board: board.id,
        filename: result.filename,
        bitstream: Buffer.from(result.bitstream).toString('base64'),
        logic: result.logic,
        utilization: result.utilization,
        fmaxMhz: result.fmaxMhz,
        clockMhz: board.clockHz / 1e6,
        timingMet: result.timingMet,
        warnings: result.warnings,
        durationMs: result.durationMs,
        diagnostics: hw.diagnostics,
        flashCommands: board.flashCommands.map((c) => ({
          ...c,
          command: c.command.replace('{file}', result.filename),
        })),
      };
    },
  );
}
