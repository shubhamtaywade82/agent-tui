import React, { useMemo, useState } from 'react';
import { Box, Text, useInput } from '@nemesis-oss/termina-core';
import { ClickableSelect } from '../ui/clickable-select/index.js';
import { useListNavigation } from '../ui/hooks/index.js';
import { Card } from '../primitives/Card.js';
import { appTokens, myTheme } from '../../theme.js';
import type { DesignTokens } from '../../design/tokens.js';
import { filterPaletteItems, type PaletteItem } from './filter.js';

export interface CommandPaletteProps {
  items: readonly PaletteItem[];
  onClose: () => void;
  width?: number;
  isActive?: boolean;
  tokens?: DesignTokens;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  items,
  onClose,
  width = 72,
  isActive = true,
  tokens = appTokens,
}) => {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => filterPaletteItems(items, query), [items, query]);

  const nav = useListNavigation({
    length: filtered.length,
    isActive,
    onEscape: onClose,
    onSelect: (index) => {
      const target = filtered[index];
      if (!target) return;
      onClose();
      target.onSelect();
    },
  });

  useInput(
    (input, key) => {
      if (key.backspace || key.delete) {
        setQuery((q) => q.slice(0, -1));
        nav.setActiveIndex(0);
        return;
      }
      if (!key.ctrl && !key.meta && !key.return && !key.escape && !key.tab && !key.upArrow && !key.downArrow && input) {
        setQuery((q) => q + input);
        nav.setActiveIndex(0);
      }
    },
    { isActive },
  );

  const selectOptions = filtered.map((item) => ({
    label: `${item.label}${item.description ? ` — ${item.description}` : ''}`,
    value: item.id,
    icon: `[${item.group[0]}]`,
    shortcut: item.shortcut,
  }));

  return (
    <Card title="Command Palette" meta={`${filtered.length}/${items.length}`} focused width={width} tokens={tokens}>
      <Box flexDirection="row" marginBottom={1}>
        <Text color={tokens.colors.secondary} bold>{'❯ '}</Text>
        <Text color={query ? tokens.colors.textPrimary : tokens.colors.textMuted}>
          {query || 'Type to jump to views, models, actions, or commands...'}
        </Text>
      </Box>
      {filtered.length === 0 ? (
        <Text color={tokens.colors.textMuted}>{`${tokens.glyphs.unavailable} No matching commands`}</Text>
      ) : (
        <ClickableSelect
          options={selectOptions}
          activeIndex={nav.activeIndex}
          onActiveChange={nav.setActiveIndex}
          onSelect={(value) => {
            const target = filtered.find((i) => i.id === value);
            if (!target) return;
            onClose();
            target.onSelect();
          }}
          visibleOptionCount={8}
          color={tokens.colors.textPrimary}
          theme={myTheme}
        />
      )}
      <Box marginTop={1} onClick={onClose}>
        <Text color={tokens.colors.textMuted}>[↑/↓ Navigate • Enter/Click Run • Esc Close]</Text>
      </Box>
    </Card>
  );
};
