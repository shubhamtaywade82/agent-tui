import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { editFileTool, formatEditDiff, globTool, grepTool } from '../src/toolbox/coding.js';

test('edit_file replaces unique target and returns diff preview', async () => {
  const orig = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'agentic-coding-'));
  try {
    process.chdir(dir);
    writeFileSync(join(dir, 'sample.ts'), 'const a = 1;\nconst b = 2;\n', 'utf8');
    const out = await editFileTool.execute({ path: 'sample.ts', target: 'const b = 2;', replacement: 'const b = 42;' } as never, {} as never);
    assert.match(String(out), /Edited sample\.ts \(1 replacement\)/);
    assert.match(String(out), /- const b = 2;/);
    assert.match(String(out), /\+ const b = 42;/);
    assert.equal(readFileSync(join(dir, 'sample.ts'), 'utf8'), 'const a = 1;\nconst b = 42;\n');
  } finally {
    process.chdir(orig);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('edit_file refuses ambiguous matches unless replaceAll is true', async () => {
  const orig = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'agentic-coding-'));
  try {
    process.chdir(dir);
    writeFileSync(join(dir, 'dup.txt'), 'foo\nbar\nfoo\n', 'utf8');
    const refused = await editFileTool.execute({ path: 'dup.txt', target: 'foo', replacement: 'baz' } as never, {} as never);
    assert.match(String(refused), /matches 2 times/);
    assert.equal(readFileSync(join(dir, 'dup.txt'), 'utf8'), 'foo\nbar\nfoo\n');
    const ok = await editFileTool.execute({ path: 'dup.txt', target: 'foo', replacement: 'baz', replaceAll: true } as never, {} as never);
    assert.match(String(ok), /2 replacements/);
    assert.equal(readFileSync(join(dir, 'dup.txt'), 'utf8'), 'baz\nbar\nbaz\n');
  } finally {
    process.chdir(orig);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('edit_file refuses paths outside the workspace', async () => {
  const out = await editFileTool.execute({ path: '/etc/passwd', target: 'root', replacement: 'x' } as never, {} as never);
  assert.match(String(out), /Refused: outside the workspace/);
});

test('glob and grep locate files and matching lines inside the workspace', async () => {
  const orig = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'agentic-coding-'));
  try {
    process.chdir(dir);
    writeFileSync(join(dir, 'alpha.ts'), 'export const magicToken = 123;\n', 'utf8');
    writeFileSync(join(dir, 'beta.js'), 'const other = 1;\n', 'utf8');
    const files = await globTool.execute({ pattern: '*.ts' } as never, {} as never);
    assert.equal(String(files), 'alpha.ts');
    const hits = await grepTool.execute({ pattern: 'magicToken' } as never, {} as never);
    assert.match(String(hits), /alpha\.ts:1:.*magicToken/);
  } finally {
    process.chdir(orig);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('formatEditDiff produces compact minus/plus lines', () => {
  const diff = formatEditDiff('a.ts', 'old', 'new');
  assert.match(diff, /--- a\.ts\n\+\+\+ a\.ts\n- old\n\+ new/);
});
