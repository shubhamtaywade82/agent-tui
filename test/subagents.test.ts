import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executeSubagents, MAX_SUBAGENT_DEPTH, runWithConcurrency } from '../src/toolbox/subagents.js';

test('runWithConcurrency enforces concurrency cap and preserves order', async () => {
  let active = 0;
  let peak = 0;
  const out = await runWithConcurrency([10, 20, 30, 40, 50], 2, async (v) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 20));
    active -= 1;
    return v * 2;
  });
  assert.equal(peak, 2);
  assert.deepEqual(out, [20, 40, 60, 80, 100]);
});

test('executeSubagents assigns distinct session IDs and runs in parallel', async () => {
  const seenSessions = new Set<string>();
  const seenDepths: number[] = [];
  let active = 0;
  let peak = 0;

  const outcomes = await executeSubagents(
    [
      { id: 'a', prompt: 'first' },
      { id: 'b', prompt: 'second' },
      { id: 'c', prompt: 'third' },
    ],
    {
      maxConcurrency: 3,
      runner: async (prompt, opts) => {
        active += 1;
        peak = Math.max(peak, active);
        if (opts.sessionId) seenSessions.add(opts.sessionId);
        seenDepths.push(opts.subagentDepth ?? -1);
        await new Promise((r) => setTimeout(r, 25));
        active -= 1;
        return { content: `done:${prompt}`, iterations: 1 };
      },
    },
  );

  assert.equal(peak, 3);
  assert.equal(seenSessions.size, 3);
  assert.deepEqual(seenDepths, [1, 1, 1]);
  assert.deepEqual(outcomes.map((o) => ({ id: o.id, status: o.status, content: o.content })), [
    { id: 'a', status: 'ok', content: 'done:first' },
    { id: 'b', status: 'ok', content: 'done:second' },
    { id: 'c', status: 'ok', content: 'done:third' },
  ]);
});

test('executeSubagents isolates failures from sibling tasks', async () => {
  const outcomes = await executeSubagents(
    [
      { id: 'ok-one', prompt: 'succeed' },
      { id: 'bad-one', prompt: 'boom' },
    ],
    {
      runner: async (prompt) => {
        if (prompt === 'boom') throw new Error('subagent exploded');
        return { content: 'all good', iterations: 2 };
      },
    },
  );
  assert.equal(outcomes[0]?.status, 'ok');
  assert.equal(outcomes[1]?.status, 'error');
  assert.match(outcomes[1]?.error ?? '', /subagent exploded/);
});

test('executeSubagents blocks recursion at MAX_SUBAGENT_DEPTH', async () => {
  await assert.rejects(
    executeSubagents([{ prompt: 'nested' }], { depth: MAX_SUBAGENT_DEPTH }),
    /depth limit/,
  );
});
