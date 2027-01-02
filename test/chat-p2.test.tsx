import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const readChat = () => readFileSync(resolve(process.cwd(), 'src/components/Chat.tsx'), 'utf8');

describe('Chat P2 integration (TERM-002 ACC-005)', () => {
  test('subtracts MissionBar row overhead from chatHeight when tasks exist', () => {
    const src = readChat();
    assert.match(src, /missionOverhead/);
    assert.match(src, /chatHeight\s*=\s*Math\.max\(3,[\s\S]*missionOverhead/);
  });

  test('renders unified ApprovalCard for inline pending approvals and enforces policy on S key', () => {
    const src = readChat();
    assert.match(src, /<ApprovalCard/);
    assert.doesNotMatch(src, /⚠ Approval required:/);
    assert.match(src, /canRememberForSession\(pendingApproval\.name\)/);
  });

  test('displays live honest estimated ContextMeter above the chat viewport', () => {
    const src = readChat();
    assert.match(src, /<ContextMeter/);
    assert.match(src, /estimated=\{true\}/);
  });
});
