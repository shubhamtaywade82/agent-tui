import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import { appTokens } from '../../theme.js';
import type { DesignTokens } from '../../design/tokens.js';
import type { ActiveWorkerSnapshot } from '../../toolbox/subagents.js';
import { useListNavigation } from '../ui/hooks/index.js';
import { Card, StatusPill, type PillTone } from '../primitives/index.js';

export interface AgentGraphViewProps {
  rootLabel?: string;
  workers: readonly ActiveWorkerSnapshot[];
  width?: number;
  isActive?: boolean;
  onCancelWorker?: (id: string) => void;
  tokens?: DesignTokens;
}

function workerTone(status: ActiveWorkerSnapshot['status']): PillTone {
  switch (status) {
    case 'running': return 'active';
    case 'completed': return 'success';
    case 'failed': return 'error';
    case 'cancelled': return 'warning';
    case 'queued': return 'queued';
  }
}

export const AgentGraphView: React.FC<AgentGraphViewProps> = ({
  rootLabel = 'main-agent',
  workers,
  width = 96,
  isActive = true,
  onCancelWorker,
  tokens = appTokens,
}) => {
  const nav = useListNavigation({ length: workers.length, isActive });
  const selected = nav.activeIndex >= 0 ? workers[nav.activeIndex] : undefined;

  return (
    <Box flexDirection="column" gap={1} width={width}>
      <Card title="Agent Orchestration Graph" meta={`${workers.length} worker(s)`} width={width} tokens={tokens}>
        <StatusPill tone="active" label={rootLabel} tokens={tokens} />
        {workers.length === 0 ? (
          <Text color={tokens.colors.textMuted}>{'  └─ (no subagent workers spawned in this session)'}</Text>
        ) : (
          workers.map((w, idx) => {
            const branch = idx === workers.length - 1 ? '  └─ ' : '  ├─ ';
            const isSel = idx === nav.activeIndex;
            const secs = (((w.finishedAt ?? Date.now()) - w.startedAt) / 1000).toFixed(1);
            return (
              <Box
                key={w.id}
                flexDirection="row"
                justifyContent="space-between"
                onClick={() => nav.setActiveIndex(idx)}
              >
                <Box flexDirection="row" gap={1}>
                  <Text color={isSel ? tokens.colors.primary : tokens.colors.textMuted}>{branch}</Text>
                  <StatusPill tone={workerTone(w.status)} label={w.id} tokens={tokens} />
                  <Text color={tokens.colors.textMuted}>{`[${w.model ?? 'auto'}] ${secs}s`}</Text>
                </Box>
                <Text color={isSel ? tokens.colors.secondary : tokens.colors.textMuted}>
                  {w.status}
                </Text>
              </Box>
            );
          })
        )}
      </Card>

      {selected ? (
        <Card title={`Node: ${selected.id}`} meta={selected.status} focused width={width} tokens={tokens}>
          <Text color={tokens.colors.textMuted}>{`session: ${selected.sessionId} · model: ${selected.model ?? 'auto'}`}</Text>
          {selected.iterations !== undefined ? (
            <Text color={tokens.colors.textPrimary}>{`iterations: ${selected.iterations}`}</Text>
          ) : null}
          {selected.error ? (
            <StatusPill tone="error" label={selected.error} tokens={tokens} />
          ) : null}
          {selected.status === 'running' && onCancelWorker ? (
            <Box onClick={() => onCancelWorker(selected.id)} marginTop={1}>
              <Text color={tokens.colors.warning} bold>[Cancel worker]</Text>
            </Box>
          ) : null}
        </Card>
      ) : null}
    </Box>
  );
};
