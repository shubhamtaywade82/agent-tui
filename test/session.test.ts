import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { isValidSessionId, saveSession, loadSession, deleteSession, listSessions } from '../src/session.js';

test('isValidSessionId', () => {
  assert.equal(isValidSessionId('abc-123'), true);
  assert.equal(isValidSessionId('../evil'), false);
  assert.equal(isValidSessionId(''), false);
});

test('save/load/delete session', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sess-'));
  process.env.AGENT_SESSIONS_DIR = dir;
  try {
    const s = saveSession([{ role: 'user', content: 'hi' }] as any, { title: 't' });
    assert.ok(s.id);
    const loaded = loadSession(s.id);
    assert.equal(loaded?.messages.length, 1);
    const list = listSessions();
    assert.ok(list.some((m) => m.id === s.id));
    assert.equal(deleteSession(s.id), true);
    assert.equal(loadSession(s.id), null);
  } finally {
    delete process.env.AGENT_SESSIONS_DIR;
    rmSync(dir, { recursive: true, force: true });
  }
});
