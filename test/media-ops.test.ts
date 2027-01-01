import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sniffImageMime } from '../src/toolbox/media-ops.js';

test('sniffImageMime png', () => {
  const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(sniffImageMime(buf), 'image/png');
});

test('sniffImageMime unknown', () => {
  assert.equal(sniffImageMime(Buffer.from([1, 2, 3])), null);
});
