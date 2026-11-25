export type Severity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  severity: Severity;
  /** Stable machine-readable code, e.g. `wait-not-constant`. */
  code: string;
  /** Plain-language explanation written for students. */
  message: string;
  /** Block the problem is about, if any (used to select/highlight it in the editor). */
  blockId?: string;
  /** HDL file and line the problem is about, if any. */
  file?: string;
  line?: number;
}

export class DiagnosticBag {
  readonly items: Diagnostic[] = [];

  error(code: string, message: string, blockId?: string): void {
    this.items.push({ severity: 'error', code, message, blockId });
  }

  warning(code: string, message: string, blockId?: string): void {
    this.items.push({ severity: 'warning', code, message, blockId });
  }

  info(code: string, message: string, blockId?: string): void {
    this.items.push({ severity: 'info', code, message, blockId });
  }

  get hasErrors(): boolean {
    return this.items.some((d) => d.severity === 'error');
  }
}
