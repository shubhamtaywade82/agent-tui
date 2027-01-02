/**
 * src/components/cockpit/MissionPanel.tsx
 *
 * Left cockpit column: execution plan checklist, agent roster, tools/MCP
 * counters, estimated context meter, run controls, and journal chain hash.
 */
import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import type { ActivityProjection } from '../../transcript/index.js';
import { appAccents } from '../../theme.js';

export interface MissionPanelProps {
  readonly projection: ActivityProjection;
  readonly journalSeq: number;
  readonly chainHash: string;
  readonly lessonCount?: number;
  readonly paused: boolean;
  readonly width: number;
  readonly height?: number;
  readonly spinnerFrame?: string;
  readonly onPauseToggle?: () => void;
  readonly onCancel?: () => void;
  readonly onNewRun?: () => void;
}

function bar(pct: number, width: number): string {
  const safe = Math.max(1, width);
  const clamped = Math.max(0, Math.min(100, pct));
  const filled = Math.round((clamped / 100) * safe);
  return `${'█'.repeat(filled)}${'░'.repeat(Math.max(0, safe - filled))}`;
}

export const MissionPanel: React.FC<MissionPanelProps> = ({
  projection,
  journalSeq,
  chainHash,
  lessonCount = 0,
  paused,
  width,
  height,
  spinnerFrame = '⠋',
  onPauseToggle,
  onCancel,
  onNewRun,
}) => {
  const inner = Math.max(16, width - 4);
  const doneCount = projection.plan.filter((t) => t.status === 'completed').length;
  const planPct = projection.plan.length > 0 ? Math.round((doneCount / projection.plan.length) * 100) : 0;
  const ctxPct = projection.metrics.contextPct ?? 0;
  const tc = projection.metrics.toolCounts;

  const toolRows: ReadonlyArray<readonly [string, number]> = [
    ['filesystem', tc.fs],
    ['shell', tc.shell],
    ['search', tc.search],
    ['verify', tc.verification],
    ['mcp', tc.mcp],
  ];

  return (
    <Box
      flexDirection="column"
      width={width}
      height={height}
      borderStyle="single"
      borderColor={appAccents.greenDim}
      paddingX={1}
      gap={1}
    >
      <Text bold color={appAccents.green}>┤ MISSION ├</Text>

      <Box flexDirection="column">
        <Text color={appAccents.muted} bold>EXECUTION PLAN</Text>
        {projection.plan.length === 0 ? (
          <Text dimColor>awaiting plan…</Text>
        ) : (
          <>
            {projection.plan.slice(0, 6).map((t, i) => {
              const icon = t.status === 'completed' ? '✓' : t.status === 'in_progress' ? spinnerFrame : t.status === 'blocked' ? '✗' : '○';
              const color = t.status === 'completed' ? appAccents.green : t.status === 'in_progress' ? appAccents.cyan : t.status === 'blocked' ? appAccents.red : appAccents.muted;
              return (
                <Text key={t.taskId} color={color} wrap="truncate-end">
                  {`${icon} ${i + 1}. ${t.title}`.slice(0, inner)}
                </Text>
              );
            })}
            <Text color={appAccents.green}>{bar(planPct, Math.min(18, inner))}</Text>
            <Text dimColor>{`progress ${doneCount}/${projection.plan.length}`}</Text>
          </>
        )}
      </Box>

      <Box flexDirection="column">
        <Text color={appAccents.muted} bold>AGENTS</Text>
        {projection.agents.length === 0 ? (
          <Text dimColor>runtime idle</Text>
        ) : (
          projection.agents.slice(0, 5).map((a) => {
            const color = a.status === 'running' ? appAccents.cyan : a.status === 'completed' ? appAccents.green : a.status === 'cancelled' || a.status === 'interrupted' ? appAccents.red : appAccents.muted;
            const icon = a.status === 'running' ? spinnerFrame : a.status === 'completed' ? '✓' : '●';
            return (
              <Box key={a.id} flexDirection="row" justifyContent="space-between">
                <Text color={color}>{`${icon} ${a.name}`.slice(0, Math.max(8, inner - 9))}</Text>
                <Text color={color}>{a.status}</Text>
              </Box>
            );
          })
        )}
      </Box>

      <Box flexDirection="column">
        <Text color={appAccents.muted} bold>TOOLS · MCP</Text>
        {toolRows.map(([label, count]) => (
          <Box key={label} flexDirection="row" justifyContent="space-between">
            <Text color={count > 0 ? appAccents.green : appAccents.dim}>{`${count > 0 ? '✓' : '·'} ${label}`}</Text>
            <Text dimColor>{count > 0 ? `${count} call${count > 1 ? 's' : ''}` : 'idle'}</Text>
          </Box>
        ))}
      </Box>

      <Box flexDirection="column">
        <Text color={appAccents.muted} bold>CONTEXT <Text color={appAccents.amber}>◆ est</Text></Text>
        <Text color={appAccents.cyan}>{bar(ctxPct, Math.min(18, inner))}</Text>
        <Text dimColor>
          {projection.metrics.contextPct !== null
            ? `${projection.metrics.contextPct}% · peak ${projection.metrics.contextPeakPct ?? ctxPct}%`
            : 'window n/a'}
        </Text>
      </Box>

      <Box flexDirection="column">
        <Text color={appAccents.muted} bold>RUN CONTROL</Text>
        <Box flexDirection="row" gap={1}>
          {onPauseToggle ? (
            <Box onClick={onPauseToggle}><Text color={appAccents.cyan}>{paused ? '[▶]' : '[⏸]'}</Text></Box>
          ) : null}
          {onCancel ? (
            <Box onClick={onCancel}><Text color={appAccents.red}>[⏹]</Text></Box>
          ) : null}
          {onNewRun ? (
            <Box onClick={onNewRun}><Text color={appAccents.amber}>[↻]</Text></Box>
          ) : null}
        </Box>
        <Text dimColor>{`${projection.runId ?? 'local'} · ${journalSeq} evt`}</Text>
        <Text dimColor>hash <Text color={appAccents.amber}>{chainHash}</Text></Text>
        {lessonCount > 0 ? (
          <Text dimColor>lessons <Text color={appAccents.violet}>{lessonCount}</Text></Text>
        ) : null}
      </Box>
    </Box>
  );
};
