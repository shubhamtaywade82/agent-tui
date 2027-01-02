import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from '@nemesis-oss/termina-core';
import { ThemeProvider } from '@nemesis-oss/termina-ui';
import { appTerminaTheme } from '../src/theme.js';
import { resolveTokens } from '../src/design/tokens.js';
import { ExplorerView } from '../src/components/explorer/index.js';

const tokens = resolveTokens('truecolor');
const wrap = (el: React.ReactElement) =>
  renderToString(<ThemeProvider theme={appTerminaTheme}>{el}</ThemeProvider>);

describe('ExplorerView (TERM-006 ACC-003)', () => {
  test('renders Files tab with file and directory entries', () => {
    const out = wrap(
      <ExplorerView
        initialTab="files"
        isActive={false}
        tokens={tokens}
        files={[
          { path: 'src/design', kind: 'dir' },
          { path: 'src/App.tsx', kind: 'file' },
        ]}
      />,
    );
    assert.match(out, /Files/);
    assert.match(out, /Graph/);
    assert.match(out, /Diff/);
    assert.match(out, /Quality/);
    assert.match(out, /src\/App\.tsx/);
    assert.match(out, /src\/design/);
  });

  test('renders explicit (───▶) and inferred (- - ▶ [inferred]) edges distinctly', () => {
    const out = wrap(
      <ExplorerView
        initialTab="graph"
        isActive={false}
        freshness="clean"
        tokens={tokens}
        edges={[
          { from: 'App', to: 'Chat', confidence: 'explicit', citation: 'src/App.tsx:375' },
          { from: 'Chat', to: 'Nexum', confidence: 'inferred' },
        ]}
      />,
    );
    assert.match(out, /───▶/);
    assert.match(out, /src\/App\.tsx:375/);
    assert.match(out, /- - ▶/);
    assert.match(out, /\[inferred\]/);
    assert.match(out, /clean/);
  });

  test('renders Diff tab using unified DiffView patch output', () => {
    const out = wrap(
      <ExplorerView
        initialTab="diff"
        isActive={false}
        tokens={tokens}
        diffPatch={'--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+new'}
      />,
    );
    assert.match(out, /old/);
    assert.match(out, /new/);
  });

  test('renders Quality provider statuses honestly without hiding unavailable behind PASS', () => {
    const out = wrap(
      <ExplorerView
        initialTab="quality"
        isActive={false}
        tokens={tokens}
        qualityProviders={[
          { provider: 'rubocop', status: 'ok', findings: 0 },
          { provider: 'rubycritic', status: 'unavailable', note: 'binary missing' },
          { provider: 'brakeman', status: 'failed', note: 'exit 2' },
        ]}
      />,
    );
    assert.match(out, /rubocop/);
    assert.match(out, /rubycritic/);
    assert.match(out, /unavailable/);
    assert.match(out, /binary missing/);
    assert.match(out, /brakeman/);
    assert.match(out, /failed/);
  });
});
