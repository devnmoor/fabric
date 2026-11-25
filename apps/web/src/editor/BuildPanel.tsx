import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { BOARD_IDS, BOARDS, prepareHardware, type BoardId, type FabricProject } from '@fabric/core';
import { api, ApiError, errorMessage } from '../api/client';
import type { BuildResponse } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { base64ToBytes, downloadBlob, slug } from '../lib/format';

function Meter({ used, available, label }: { used: number; available: number; label: string }) {
  const pct = available > 0 ? Math.min(100, (used / available) * 100) : 0;
  return (
    <div className="meter">
      <div className="meter-head">
        <span>{label}</span>
        <span>
          {used.toLocaleString()} / {available.toLocaleString()} ({pct.toFixed(pct < 10 ? 1 : 0)}%)
        </span>
      </div>
      <div className="meter-track">
        <div
          className={`meter-fill ${pct > 90 ? 'danger' : pct > 70 ? 'warn' : ''}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="btn btn-ghost btn-small"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

/** Choose a board, build a real bitstream on the server, and download it. */
export function BuildPanel({
  project,
  title,
  board,
  onBoardChange,
}: {
  project: FabricProject;
  title: string;
  board: BoardId;
  onBoardChange(board: BoardId): void;
}) {
  const { user } = useAuth();
  const [building, setBuilding] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<BuildResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const info = BOARDS[board];
  const preflight = prepareHardware(project, board);
  const blocking = preflight.diagnostics.filter((d) => d.severity === 'error');
  const boardWarnings = preflight.diagnostics.filter((d) => d.code.startsWith('board-'));

  useEffect(() => {
    if (!building) return;
    const started = Date.now();
    const id = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 500);
    return () => clearInterval(id);
  }, [building]);

  useEffect(() => setResult(null), [board]);

  async function build() {
    setBuilding(true);
    setElapsed(0);
    setError(null);
    setResult(null);
    try {
      setResult(await api.post<BuildResponse>('/api/build', { project, board }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 422)
        setError('Fix the problems in your blocks first (see Problems).');
      else setError(errorMessage(e));
    } finally {
      setBuilding(false);
    }
  }

  return (
    <div className="build">
      <div className="board-picker" role="radiogroup" aria-label="Board">
        {BOARD_IDS.map((id) => {
          const b = BOARDS[id];
          return (
            <button
              key={id}
              role="radio"
              aria-checked={board === id}
              className={`board-option ${board === id ? 'selected' : ''}`}
              onClick={() => onBoardChange(id)}
            >
              <strong>
                {b.name} {b.experimental && <span className="badge">beta</span>}
              </strong>
              <span className="muted small">
                {b.leds.length} LEDs · {b.buttons.length} buttons · ~${b.approxPriceUsd}
              </span>
            </button>
          );
        })}
      </div>
      <p className="muted small">
        {info.chip}, {info.clockHz / 1e6} MHz clock, {info.logicCells.toLocaleString()} logic cells.{' '}
        {info.notes} <Link to="/hardware">Board guide</Link>
      </p>

      {boardWarnings.map((d, i) => (
        <div key={i} className="note note-warn">
          {d.message}
        </div>
      ))}

      {!user ? (
        <div className="note">
          <Link to="/login">Log in</Link> to build a bitstream for a real board. The simulator works
          without an account.
        </div>
      ) : (
        <button
          className="btn btn-primary btn-large build-button"
          onClick={build}
          disabled={building || blocking.length > 0}
        >
          {building ? `Building… ${elapsed}s` : `Build for ${info.name}`}
        </button>
      )}
      {building && (
        <p className="muted small">
          Synthesizing with Yosys, placing and routing with nextpnr, then packing the bitstream.
          Usually 5–20 seconds.
        </p>
      )}
      {error && <div className="note note-error">{error}</div>}

      {result && !result.ok && (
        <div className="build-result">
          <div className="note note-error">{result.error}</div>
          <details>
            <summary>Toolchain log</summary>
            <pre className="code small-code">{result.log}</pre>
          </details>
        </div>
      )}

      {result && result.ok && (
        <div className="build-result">
          <div className="note note-success">
            Built in {(result.durationMs / 1000).toFixed(1)} s. Your blocks are now a real circuit.
          </div>
          <Meter
            used={result.logic.used}
            available={result.logic.available}
            label="Chip used (logic cells)"
          />
          <p className={`small ${result.timingMet ? 'muted' : 'text-danger'}`}>
            {result.fmaxMhz
              ? result.timingMet
                ? `Timing: the design can run at up to ${result.fmaxMhz.toFixed(1)} MHz, and the board runs it at ${result.clockMhz} MHz. ✓`
                : `Timing problem: the design only reaches ${result.fmaxMhz.toFixed(1)} MHz but the board runs at ${result.clockMhz} MHz, so it may not work. Split long calculations into several blocks.`
              : null}
          </p>
          <button
            className="btn btn-primary"
            onClick={() =>
              downloadBlob(
                `${slug(title)}${info.bitstreamExtension}`,
                base64ToBytes(result.bitstream),
              )
            }
          >
            Download {info.bitstreamExtension} bitstream
          </button>
          <h4>Put it on your board</h4>
          <ol className="flash-steps">
            <li>Plug the {info.name} into your computer with a USB cable.</li>
            <li>
              Install{' '}
              <a href={result.flashCommands[0]?.url} target="_blank" rel="noreferrer">
                {result.flashCommands[0]?.tool}
              </a>{' '}
              (one time only).
            </li>
            <li>
              In a terminal, in the folder with the file, run:
              {result.flashCommands.map((c) => (
                <div key={c.tool} className="command">
                  <code>{c.command.replace('fabric', slug(title))}</code>
                  <CopyButton text={c.command.replace('fabric', slug(title))} />
                </div>
              ))}
            </li>
          </ol>
          {result.warnings.length > 0 && (
            <details>
              <summary>{result.warnings.length} toolchain warning(s)</summary>
              <ul className="small">
                {result.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
