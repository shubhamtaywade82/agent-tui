import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import { appTokens } from '../../theme.js';
import type { DesignTokens } from '../../design/tokens.js';
import { Card, StatusPill, type PillTone } from '../primitives/index.js';

export interface MissionTaskItem {
  readonly id: string;
  readonly title: string;
  readonly status: 'pending' | 'in_progress' | 'completed' | 'blocked' | 'cancelled';
  readonly attempts?: number;
  readonly maxAttempts?: number;
  readonly dependencies?: readonly string[];
}

export interface MissionsViewProps {
  tasks: readonly MissionTaskItem[];
  width?: number;
  tokens?: DesignTokens;
}

const COLUMNS: ReadonlyArray<{ key: string; label: string; tone: PillTone; statuses: readonly string[] }> = [
  { key: 'pending', label: 'PENDING', tone: 'queued', statuses: ['pending'] },
  { key: 'active', label: 'ACTIVE', tone: 'active', statuses: ['in_progress'] },
  { key: 'blocked', label: 'BLOCKED', tone: 'warning', statuses: ['blocked'] },
  { key: 'done', label: 'DONE', tone: 'success', statuses: ['completed', 'cancelled'] },
];

export const MissionsView: React.FC<MissionsViewProps> = ({ tasks, width = 100, tokens = appTokens }) => {
  if (tasks.length === 0) {
    return (
      <Card title="Missions" meta="0 tasks" tokens={tokens} width={width}>
        <Text color={tokens.colors.textMuted}>No planned tasks yet. Use /tasks add to create one.</Text>
      </Card>
    );
  }

  const colWidth = Math.max(18, Math.floor((width - 3) / 4));
  return (
    <Box flexDirection="row" gap={1} width={width}>
      {COLUMNS.map((col) => {
        const items = tasks.filter((t) => col.statuses.includes(t.status));
        return (
          <Card key={col.key} title={col.label} meta={String(items.length)} width={colWidth} tokens={tokens}>
            {items.length === 0 ? (
              <Text color={tokens.colors.textMuted}>(empty)</Text>
            ) : (
              items.map((task) => {
                const deps = task.dependencies?.length ? ` ← ${task.dependencies.join(',')}` : '';
                const att = task.attempts !== undefined && task.maxAttempts !== undefined
                  ? ` ${task.attempts}/${task.maxAttempts}`
                  : '';
                return (
                  <Box key={task.id} flexDirection="column" marginTop={0}>
                    <StatusPill tone={col.tone} label={`${task.id}${att}`} tokens={tokens} />
                    <Text color={tokens.colors.textPrimary}>{task.title.slice(0, Math.max(10, colWidth - 4))}</Text>
                    {deps ? <Text color={tokens.colors.textMuted}>{deps}</Text> : null}
                  </Box>
                );
              })
            )}
          </Card>
        );
      })}
    </Box>
  );
};
