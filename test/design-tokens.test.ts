import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultTheme } from '@nemesis-oss/termina-ui';
import { resolveTokens, UNICODE_GLYPHS, ASCII_GLYPHS } from '../src/design/tokens.js';
import { buildTerminaTheme, buildLegacyTheme } from '../src/design/termina-theme.js';

describe('design tokens', () => {
  test('truecolor returns approved slate/violet/cyan hex palette', () => {
    const t = resolveTokens('truecolor');
    assert.equal(t.colorLevel, 'truecolor');
    assert.equal(t.colors.bgCanvas, '#10141D');
    assert.equal(t.colors.bgSurface, '#1B2331');
    assert.equal(t.colors.bgElevated, '#242F42');
    assert.equal(t.colors.borderSubtle, '#2D3A4F');
    assert.equal(t.colors.borderFocus, '#A78BFA');
    assert.equal(t.colors.primary, '#A78BFA');
    assert.equal(t.colors.secondary, '#38BDF8');
    assert.equal(t.colors.success, '#34D399');
    assert.equal(t.colors.warning, '#FBBF24');
    assert.equal(t.colors.error, '#FB7185');
    assert.equal(t.colors.unknown, '#94A3B8');
    assert.equal(t.colors.textPrimary, '#E6EDF7');
    assert.equal(t.colors.textMuted, '#8FA0B8');
    assert.equal(t.colors.textInverse, '#10141D');
  });

  test('ansi256 and ansi16 degrade to non-hex named terminal colors', () => {
    for (const level of ['ansi256', 'ansi16'] as const) {
      const t = resolveTokens(level);
      assert.equal(t.colorLevel, level);
      assert.equal(t.colors.bgCanvas, undefined);
      assert.ok(t.colors.primary && !t.colors.primary.startsWith('#'));
      assert.ok(t.colors.success && !t.colors.success.startsWith('#'));
      assert.ok(t.colors.warning && !t.colors.warning.startsWith('#'));
      assert.ok(t.colors.error && !t.colors.error.startsWith('#'));
    }
  });

  test('none (NO_COLOR) clears all color tokens while keeping glyphs', () => {
    const t = resolveTokens('none');
    assert.equal(t.colorLevel, 'none');
    for (const v of Object.values(t.colors)) {
      assert.equal(v, undefined);
    }
    assert.deepEqual(t.glyphs, UNICODE_GLYPHS);
  });

  test('unicode and ascii glyphs are distinct for every semantic status', () => {
    const unicodeVals = Object.values(UNICODE_GLYPHS);
    const asciiVals = Object.values(ASCII_GLYPHS);
    assert.equal(new Set(unicodeVals).size, unicodeVals.length);
    assert.equal(new Set(asciiVals).size, asciiVals.length);
    assert.deepEqual(resolveTokens('truecolor', true).glyphs, ASCII_GLYPHS);
  });
});

describe('termina theme bridge', () => {
  test('buildTerminaTheme extends defaultTheme components with semantic colors', () => {
    const tokens = resolveTokens('truecolor');
    const theme = buildTerminaTheme(tokens);
    assert.ok(Object.keys(theme.components).length >= Object.keys(defaultTheme.components).length);
    assert.ok(theme.components.Badge);
    assert.ok(theme.components.Divider);
  });

  test('buildLegacyTheme maps unified tokens into InkUITheme shape', () => {
    const tokens = resolveTokens('truecolor');
    const legacy = buildLegacyTheme(tokens);
    assert.equal(legacy.colors.primary, '#A78BFA');
    assert.equal(legacy.colors.success, '#34D399');
    assert.equal(legacy.colors.warning, '#FBBF24');
    assert.equal(legacy.colors.error, '#FB7185');
    assert.equal(legacy.colors.focus, '#A78BFA');
    assert.equal(legacy.border, 'rounded');
  });
});
