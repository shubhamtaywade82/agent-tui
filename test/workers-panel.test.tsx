import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToString } from '@nemesis-oss/termina-core';
import { WorkersPanel } from '../src/components/WorkersPanel.js';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

describe('WorkersPanel polling gate (TERM-004 ACC-004)', () => {
  test('WorkersPanel gates setInterval on isActive (default true)', () => {
    const src = read('src/components/WorkersPanel.tsx');
    assert.match(src, /isActive\?:\s*boolean/);
    assert.match(src, /isActive\s*=\s*true/);
    assert.match(src, /if \(!isActive\)\s*return/);
  });

  test('App passes isActive={activeTab === "system"} to StatusBar', () => {
    const src = read('src/App.tsx');
    assert.match(src, /<StatusBar[\s\S]*isActive=\{activeTab === 'system'\}/);
  });

  test('WorkersPanel renders empty state cleanly', () => {
    const out = renderToString(React.createElement(WorkersPanel, { width: 80 }));
    assert.match(out, /No subagent workers/);
  });
});
