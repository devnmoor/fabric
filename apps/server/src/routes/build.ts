import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  BOARD_IDS,
  boardConstraints,
  boardTopVerilog,
  checkTopPorts,
  declaresClockParam,
  getBoard,
  prepareHardware,
  projectHdlFiles,
  RESERVED_FILE_NAMES,
  type Diagnostic,
  type FabricProject,
  type YosysNetlist,
} from '@fabric/core';
import type { BuildService } from '../services/builds.js';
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
      const hw =
        project.top.kind === 'hdl'
          ? await prepareHdlHardware(builds, project, input.board ?? project.board)
          : prepareHardware(project, input.board ?? project.board);
      if (!hw.files) {
        return reply.status(422).send({
          error: {
            code: 'project_errors',
            message:
              project.top.kind === 'hdl'
                ? 'Fix the problems in your HDL first.'
                : 'Fix the problems in your blocks first.',
          },
          diagnostics: hw.diagnostics,
        });
      }
      const { board } = hw;
      let result;
      try {
        result = await builds.build({
          family: board.family,
          verilog: hw.files.verilog,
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

/** Prepares an HDL-top project for a board: elaborates it to learn its ports, then wraps it. */
async function prepareHdlHardware(
  builds: BuildService,
  project: FabricProject,
  boardId: FabricProject['board'],
): Promise<{
  board: ReturnType<typeof getBoard>;
  diagnostics: Diagnostic[];
  files?: { verilog: Record<string, string>; constraints: { filename: string; text: string } };
}> {
  const board = getBoard(boardId);
  if (project.top.kind !== 'hdl') throw new Error('not an HDL project');
  const top = project.top.module;
  const files = projectHdlFiles(project);
  const reserved = files.find((f) => RESERVED_FILE_NAMES.includes(f.name));
  if (reserved)
    return {
      board,
      diagnostics: [
        {
          severity: 'error',
          code: 'reserved-file',
          message: `Rename ${reserved.name}: Fabric uses that name.`,
        },
      ],
    };
  const analysis = await builds.analyze({
    files: Object.fromEntries(files.map((f) => [f.name, f.content])),
    top,
  });
  if (!analysis.ok)
    return {
      board,
      diagnostics: [
        ...analysis.messages.map((m) => ({
          severity: m.severity,
          code: 'hdl',
          message: m.message,
          file: m.file,
          line: m.line,
        })),
        ...(analysis.messages.some((m) => m.severity === 'error')
          ? []
          : [{ severity: 'error' as const, code: 'hdl', message: analysis.error }]),
      ],
    };
  const module = (analysis.netlist as YosysNetlist).modules[top];
  if (!module)
    return {
      board,
      diagnostics: [{ severity: 'error', code: 'hdl', message: `Module ${top} not found.` }],
    };
  const { ports, diagnostics } = checkTopPorts(module);
  if (diagnostics.some((d) => d.severity === 'error')) return { board, diagnostics };
  const wrapper = boardTopVerilog(board, {
    module: top,
    ports,
    clockParam: declaresClockParam(files, top),
  });
  return {
    board,
    diagnostics,
    files: {
      verilog: {
        ...Object.fromEntries(files.map((f) => [f.name, f.content])),
        'fabric_board.v': wrapper,
      },
      constraints: boardConstraints(board),
    },
  };
}
