import {
  boardConstraints,
  boardDiagnostics,
  boardTopVerilog,
  getBoard,
  type Board,
} from './boards/index.js';
import { compileProject } from './compiler/index.js';
import type { Diagnostic } from './compiler/diagnostics.js';
import type { BoardId, FabricProject } from './project.js';
import { emitVerilog } from './verilog/emit.js';

export interface HardwareSources {
  board: Board;
  diagnostics: Diagnostic[];
  /** Missing when the project has errors. */
  files?: {
    'fabric_core.v': string;
    'fabric_board.v': string;
    constraints: { filename: string; text: string };
    /** All Verilog sources by file name. */
    verilog: Record<string, string>;
  };
}

/** Compiles a project for a real board: Verilog for the design and its board wrapper, plus pin constraints. */
export function prepareHardware(
  project: FabricProject,
  boardId: BoardId = project.board,
): HardwareSources {
  const board = getBoard(boardId);
  const result = compileProject(project, { clockHz: board.clockHz });
  if (!result.program) return { board, diagnostics: result.diagnostics };
  const diagnostics = [...result.diagnostics, ...boardDiagnostics(result.program, board)];
  const core = emitVerilog(result.program).code;
  const wrapper = boardTopVerilog(board);
  return {
    board,
    diagnostics,
    files: {
      'fabric_core.v': core,
      'fabric_board.v': wrapper,
      constraints: boardConstraints(board),
      verilog: { 'fabric_core.v': core, 'fabric_board.v': wrapper },
    },
  };
}
