import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ToolCallLedger, fingerprintToolCall } from '../src/utils/tool-loop-guard.js';

test('fingerprintToolCall stable for same tool+args', () => {
  const a = fingerprintToolCall('read_file', { path: 'x.ts' });
  const b = fingerprintToolCall('read_file', { path: 'x.ts' });
  assert.equal(a, b);
});

test('ToolCallLedger blocks after repeatLimit', () => {
  const ledger = new ToolCallLedger({ repeatLimit: 2 });
  assert.equal(ledger.beforeExecute('read_file', { path: 'a.ts' }), null);
  ledger.afterExecute('read_file', { path: 'a.ts' }, 'content');
  assert.equal(ledger.beforeExecute('read_file', { path: 'a.ts' }), null);
  ledger.afterExecute('read_file', { path: 'a.ts' }, 'content');
  const blocked = ledger.beforeExecute('read_file', { path: 'a.ts' });
  assert.ok(blocked && blocked.includes('Blocked duplicate'));
});
