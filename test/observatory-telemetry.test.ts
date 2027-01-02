import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  summarizeVram,
  formatPoolWindow,
  renderMiniBar,
  classifyCostCap,
  pushHistorySample,
} from '../src/components/observatory/telemetry.js';

describe('observatory telemetry (TERM-004 ACC-001, ACC-002)', () => {
  test('summarizeVram reports n/a for remote providers and honest MB without 4GB/8GB denominator', () => {
    const remote = summarizeVram([], true);
    assert.equal(remote.state, 'na');
    assert.equal(remote.usedMB, 0);
    assert.equal(remote.label, 'n/a (remote)');

    const local = summarizeVram([{ name: 'qwen3:8b', sizeVramMB: 512.4 }], false);
    assert.equal(local.state, 'live');
    assert.equal(local.usedMB, 512.4);
    assert.doesNotMatch(local.label, /4\s*GB|8\s*GB/i);
    assert.match(local.label, /512\.4\s*MB/);
  });

  test('renderMiniBar clamps cleanly between 0 and 100', () => {
    assert.equal(renderMiniBar(50, 8), '████░░░░');
    assert.equal(renderMiniBar(-10, 6), '░░░░░░');
    assert.equal(renderMiniBar(150, 6), '██████');
  });

  test('formatPoolWindow distinguishes live, unavailable, and no_data states', () => {
    const live = formatPoolWindow({
      key: 'k1',
      usage: { usage: { rolling: { percent: 50 }, weekly: { percent: 25 }, monthly: { percent: 10 } } },
    }, 4);
    assert.equal(live.state, 'live');
    assert.equal(live.rollingPct, 50);
    assert.equal(live.weeklyPct, 25);
    assert.equal(live.monthlyPct, 10);
    assert.match(live.summary, /5h/);
    assert.match(live.summary, /wk/);
    assert.match(live.summary, /mo/);
    assert.match(live.summary, /█/);

    const err = formatPoolWindow({ key: 'k2', error: new Error('429') });
    assert.equal(err.state, 'unavailable');
    assert.match(err.summary, /unavailable/);

    const empty = formatPoolWindow({ key: 'k3' });
    assert.equal(empty.state, 'no_data');
  });

  test('classifyCostCap distinguishes local $0/tok vs metered cloud UNBOUNDED vs capped', () => {
    const local = classifyCostCap(Number.POSITIVE_INFINITY, true);
    assert.equal(local.mode, 'local_uncapped');
    assert.match(local.label, /\$0\/tok/);

    const cloudOpen = classifyCostCap(Number.POSITIVE_INFINITY, false);
    assert.equal(cloudOpen.mode, 'unbounded_warning');
    assert.match(cloudOpen.label, /UNBOUNDED/);

    const cloudCapped = classifyCostCap(2.5, false);
    assert.equal(cloudCapped.mode, 'capped');
    assert.match(cloudCapped.label, /\$2\.50/);
  });

  test('pushHistorySample keeps bounded sliding window without mutating input', () => {
    const src = [1, 2, 3];
    const next = pushHistorySample(src, 4, 3);
    assert.deepEqual(next, [2, 3, 4]);
    assert.deepEqual(src, [1, 2, 3]);
  });
});
