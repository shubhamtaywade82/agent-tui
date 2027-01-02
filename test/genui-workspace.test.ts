import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STARTER_ARTIFACTS,
  validateGenUIAction,
  formatGenUIErrors,
} from '../src/components/genui/artifacts.js';

describe('GenUI workspace helpers (TERM-006 ACC-001)', () => {
  test('STARTER_ARTIFACTS ships dashboard, form, and diff artifacts with allowlists', () => {
    assert.ok(STARTER_ARTIFACTS.length >= 3);
    assert.ok(STARTER_ARTIFACTS.some((a) => a.id === 'dashboard'));
    assert.ok(STARTER_ARTIFACTS.some((a) => a.id === 'form' && (a.allowedActions?.includes('deployApp') ?? false)));
    assert.ok(STARTER_ARTIFACTS.some((a) => a.id === 'diff' && (a.allowedActions?.includes('approvePatch') ?? false)));
  });

  test('validateGenUIAction allows allowlisted actions and rejects unknown ones', () => {
    assert.deepEqual(validateGenUIAction('approvePatch', ['approvePatch', 'rejectPatch']), { allowed: true });
    const denied = validateGenUIAction('execShell', ['approvePatch', 'rejectPatch']);
    assert.equal(denied.allowed, false);
    assert.match(denied.reason ?? '', /not allowlisted/i);
  });

  test('formatGenUIErrors formats line/column diagnostics clearly', () => {
    const out = formatGenUIErrors([
      { message: 'Unexpected token', line: 3, column: 7 },
      { message: 'Unknown component Foo' },
    ]);
    assert.deepEqual(out, [
      'Line 3:7 — Unexpected token',
      'Unknown component Foo',
    ]);
    assert.deepEqual(formatGenUIErrors(undefined), []);
  });
});
