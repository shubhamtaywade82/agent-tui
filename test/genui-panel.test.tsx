import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const readGenUI = () => readFileSync(resolve(process.cwd(), 'src/components/GenUIPanel.tsx'), 'utf8');

describe('GenUIPanel P5 workspace (TERM-006 ACC-002)', () => {
  test('uses STARTER_ARTIFACTS and supports sessionArtifacts prop', () => {
    const src = readGenUI();
    assert.match(src, /STARTER_ARTIFACTS/);
    assert.match(src, /sessionArtifacts/);
    assert.doesNotMatch(src, /const SCENARIOS =/);
  });

  test('renders openui-lang source via @nemesis-oss/termina-ui CodeBlock with diagnostics', () => {
    const src = readGenUI();
    assert.match(src, /CodeBlock/);
    assert.match(src, /from '@nemesis-oss\/termina-ui'/);
    assert.match(src, /formatGenUIErrors/);
  });

  test('validates actions through validateGenUIAction and keeps bounded actionLog', () => {
    const src = readGenUI();
    assert.match(src, /validateGenUIAction/);
    assert.match(src, /StatusPill/);
    assert.match(src, /slice\(-5\)|slice\(0, 5\)/);
  });
});
