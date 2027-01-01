import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { archiveSession, forkSession, listSessions, saveSession, searchSessions } from '../src/session.js';
import { withEnv } from './helpers/stub-http.js';

test('archive, fork, and search sessions operate on isolated session store', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-sessions-'));
  try {
    await withEnv({ AGENT_SESSIONS_DIR: dir, AGENT_LOG_LEVEL: 'silent' }, () => {
      const s = saveSession([
        { role: 'user', content: 'Implement auth middleware' },
        { role: 'assistant', content: 'Done adding token verifier' },
      ], { provider: 'opencode', model: 'auto' });

      assert.equal(searchSessions('verifier').length, 1);
      const forked = forkSession(s.id, 'Auth branch');
      assert.ok(forked);
      assert.notEqual(forked!.id, s.id);
      assert.equal(forked!.messageCount, 2);

      assert.equal(archiveSession(s.id, true), true);
      assert.equal(listSessions().length, 1);
      assert.equal(listSessions(true).length, 2);
      assert.equal(listSessions()[0]!.id, forked!.id);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
