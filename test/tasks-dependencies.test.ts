import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('tasks dependency persistence (TERM-005 ACC-001)', () => {
  test('createTaskTool persists dependencies to .agent/tasks.json', async () => {
    const prevCwd = process.cwd();
    const dir = mkdtempSync(join(tmpdir(), 'agent-tui-tasks-'));
    try {
      process.chdir(dir);
      const { createTaskTool, getTaskRuntime } = await import('../src/tasks.js');
      await createTaskTool.execute({ id: 'step-a', title: 'A', objective: 'First' }, {} as any);
      await createTaskTool.execute(
        { id: 'step-b', title: 'B', objective: 'Second', dependencies: ['step-a'] },
        {} as any,
      );

      const stored = JSON.parse(readFileSync(join(dir, '.agent/tasks.json'), 'utf8')) as Array<{
        id: string;
        dependencies: string[];
      }>;
      const stepB = stored.find((t) => t.id === 'step-b');
      assert.deepEqual(stepB?.dependencies, ['step-a']);
      assert.equal(getTaskRuntime().nextReady()?.id, 'step-a');
    } finally {
      process.chdir(prevCwd);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
