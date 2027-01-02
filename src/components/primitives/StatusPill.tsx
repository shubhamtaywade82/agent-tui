import React from 'react';
import { Text } from '@nemesis-oss/termina-core';
import { appTokens } from '../../theme.js';
import type { DesignTokens } from '../../design/tokens.js';

export type PillTone = 'success' | 'warning' | 'error' | 'active' | 'queued' | 'unavailable';

export interface StatusPillProps {
  tone: PillTone;
  label: string;
  tokens?: DesignTokens;
}

function toneColor(tone: PillTone, tokens: DesignTokens): string | undefined {
  switch (tone) {
    case 'success': return tokens.colors.success;
    case 'warning': return tokens.colors.warning;
    case 'error': return tokens.colors.error;
    case 'active': return tokens.colors.secondary;
    case 'queued': return tokens.colors.textMuted;
    case 'unavailable': return tokens.colors.unknown;
  }
}

export const StatusPill: React.FC<StatusPillProps> = ({ tone, label, tokens = appTokens }) => (
  <Text color={toneColor(tone, tokens)} bold={tone === 'warning' || tone === 'error'}>
    {`${tokens.glyphs[tone]} ${label}`}
  </Text>
);
