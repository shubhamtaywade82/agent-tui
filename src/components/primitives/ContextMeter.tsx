import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import { appTokens } from '../../theme.js';
import type { DesignTokens } from '../../design/tokens.js';

export interface ContextMeterProps {
  usedTokens: number;
  windowTokens: number;
  estimated?: boolean;
  barWidth?: number;
  compactThreshold?: number;
  tokens?: DesignTokens;
}

function formatK(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

export const ContextMeter: React.FC<ContextMeterProps> = ({
  usedTokens,
  windowTokens,
  estimated = false,
  barWidth = 10,
  compactThreshold = 0.8,
  tokens = appTokens,
}) => {
  const safeWindow = Math.max(1, windowTokens);
  const ratio = Math.max(0, Math.min(1, usedTokens / safeWindow));
  const pct = Math.round(ratio * 100);
  const filled = Math.round(ratio * barWidth);
  const isHigh = ratio >= compactThreshold;
  const barColor = ratio >= 0.95
    ? tokens.colors.error
    : isHigh
      ? tokens.colors.warning
      : tokens.colors.secondary;
  const prefix = estimated ? '~' : '';

  return (
    <Box flexDirection="row" gap={1}>
      <Text color={tokens.colors.textMuted}>ctx</Text>
      <Text color={barColor}>{'█'.repeat(filled)}</Text>
      <Text color={tokens.colors.borderSubtle}>{'░'.repeat(Math.max(0, barWidth - filled))}</Text>
      <Text color={isHigh ? barColor : tokens.colors.textPrimary}>
        {`${isHigh ? `${tokens.glyphs.warning} ` : ''}${prefix}${pct}%`}
      </Text>
      <Text color={tokens.colors.textMuted}>{`${formatK(usedTokens)}/${formatK(safeWindow)}`}</Text>
    </Box>
  );
};
