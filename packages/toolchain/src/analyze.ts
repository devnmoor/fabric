/**
 * Elaborates HDL with Yosys into a flattened, coarse-grain netlist that Fabric's simulator,
 * FSM extractor and datapath diagram use. No synthesis to FPGA cells: `$add`, `$mux`, `$dff`,
 * `$mem_v2` and friends stay as they are, so the netlist still looks like the code.
 */
import { asText, readCommands, run, ToolError, type Command, type Tree } from './build.js';

export interface AnalyzeInput {
  /** Sources by file name (`.sv` = SystemVerilog, `.v` = Verilog). */
  files: Record<string, string>;
  /** Module to elaborate as the top. */
  top: string;
  /** Parameters to override on the top module, e.g. `{ CLK_HZ: 1000 }`. */
  params?: Record<string, number>;
}

export interface HdlMessage {
  severity: 'error' | 'warning';
  message: string;
  file?: string;
  line?: number;
}

export interface AnalyzeSuccess {
  ok: true;
  /** Yosys JSON netlist (`write_json`) with one flattened module, the top. */
  netlist: unknown;
  messages: HdlMessage[];
  log: string;
  durationMs: number;
}

export interface AnalyzeFailure {
  ok: false;
  error: string;
  /** Yosys crashed (rather than rejecting the design); worth retrying in a fresh worker. */
  crashed?: boolean;
  messages: HdlMessage[];
  log: string;
  durationMs: number;
}

export type AnalyzeResult = AnalyzeSuccess | AnalyzeFailure;

/** Netlists bigger than this are refused (they would be too slow to simulate in a browser). */
export const MAX_NETLIST_BYTES = 8 * 1024 * 1024;

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FILE = /^[A-Za-z_][A-Za-z0-9_-]*\.(sv|v)$/;

export async function analyzeHdl(input: AnalyzeInput): Promise<AnalyzeResult> {
  const started = Date.now();
  const log: string[] = [];
  const names = Object.keys(input.files);
  const fail = (error: string, messages: HdlMessage[] = []): AnalyzeFailure => ({
    ok: false,
    error,
    messages,
    log: log.join('\n'),
    durationMs: Date.now() - started,
  });
  // Everything below goes into a Yosys script, so only accept plain names and numbers.
  if (!IDENT.test(input.top)) return fail(`"${input.top}" isn't a valid module name.`);
  if (names.length === 0) return fail('Add an HDL file first.');
  const badFile = names.find((n) => !FILE.test(n));
  if (badFile) return fail(`"${badFile}" isn't a valid file name (use name.sv or name.v).`);
  const params = Object.entries(input.params ?? {}).filter(
    ([k, v]) => IDENT.test(k) && Number.isSafeInteger(v) && v >= 0,
  );
  const chparam = params.map(([k, v]) => ` -chparam ${k} ${v}`).join('');

  // The full script gives the clearest netlist. If Yosys crashes on it (a bug in one of the
  // optimization passes for some designs), a lighter script without `opt`/`check` usually works
  // and gives a netlist the simulator and diagrams handle just the same.
  const scripts = [
    [
      readCommands(names),
      `hierarchy -check -top ${input.top}${chparam}`,
      'proc',
      'flatten',
      'opt',
      'memory -nomap',
      'opt_clean',
      'check',
      'write_json netlist.json',
    ],
    [
      readCommands(names),
      `hierarchy -check -top ${input.top}${chparam}`,
      'proc',
      'flatten',
      'opt_clean',
      'memory -nomap',
      'opt_clean',
      'write_json netlist.json',
    ],
  ];

  let lastCrash: string | null = null;
  for (const [attempt, steps] of scripts.entries()) {
    try {
      const { runYosys } = await import('@yowasp/yosys');
      const out = await run(
        'yosys',
        runYosys as Command,
        ['-q', '-l', 'yosys.log', '-p', steps.join('; ')],
        { ...input.files } as Tree,
        log,
      );
      const messages = parseMessages(asText(out['yosys.log']));
      const json = asText(out['netlist.json']);
      if (!json) return fail('Yosys did not produce a netlist.', messages);
      if (json.length > MAX_NETLIST_BYTES)
        return fail(
          'This design is too big to simulate in the browser. Simulate a smaller part of it (choose a different top module).',
          messages,
        );
      if (attempt > 0) log.push('(used the lighter analysis script after a crash)');
      return {
        ok: true,
        netlist: JSON.parse(json),
        messages,
        log: log.join('\n'),
        durationMs: Date.now() - started,
      };
    } catch (error) {
      if (error instanceof ToolError && error.crashed) {
        lastCrash = error.message;
        continue; // try the lighter script
      }
      const messages = parseMessages(log.join('\n'));
      const firstError = messages.find((m) => m.severity === 'error');
      if (firstError) return fail(formatMessage(firstError), messages);
      return fail(error instanceof Error ? error.message : String(error), messages);
    }
  }
  return {
    ...fail(
      `Yosys crashed while reading this design (${lastCrash ?? 'unknown reason'}). Please report this with your project.`,
      parseMessages(log.join('\n')),
    ),
    crashed: true,
  };
}

export function formatMessage(m: HdlMessage): string {
  return m.file ? `${m.file}:${m.line}: ${m.message}` : m.message;
}

/** Pulls errors and warnings (with file and line when Yosys gives them) out of a Yosys log. */
export function parseMessages(text: string): HdlMessage[] {
  const messages: HdlMessage[] = [];
  const seen = new Set<string>();
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '').trim();
    const m =
      /^(?:([A-Za-z0-9_.-]+\.s?v):(\d+)(?:\.\d+)?(?:-\d+(?:\.\d+)?)?:\s*)?(ERROR|Warning):\s*(.*)$/.exec(
        line,
      );
    if (!m) continue;
    let message = m[4]!.trim();
    let file = m[1];
    let lineNo = m[2] ? Number(m[2]) : undefined;
    // Some messages carry the location inside: "... at main.sv:12.3-12.9."
    const inner = /\b([A-Za-z0-9_-]+\.s?v):(\d+)(?:\.\d+)?/.exec(message);
    if (!file && inner) {
      file = inner[1];
      lineNo = Number(inner[2]);
    }
    message = message.replace(/`\\?([^']+)'/g, '"$1"');
    const key = `${m[3]}|${file}|${lineNo}|${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    messages.push({
      severity: m[3] === 'ERROR' ? 'error' : 'warning',
      message,
      ...(file ? { file, line: lineNo } : {}),
    });
  }
  return messages.slice(0, 100);
}
