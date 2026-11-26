import { useEffect } from 'react';
import { SIM_CLOCK_HZ, variableRange, type SimSnapshot } from '@fabric/core';
import type { Simulation, Speed } from './useSimulation';

const SEGMENTS: Record<string, string> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abged',
  '3': 'abgcd',
  '4': 'fgbc',
  '5': 'afgcd',
  '6': 'afgedc',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
  ' ': '',
};

const SEGMENT_PATHS: Record<string, string> = {
  a: 'M8 4 L32 4 L28 9 L12 9 Z',
  b: 'M33 6 L33 30 L29 27 L29 10 Z',
  c: 'M33 34 L33 58 L29 54 L29 37 Z',
  d: 'M8 60 L32 60 L28 55 L12 55 Z',
  e: 'M7 34 L7 58 L11 54 L11 37 Z',
  f: 'M7 6 L7 30 L11 27 L11 10 Z',
  g: 'M9 32 L13 29 L27 29 L31 32 L27 35 L13 35 Z',
};

function Digit({ char, on }: { char: string; on: boolean }) {
  const lit = on ? (SEGMENTS[char] ?? '') : '';
  return (
    <svg viewBox="0 0 40 64" className="seg-digit" aria-hidden="true">
      {Object.entries(SEGMENT_PATHS).map(([seg, d]) => (
        <path key={seg} d={d} className={lit.includes(seg) ? 'seg on' : 'seg'} />
      ))}
    </svg>
  );
}

function SevenSegment({ display }: { display: SimSnapshot['display'] }) {
  const text = String(display.value % 10000).padStart(4, ' ');
  return (
    <div
      className="seven-seg"
      aria-label={display.on ? `Display shows ${display.value % 10000}` : 'Display is off'}
    >
      {[...text].map((c, i) => (
        <Digit key={i} char={c} on={display.on} />
      ))}
    </div>
  );
}

function isTyping(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable
  );
}

/** The virtual Fabric board: LEDs, display, buttons, switches, and the run controls. */
export function Stage({ sim, compact = false }: { sim: Simulation; compact?: boolean }) {
  const { snapshot, running, setButton, setSwitch } = sim;
  const canRun = sim.canRun;

  // Keys 1–4 press buttons 0–3 (while held).
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTyping() || e.repeat) return;
      const i = ['1', '2', '3', '4'].indexOf(e.key);
      if (i >= 0) setButton(i, true);
    };
    const up = (e: KeyboardEvent) => {
      const i = ['1', '2', '3', '4'].indexOf(e.key);
      if (i >= 0) setButton(i, false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [setButton]);

  const seconds = snapshot.tick / SIM_CLOCK_HZ;

  return (
    <section className={`stage ${compact ? 'stage-compact' : ''}`} aria-label="Virtual board">
      <div className="stage-controls">
        <button
          className="flag-button"
          onClick={sim.start}
          disabled={!canRun}
          title={
            canRun ? 'Start (reset the chip and run)' : 'Fix the problems in your blocks first'
          }
          aria-label="Start"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 21V3h1v1.2C8.3 3 10.4 3.5 12.4 4.6c2 1 3.9 1.3 6.6.2v9.5c-2.7 1.1-4.6.8-6.6-.2C10.4 13 8.3 12.6 6 13.7V21z" />
          </svg>
        </button>
        <button
          className="stop-button"
          onClick={sim.stop}
          disabled={!running}
          title="Stop"
          aria-label="Stop"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z" />
          </svg>
        </button>
        <button
          className="btn btn-ghost btn-small"
          onClick={sim.step}
          disabled={!canRun}
          title="Run one clock tick"
        >
          Step
        </button>
        <select
          className="select select-small"
          value={sim.speed}
          onChange={(e) => sim.setSpeed(Number(e.target.value) as Speed)}
          aria-label="Simulation speed"
        >
          <option value={10}>Fast (10×)</option>
          <option value={1}>Real time</option>
          <option value={0.25}>Slow (¼×)</option>
          <option value={0.05}>Very slow (1/20×)</option>
        </select>
        <span
          className="stage-clock"
          title="The simulator runs 1,000 clock ticks per second. Real chips run millions."
        >
          {running ? <span className="running-dot" aria-hidden="true" /> : null}
          tick {snapshot.tick.toLocaleString()} · {seconds.toFixed(2)} s
        </span>
      </div>

      <div className="board">
        <div
          className="board-row leds-row"
          title="LED 0 is the 1s place when you show a number on the LEDs."
        >
          {[7, 6, 5, 4, 3, 2, 1, 0].map((i) => (
            <div key={i} className="led-cell">
              <span
                className={`led ${snapshot.leds[i] ? 'on' : ''}`}
                style={{ ['--led-hue' as string]: `${(i * 47) % 360}` }}
              />
              <span className="io-label">{i}</span>
            </div>
          ))}
        </div>

        <SevenSegment display={snapshot.display} />

        <div className="board-row inputs-row">
          <div className="io-group">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="io-cell">
                <button
                  className={`push-button ${sim.buttons[i] ? 'pressed' : ''}`}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setButton(i, true);
                  }}
                  onPointerUp={() => setButton(i, false)}
                  onPointerCancel={() => setButton(i, false)}
                  onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && setButton(i, true)}
                  onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && setButton(i, false)}
                  aria-label={`Button ${i} (hold, or press the ${i + 1} key)`}
                  aria-pressed={sim.buttons[i]}
                />
                <span className="io-label">
                  btn {i} <kbd>{i + 1}</kbd>
                </span>
              </div>
            ))}
          </div>
          <div className="io-group">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="io-cell">
                <button
                  className={`slide-switch ${sim.switches[i] ? 'on' : ''}`}
                  role="switch"
                  aria-checked={sim.switches[i]}
                  aria-label={`Switch ${i}`}
                  onClick={() => setSwitch(i, !sim.switches[i])}
                >
                  <span className="knob" />
                </button>
                <span className="io-label">sw {i}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {!compact && snapshot.variables.length > 0 && (
        <div className="monitors">
          {snapshot.variables.map((v) => (
            <div
              key={v.name}
              className="monitor"
              title={`${v.bits}-bit register (${variableRange(v.bits)})`}
            >
              <span className="monitor-name">{v.name}</span>
              <span className="monitor-value">{v.value.toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
