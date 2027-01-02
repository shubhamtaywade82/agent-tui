import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import { appTokens } from '../../theme.js';
import type { DesignTokens } from '../../design/tokens.js';

export interface CardProps {
  title?: string;
  meta?: string;
  focused?: boolean;
  width?: number;
  tokens?: DesignTokens;
  children: React.ReactNode;
}

export const Card: React.FC<CardProps> = ({
  title,
  meta,
  focused = false,
  width,
  tokens = appTokens,
  children,
}) => (
  <Box
    flexDirection="column"
    width={width}
    paddingX={1}
    borderStyle={focused ? 'round' : 'single'}
    borderColor={focused ? tokens.colors.borderFocus : tokens.colors.borderSubtle}
  >
    {(title || meta) ? (
      <Box flexDirection="row" justifyContent="space-between" width="100%">
        <Text bold color={focused ? tokens.colors.primary : tokens.colors.textPrimary}>
          {title ?? ''}
        </Text>
        {meta ? <Text color={tokens.colors.textMuted}>{meta}</Text> : null}
      </Box>
    ) : null}
    {children}
  </Box>
);
