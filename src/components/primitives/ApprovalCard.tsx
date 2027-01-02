import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import { appTokens } from '../../theme.js';
import type { DesignTokens } from '../../design/tokens.js';
import { canRememberForSession } from '../../transcript/elicitation-policy.js';
import type { ElicitationChoice } from '../../transcript/types.js';
import { StatusPill, type PillTone } from './StatusPill.js';

export type ApprovalRisk = 'low' | 'medium' | 'high' | 'critical';

export interface ApprovalCardProps {
  toolName: string;
  preview: string;
  onResolve: (choice: ElicitationChoice) => void;
  server?: string;
  riskLevel?: ApprovalRisk;
  expiresAt?: number;
  nowMs?: number;
  width?: number;
  tokens?: DesignTokens;
}

function formatRemaining(expiresAt: number, nowMs: number): string {
  const secs = Math.max(0, Math.floor((expiresAt - nowMs) / 1000));
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function riskTone(risk: ApprovalRisk): PillTone {
  return risk === 'critical' || risk === 'high' ? 'error' : 'warning';
}

export const ApprovalCard: React.FC<ApprovalCardProps> = ({
  toolName,
  preview,
  onResolve,
  server,
  riskLevel = 'medium',
  expiresAt,
  nowMs,
  width,
  tokens = appTokens,
}) => {
  const allowSession = canRememberForSession(toolName);
  const timer = expiresAt !== undefined ? formatRemaining(expiresAt, nowMs ?? Date.now()) : undefined;
  const headerMeta = [server ? `server: ${server}` : undefined, timer ? `expires ${timer}` : undefined]
    .filter(Boolean)
    .join(' · ');

  return (
    <Box
      flexDirection="column"
      width={width}
      paddingX={1}
      borderStyle="round"
      borderColor={riskLevel === 'critical' ? tokens.colors.error : tokens.colors.warning}
    >
      <Box flexDirection="row" justifyContent="space-between" width="100%">
        <Box flexDirection="row" gap={1}>
          <StatusPill tone={riskTone(riskLevel)} label={`APPROVAL: ${toolName}`} tokens={tokens} />
          <Text color={tokens.colors.textMuted}>{`risk: ${riskLevel.toUpperCase()}`}</Text>
        </Box>
        {headerMeta ? <Text color={tokens.colors.textMuted}>{headerMeta}</Text> : null}
      </Box>

      <Box marginTop={0}>
        <Text color={tokens.colors.textPrimary}>{preview.slice(0, 600)}</Text>
      </Box>

      <Box flexDirection="row" gap={2} marginTop={1} alignItems="center">
        <Box onClick={() => onResolve('allow_once')} borderStyle="round" borderColor={tokens.colors.success} paddingX={1}>
          <Text color={tokens.colors.success} bold>{`${tokens.glyphs.success} Allow once [Y]`}</Text>
        </Box>
        {allowSession ? (
          <Box onClick={() => onResolve('allow_session')} borderStyle="round" borderColor={tokens.colors.secondary} paddingX={1}>
            <Text color={tokens.colors.secondary} bold>{`${tokens.glyphs.active} Allow session [S]`}</Text>
          </Box>
        ) : null}
        <Box onClick={() => onResolve('deny')} borderStyle="round" borderColor={tokens.colors.error} paddingX={1}>
          <Text color={tokens.colors.error} bold>{`${tokens.glyphs.error} Deny [N]`}</Text>
        </Box>
        {!allowSession ? (
          <Text color={tokens.colors.textMuted}>(session allow disabled)</Text>
        ) : null}
      </Box>
    </Box>
  );
};
