import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveUserConfig } from '../src/tools.js';

describe('saveUserConfig permissions (SEC-001 ACC-003)', () => {
  test('writes .config.json with restrictive 0o600 permissions', () => {
    const prevCwd = process.cwd();
    const dir = mkdtempSync(join(tmpdir(), 'agent-tui-cfg-'));
    try {
      process.chdir(dir);
      const ok = saveUserConfig({ model: 'qwen3:8b' });
      assert.equal(ok, true);
      const mode = statSync(join(dir, '.config.json')).mode & 0o777;
      assert.equal(mode, 0o600);
    } finally {
      process.chdir(prevCwd);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
