import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from '@nemesis-oss/termina-core';
import { resolveTokens } from '../src/design/tokens.js';
import { ApprovalCard } from '../src/components/primitives/ApprovalCard.js';

const tokens = resolveTokens('truecolor');
const noop = () => {};

describe('ApprovalCard (TERM-002 ACC-004)', () => {
  test('renders tool name, server, risk pill, preview, and countdown', () => {
    const out = renderToString(
      React.createElement(ApprovalCard, {
        toolName: 'run_shell',
        server: 'local',
        riskLevel: 'high',
        preview: '$ bundle exec rspec',
        expiresAt: 100_000 + 281_000,
        nowMs: 100_000,
        onResolve: noop,
        tokens,
      }),
    );
    assert.match(out, /run_shell/);
    assert.match(out, /local/);
    assert.match(out, /HIGH/);
    assert.match(out, /bundle exec rspec/);
    assert.match(out, /04:41/);
  });

  test('hides Allow session for always-confirm tools like run_shell', () => {
    const out = renderToString(
      React.createElement(ApprovalCard, {
        toolName: 'run_shell',
        preview: '$ rm -rf dist',
        onResolve: noop,
        tokens,
      }),
    );
    assert.match(out, /Allow once/);
    assert.match(out, /Deny/);
    assert.doesNotMatch(out, /Allow session \[S\]/);
  });

  test('shows Allow session for rememberable tools like generate_image', () => {
    const out = renderToString(
      React.createElement(ApprovalCard, {
        toolName: 'generate_image',
        preview: 'prompt: terminal logo',
        onResolve: noop,
        tokens,
      }),
    );
    assert.match(out, /Allow once/);
    assert.match(out, /Allow session \[S\]/);
    assert.match(out, /Deny/);
  });
});
