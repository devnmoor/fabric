import { useState } from 'react';
import {
  DEFAULT_LIST_LENGTH,
  DEFAULT_VARIABLE_BITS,
  MAX_LIST_LENGTH,
  VARIABLE_BITS,
  variableRange,
  type VariableBits,
} from '@fabric/core';
import { Modal } from '../components/dialogs';

export function VariableDialog({
  existing,
  onCreate,
  onClose,
  list = false,
}: {
  existing: string[];
  onCreate(name: string, bits: VariableBits, length: number): void;
  onClose(): void;
  /** Make a list (a memory) instead of a variable. */
  list?: boolean;
}) {
  const [name, setName] = useState('');
  const [bits, setBits] = useState<VariableBits>(list ? 8 : DEFAULT_VARIABLE_BITS);
  const [length, setLength] = useState(DEFAULT_LIST_LENGTH);
  const trimmed = name.trim();
  const taken = existing.some((n) => n.toLowerCase() === trimmed.toLowerCase());
  return (
    <Modal title={list ? 'New list' : 'New variable'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!trimmed || taken) return;
          onCreate(trimmed, bits, Math.max(1, Math.min(MAX_LIST_LENGTH, length)));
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
        {list && (
          <label className="field">
            <span>Number of items (in hardware this is a memory with this many words)</span>
            <input
              className="input"
              type="number"
              min={1}
              max={MAX_LIST_LENGTH}
              value={length}
              onChange={(e) => setLength(Number(e.target.value) || 1)}
            />
          </label>
        )}
        <fieldset className="field">
          <legend>
            {list
              ? 'Size of each item'
              : 'Size (in hardware this is a register with this many bits)'}
          </legend>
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
          {list
            ? 'Items are numbered from 1, like in Scratch. Reading an item that doesn’t exist gives 0; writing one does nothing.'
            : 'Going past the biggest number wraps around to 0, just like real hardware.'}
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
