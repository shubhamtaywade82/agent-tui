import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimateTokens, estimateToolSchemaTokens, resolveMessageTokenBudget, truncateToolOutput } from '../src/utils/context.js';

test('estimateTokens', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('abcd'), 2); // ceil(4/3.5)=2
});

test('estimateToolSchemaTokens', () => {
  assert.equal(estimateToolSchemaTokens(null), 0);
  assert.equal(estimateToolSchemaTokens({ a: 1 }), Math.ceil(JSON.stringify({ a: 1 }).length / 2.2));
});

test('resolveMessageTokenBudget with numCtx', () => {
  const b = resolveMessageTokenBudget({ configuredBudget: 10000, numCtx: 8192, toolDefs: null, reserveTokens: 1000, minBudget: 512 });
  assert.equal(b, Math.max(512, Math.min(10000, 8192 - 0 - 1000)));
});

test('resolveMessageTokenBudget without numCtx', () => {
  const b = resolveMessageTokenBudget({ configuredBudget: 10000, toolDefs: { x: 1 } });
  const toolTokens = estimateToolSchemaTokens({ x: 1 });
  assert.equal(b, Math.max(2048, 10000 - toolTokens));
});

test('truncateToolOutput short passthrough', () => {
  assert.equal(truncateToolOutput('hi'), 'hi');
});

test('truncateToolOutput array slicing', () => {
  const arr = Array.from({ length: 100 }, (_, i) => i);
  const out = truncateToolOutput(JSON.stringify(arr), 200);
  assert.match(out, /Showing latest 15 of 100/);
});

test('truncateToolOutput truncates long string', () => {
  const raw = 'x'.repeat(5000);
  const out = truncateToolOutput(raw, 100);
  assert.match(out, /truncated/);
  assert.ok(out.length <= 200);
});
