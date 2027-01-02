import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createSupervisorTelemetrySource } from '../src/runtime/telemetry-source.js';

describe('RuntimeTelemetrySource (TERM-005 ACC-002)', () => {
  test('surfaces HTTP 401/403 as auth_error instead of empty ok array', async () => {
    const src = createSupervisorTelemetrySource({
      endpoint: 'http://127.0.0.1:7480',
      getHealth: async () => ({
        ok: true,
        retrievalMode: 'hybrid',
        costBudget: { maxCostPerRunUsd: Number.POSITIVE_INFINITY, maxCostPerGoalUsd: 5 },
      }),
      listRuns: async () => { throw new Error('supervisor /v1/runs → HTTP 401: Unauthorized'); },
      listGoals: async () => { throw new Error('supervisor /v1/goals → HTTP 403: Forbidden'); },
      getMetrics: async () => { throw new Error('supervisor /v1/metrics → HTTP 500: boom'); },
    });

    const snap = await src.snapshot();
    assert.equal(snap.healthy, true);
    assert.equal(snap.retrievalMode, 'hybrid');
    assert.equal(snap.runCap.mode, 'unbounded_warning');
    assert.equal(snap.goalCap.mode, 'capped');
    assert.equal(snap.runs.state, 'auth_error');
    assert.equal(snap.goals.state, 'auth_error');
    assert.equal(snap.metrics.state, 'error');
  });

  test('returns ok sections with data when all endpoints succeed', async () => {
    const src = createSupervisorTelemetrySource({
      endpoint: 'http://127.0.0.1:7480',
      getHealth: async () => ({ ok: true, retrievalMode: 'keyword-only' }),
      listRuns: async () => ({ runs: [{ runId: 'r1', status: 'RUNNING', updatedAt: '2027-01-02T00:00:00Z' }] }),
      listGoals: async () => ({ goals: [{ goalId: 'g1', status: 'ACTIVE', title: 'Ship P4', taskCount: 3 }] }),
      getMetrics: async () => ({
        runsTotal: 4,
        runsSucceeded: 3,
        runsFailed: 1,
        toolCallsTotal: 10,
        toolCallsSimulated: 0,
        safetyViolations: 0,
        latencyAvgMs: 420,
      }),
    });

    const snap = await src.snapshot();
    assert.equal(snap.runs.state, 'ok');
    assert.equal(snap.runs.data.length, 1);
    assert.equal(snap.goals.state, 'ok');
    assert.equal(snap.goals.data[0]?.goalId, 'g1');
    assert.equal(snap.metrics.state, 'ok');
    assert.equal(snap.metrics.data?.runsTotal, 4);
  });
});
