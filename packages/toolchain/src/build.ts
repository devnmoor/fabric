/**
 * Runs the open-source FPGA toolchain (Yosys → nextpnr → bitstream packer) compiled to
 * WebAssembly by the YoWASP project. Works in Node and, in principle, in browsers.
 *
 * This module does heavy, synchronous WebAssembly work. Servers should call it from a
 * worker thread (see `pool.ts`) so the main thread stays responsive.
 */

export type FpgaFamily = 'ice40' | 'gowin';

export interface BuildInput {
  family: FpgaFamily;
  /** Verilog/SystemVerilog sources by file name (`.sv` files are read as SystemVerilog). */
  verilog: Record<string, string>;
  /** Top module (the board wrapper). Default `fabric_board`. */
  top?: string;
  constraints: { filename: string; text: string };
  /** Device/package arguments for nextpnr, e.g. `['--up5k', '--package', 'sg48']`. */
  nextpnrArgs: string[];
  /** Gowin only: device name for `gowin_pack`. */
  packDevice?: string;
  clockHz: number;
  /** Output file name, e.g. `fabric.bin`. */
  bitstreamName: string;
}

export interface Utilization {
  /** Resource name as reported by nextpnr, e.g. ICESTORM_LC or LUT4. */
  name: string;
  used: number;
  available: number;
}

export interface BuildSuccess {
  ok: true;
  bitstream: Uint8Array;
  filename: string;
  /** Logic usage (LUT-based cells), for the chip meter. */
  logic: Utilization;
  utilization: Utilization[];
  /** Fastest clock the design can run at, in MHz. */
  fmaxMhz: number | null;
  timingMet: boolean;
  warnings: string[];
  log: string;
  durationMs: number;
}

export interface BuildFailure {
  ok: false;
  error: string;
  log: string;
  durationMs: number;
  /** A tool crashed (rather than rejecting the design); worth retrying in a fresh worker. */
  crashed?: boolean;
}

export type BuildResult = BuildSuccess | BuildFailure;

export type Tree = { [name: string]: Tree | string | Uint8Array };
export type Command = (
  args?: string[],
  files?: Tree,
  options?: Record<string, unknown>,
) => Promise<Tree> | Tree | undefined;

const LOGIC_RESOURCE: Record<FpgaFamily, string> = { ice40: 'ICESTORM_LC', gowin: 'LUT4' };

export class ToolError extends Error {
  constructor(
    readonly tool: string,
    message: string,
    /** The tool crashed (a WebAssembly trap or JavaScript error) instead of exiting. */
    readonly crashed = false,
  ) {
    super(message);
  }
}

const decoder = new TextDecoder();

export function asText(value: Tree[string] | undefined): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) return decoder.decode(value);
  return '';
}

function asBytes(value: Tree[string] | undefined): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (typeof value === 'string') return new TextEncoder().encode(value);
  return null;
}

/** Runs one tool, collecting its console output. */
export async function run(
  tool: string,
  command: Command,
  args: string[],
  files: Tree,
  log: string[],
): Promise<Tree> {
  const chunks: string[] = [];
  const sink = (bytes: Uint8Array | null) => {
    if (bytes) chunks.push(decoder.decode(bytes));
  };
  log.push(`$ ${tool} ${args.join(' ')}`);
  try {
    const out = await command(args, files, { stdout: sink, stderr: sink, fetchProgress: () => {} });
    log.push(chunks.join('').trimEnd());
    if (!out) throw new ToolError(tool, `${tool} produced no output`);
    return out;
  } catch (error) {
    log.push(chunks.join('').trimEnd());
    if (error instanceof ToolError) throw error;
    const code = (error as { code?: number }).code;
    const files = (error as { files?: Tree }).files;
    const fileLog = files ? asText(files[`${tool}.log`]) : '';
    if (fileLog) log.push(fileLog.trimEnd());
    if (code !== undefined) throw new ToolError(tool, `${tool} failed (exit code ${code})`);
    // Not a normal exit: the tool crashed. Keep the reason, it's the only clue we get.
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    log.push(`${tool} crashed: ${reason}`);
    if (error instanceof Error && error.stack) log.push(error.stack);
    throw new ToolError(tool, `${tool} crashed (${reason})`, true);
  }
}

/** `read_verilog` commands for each file: `.sv` files as SystemVerilog. */
export function readCommands(files: string[]): string {
  return files.map((f) => `read_verilog ${f.endsWith('.sv') ? '-sv ' : ''}${f}`).join('; ');
}

/** Pulls the interesting lines (errors and warnings) out of a tool log. */
function interestingLines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.replace(/\x1b\[[0-9;]*m/g, '').trim())
    .filter((l) => /^(warning|error)\b/i.test(l))
    .slice(0, 50);
}

interface NextpnrReport {
  utilization?: Record<string, { used: number; available: number }>;
  fmax?: Record<string, { achieved: number; constraint: number }>;
}

export async function buildBitstream(input: BuildInput): Promise<BuildResult> {
  const started = Date.now();
  const log: string[] = [];
  try {
    const { runYosys } = await import('@yowasp/yosys');
    const verilogFiles = Object.keys(input.verilog);
    const synth = input.family === 'ice40' ? 'synth_ice40' : 'synth_gowin';
    const yosysOut = await run(
      'yosys',
      runYosys as Command,
      [
        '-q',
        '-l',
        'yosys.log',
        '-p',
        `${readCommands(verilogFiles)}; ${synth} -top ${input.top ?? 'fabric_board'} -json design.json`,
      ],
      { ...input.verilog },
      log,
    );
    const warnings = interestingLines(asText(yosysOut['yosys.log']));
    const netlist = yosysOut['design.json'];
    if (!netlist) throw new ToolError('yosys', 'yosys did not write a netlist');

    const freqMhz = (input.clockHz / 1e6).toString();
    let reportText: string;
    let bitstream: Uint8Array | null;

    if (input.family === 'ice40') {
      const { runNextpnrIce40, runIcepack } = await import('@yowasp/nextpnr-ice40');
      const pnr = await run(
        'nextpnr',
        runNextpnrIce40 as Command,
        [
          ...input.nextpnrArgs,
          '--json',
          'design.json',
          '--pcf',
          input.constraints.filename,
          '--asc',
          'design.asc',
          '--report',
          'report.json',
          '--freq',
          freqMhz,
          '--timing-allow-fail',
          '-q',
          '-l',
          'nextpnr.log',
        ],
        { 'design.json': netlist, [input.constraints.filename]: input.constraints.text },
        log,
      );
      warnings.push(...interestingLines(asText(pnr['nextpnr.log'])));
      reportText = asText(pnr['report.json']);
      const asc = pnr['design.asc'];
      if (!asc) throw new ToolError('nextpnr', 'nextpnr did not write a placed design');
      const packed = await run(
        'icepack',
        runIcepack as Command,
        ['design.asc', input.bitstreamName],
        { 'design.asc': asc },
        log,
      );
      bitstream = asBytes(packed[input.bitstreamName]);
    } else {
      const { commands } = await import('@yowasp/nextpnr-himbaechel-gowin');
      const pnr = await run(
        'nextpnr',
        commands['nextpnr-himbaechel-gowin'] as Command,
        [
          ...input.nextpnrArgs,
          '--vopt',
          `cst=${input.constraints.filename}`,
          '--json',
          'design.json',
          '--write',
          'pnr.json',
          '--report',
          'report.json',
          '--freq',
          freqMhz,
          '--timing-allow-fail',
          '-q',
          '-l',
          'nextpnr.log',
        ],
        { 'design.json': netlist, [input.constraints.filename]: input.constraints.text },
        log,
      );
      warnings.push(...interestingLines(asText(pnr['nextpnr.log'])));
      reportText = asText(pnr['report.json']);
      const placed = pnr['pnr.json'];
      if (!placed) throw new ToolError('nextpnr', 'nextpnr did not write a placed design');
      if (!input.packDevice) throw new ToolError('gowin_pack', 'missing Gowin pack device');
      const packed = await run(
        'gowin_pack',
        commands['gowin_pack'] as Command,
        ['-d', input.packDevice, '-o', input.bitstreamName, 'pnr.json'],
        { 'pnr.json': placed },
        log,
      );
      bitstream = asBytes(packed[input.bitstreamName]);
    }

    if (!bitstream || bitstream.length === 0)
      throw new ToolError('pack', 'the bitstream packer wrote an empty file');

    const report = JSON.parse(reportText || '{}') as NextpnrReport;
    const utilization: Utilization[] = Object.entries(report.utilization ?? {})
      .map(([name, u]) => ({ name, used: u.used, available: u.available }))
      .filter((u) => u.available > 0);
    const logicName = LOGIC_RESOURCE[input.family];
    const logic = utilization.find((u) => u.name === logicName) ?? {
      name: logicName,
      used: 0,
      available: 0,
    };
    const clocks = Object.values(report.fmax ?? {});
    const fmaxMhz = clocks.length > 0 ? Math.min(...clocks.map((c) => c.achieved)) : null;
    const timingMet = clocks.every((c) => c.achieved >= c.constraint);

    return {
      ok: true,
      bitstream,
      filename: input.bitstreamName,
      logic,
      utilization,
      fmaxMhz,
      timingMet,
      warnings,
      log: log.join('\n'),
      durationMs: Date.now() - started,
    };
  } catch (error) {
    const fullLog = log.join('\n');
    const message =
      tooBigMessage(fullLog) ??
      (error instanceof ToolError
        ? error.message
        : error instanceof Error
          ? `Toolchain error: ${error.message}`
          : 'Toolchain error');
    return {
      ok: false,
      error: message,
      log: fullLog,
      durationMs: Date.now() - started,
      ...(error instanceof ToolError && error.crashed ? { crashed: true } : {}),
    };
  }
}

/** Turns nextpnr's "doesn't fit" failure into a plain-language message. */
export function tooBigMessage(log: string): string | null {
  for (const match of log.matchAll(/^Info:\s+(\w+):\s+(\d+)\/\s*(\d+)\s+\d+%/gm)) {
    const [, name, usedText, availableText] = match;
    const used = Number(usedText);
    const available = Number(availableText);
    if (used > available) {
      const what = name === 'ICESTORM_LC' || name === 'LUT4' ? 'logic cells' : name;
      return `Your design is too big for this chip: it needs ${used.toLocaleString('en-US')} ${what} but the chip has ${available.toLocaleString('en-US')}. Try a bigger board, or use fewer multiply and divide blocks (each script that uses them gets its own math unit).`;
    }
  }
  return null;
}
