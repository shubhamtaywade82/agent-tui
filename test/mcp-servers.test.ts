import assert from 'node:assert/strict';
import { execSync, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MCP_SERVERS } from '../src/tools.js';

function isOnPath(command: string): boolean {
  try {
    execSync(`command -v ${command}`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

test('the Agentic SDLC kit is offered as an MCP server through `kit mcp`', () => {
  const kit = MCP_SERVERS.find((server) => server.id === 'agentic-sdlc-kit');
  assert.ok(kit, 'agentic-sdlc-kit entry is missing');
  assert.equal(kit.command, 'kit');
  assert.deepEqual(kit.args, ['mcp']);
});

test('the kit server is enabled only when `kit` is installed, and says how to install it when not', () => {
  const kit = MCP_SERVERS.find((server) => server.id === 'agentic-sdlc-kit');
  assert.ok(kit);
  assert.equal(kit.enabled, isOnPath('kit'));
  assert.match(kit.disabledReason ?? '', /agentic-sdlc-kit/);
});

test('server ids stay unique so one entry cannot shadow another', () => {
  const ids = MCP_SERVERS.map((server) => server.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('without the kit on PATH the kit server is disabled and loading the registry does not throw', () => {
  const script = "import('./src/tools.ts').then((m) => console.log(JSON.stringify(m.MCP_SERVERS.find((s) => s.id === 'agentic-sdlc-kit'))))";
  const emptyPathDir = mkdtempSync(join(tmpdir(), 'no-kit-'));
  const bareEnv = { ...process.env, PATH: emptyPathDir };
  const run = spawnSync(process.execPath, ['--import', 'tsx', '-e', script], { env: bareEnv, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const kit = JSON.parse(run.stdout);
  assert.equal(kit.enabled, false);
  assert.match(kit.disabledReason, /Install agentic-sdlc-kit/);
});
