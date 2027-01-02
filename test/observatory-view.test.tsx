import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToString } from '@nemesis-oss/termina-core';
import { ThemeProvider } from '@nemesis-oss/termina-ui';
import { appTerminaTheme } from '../src/theme.js';
import StatusBar from '../src/components/StatusBar.js';

const readStatusBar = () => readFileSync(resolve(process.cwd(), 'src/components/StatusBar.tsx'), 'utf8');

describe('Observatory view (TERM-004 ACC-003)', () => {
  test('renders WorkersPanel exactly once and removes fabricated maxVramGB', () => {
    const src = readStatusBar();
    const workersMatches = src.match(/<WorkersPanel\b/g) ?? [];
    assert.equal(workersMatches.length, 1, `expected 1 <WorkersPanel>, found ${workersMatches.length}`);
    assert.doesNotMatch(src, /maxVramGB/);
  });

  test('uses unified primitives, Sparkline, Divider, and gates polling on isActive', () => {
    const src = readStatusBar();
    assert.match(src, /MetricTile/);
    assert.match(src, /StatusPill/);
    assert.match(src, /Card/);
    assert.match(src, /Sparkline/);
    assert.match(src, /from '@nemesis-oss\/termina-ui'/);
    assert.match(src, /if \(!isActive/);
    assert.match(src, /summarizeVram/);
    assert.match(src, /formatPoolWindow/);
    assert.match(src, /classifyCostCap/);
  });

  test('renders honest remote VRAM, estimated tokens (~), and single WorkersPanel section', () => {
    const out = renderToString(
      <ThemeProvider theme={appTerminaTheme}>
        <StatusBar
          client={null}
          provider={null}
          providerName="opencode"
          tokenCount={1200}
          width={96}
          isActive={false}
        />
      </ThemeProvider>,
    );
    assert.match(out, /n\/a \(remote\)/);
    assert.match(out, /~1,200/);
    assert.match(out, /UNBOUNDED/);
    assert.equal((out.match(/Subagent Workers/g) ?? []).length, 1);
  });
});
