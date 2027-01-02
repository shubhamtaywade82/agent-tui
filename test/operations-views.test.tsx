import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from '@nemesis-oss/termina-core';
import { resolveTokens } from '../src/design/tokens.js';
import { MissionsView, AgentGraphView } from '../src/components/operations/index.js';

const tokens = resolveTokens('truecolor');

describe('operations views (TERM-005 ACC-003)', () => {
  test('MissionsView groups tasks into PENDING | ACTIVE | BLOCKED | DONE with deps', () => {
    const out = renderToString(
      <MissionsView
        width={100}
        tokens={tokens}
        tasks={[
          { id: 't1', title: 'Setup tokens', status: 'completed', attempts: 1, maxAttempts: 3 },
          { id: 't2', title: 'Wire shell', status: 'in_progress', attempts: 1, maxAttempts: 3, dependencies: ['t1'] },
          { id: 't3', title: 'Fix blocked', status: 'blocked', attempts: 3, maxAttempts: 3 },
          { id: 't4', title: 'Ship docs', status: 'pending', dependencies: ['t2'] },
        ]}
      />,
    );
    assert.match(out, /PENDING/);
    assert.match(out, /ACTIVE/);
    assert.match(out, /BLOCKED/);
    assert.match(out, /DONE/);
    assert.match(out, /t1/);
    assert.match(out, /t2/);
    assert.match(out, /t3/);
    assert.match(out, /t4/);
    assert.match(out, /← t1/);
  });

  test('AgentGraphView renders root agent and subagent worker hierarchy', () => {
    const out = renderToString(
      <AgentGraphView
        rootLabel="main-agent"
        width={90}
        isActive={false}
        tokens={tokens}
        workers={[
          { id: 'w-1', sessionId: 's1', status: 'running', model: 'glm-5', startedAt: 1000, iterations: 2 },
          { id: 'w-2', sessionId: 's2', status: 'completed', model: 'qwen3', startedAt: 1000, finishedAt: 4000, iterations: 3 },
        ]}
      />,
    );
    assert.match(out, /main-agent/);
    assert.match(out, /w-1/);
    assert.match(out, /w-2/);
    assert.match(out, /glm-5/);
    assert.match(out, /iterations: 2/);
  });
});
