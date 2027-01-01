import { z } from 'zod';
import { defineTool } from '@nemesis-oss/ollama-sdk';

const MAX_CALC_LENGTH = 512;
const MAX_CALC_DEPTH = 32;
const CALC_NUMBER_RE = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i;

const FUNCTIONS: Record<string, (x: number) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  log: Math.log10,
  ln: Math.log,
};

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

function tokenizeMath(expression: string): string[] {
  if (expression.length > MAX_CALC_LENGTH) throw new Error('Mathematical expression too long');
  const tokens: string[] = [];
  let i = 0;
  while (i < expression.length) {
    const rest = expression.slice(i);
    const ws = /^\s+/.exec(rest);
    if (ws) { i += ws[0].length; continue; }
    if (rest.startsWith('**')) { tokens.push('**'); i += 2; continue; }
    if (rest[0] === '^') { tokens.push('**'); i += 1; continue; }
    const num = CALC_NUMBER_RE.exec(rest);
    if (num) { tokens.push(num[0]); i += num[0].length; continue; }
    const ch = rest[0]!;
    if ('+-*/%()'.includes(ch)) { tokens.push(ch); i += 1; continue; }
    const ident = /^[a-zA-Z_]+/.exec(rest);
    if (ident) {
      const name = ident[0].toLowerCase();
      if (!(name in FUNCTIONS) && !(name in CONSTANTS)) {
        throw new Error('Invalid mathematical expression');
      }
      tokens.push(name);
      i += ident[0].length;
      continue;
    }
    throw new Error('Invalid mathematical expression');
  }
  return tokens;
}

export function evaluateMathExpression(expression: string): number {
  const tokens = tokenizeMath(expression);
  if (tokens.length === 0) throw new Error('Invalid mathematical expression');
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  const parsePrimary = (depth: number): number => {
    if (depth > MAX_CALC_DEPTH) throw new Error('Mathematical expression too deep');
    const tok = next();
    if (tok === '(') {
      const value = parseAddSub(depth + 1);
      if (next() !== ')') throw new Error('Invalid mathematical expression');
      return value;
    }
    if (tok === undefined) throw new Error('Invalid mathematical expression');
    if (tok in CONSTANTS) return CONSTANTS[tok]!;
    if (tok in FUNCTIONS) {
      // function must be followed by '('
      if (next() !== '(') throw new Error('Invalid mathematical expression');
      const arg = parseAddSub(depth + 1);
      if (next() !== ')') throw new Error('Invalid mathematical expression');
      return FUNCTIONS[tok]!(arg);
    }
    if (!CALC_NUMBER_RE.test(tok)) throw new Error('Invalid mathematical expression');
    return Number(tok);
  };

  const parsePower = (depth: number): number => {
    if (depth > MAX_CALC_DEPTH) throw new Error('Mathematical expression too deep');
    const base = parsePrimary(depth);
    if (peek() === '**') { next(); return base ** parseUnary(depth + 1); }
    return base;
  };

  const parseUnary = (depth: number): number => {
    if (depth > MAX_CALC_DEPTH) throw new Error('Mathematical expression too deep');
    if (peek() === '+') { next(); return parseUnary(depth + 1); }
    if (peek() === '-') { next(); return -parseUnary(depth + 1); }
    return parsePower(depth);
  };

  const parseMulDiv = (depth: number): number => {
    let left = parseUnary(depth);
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = next();
      const right = parseUnary(depth);
      left = op === '*' ? left * right : op === '/' ? left / right : left % right;
    }
    return left;
  };

  const parseAddSub = (depth: number): number => {
    let left = parseMulDiv(depth);
    while (peek() === '+' || peek() === '-') {
      const op = next();
      left = op === '+' ? left + parseMulDiv(depth) : left - parseMulDiv(depth);
    }
    return left;
  };

  const result = parseAddSub(0);
  if (pos !== tokens.length) throw new Error('Invalid mathematical expression');
  return result;
}

export const calculator = defineTool({
  name: 'calculator',
  description: 'Calculate a mathematical expression such as 25 * 38, sqrt(16), sin(pi/2).',
  schema: z.object({ expression: z.string().describe('Mathematical expression') }),
  execute: async ({ expression }: { expression: string }) => String(evaluateMathExpression(expression)),
});
