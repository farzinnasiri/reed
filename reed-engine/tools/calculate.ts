// A small arithmetic evaluator so Reed never does maths in its head. No variables, no code:
// numbers, + - * / ^ %, parentheses, and a few functions over lists of numbers.

type Token = { kind: 'num'; value: number } | { kind: 'op'; value: string } | { kind: 'name'; value: string };

const FUNCTIONS: Record<string, (args: number[]) => number> = {
  sum: args => args.reduce((total, value) => total + value, 0),
  avg: args => args.length ? args.reduce((total, value) => total + value, 0) / args.length : NaN,
  mean: args => FUNCTIONS.avg(args),
  min: args => Math.min(...args),
  max: args => Math.max(...args),
  median: args => {
    const sorted = [...args].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  },
  stdev: args => {
    const mean = FUNCTIONS.avg(args);
    return Math.sqrt(args.reduce((total, value) => total + (value - mean) ** 2, 0) / args.length);
  },
  round: args => {
    const factor = 10 ** (args[1] ?? 0);
    return Math.round(args[0] * factor) / factor;
  },
  abs: args => Math.abs(args[0]),
  sqrt: args => Math.sqrt(args[0]),
  pct: args => (args[0] / args[1]) * 100,
  /** Epley estimate of a one-rep max from load and reps. */
  e1rm: args => args[0] * (1 + args[1] / 30),
};

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < input.length) {
    const char = input[index];
    if (/\s/.test(char)) { index += 1; continue; }
    const number = /^\d+(?:\.\d+)?(?:e[+-]?\d+)?/i.exec(input.slice(index));
    if (number) { tokens.push({ kind: 'num', value: Number(number[0]) }); index += number[0].length; continue; }
    const name = /^[a-z][a-z0-9]*/i.exec(input.slice(index));
    if (name) { tokens.push({ kind: 'name', value: name[0].toLowerCase() }); index += name[0].length; continue; }
    if ('+-*/^%(),'.includes(char)) { tokens.push({ kind: 'op', value: char }); index += 1; continue; }
    throw new Error(`Unexpected "${char}".`);
  }
  return tokens;
}

export function calculate(expression: string): number {
  if (expression.length > 2_000) throw new Error('Expression is too long.');
  const tokens = tokenize(expression);
  let position = 0;
  const peek = () => tokens[position];
  const take = (value?: string) => {
    const token = tokens[position];
    if (!token || (value && token.value !== value)) throw new Error(`Expected "${value ?? 'a value'}".`);
    position += 1;
    return token;
  };

  const expressionLevel = (): number => {
    let value = term();
    while (peek()?.kind === 'op' && (peek().value === '+' || peek().value === '-')) {
      value = take().value === '+' ? value + term() : value - term();
    }
    return value;
  };
  const term = (): number => {
    let value = power();
    while (peek()?.kind === 'op' && ['*', '/', '%'].includes(String(peek().value))) {
      const op = take().value;
      const right = power();
      value = op === '*' ? value * right : op === '/' ? value / right : value % right;
    }
    return value;
  };
  const power = (): number => {
    const base = unary();
    if (peek()?.kind === 'op' && peek().value === '^') { take(); return base ** power(); }
    return base;
  };
  const unary = (): number => {
    if (peek()?.kind === 'op' && peek().value === '-') { take(); return -unary(); }
    if (peek()?.kind === 'op' && peek().value === '+') { take(); return unary(); }
    return primary();
  };
  const primary = (): number => {
    const token = take();
    if (token.kind === 'num') return token.value;
    if (token.kind === 'op' && token.value === '(') { const value = expressionLevel(); take(')'); return value; }
    if (token.kind === 'name') {
      if (token.value === 'pi') return Math.PI;
      const fn = FUNCTIONS[token.value];
      if (!fn) throw new Error(`Unknown function "${token.value}". Available: ${Object.keys(FUNCTIONS).join(', ')}.`);
      take('(');
      const args: number[] = [];
      if (!(peek()?.kind === 'op' && peek().value === ')')) {
        args.push(expressionLevel());
        while (peek()?.kind === 'op' && peek().value === ',') { take(); args.push(expressionLevel()); }
      }
      take(')');
      return fn(args);
    }
    throw new Error(`Unexpected "${token.value}".`);
  };

  const result = expressionLevel();
  if (position !== tokens.length) throw new Error('Unexpected input after the expression.');
  if (!Number.isFinite(result)) throw new Error('The result is not a finite number.');
  return result;
}
