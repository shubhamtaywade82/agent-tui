import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

describe('App shell modernization (TERM-001 ACC-005)', () => {
  test('uses unified appTerminaTheme instead of defaultTheme', () => {
    const src = read('src/App.tsx');
    assert.match(src, /appTerminaTheme/);
    assert.doesNotMatch(src, /<ThemeProvider theme=\{defaultTheme\}/);
  });

  test('reads real version from package.json instead of hardcoded v1.0.0', () => {
    const src = read('src/App.tsx');
    assert.doesNotMatch(src, /v1\.0\.0/);
    assert.match(src, /package\.json/);
  });

  test('derives header MCP status from getMcpStatus instead of hardcoded MCP Active', () => {
    const src = read('src/App.tsx');
    assert.match(src, /getMcpStatus/);
    assert.doesNotMatch(src, />MCP Active</);
  });

  test('mounts global CommandPalette bound to Ctrl+K', () => {
    const src = read('src/App.tsx');
    assert.match(src, /CommandPalette/);
    assert.match(src, /palette/);
    assert.match(src, /input === 'k'|\\x0b/);
  });

  test('does not hijack bare 1/2/3/arrow keys inside GenUIPanel', () => {
    const src = read('src/App.tsx');
    assert.doesNotMatch(src, /activeTab === 'genui'\).*input === '1'/s);
    assert.match(src, /key\.meta/);
  });

  test('retires redundant mouseTrackingShim', () => {
    const src = read('src/App.tsx');
    assert.doesNotMatch(src, /useMouseTrackingShim/);
    assert.equal(existsSync(resolve(root, 'src/components/ui/mouse/mouseTrackingShim.tsx')), false);
    assert.equal(existsSync(resolve(root, 'src/components/ui/mouse/index.ts')), false);
  });

  test('imports Badge and Divider directly from @nemesis-oss/termina-ui', () => {
    const src = read('src/App.tsx');
    assert.match(src, /from '@nemesis-oss\/termina-ui'[\s\S]*Badge|Badge[\s\S]*from '@nemesis-oss\/termina-ui'/);
    assert.match(src, /from '@nemesis-oss\/termina-ui'[\s\S]*Divider|Divider[\s\S]*from '@nemesis-oss\/termina-ui'/);
  });

  test('GenUIPanel uses unified design tokens instead of raw border colors', () => {
    const src = read('src/components/GenUIPanel.tsx');
    assert.match(src, /appTokens/);
    assert.doesNotMatch(src, /borderColor="cyan"/);
    assert.doesNotMatch(src, /borderColor="green"/);
  });

  test('mounts ExplorerView tab with lazy workspace files and git diff (TERM-007 ACC-001)', () => {
    const src = read('src/App.tsx');
    assert.match(src, /ExplorerView/);
    assert.match(src, /key:\s*'explorer'/);
    assert.match(src, /isActive=\{activeTab === 'explorer'\}/);
    assert.match(src, /git',\s*\['diff'/);
  });

  test('handleSendMessage forwards model, durationMs, thinkingMs, tokens, and skill (TERM-007 ACC-002)', () => {
    const src = read('src/App.tsx');
    assert.match(src, /model:\s*extra\?\.model/);
    assert.match(src, /durationMs:\s*extra\?\.durationMs/);
    assert.match(src, /thinkingMs:\s*extra\?\.thinkingMs/);
    assert.match(src, /tokens:\s*extra\?\.tokens/);
    assert.match(src, /skill:\s*extra\?\.skill/);
  });
});
