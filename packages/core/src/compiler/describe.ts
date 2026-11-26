import type { BoolExpr, Hat, NumExpr, Stmt, Variable } from './ast.js';

/** Removes characters that could break a single-line comment. */
export function safeText(text: string): string {
  return text
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/\*\//g, '* /')
    .slice(0, 80);
}

export function describeNum(e: NumExpr, vars: Variable[]): string {
  switch (e.k) {
    case 'num':
      return String(e.value);
    case 'var':
      return safeText(vars[e.varIndex]?.name ?? '?');
    case 'arith': {
      const op = {
        '+': '+',
        '-': '-',
        '*': '*',
        '/': '/',
        '%': 'mod',
        '&': 'AND',
        '|': 'OR',
        '^': 'XOR',
        '<<': '<<',
        '>>': '>>',
      }[e.op];
      return `(${describeNum(e.a, vars)} ${op} ${describeNum(e.b, vars)})`;
    }
    case 'random':
      return `(pick random ${describeNum(e.from, vars)} to ${describeNum(e.to, vars)})`;
    case 'timer':
      return 'timer';
    case 'item':
      return `(item ${describeNum(e.index, vars)} of list ${e.listIndex + 1})`;
    case 'temp':
      return `t${e.index}`;
    case 'randConst':
      return `(pick random ${e.lo} to ${e.lo + e.span - 1})`;
  }
}

export function describeBool(e: BoolExpr, vars: Variable[]): string {
  switch (e.k) {
    case 'bool':
      return e.value ? 'true' : 'false';
    case 'cmp':
      return `<${describeNum(e.a, vars)} ${e.op} ${describeNum(e.b, vars)}>`;
    case 'and':
    case 'or':
      return `<${describeBool(e.a, vars)} ${e.k} ${describeBool(e.b, vars)}>`;
    case 'not':
      return `<not ${describeBool(e.a, vars)}>`;
    case 'button':
      return `<button ${e.index} pressed?>`;
    case 'switch':
      return `<switch ${e.index} on?>`;
    case 'ledIs':
      return `<LED ${e.index} on?>`;
  }
}

export function describeStmt(s: Stmt, vars: Variable[]): string {
  const v = (i: number) => safeText(vars[i]?.name ?? '?');
  switch (s.k) {
    case 'setVar':
      return `set ${v(s.varIndex)} to ${describeNum(s.value, vars)}`;
    case 'changeVar':
      return `change ${v(s.varIndex)} by ${describeNum(s.by, vars)}`;
    case 'setItem':
      return `replace item ${describeNum(s.index, vars)} of list ${s.listIndex + 1} with ${describeNum(s.value, vars)}`;
    case 'led':
      return s.mode === 'toggle' ? `toggle LED ${s.index}` : `turn LED ${s.index} ${s.mode}`;
    case 'ledSet':
      return `set LED ${s.index} to ${describeBool(s.value, vars)}`;
    case 'ledsShow':
      return `show ${describeNum(s.value, vars)} on LEDs`;
    case 'ledsOff':
      return 'turn all LEDs off';
    case 'display':
      return `show ${describeNum(s.value, vars)} on display`;
    case 'displayClear':
      return 'clear display';
    case 'resetTimer':
      return 'reset timer';
    case 'broadcast':
      return `broadcast ${safeText(s.message)}`;
    case 'wait':
      return `wait ${s.seconds} seconds`;
    case 'waitUntil':
      return `wait until ${describeBool(s.cond, vars)}`;
    case 'forever':
      return 'forever';
    case 'repeat':
      return `repeat ${describeNum(s.times, vars)}`;
    case 'repeatUntil':
      return `repeat until ${describeBool(s.cond, vars)}`;
    case 'if':
      return `if ${describeBool(s.cond, vars)} then`;
    case 'stop':
      return 'stop this script';
  }
}

export function describeHat(h: Hat): string {
  switch (h.kind) {
    case 'flag':
      return 'when green flag clicked';
    case 'button':
      return `when button ${h.index} pressed`;
    case 'receive':
      return `when I receive ${safeText(h.message)}`;
  }
}
