import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from '@nemesis-oss/termina-core';
import { resolveTokens } from '../src/design/tokens.js';
import { CommandPalette, filterPaletteItems, type PaletteItem } from '../src/components/command-palette/index.js';

const noop = () => {};
const ITEMS: PaletteItem[] = [
  { id: 'view:chat', group: 'Views', label: 'Chat', description: 'Conversation cockpit', shortcut: 'Alt+1', onSelect: noop },
  { id: 'view:system', group: 'Views', label: 'Observatory', description: 'System telemetry', shortcut: 'Alt+2', onSelect: noop },
  { id: 'view:genui', group: 'Views', label: 'GenUI', description: 'Dynamic widgets', shortcut: 'Alt+3', onSelect: noop },
  { id: 'action:model', group: 'Actions', label: 'Switch Model', description: 'Open model selector', shortcut: 'Ctrl+O', onSelect: noop },
  { id: 'cmd:clear', group: 'Commands', label: 'Clear Chat', description: 'Reset conversation', onSelect: noop },
];

describe('filterPaletteItems', () => {
  test('empty query returns all items in group order', () => {
    const out = filterPaletteItems(ITEMS, '');
    assert.equal(out.length, ITEMS.length);
    assert.equal(out[0]?.id, 'view:chat');
  });

  test('ranks prefix matches before substring and fuzzy matches', () => {
    const out = filterPaletteItems(ITEMS, 'ch');
    assert.equal(out[0]?.id, 'view:chat');
    assert.ok(out.some((i) => i.id === 'action:model')); // switCH
  });

  test('matches case-insensitively on description and group', () => {
    const out = filterPaletteItems(ITEMS, 'telemetry');
    assert.deepEqual(out.map((i) => i.id), ['view:system']);
  });

  test('returns empty array when nothing matches', () => {
    assert.deepEqual(filterPaletteItems(ITEMS, 'zzzzzz'), []);
  });
});

describe('CommandPalette', () => {
  test('renders header, search prompt, and palette items', () => {
    const out = renderToString(
      React.createElement(CommandPalette, {
        items: ITEMS,
        onClose: noop,
        width: 72,
        isActive: false,
        tokens: resolveTokens('truecolor'),
      }),
    );
    assert.match(out, /Command Palette/);
    assert.match(out, /Chat/);
    assert.match(out, /Observatory/);
    assert.match(out, /Esc/);
  });
});
