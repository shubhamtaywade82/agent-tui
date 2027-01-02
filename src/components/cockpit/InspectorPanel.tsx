/**
 * src/components/cockpit/InspectorPanel.tsx
 *
 * Right cockpit column: correlated journal chain for the selected activity,
 * lifecycle timestamps, args/result/output preview, actions, and honest
 * run metrics marked ● measured / ◆ estimated.
 */
import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import type { ActivityProjection, JournalRecord, TranscriptEvent } from '../../transcript/index.js';
import { formatMsDuration, formatTimeHmsMs } from '../../hooks/useCockpitClock.js';
import { appAccents } from '../../theme.js';

export interface InspectorPanelProps {
  readonly projection: ActivityProjection;
  readonly events: readonly TranscriptEvent[];
  readonly records: readonly JournalRecord[];
  readonly selectedActivityId: string | null;
  readonly width: number;
  readonly height?: number;
  readonly onOpenArtifact?: (title: string, text: string) => void;
  readonly onCopyJson?: (activityId: string) => void;
  readonly onViewInTrace?: (activityId: string) => void;
}

function eventTitle(ev: TranscriptEvent): string {
  switch (ev.kind) {
    case 'tool': return ev.name;
    case 'file_op': return ev.path;
    case 'user': return 'User message';
    case 'assistant': return 'Assistant response';
    case 'subagent': return `Subagents (${ev.workers.length})`;
    case 'elicitation': return `Approval · ${ev.action ?? ev.toolName}`;
    case 'plan': return `Plan · ${ev.taskId}`;
    case 'phase': return `Phase ${ev.n} · ${ev.title}`;
    case 'error': return ev.title ?? ev.category;
    case 'run': return `Run ${ev.phase}`;
    default: return ev.kind;
  }
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  projection,
  events,
  records,
  selectedActivityId,
  width,
  height,
  onOpenArtifact,
  onCopyJson,
  onViewInTrace,
}) => {
  const inner = Math.max(18, width - 4);
  const selectedEv = selectedActivityId
    ? events.find((e) => (e.activityId ?? `evt_${e.id}`) === selectedActivityId)
    : undefined;
  const correlated = selectedActivityId
    ? records.filter((r) => r.activityId === selectedActivityId)
    : [];
  const firstRec = correlated[0];
  const lastRec = correlated[correlated.length - 1];
  const m = projection.metrics;
  const tps = m.elapsedMs > 0 && m.outputTokens > 0 ? (m.outputTokens / (m.elapsedMs / 1000)).toFixed(1) : '0.0';
  const tokMark = m.tokenProvenance === 'measured' ? '●' : '◆';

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
      <Text bold color={appAccents.green}>┤ EVENT INSPECTOR ├</Text>

      <Box flexDirection="column">
        <Text color={appAccents.muted} bold>SELECTED EVENT</Text>
        {!selectedEv ? (
          <Text dimColor>select any card, trace row, or waterfall bar</Text>
        ) : (
          <Box flexDirection="column">
            <Text bold color={appAccents.amber}>{eventTitle(selectedEv).slice(0, inner)}</Text>
            <Text dimColor>{`kind: ${selectedEv.kind}`}</Text>
            {firstRec ? (
              <Text dimColor>
                {`event: ${firstRec.eventId}${correlated.length > 1 && lastRec ? ` → ${lastRec.eventId}` : ''}`}
              </Text>
            ) : null}
            {firstRec ? (
              <Text dimColor>
                {`seq: #${String(firstRec.seq).padStart(4, '0')}${correlated.length > 1 && lastRec ? `–#${String(lastRec.seq).padStart(4, '0')}` : ''}`}
              </Text>
            ) : null}
            {selectedEv.turnId ? <Text dimColor>{`turn: ${selectedEv.turnId}`}</Text> : null}
            <Text dimColor>{`agent: ${selectedEv.agentId ?? 'main'}`}</Text>
            <Text dimColor>{`started: ${formatTimeHmsMs(selectedEv.timestamp)}`}</Text>
            {'durationMs' in selectedEv && selectedEv.durationMs !== undefined ? (
              <Text dimColor>{`duration: ${formatMsDuration(selectedEv.durationMs)}`}</Text>
            ) : null}
            {correlated.length > 0 ? (
              <Box flexDirection="column">
                <Text color={appAccents.muted}>LIFECYCLE</Text>
                {correlated.slice(0, 6).map((r) => (
                  <Text key={r.seq} dimColor>{`${formatTimeHmsMs(r.ts)} ${r.kind}`.slice(0, inner)}</Text>
                ))}
              </Box>
            ) : null}
            {selectedEv.kind === 'tool' && selectedEv.output && onOpenArtifact ? (
              <Box onClick={() => onOpenArtifact(selectedEv.name, selectedEv.output!)}>
                <Text color={appAccents.cyan}>[⤢ FULL OUTPUT]</Text>
              </Box>
            ) : null}
            {selectedEv.kind === 'file_op' && selectedEv.diff && onOpenArtifact ? (
              <Box onClick={() => onOpenArtifact(selectedEv.path, selectedEv.diff!)}>
                <Text color={appAccents.cyan}>[⤢ VIEW DIFF]</Text>
              </Box>
            ) : null}
            <Box flexDirection="row" gap={1}>
              {onCopyJson && selectedActivityId ? (
                <Box onClick={() => onCopyJson(selectedActivityId)}><Text color={appAccents.green}>[⧉ JSON]</Text></Box>
              ) : null}
              {onViewInTrace && selectedActivityId ? (
                <Box onClick={() => onViewInTrace(selectedActivityId)}><Text color={appAccents.cyan}>[▤ TRACE]</Text></Box>
              ) : null}
            </Box>
          </Box>
        )}
      </Box>

      <Box flexDirection="column">
        <Text color={appAccents.muted} bold>RUN METRICS</Text>
        <Box flexDirection="row" justifyContent="space-between"><Text dimColor>{`input ${tokMark}`}</Text><Text>{m.inputTokens.toLocaleString()}</Text></Box>
        <Box flexDirection="row" justifyContent="space-between"><Text dimColor>{`output ${tokMark}`}</Text><Text>{m.outputTokens.toLocaleString()}</Text></Box>
        <Box flexDirection="row" justifyContent="space-between"><Text dimColor>context ◆</Text><Text>{m.contextPct !== null ? `${m.contextPct}%` : 'n/a'}</Text></Box>
        <Box flexDirection="row" justifyContent="space-between"><Text dimColor>tool calls ●</Text><Text>{m.toolCalls}</Text></Box>
        <Box flexDirection="row" justifyContent="space-between"><Text dimColor>model turns ●</Text><Text>{m.modelTurns}</Text></Box>
        <Box flexDirection="row" justifyContent="space-between"><Text dimColor>files applied</Text><Text>{m.filesModified}</Text></Box>
        <Box flexDirection="row" justifyContent="space-between">
          <Text dimColor>tests</Text>
          <Text color={m.testsFail > 0 ? appAccents.red : appAccents.green}>{`${m.testsPass} ✓${m.testsFail > 0 ? ` · ${m.testsFail} ✗` : ''}`}</Text>
        </Box>
        <Box flexDirection="row" justifyContent="space-between">
          <Text dimColor>errors</Text>
          <Text color={m.errors > 0 ? appAccents.red : appAccents.green}>{m.errors}</Text>
        </Box>
        <Box flexDirection="row" justifyContent="space-between"><Text dimColor>throughput ◆</Text><Text>{`${tps} tok/s`}</Text></Box>
        <Text dimColor>● measured  ◆ estimated</Text>
      </Box>
    </Box>
  );
};
