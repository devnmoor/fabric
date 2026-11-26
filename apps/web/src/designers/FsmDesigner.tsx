import { useMemo, useState } from 'react';
import {
  checkFsmDesign,
  generateFsmModule,
  type Diagnostic,
  type FsmDesign,
  type FsmGraph,
  type PortSpec,
} from '@fabric/core';
import { FsmDiagram } from '../diagrams/FsmDiagram';

let counter = 0;
const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;

/**
 * Draw a state machine: double-click to add a state, Shift-drag (or Connect mode) from one state
 * to another to add a transition, click to edit. Fabric generates `<name>.sv` from the drawing.
 */
export function FsmDesigner({
  design,
  onChange,
  readOnly,
  active,
  diagnostics,
  nameTaken,
}: {
  design: FsmDesign;
  onChange(design: FsmDesign): void;
  readOnly: boolean;
  /** State id the simulation is in (when this design is running). */
  active: string | null;
  /** HDL problems in the generated file. */
  diagnostics: Diagnostic[];
  /** Whether another file or design already uses this module name. */
  nameTaken: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [connect, setConnect] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const code = useMemo(() => generateFsmModule(design), [design]);
  const problems = useMemo(() => {
    const list = checkFsmDesign(design);
    if (nameTaken)
      list.push({
        severity: 'error',
        message: `Another file already defines ${design.name}. Rename this design.`,
      });
    return list;
  }, [design, nameTaken]);

  const graph: FsmGraph = useMemo(
    () => ({
      id: `designer-${design.id}`,
      title: design.name,
      states: design.states.map((s) => ({ id: s.id, label: s.name })),
      transitions: design.transitions.map((t) => ({
        id: t.id,
        from: t.from,
        to: t.to,
        label: t.condition.trim() || 'always',
      })),
      initial: design.resetState ?? design.states[0]?.id ?? null,
      notes: [],
    }),
    [design],
  );
  const positions = useMemo(
    () => Object.fromEntries(design.states.map((s) => [s.id, { x: s.x, y: s.y }])),
    [design.states],
  );

  const set = (patch: Partial<FsmDesign>) => !readOnly && onChange({ ...design, ...patch });
  const state = design.states.find((s) => s.id === selected);
  const transition = design.transitions.find((t) => t.id === selected);

  const addState = (at: { x: number; y: number }) => {
    let n = design.states.length + 1;
    while (design.states.some((s) => s.name === `S${n}`)) n++;
    const id = newId('s');
    set({ states: [...design.states, { id, name: `S${n}`, x: at.x, y: at.y, outputs: {} }] });
    setSelected(id);
  };

  const removeSelected = () => {
    if (state)
      set({
        states: design.states.filter((s) => s.id !== state.id),
        transitions: design.transitions.filter((t) => t.from !== state.id && t.to !== state.id),
        resetState: design.resetState === state.id ? null : design.resetState,
      });
    if (transition) set({ transitions: design.transitions.filter((t) => t.id !== transition.id) });
    setSelected(null);
  };

  const editPorts = (key: 'inputs' | 'outputs', ports: PortSpec[]) => set({ [key]: ports });

  return (
    <div className="designer">
      <div className="designer-toolbar">
        <label>
          Module{' '}
          <input
            className="input input-small"
            value={design.name}
            readOnly={readOnly}
            onChange={(e) => set({ name: e.target.value.replace(/[^A-Za-z0-9_]/g, '') })}
          />
        </label>
        <button
          className="btn btn-small btn-ghost"
          disabled={readOnly}
          onClick={() => addState({ x: 120 + design.states.length * 40, y: 260 })}
        >
          + State
        </button>
        <button
          className={`btn btn-small ${connect ? 'btn-primary' : 'btn-ghost'}`}
          disabled={readOnly}
          onClick={() => setConnect((c) => !c)}
          title="Then drag from one state to another (or hold Shift while dragging)"
        >
          {connect ? 'Connecting… (drag between states)' : '+ Transition'}
        </button>
        <button
          className="btn btn-small btn-ghost"
          disabled={readOnly || !selected}
          onClick={removeSelected}
        >
          Delete selected
        </button>
        <label>
          Start state{' '}
          <select
            className="select select-small"
            value={design.resetState ?? ''}
            disabled={readOnly}
            onChange={(e) => set({ resetState: e.target.value || null })}
          >
            <option value="">(first)</option>
            {design.states.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label title="Go back to the start state while this is true (e.g. btn[3])">
          Reset when{' '}
          <input
            className="input input-small"
            value={design.reset ?? ''}
            placeholder="e.g. btn[3]"
            readOnly={readOnly}
            onChange={(e) => set({ reset: e.target.value })}
          />
        </label>
        <button className="btn btn-small btn-ghost" onClick={() => setShowCode((s) => !s)}>
          {showCode ? 'Hide code' : `Show ${design.name}.sv`}
        </button>
      </div>
      <div className="designer-body">
        <div className="designer-canvas">
          <FsmDiagram
            graph={graph}
            active={active}
            positions={positions}
            selected={selected}
            connectMode={connect}
            height={520}
            onPositionsChange={(p) =>
              set({
                states: design.states.map((s) =>
                  p[s.id] ? { ...s, x: p[s.id]!.x, y: p[s.id]!.y } : s,
                ),
              })
            }
            onStateClick={(s) => setSelected(s.id)}
            onTransitionClick={(id) => setSelected(id)}
            onBackgroundDoubleClick={(at) => !readOnly && addState(at)}
            onConnect={(from, to) => {
              if (readOnly) return;
              const id = newId('t');
              set({ transitions: [...design.transitions, { id, from, to, condition: '' }] });
              setSelected(id);
              setConnect(false);
            }}
          />
          <p className="muted small">
            Double-click to add a state · Shift-drag from a state to another to add a transition ·
            drag to move · scroll to zoom. The highlighted state is where the running design is.
          </p>
          {showCode && <pre className="code-preview">{code}</pre>}
        </div>
        <aside className="designer-props">
          {state ? (
            <>
              <h3>State</h3>
              <label className="field">
                <span>Name</span>
                <input
                  className="input"
                  value={state.name}
                  readOnly={readOnly}
                  onChange={(e) =>
                    set({
                      states: design.states.map((s) =>
                        s.id === state.id
                          ? { ...s, name: e.target.value.replace(/[^A-Za-z0-9_]/g, '') }
                          : s,
                      ),
                    })
                  }
                />
              </label>
              {design.outputs.map((o) => (
                <label key={o.name} className="field">
                  <span>
                    {o.name} [{o.width}] in this state
                  </span>
                  <input
                    className="input mono-input"
                    value={state.outputs[o.name] ?? ''}
                    placeholder="0"
                    readOnly={readOnly}
                    onChange={(e) =>
                      set({
                        states: design.states.map((s) =>
                          s.id === state.id
                            ? { ...s, outputs: { ...s.outputs, [o.name]: e.target.value } }
                            : s,
                        ),
                      })
                    }
                  />
                </label>
              ))}
              <button
                className="btn btn-ghost btn-small"
                disabled={readOnly}
                onClick={() => set({ resetState: state.id })}
              >
                Make this the start state
              </button>
            </>
          ) : transition ? (
            <>
              <h3>Transition</h3>
              <p className="muted small">
                {design.states.find((s) => s.id === transition.from)?.name} →{' '}
                {design.states.find((s) => s.id === transition.to)?.name}
              </p>
              <label className="field">
                <span>Condition (empty = always)</span>
                <input
                  className="input mono-input"
                  value={transition.condition}
                  placeholder="btn[0] && !sw[1]"
                  readOnly={readOnly}
                  onChange={(e) =>
                    set({
                      transitions: design.transitions.map((t) =>
                        t.id === transition.id ? { ...t, condition: e.target.value } : t,
                      ),
                    })
                  }
                />
              </label>
              <p className="muted small">
                When several transitions match, the one higher in this list wins:
              </p>
              <ol className="priority-list">
                {design.transitions
                  .filter((t) => t.from === transition.from)
                  .map((t, i, list) => (
                    <li key={t.id} className={t.id === transition.id ? 'current' : ''}>
                      <code>{t.condition || 'always'}</code> →{' '}
                      {design.states.find((s) => s.id === t.to)?.name}
                      {i > 0 && !readOnly && (
                        <button
                          className="btn btn-link btn-small"
                          onClick={() => {
                            const all = [...design.transitions];
                            const a = all.indexOf(t);
                            const b = all.indexOf(list[i - 1]!);
                            [all[a], all[b]] = [all[b]!, all[a]!];
                            set({ transitions: all });
                          }}
                        >
                          ↑
                        </button>
                      )}
                    </li>
                  ))}
              </ol>
            </>
          ) : (
            <>
              <h3>Ports</h3>
              <PortEditor
                title="Inputs"
                ports={design.inputs}
                readOnly={readOnly}
                onChange={(p) => editPorts('inputs', p)}
              />
              <PortEditor
                title="Outputs"
                ports={design.outputs}
                readOnly={readOnly}
                onChange={(p) => editPorts('outputs', p)}
              />
              <p className="muted small">
                Name ports btn, sw, led or display_value and pick this module under “Runs on the
                board” to run it on the board. clk is added for you.
              </p>
            </>
          )}
          {(problems.length > 0 || diagnostics.length > 0) && (
            <ul className="problems designer-problems">
              {problems.map((p, i) => (
                <li key={`p${i}`} className={`problem problem-${p.severity}`}>
                  {p.message}
                </li>
              ))}
              {diagnostics.map((d, i) => (
                <li key={`d${i}`} className={`problem problem-${d.severity}`}>
                  {d.line ? `line ${d.line}: ` : ''}
                  {d.message}
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}

export function PortEditor({
  title,
  ports,
  readOnly,
  onChange,
}: {
  title: string;
  ports: PortSpec[];
  readOnly: boolean;
  onChange(ports: PortSpec[]): void;
}) {
  return (
    <div className="port-editor">
      <h4>{title}</h4>
      {ports.map((p, i) => (
        <div key={i} className="port-row">
          <input
            className="input input-small"
            value={p.name}
            readOnly={readOnly}
            onChange={(e) =>
              onChange(
                ports.map((x, j) =>
                  j === i ? { ...x, name: e.target.value.replace(/[^A-Za-z0-9_]/g, '') } : x,
                ),
              )
            }
            aria-label="Port name"
          />
          <input
            className="input input-small port-width"
            type="number"
            min={1}
            max={64}
            value={p.width}
            readOnly={readOnly}
            onChange={(e) =>
              onChange(
                ports.map((x, j) =>
                  j === i
                    ? { ...x, width: Math.max(1, Math.min(64, Number(e.target.value) || 1)) }
                    : x,
                ),
              )
            }
            aria-label="Width in bits"
          />
          {!readOnly && (
            <button
              className="btn btn-link btn-small"
              onClick={() => onChange(ports.filter((_, j) => j !== i))}
            >
              ×
            </button>
          )}
        </div>
      ))}
      {!readOnly && (
        <button
          className="btn btn-link btn-small"
          onClick={() => onChange([...ports, { name: `p${ports.length + 1}`, width: 1 }])}
        >
          + add
        </button>
      )}
    </div>
  );
}
