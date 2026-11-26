import { useEffect, useMemo, useRef, useState } from 'react';
import {
  boardConstraints,
  boardTopVerilog,
  checkTopPorts,
  compileProject,
  declaresClockParam,
  projectHdlFiles,
  type YosysModule,
  emitVerilog,
  getBoard,
  type BoardId,
  type FabricProject,
} from '@fabric/core';
import { downloadBlob } from '../lib/format';

type Tab = 'core' | 'top' | 'pins';

/** The Verilog Fabric generates, with the lines for the selected block highlighted. */
export function VerilogPanel({
  project,
  board,
  selectedBlockId,
  parentOf,
  onCopyToFile,
  hdlModule,
}: {
  /** The elaborated HDL top module (HDL projects). */
  hdlModule?: YosysModule | null;
  project: FabricProject;
  board: BoardId;
  selectedBlockId: string | null;
  /** Turns the generated Verilog into an editable HDL file in the project. */
  onCopyToFile?(name: string, content: string): void;
  /** Walks up from a block to the nearest block that has Verilog lines (e.g. from a number to its "wait"). */
  parentOf(blockId: string): string | null;
}) {
  const [tab, setTab] = useState<Tab>('core');
  const boardInfo = getBoard(board);
  const generated = useMemo(() => {
    const result = compileProject(project, { clockHz: boardInfo.clockHz });
    if (!result.program) return null;
    return emitVerilog(result.program);
  }, [project, boardInfo.clockHz]);
  const isHdl = project.top.kind === 'hdl';
  const top = useMemo(() => {
    if (project.top.kind === 'hdl' && hdlModule)
      return boardTopVerilog(boardInfo, {
        module: project.top.module,
        ports: checkTopPorts(hdlModule).ports,
        clockParam: declaresClockParam(projectHdlFiles(project), project.top.module),
      });
    return boardTopVerilog(boardInfo);
  }, [boardInfo, project, hdlModule]);
  useEffect(() => {
    if (isHdl && tab === 'core') setTab('top');
  }, [isHdl, tab]);
  const pins = useMemo(() => boardConstraints(boardInfo), [boardInfo]);

  const highlighted = useMemo(() => {
    if (!generated || !selectedBlockId) return new Set<number>();
    let id: string | null = selectedBlockId;
    while (id && !generated.blockLines[id]) id = parentOf(id);
    return new Set(id ? generated.blockLines[id] : []);
  }, [generated, selectedBlockId, parentOf]);

  const codeRef = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (tab !== 'core' || highlighted.size === 0) return;
    const first = Math.min(...highlighted);
    codeRef.current
      ?.querySelector(`[data-line="${first}"]`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [highlighted, tab]);

  if (!generated && !isHdl) {
    return (
      <p className="panel-empty">
        Fix the problems in your blocks to see the Verilog they turn into.
      </p>
    );
  }

  const text = tab === 'core' ? (generated?.code ?? '') : tab === 'top' ? top : pins.text;
  const filename =
    tab === 'core' ? 'fabric_core.v' : tab === 'top' ? 'fabric_board.v' : pins.filename;
  const lines = text.split('\n');

  return (
    <div className="verilog">
      <div className="verilog-bar">
        <div className="segmented" role="tablist">
          {!isHdl && (
            <button role="tab" aria-selected={tab === 'core'} onClick={() => setTab('core')}>
              fabric_core.v
            </button>
          )}
          <button role="tab" aria-selected={tab === 'top'} onClick={() => setTab('top')}>
            fabric_board.v
          </button>
          <button role="tab" aria-selected={tab === 'pins'} onClick={() => setTab('pins')}>
            {pins.filename}
          </button>
        </div>
        <button
          className="btn btn-ghost btn-small"
          onClick={() => downloadBlob(filename, text, 'text/plain')}
        >
          Download
        </button>
        {tab === 'core' && (
          <button
            className="btn btn-ghost btn-small"
            title="Verilog-2005 is valid SystemVerilog"
            onClick={() =>
              downloadBlob(
                'fabric_core.sv',
                `// Verilog-2005 code is also valid SystemVerilog.\n${text}`,
                'text/plain',
              )
            }
          >
            Download .sv
          </button>
        )}
        {tab === 'core' && onCopyToFile && (
          <button
            className="btn btn-ghost btn-small"
            title="Keep working on this design as code"
            onClick={() =>
              onCopyToFile(
                'blocks_design.v',
                text
                  .replace(/\bmodule fabric_core\b/, 'module blocks_design')
                  .replace(
                    /^/,
                    '// Converted from blocks. Edit freely: this file no longer follows the blocks.\n',
                  ),
              )
            }
          >
            Turn into an HDL file
          </button>
        )}
      </div>
      <p className="muted small verilog-hint">
        {tab === 'core'
          ? highlighted.size > 0
            ? 'Highlighted: the hardware for the block you selected.'
            : 'Click a block to see the hardware it became. Each block is a state; each variable is a register.'
          : tab === 'top'
            ? isHdl
              ? `Connects module ${project.top.kind === 'hdl' ? project.top.module : ''} to the ${boardInfo.name}'s pins. Your own code is in the file tabs.`
              : `Connects your design to the ${boardInfo.name}'s pins.`
            : `Which pin each signal uses on the ${boardInfo.name}.`}
      </p>
      <pre className="code" ref={codeRef}>
        {lines.map((line, i) => (
          <div
            key={i}
            data-line={i + 1}
            className={tab === 'core' && highlighted.has(i + 1) ? 'code-line hl' : 'code-line'}
          >
            <span className="ln">{i + 1}</span>
            <span>{line || ' '}</span>
          </div>
        ))}
      </pre>
    </div>
  );
}
