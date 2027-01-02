import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { persistArtifact } from '../src/agent.js';

describe('artifact security (SEC-001 ACC-001)', () => {
  test('redacts secrets, applies 0o700/0o600 perms, and prunes past 64 artifacts', () => {
    const prevCwd = process.cwd();
    const dir = mkdtempSync(join(tmpdir(), 'agent-tui-artifacts-'));
    try {
      process.chdir(dir);
      const secret = 'sk-ant-1234567890abcdefghij1234567890';
      const payload = `GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz123456\n${secret}\n${'x'.repeat(3600)}`;
      const rel = persistArtifact('run_shell', payload);
      assert.ok(rel, 'expected artifact path');

      const artDir = join(dir, '.agent/artifacts');
      const full = join(dir, rel);
      const saved = readFileSync(full, 'utf8');
      assert.doesNotMatch(saved, /ghp_abcdefghijklmnopqrstuvwxyz123456/);
      assert.doesNotMatch(saved, /sk-ant-1234567890/);
      assert.match(saved, /\*\*\*/);
      assert.equal(statSync(artDir).mode & 0o777, 0o700);
      assert.equal(statSync(full).mode & 0o777, 0o600);

      for (let i = 0; i < 70; i++) {
        persistArtifact(`tool-${i}`, 'y'.repeat(3600));
      }
      assert.ok(readdirSync(artDir).length <= 64, 'artifacts must be bounded to <= 64 files');
    } finally {
      process.chdir(prevCwd);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
