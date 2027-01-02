import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import { appTokens } from '../../theme.js';
import type { DesignTokens } from '../../design/tokens.js';

export type TelemetryState = 'live' | 'estimated' | 'unavailable' | 'na';

export interface MetricTileProps {
  label: string;
  value: string;
  detail?: string;
  state?: TelemetryState;
  width?: number;
  tokens?: DesignTokens;
}

export const MetricTile: React.FC<MetricTileProps> = ({
  label,
  value,
  detail,
  state = 'live',
  width,
  tokens = appTokens,
}) => {
  const displayValue = state === 'estimated' ? `~${value}` : value;
  const valueColor = state === 'unavailable' || state === 'na'
    ? tokens.colors.unknown
    : tokens.colors.textPrimary;

  return (
    <Box
      flexDirection="column"
      width={width}
      paddingX={1}
      borderStyle="single"
      borderColor={tokens.colors.borderSubtle}
    >
      <Text color={tokens.colors.textMuted}>{label}</Text>
      {state === 'unavailable' ? (
        <Text color={valueColor}>{`${tokens.glyphs.unavailable} unavailable`}</Text>
      ) : (
        <Text bold color={valueColor}>{displayValue}</Text>
      )}
      {detail ? <Text color={tokens.colors.textMuted}>{detail}</Text> : null}
    </Box>
  );
};
