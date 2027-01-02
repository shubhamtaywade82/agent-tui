/**
 * src/components/cockpit/SessionStrip.tsx
 *
 * Compact session status bar matching mock-tui/index.html:
 * SESSION · RUN · PROVIDER · MODEL · PLAN ▰▰▱▱ · QUEUED · [MISSION] [INSPECT] · STATUS · ⏱ MM:SS
 */
import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import type { RunStatus } from '../../transcript/index.js';
import { formatClockMmSs } from '../../hooks/useCockpitClock.js';
import { appAccents } from '../../theme.js';

export interface SessionStripProps {
  readonly sessionName: string;
  readonly runNumber: number;
  readonly providerName: string;
  readonly modelName: string;
  readonly planDone: number;
  readonly planTotal: number;
  readonly queueLength: number;
  readonly status: RunStatus;
  readonly elapsedMs: number;
  readonly width: number;
  readonly onToggleMission?: () => void;
  readonly onToggleInspector?: () => void;
}

function statusMeta(status: RunStatus): { label: string; color: string; dot: string } {
  switch (status) {
    case 'booting': return { label: 'BOOTING', color: appAccents.amber, dot: '○' };
    case 'running': return { label: 'RUNNING', color: appAccents.cyan, dot: '●' };
    case 'paused': return { label: 'PAUSED', color: appAccents.amber, dot: '⏸' };
    case 'awaiting': return { label: 'AWAITING', color: appAccents.magenta, dot: '⚠' };
    case 'stalled': return { label: 'STALLED', color: appAccents.red, dot: '!' };
    case 'success': return { label: 'SUCCESS', color: appAccents.green, dot: '✓' };
    case 'cancelled': return { label: 'CANCELLED', color: appAccents.red, dot: '⊘' };
  }
}

export const SessionStrip: React.FC<SessionStripProps> = ({
  sessionName,
  runNumber,
  providerName,
  modelName,
  planDone,
  planTotal,
  queueLength,
  status,
  elapsedMs,
  width,
  onToggleMission,
  onToggleInspector,
}) => {
  const st = statusMeta(status);
  const planBar = planTotal > 0 ? `${'▰'.repeat(planDone)}${'▱'.repeat(Math.max(0, planTotal - planDone))} ${planDone}/${planTotal}` : '';
  const showMeta = width >= 100;
  const showToggles = width < 140;

  return (
    <Box width={width} paddingX={1} flexDirection="row" justifyContent="space-between" alignItems="center">
      <Box flexDirection="row" gap={2} alignItems="center">
        <Text dimColor>SESSION <Text color="white" bold>{sessionName}</Text></Text>
        <Text dimColor>RUN <Text color={appAccents.green} bold>{`#A${runNumber}`}</Text></Text>
        {showMeta ? <Text dimColor>PROVIDER <Text color="cyan">{providerName}</Text></Text> : null}
        {showMeta ? <Text dimColor>MODEL <Text color="white">{modelName || 'auto'}</Text></Text> : null}
        {planBar ? <Text dimColor>PLAN <Text color={appAccents.green}>{planBar}</Text></Text> : null}
        {queueLength > 0 ? <Text color={appAccents.amber} bold>{`⏳ ${queueLength} queued`}</Text> : null}
      </Box>
      <Box flexDirection="row" gap={2} alignItems="center">
        {showToggles && onToggleMission ? (
          <Box onClick={onToggleMission}><Text color={appAccents.cyan}>[MISSION]</Text></Box>
        ) : null}
        {showToggles && onToggleInspector ? (
          <Box onClick={onToggleInspector}><Text color={appAccents.cyan}>[INSPECT]</Text></Box>
        ) : null}
        <Text color={st.color} bold>{`${st.dot} ${st.label}`}</Text>
        <Text dimColor>{`⏱ ${formatClockMmSs(elapsedMs)}`}</Text>
      </Box>
    </Box>
  );
};
