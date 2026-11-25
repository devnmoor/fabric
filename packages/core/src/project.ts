import { z } from 'zod';

/** Allowed variable sizes, in bits. Each size is shown to students as a range (e.g. 8 bits = 0–255). */
export const VARIABLE_BITS = [1, 2, 4, 8, 16, 32] as const;
export type VariableBits = (typeof VARIABLE_BITS)[number];
export const DEFAULT_VARIABLE_BITS: VariableBits = 16;

export const BOARD_IDS = ['icebreaker', 'icestick', 'tangnano9k'] as const;
export type BoardId = (typeof BOARD_IDS)[number];
export const DEFAULT_BOARD: BoardId = 'icebreaker';

/** A serialized Blockly block (subset of Blockly's JSON serialization format we rely on). */
export interface SerializedBlock {
  type: string;
  id: string;
  x?: number;
  y?: number;
  fields?: Record<string, unknown>;
  inputs?: Record<string, { block?: SerializedBlock; shadow?: SerializedBlock }>;
  next?: { block?: SerializedBlock; shadow?: SerializedBlock };
  enabled?: boolean;
  disabledReasons?: string[];
  [key: string]: unknown;
}

export interface SerializedWorkspace {
  blocks?: { languageVersion?: number; blocks?: SerializedBlock[] };
  variables?: { id: string; name: string; type?: string }[];
  [key: string]: unknown;
}

export interface FabricProject {
  /** Format version. Bump and migrate when the shape changes. */
  version: 1;
  /** Blockly workspace JSON (Blockly.serialization.workspaces.save). */
  workspace: SerializedWorkspace;
  /** Size of each variable in bits, keyed by Blockly variable id. */
  variableBits: Record<string, VariableBits>;
  /** Board selected for hardware builds. */
  board: BoardId;
}

const variableBitsSchema = z
  .number()
  .int()
  .refine((v): v is VariableBits => (VARIABLE_BITS as readonly number[]).includes(v), {
    message: `Variable size must be one of ${VARIABLE_BITS.join(', ')} bits`,
  });

export const MAX_VARIABLES = 200;

export const fabricProjectSchema = z.object({
  version: z.literal(1),
  workspace: z.looseObject({
    blocks: z
      .looseObject({
        languageVersion: z.number().optional(),
        blocks: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
      })
      .optional(),
    variables: z
      .array(
        z.looseObject({
          id: z.string().max(200),
          name: z.string().max(100),
          type: z.string().max(100).optional(),
        }),
      )
      .max(MAX_VARIABLES)
      .optional(),
  }),
  variableBits: z.record(z.string().max(200), variableBitsSchema),
  board: z.enum(BOARD_IDS),
});

/** Maximum serialized size of a project, in bytes (protects the server and the compiler). */
export const MAX_PROJECT_BYTES = 512 * 1024;

export function createEmptyProject(board: BoardId = DEFAULT_BOARD): FabricProject {
  return {
    version: 1,
    workspace: { blocks: { languageVersion: 0, blocks: [] }, variables: [] },
    variableBits: {},
    board,
  };
}

/** Parses untrusted input into a project, or throws a ZodError. */
export function parseProject(input: unknown): FabricProject {
  return fabricProjectSchema.parse(input) as FabricProject;
}

export function variableRange(bits: number): string {
  const max = bits >= 32 ? 4294967295 : 2 ** bits - 1;
  return `0–${max.toLocaleString('en-US')}`;
}
