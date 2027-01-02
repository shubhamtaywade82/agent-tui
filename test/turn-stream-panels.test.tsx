import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from '@nemesis-oss/termina-core';
import {
  calcEconomics,
  calcContext,
  ContextPanel,
  Economics,
  Waterfall,
  Timeline,
  normalizeWaterfallItems,
} from '../src/components/TurnStreamPanels.js';

describe('TurnStreamPanels honest telemetry (TERM-002 ACC-001)', () => {
  test('calcEconomics does not fabricate 4800 inputTokens or output=1 on empty stream', () => {
    const empty = calcEconomics([]);
    assert.equal(empty.inputTokens, 0);
    assert.equal(empty.outputTokens, 0);
    assert.equal((empty as any).costUsd, null);
    assert.equal((empty as any).estimated, true);
  });

  test('calcEconomics prefers real usage events when present', () => {
    const t0 = 1_700_000_000_000;
    const m = calcEconomics([
      { kind: 'usage', scope: 'input', tokens: 320, contextWindow: 16384, timestamp: t0 },
      { kind: 'usage', scope: 'output', tokens: 120, contextWindow: 16384, timestamp: t0 + 1000 },
    ]);
    assert.equal(m.inputTokens, 320);
    assert.equal(m.outputTokens, 120);
    assert.equal((m as any).estimated, false);
  });

  test('Economics shows n/a cost instead of fabricated Claude $3/$15 pricing', () => {
    const out = renderToString(
      React.createElement(Economics, {
        metrics: { inputTokens: 1000, outputTokens: 500, elapsedMs: 1000, iterations: 1, toolCalls: 0, wireCount: 2 },
      }),
    );
    assert.match(out, /n\/a/);
    assert.doesNotMatch(out, /\$0\.0105/);
  });

  test('calcContext does not fabricate system=2100', () => {
    const ctx = calcContext([]);
    assert.equal(ctx.system, 0);
    assert.equal(ctx.history, 0);
    assert.equal(ctx.thinking, 0);
    assert.equal(ctx.tools, 0);
    assert.equal(ctx.text, 0);
  });

  test('ContextPanel removes arbitrary 8x zoom label', () => {
    const out = renderToString(
      React.createElement(ContextPanel, {
        context: { system: 0, history: 1000, thinking: 0, tools: 0, text: 0 },
        windowSize: 10_000,
        width: 20,
      }),
    );
    assert.doesNotMatch(out, /8×/);
    assert.match(out, /10\.0%/);
  });
});

describe('TurnStreamPanels relative waterfall/timeline math (TERM-002 ACC-002)', () => {
  test('normalizeWaterfallItems computes offsets relative to earliest event timestamp', () => {
    const base = 1_700_000_000_000;
    const items = normalizeWaterfallItems([
      { id: 1, kind: 'user', text: 'hi', timestamp: base },
      { id: 2, kind: 'thinking', text: 'hmm', durationMs: 400, timestamp: base + 100 },
      { id: 3, kind: 'tool', name: 'read_file', durationMs: 300, timestamp: base + 500 },
    ]);
    assert.equal(items.length, 2);
    assert.equal(items[0]?.startMs, 100);
    assert.equal(items[0]?.endMs, 500);
    assert.equal(items[1]?.startMs, 500);
    assert.equal(items[1]?.endMs, 800);
  });

  test('Waterfall and Timeline normalize epoch timestamps cleanly instead of clamping right', () => {
    const base = 1_700_000_000_000;
    const segs = [
      { id: 1, title: 'think', kind: 'thinking' as const, startMs: base, endMs: base + 500 },
      { id: 2, title: 'reply', kind: 'text' as const, startMs: base + 500, endMs: base + 1000 },
    ];
    const wf = renderToString(React.createElement(Waterfall, { items: segs, totalMs: 1000, trackWidth: 10 }));
    assert.match(wf, /█{4,}/);
    const tl = renderToString(React.createElement(Timeline, { segments: segs, totalMs: 1000, width: 10 }));
    assert.match(tl, /█{8,}/);
  });
});
