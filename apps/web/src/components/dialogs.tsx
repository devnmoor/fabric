import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Promise-based alert/confirm/prompt dialogs, used by Fabric and by Blockly
 * (renaming and deleting variables), instead of the browser's built-in popups.
 */
type Request =
  | { kind: 'alert'; message: string; resolve: () => void }
  | {
      kind: 'confirm';
      message: string;
      confirmLabel?: string;
      cancelLabel?: string;
      danger?: boolean;
      resolve: (ok: boolean) => void;
    }
  | {
      kind: 'prompt';
      message: string;
      defaultValue: string;
      resolve: (value: string | null) => void;
    };

let push: ((r: Request) => void) | null = null;
const pending: Request[] = [];

function enqueue(r: Request) {
  if (push) push(r);
  else pending.push(r);
}

export const dialogs = {
  alert: (message: string) =>
    new Promise<void>((resolve) => enqueue({ kind: 'alert', message, resolve })),
  confirm: (
    message: string,
    options: { confirmLabel?: string; cancelLabel?: string; danger?: boolean } = {},
  ) =>
    new Promise<boolean>((resolve) => enqueue({ kind: 'confirm', message, ...options, resolve })),
  prompt: (message: string, defaultValue = '') =>
    new Promise<string | null>((resolve) =>
      enqueue({ kind: 'prompt', message, defaultValue, resolve }),
    ),
};

export function Modal({
  title,
  children,
  onClose,
}: {
  title?: string;
  children: ReactNode;
  onClose?: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        {title && <h2 className="modal-title">{title}</h2>}
        {children}
      </div>
    </div>
  );
}

export function DialogHost() {
  const [queue, setQueue] = useState<Request[]>([]);
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    push = (r) => setQueue((q) => [...q, r]);
    if (pending.length) setQueue((q) => [...q, ...pending.splice(0)]);
    return () => {
      push = null;
    };
  }, []);

  const current = queue[0];
  useEffect(() => {
    if (current?.kind === 'prompt') {
      setValue(current.defaultValue);
      setTimeout(() => inputRef.current?.select(), 0);
    }
  }, [current]);

  if (!current) return null;
  const done = () => setQueue((q) => q.slice(1));
  const cancel = () => {
    if (current.kind === 'alert') current.resolve();
    else if (current.kind === 'confirm') current.resolve(false);
    else current.resolve(null);
    done();
  };
  const ok = () => {
    if (current.kind === 'alert') current.resolve();
    else if (current.kind === 'confirm') current.resolve(true);
    else current.resolve(value);
    done();
  };

  return (
    <Modal onClose={cancel}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ok();
        }}
      >
        <p className="modal-message">{current.message}</p>
        {current.kind === 'prompt' && (
          <input
            ref={inputRef}
            className="input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
          />
        )}
        <div className="modal-actions">
          {current.kind !== 'alert' && (
            <button type="button" className="btn btn-ghost" onClick={cancel}>
              {(current.kind === 'confirm' && current.cancelLabel) || 'Cancel'}
            </button>
          )}
          <button
            type="submit"
            className={`btn ${current.kind === 'confirm' && current.danger ? 'btn-danger' : 'btn-primary'}`}
            autoFocus={current.kind !== 'prompt'}
          >
            {current.kind === 'confirm' ? (current.confirmLabel ?? 'OK') : 'OK'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
