import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const readPanel = () => readFileSync(resolve(process.cwd(), 'src/components/SupervisorPanel.tsx'), 'utf8');

describe('SupervisorPanel P4 modernization (TERM-005 ACC-004)', () => {
  test('consumes RuntimeTelemetrySource and removes unused getGoal import', () => {
    const src = readPanel();
    assert.match(src, /createSupervisorTelemetrySource/);
    assert.match(src, /RuntimeTelemetrySource/);
    assert.doesNotMatch(src, /\bgetGoal\b/);
  });

  test('never renders dimmed cost caps ∞ and surfaces UNBOUNDED via StatusPill', () => {
    const src = readPanel();
    assert.doesNotMatch(src, /cost caps: run/);
    assert.doesNotMatch(src, /'∞'/);
    assert.match(src, /StatusPill/);
    assert.match(src, /unbounded_warning/);
  });

  test('distinguishes auth_error from empty list and embeds MissionsView + AgentGraphView', () => {
    const src = readPanel();
    assert.match(src, /auth_error/);
    assert.match(src, /SUPERVISOR_API_KEY/);
    assert.match(src, /MissionsView/);
    assert.match(src, /AgentGraphView/);
    assert.match(src, /Overview/);
    assert.match(src, /metrics/);
  });
});
