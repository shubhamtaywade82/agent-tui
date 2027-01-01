import assert from 'node:assert/strict';
import { test } from 'node:test';
import { envList, isMcpEnabled, parseOpenAIBaseUrl, resolvePath, hasCredential } from '../src/config.js';

test('envList', () => {
  process.env.TEST_ENVLIST = 'a, b ,,c';
  assert.deepEqual(envList('TEST_ENVLIST', ['x']), ['a', 'b', 'c']);
  delete process.env.TEST_ENVLIST;
  assert.deepEqual(envList('TEST_ENVLIST', ['x']), ['x']);
});

test('isMcpEnabled', () => {
  assert.equal(isMcpEnabled('x', { mcp: 'all' } as any), true);
  assert.equal(isMcpEnabled('x', { mcp: 'none' } as any), false);
  assert.equal(isMcpEnabled('x', { mcp: ['x', 'y'] } as any), true);
  assert.equal(isMcpEnabled('z', { mcp: ['x', 'y'] } as any), false);
});

test('parseOpenAIBaseUrl', () => {
  assert.deepEqual(parseOpenAIBaseUrl('https://api.openai.com'), { baseURL: 'https://api.openai.com/v1' });
  assert.deepEqual(parseOpenAIBaseUrl('https://gw.example/llm'), { baseURL: 'https://gw.example/llm/v1' });
  assert.deepEqual(parseOpenAIBaseUrl('https://api.openai.com/v1?foo=bar'), { baseURL: 'https://api.openai.com/v1', defaultQuery: { foo: 'bar' } });
  assert.throws(() => parseOpenAIBaseUrl('ftp://x'), /http/);
  assert.throws(() => parseOpenAIBaseUrl('https://user:pass@x'), /credentials/);
});

test('resolvePath', () => {
  assert.equal(typeof resolvePath('.'), 'string');
});
