import { useState } from 'react';
import {
  DEFAULT_VARIABLE_BITS,
  VARIABLE_BITS,
  variableRange,
  type VariableBits,
} from '@fabric/core';
import { Modal } from '../components/dialogs';

export function VariableDialog({
  existing,
  onCreate,
  onClose,
}: {
  existing: string[];
  onCreate(name: string, bits: VariableBits): void;
  onClose(): void;
}) {
  const [name, setName] = useState('');
  const [bits, setBits] = useState<VariableBits>(DEFAULT_VARIABLE_BITS);
  const trimmed = name.trim();
  const taken = existing.some((n) => n.toLowerCase() === trimmed.toLowerCase());
  return (
    <Modal title="New variable" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!trimmed || taken) return;
          onCreate(trimmed, bits);
        }}
      >
        <label className="field">
          <span>Name</span>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            autoFocus
          />
        </label>
        {taken && <p className="field-error">There is already a variable with that name.</p>}
        <fieldset className="field">
          <legend>Size (in hardware this is a register with this many bits)</legend>
          <div className="bit-options">
            {VARIABLE_BITS.map((b) => (
              <label key={b} className={`bit-option ${bits === b ? 'selected' : ''}`}>
                <input
                  type="radio"
                  name="bits"
                  value={b}
                  checked={bits === b}
                  onChange={() => setBits(b)}
                />
                <strong>
                  {b} bit{b === 1 ? '' : 's'}
                </strong>
                <span className="muted small">{variableRange(b)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <p className="muted small">
          Going past the biggest number wraps around to 0, just like real hardware.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!trimmed || taken}>
            Create
          </button>
        </div>
      </form>
    </Modal>
  );
}
