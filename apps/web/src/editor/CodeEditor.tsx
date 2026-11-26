import { useEffect, useRef } from 'react';
import { autocompletion, completeFromList } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  bracketMatching,
  defaultHighlightStyle,
  indentOnInput,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language';
import { verilog } from '@codemirror/legacy-modes/mode/verilog';
import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';

export interface LineProblem {
  line: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

interface Props {
  value: string;
  onChange(value: string): void;
  readOnly?: boolean;
  problems: LineProblem[];
  /** Scrolls to and highlights this line; change `nonce` to reveal the same line again. */
  reveal?: { line: number; nonce: number } | null;
}

const KEYWORDS = [
  'module',
  'endmodule',
  'input',
  'output',
  'inout',
  'logic',
  'wire',
  'reg',
  'parameter',
  'localparam',
  'always_ff',
  'always_comb',
  'always',
  'posedge',
  'negedge',
  'begin',
  'end',
  'if',
  'else',
  'case',
  'unique',
  'priority',
  'endcase',
  'default',
  'assign',
  'typedef',
  'enum',
  'struct',
  'packed',
  'generate',
  'endgenerate',
  'genvar',
  'for',
  'function',
  'endfunction',
  'int',
  'integer',
  'clk',
  'btn',
  'sw',
  'led',
  'display_value',
  'display_on',
  'CLK_HZ',
  '$clog2',
  '$signed',
  '$unsigned',
  'initial',
].map((label) => ({ label, type: label.startsWith('$') ? 'function' : 'keyword' }));

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13.5px', backgroundColor: '#fff' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.55' },
  '.cm-gutters': { backgroundColor: '#f7f6fb', borderRight: '1px solid var(--border)' },
  '.cm-activeLine': { backgroundColor: '#f4f1fd' },
  '.cm-revealed': { backgroundColor: '#fff3bf' },
});

/** A SystemVerilog/Verilog code editor (CodeMirror 6) with problems shown inline. */
export function CodeEditor({ value, onChange, readOnly = false, problems, reveal }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const readOnlyCompartment = useRef(new Compartment());

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          StreamLanguage.define(verilog),
          syntaxHighlighting(defaultHighlightStyle),
          autocompletion({ override: [completeFromList(KEYWORDS)] }),
          lintGutter(),
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
          EditorState.tabSize.of(2),
          readOnlyCompartment.current.of(EditorState.readOnly.of(readOnly)),
          theme,
          EditorView.updateListener.of((u) => {
            if (u.docChanged) onChangeRef.current(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // The document is replaced below when `value` changes from outside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Outside changes (switching files, loading a project).
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const current = v.state.doc.toString();
    if (current !== value) v.dispatch({ changes: { from: 0, to: current.length, insert: value } });
  }, [value]);

  useEffect(() => {
    view.current?.dispatch({
      effects: readOnlyCompartment.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const doc = v.state.doc;
    const diagnostics: CmDiagnostic[] = problems
      .filter((p) => p.line >= 1 && p.line <= doc.lines)
      .map((p) => {
        const line = doc.line(p.line);
        return { from: line.from, to: line.to, severity: p.severity, message: p.message };
      });
    v.dispatch(setDiagnostics(v.state, diagnostics));
  }, [problems, value]);

  useEffect(() => {
    const v = view.current;
    if (!v || !reveal) return;
    const line = v.state.doc.line(Math.min(Math.max(1, reveal.line), v.state.doc.lines));
    v.dispatch({
      selection: { anchor: line.from, head: line.to },
      effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
    });
    v.focus();
  }, [reveal]);

  return <div className="code-editor" ref={host} />;
}

export const SV_TEMPLATE = (module: string) => `// ${module}.sv
// To run this on the virtual board and the FPGA, choose "${module}" under "Runs on the board".
// Ports are matched by name; use any of: clk, btn, sw, led, display_value, display_on.
module ${module} #(
  // Fabric sets this: 1000 in the simulator (1 tick = 1 ms), the board clock in hardware.
  parameter int CLK_HZ = 12_000_000
) (
  input  logic        clk,
  input  logic [3:0]  btn,           // buttons, 1 = pressed
  input  logic [3:0]  sw,            // switches, 1 = on
  output logic [7:0]  led,           // LEDs, 1 = on
  output logic [31:0] display_value  // number on the 4-digit display
);
  // Toggle "blink" four times a second.
  logic [31:0] count = '0;
  logic blink = 1'b0;

  always_ff @(posedge clk) begin
    if (count == CLK_HZ / 4 - 1) begin
      count <= '0;
      blink <= ~blink;
    end else begin
      count <= count + 1;
    end
  end

  assign led = {btn, 3'b000, blink};
  assign display_value = count;
endmodule
`;

export const V_TEMPLATE = (module: string) => `// ${module}.v (Verilog-2005)
// To run this on the virtual board and the FPGA, choose "${module}" under "Runs on the board".
module ${module} #(
  parameter CLK_HZ = 12000000  // Fabric sets this: 1000 in the simulator
) (
  input  wire       clk,
  input  wire [3:0] btn,
  input  wire [3:0] sw,
  output wire [7:0] led
);
  reg [31:0] count = 0;
  reg blink = 0;
  always @(posedge clk) begin
    if (count == CLK_HZ / 4 - 1) begin
      count <= 0;
      blink <= ~blink;
    end else
      count <= count + 1;
  end
  assign led = {sw, 3'b000, blink};
endmodule
`;
