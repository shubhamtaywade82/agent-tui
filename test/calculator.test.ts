import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculator } from '../src/tools.js';
import { evaluateMathExpression } from '../src/utils/math.js';

const run = (args: Record<string, unknown>) =>
  Promise.resolve(calculator.execute(args as never, {} as never)).then(String);

test('calculator evaluates basic arithmetic', async () => {
  assert.equal(await run({ expression: '25 * 38' }), '950');
  assert.equal(await run({ expression: '(2 + 3) * 4' }), '20');
  assert.equal(await run({ expression: 'sqrt(144) + 10' }), '22');
  assert.equal(await run({ expression: 'sin(pi/2)' }), '1');
});

test('calculator rejects code injection', async () => {
  await assert.rejects(() => run({ expression: 'process.exit(1)' }), /invalid|error/i);
  assert.throws(() => evaluateMathExpression('require("fs")'), /invalid/i);
  assert.throws(() => evaluateMathExpression('1; console.log(1)'), /invalid/i);
});
