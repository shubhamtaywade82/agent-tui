import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('npm test script coverage (TERM-007 ACC-003)', () => {
  test('every root test/*.test.{ts,tsx} file is included in package.json scripts.test', () => {
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as {
      scripts: { test: string };
    };
    const listed = new Set(pkg.scripts.test.split(/\s+/).filter((tok) => tok.startsWith('test/')));
    const onDisk = readdirSync(resolve(process.cwd(), 'test'))
      .filter((f) => /\.test\.tsx?$/.test(f))
      .map((f) => `test/${f}`)
      .sort();
    const missing = onDisk.filter((f) => !listed.has(f));
    assert.deepEqual(missing, [], `Missing from package.json scripts.test: ${missing.join(', ')}`);
  });
});
