import assert from 'node:assert/strict';
import { test } from 'node:test';
import { argvHasAutoFlag, isAutoMode, stripAutoFlags, autoMaxChains } from '../src/auto-mode.js';

test('argvHasAutoFlag', () => {
  assert.equal(argvHasAutoFlag(['--auto']), true);
  assert.equal(argvHasAutoFlag(['--yolo']), true);
  assert.equal(argvHasAutoFlag(['foo']), false);
});

test('stripAutoFlags', () => {
  assert.deepEqual(stripAutoFlags(['a', '--auto', 'b', '--yolo']), ['a', 'b']);
});

test('autoMaxChains', () => {
  delete process.env.AGENT_AUTO_MAX_CHAINS;
  assert.equal(autoMaxChains(), 50);
  process.env.AGENT_AUTO_MAX_CHAINS = '10';
  assert.equal(autoMaxChains(), 10);
  process.env.AGENT_AUTO_MAX_CHAINS = '0';
  assert.equal(autoMaxChains(), 50);
  delete process.env.AGENT_AUTO_MAX_CHAINS;
});
