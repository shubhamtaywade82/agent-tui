import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runVerification } from '../src/toolbox/verify.js';

test('runVerification passes when all checks exit 0 and fails when any check fails', async () => {
  const ok = await runVerification([
    { id: 'pass-check', command: 'node', args: ['-e', 'process.exit(0)'] },
  ]);
  assert.equal(ok.passed, true);
  assert.equal(ok.checks[0]?.passed, true);

  const bad = await runVerification([
    { id: 'pass-check', command: 'node', args: ['-e', 'process.exit(0)'] },
    { id: 'fail-check', command: 'node', args: ['-e', 'console.error("boom"); process.exit(2)'] },
  ]);
  assert.equal(bad.passed, false);
  assert.equal(bad.checks[1]?.exitCode, 2);
  assert.match(bad.checks[1]?.summary ?? '', /boom/);
});
