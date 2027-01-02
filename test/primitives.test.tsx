import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString, Text } from '@nemesis-oss/termina-core';
import { resolveTokens } from '../src/design/tokens.js';
import { getMcpStatus, MCP_SERVERS } from '../src/tools.js';
import { StatusPill, MetricTile, Card, ContextMeter } from '../src/components/primitives/index.js';

const tokens = resolveTokens('truecolor');

describe('getMcpStatus', () => {
  test('returns real configured/enabled/connected counts from MCP_SERVERS', () => {
    const status = getMcpStatus();
    assert.equal(status.configured, MCP_SERVERS.length);
    assert.ok(status.enabled >= 0 && status.enabled <= status.configured);
    assert.equal(status.connected, 0);
    assert.ok(Array.isArray(status.serverIds));
  });
});

describe('semantic primitives', () => {
  test('StatusPill pairs glyph and label for every tone', () => {
    const out = renderToString(<StatusPill tone="warning" label="UNBOUNDED" tokens={tokens} />);
    assert.match(out, /⚠/);
    assert.match(out, /UNBOUNDED/);
  });

  test('MetricTile marks estimated and unavailable telemetry distinctly', () => {
    const est = renderToString(<MetricTile label="Tokens" value="1.2k" state="estimated" tokens={tokens} />);
    assert.match(est, /Tokens/);
    assert.match(est, /~1\.2k/);

    const unavail = renderToString(<MetricTile label="VRAM" value="n/a" state="unavailable" tokens={tokens} />);
    assert.match(unavail, /◌/);
    assert.match(unavail, /unavailable/);
  });

  test('Card renders title, meta, and children', () => {
    const out = renderToString(
      <Card title="Execution" meta="3/4" focused tokens={tokens}>
        <Text>Running specs</Text>
      </Card>,
    );
    assert.match(out, /Execution/);
    assert.match(out, /3\/4/);
    assert.match(out, /Running specs/);
  });

  test('ContextMeter shows percentage, ratio, and warning at threshold', () => {
    const ok = renderToString(<ContextMeter usedTokens={4200} windowTokens={10000} tokens={tokens} />);
    assert.match(ok, /42%/);
    assert.match(ok, /4\.2k\/10\.0k/);

    const warn = renderToString(<ContextMeter usedTokens={8500} windowTokens={10000} estimated tokens={tokens} />);
    assert.match(warn, /~85%/);
    assert.match(warn, /⚠/);
  });
});
