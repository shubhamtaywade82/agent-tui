import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useInput } from '@nemesis-oss/termina-core';
import { Divider } from '@nemesis-oss/termina-ui';
import {
  createSupervisorTelemetrySource,
  type RuntimeTelemetrySnapshot,
  type RuntimeTelemetrySource,
  type TelemetrySection,
} from '../runtime/telemetry-source.js';
import { getTaskRuntime } from '../tasks.js';
import { cancelWorker, listActiveWorkers } from '../toolbox/subagents.js';
import { appTokens } from '../theme.js';
import { Card, StatusPill, type PillTone } from './primitives/index.js';
import { AgentGraphView, MissionsView, type MissionTaskItem } from './operations/index.js';
import type { ActivityProjection, ApprovalPolicies } from '../transcript/index.js';
import { CockpitSupervisorView } from './cockpit/CockpitViews.js';

export interface SupervisorCockpitBridge {
  readonly projection: ActivityProjection;
  readonly policies: ApprovalPolicies;
  readonly paused: boolean;
  readonly turn: number;
  readonly sessionAllow: boolean;
  readonly journalSeq: number;
  readonly chainHash: string;
  readonly savedMeta?: { savedAt: number; events: number } | null;
  readonly onPauseToggle?: () => void;
  readonly onCancel?: () => void;
  readonly onNewRun?: () => void;
  readonly onTogglePolicy?: (key: keyof ApprovalPolicies) => void;
  readonly onReplay?: () => void;
  readonly onExportMd?: () => void;
  readonly onExportJson?: () => void;
}

interface SupervisorPanelProps {
  width: number;
  height: number;
  theme?: any;
  isActive?: boolean;
  pollMs?: number;
  source?: RuntimeTelemetrySource;
  cockpit?: SupervisorCockpitBridge;
}

type SubView = 'overview' | 'missions' | 'graph' | 'control';

const SUB_VIEWS: ReadonlyArray<{ key: SubView; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'missions', label: 'Missions' },
  { key: 'graph', label: 'Graph' },
  { key: 'control', label: 'Control' },
];

function statusTone(status: string): PillTone {
  if (status === 'COMPLETED' || status === 'SUCCEEDED') return 'success';
  if (status === 'FAILED') return 'error';
  if (status === 'ESCALATED' || status === 'RETRYING' || status === 'BLOCKED') return 'warning';
  if (status === 'RUNNING' || status === 'ACTIVE') return 'active';
  return 'queued';
}

function truncateMiddle(s: string, max: number): string {
  if (s.length <= max) return s;
  const half = Math.max(2, Math.floor((max - 1) / 2));
  return `${s.slice(0, half)}…${s.slice(-half)}`;
}

function renderSectionNotice<T>(section: TelemetrySection<T>, label: string): React.ReactElement | null {
  if (section.state === 'auth_error') {
    return (
      <StatusPill
        tone="warning"
        label={`${label}: unauthorized — set SUPERVISOR_API_KEY`}
        tokens={appTokens}
      />
    );
  }
  if (section.state === 'error') {
    return (
      <StatusPill
        tone="error"
        label={`${label}: error (${section.message ?? 'unknown'})`}
        tokens={appTokens}
      />
    );
  }
  return null;
}

export const SupervisorPanel: React.FC<SupervisorPanelProps> = ({
  width,
  height,
  isActive = true,
  pollMs = 5_000,
  source: injectedSource,
  cockpit,
}) => {
  const source = useMemo(() => injectedSource ?? createSupervisorTelemetrySource(), [injectedSource]);
  const [subView, setSubView] = useState<SubView>('overview');
  const [snapshot, setSnapshot] = useState<RuntimeTelemetrySnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [workers, setWorkers] = useState(() => listActiveWorkers());
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(async () => {
    setWorkers(listActiveWorkers());
    try {
      const next = await source.snapshot();
      setSnapshot(next);
      setError(null);
    } catch (e) {
      setSnapshot(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [source]);

  useEffect(() => {
    if (!isActive) {
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      return;
    }
    void refresh();
    timerRef.current = setInterval(() => void refresh(), pollMs);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
    };
  }, [isActive, pollMs, refresh]);

  useInput(
    (input) => {
      if (input === '1') setSubView('overview');
      else if (input === '2') setSubView('missions');
      else if (input === '3') setSubView('graph');
      else if (input === '4') setSubView('control');
    },
    { isActive },
  );

  const localTasks = useMemo<MissionTaskItem[]>(() => {
    try {
      return getTaskRuntime().listTasks().map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        attempts: t.attempts,
        maxAttempts: t.maxAttempts,
        dependencies: t.dependencies,
      }));
    } catch {
      return [];
    }
  }, [snapshot, workers, subView]);

  const inner = Math.max(4, height - 2);
  const contentWidth = Math.max(24, width - 2);

  const renderHeader = () => (
    <Box flexDirection="row" justifyContent="space-between" alignItems="center">
      <Box flexDirection="row" gap={2}>
        <Text bold color={appTokens.colors.primary}>SUPERVISOR</Text>
        {SUB_VIEWS.map((v, i) => (
          <Box key={v.key} onClick={() => setSubView(v.key)}>
            <Text
              bold={subView === v.key}
              color={subView === v.key ? appTokens.colors.secondary : appTokens.colors.textMuted}
            >
              {`[${i + 1}] ${v.label}`}
            </Text>
          </Box>
        ))}
      </Box>
      <Text color={appTokens.colors.textMuted}>{source.endpoint}</Text>
    </Box>
  );

  if (subView === 'missions') {
    return (
      <Box width={width} height={inner} flexDirection="column" paddingX={1} gap={1}>
        {renderHeader()}
        <MissionsView tasks={localTasks} width={contentWidth} tokens={appTokens} />
      </Box>
    );
  }

  if (subView === 'graph') {
    return (
      <Box width={width} height={inner} flexDirection="column" paddingX={1} gap={1}>
        {renderHeader()}
        <AgentGraphView
          workers={workers}
          width={contentWidth}
          isActive={isActive && subView === 'graph'}
          onCancelWorker={(id) => {
            cancelWorker(id);
            setWorkers(listActiveWorkers());
          }}
          tokens={appTokens}
        />
      </Box>
    );
  }

  if (subView === 'control') {
    return (
      <Box width={width} height={inner} flexDirection="column" paddingX={1} gap={1}>
        {renderHeader()}
        {cockpit ? (
          <CockpitSupervisorView
            projection={cockpit.projection}
            policies={cockpit.policies}
            paused={cockpit.paused}
            turn={cockpit.turn}
            sessionAllow={cockpit.sessionAllow}
            journalSeq={cockpit.journalSeq}
            chainHash={cockpit.chainHash}
            savedMeta={cockpit.savedMeta}
            onPauseToggle={cockpit.onPauseToggle}
            onCancel={cockpit.onCancel}
            onNewRun={cockpit.onNewRun}
            onTogglePolicy={cockpit.onTogglePolicy}
            onReplay={cockpit.onReplay}
            onExportMd={cockpit.onExportMd}
            onExportJson={cockpit.onExportJson}
          />
        ) : (
          <Card title="Run Control & Journal" width={contentWidth} tokens={appTokens}>
            <Text color={appTokens.colors.textMuted}>Start a transcript session to inspect policies, roster, and journal replay.</Text>
          </Card>
        )}
      </Box>
    );
  }

  if (loading && !snapshot) {
    return (
      <Box width={width} height={inner} flexDirection="column" paddingX={1} gap={1}>
        {renderHeader()}
        <StatusPill tone="active" label="connecting to supervisor…" tokens={appTokens} />
      </Box>
    );
  }

  if (error && !snapshot) {
    return (
      <Box width={width} height={inner} flexDirection="column" paddingX={1} gap={1}>
        {renderHeader()}
        <Card title="Supervisor Unreachable" meta={source.endpoint} width={contentWidth} tokens={appTokens}>
          <StatusPill tone="error" label={truncateMiddle(error, Math.max(20, contentWidth - 6))} tokens={appTokens} />
          <Text color={appTokens.colors.textMuted}>Start with: npm run supervisor:serve</Text>
          <Text color={appTokens.colors.textMuted}>Local Missions [2] and Agent Graph [3] remain available.</Text>
        </Card>
      </Box>
    );
  }

  const snap = snapshot!;
  const runCapTone = snap.runCap.mode === 'unbounded_warning' ? 'warning' : 'success';
  const goalCapTone = snap.goalCap.mode === 'unbounded_warning' ? 'warning' : 'success';
  const metrics = snap.metrics.data;

  return (
    <Box width={width} height={inner} flexDirection="column" paddingX={1} gap={1}>
      {renderHeader()}
      <Box flexDirection="row" gap={2} flexWrap="wrap">
        <StatusPill
          tone={snap.healthy ? 'success' : 'error'}
          label={snap.healthy ? 'healthy' : 'down'}
          tokens={appTokens}
        />
        <Text color={appTokens.colors.textMuted}>{`retrieval: ${snap.retrievalMode ?? '—'}`}</Text>
        <StatusPill tone={runCapTone} label={`run ${snap.runCap.label}`} tokens={appTokens} />
        <StatusPill tone={goalCapTone} label={`goal ${snap.goalCap.label}`} tokens={appTokens} />
      </Box>

      {snap.metrics.state === 'ok' && metrics ? (
        <Text color={appTokens.colors.textMuted}>
          {`metrics: runs ${metrics.runsTotal} (ok ${metrics.runsSucceeded} / fail ${metrics.runsFailed}) · tools ${metrics.toolCallsTotal} (sim ${metrics.toolCallsSimulated}) · avg ${Math.round(metrics.latencyAvgMs)}ms`}
        </Text>
      ) : (
        renderSectionNotice(snap.metrics, 'metrics')
      )}

      <Divider title={`Recent runs (${snap.runs.data.length})`} />
      {renderSectionNotice(snap.runs, 'runs') ?? (
        snap.runs.data.length === 0 ? (
          <Text color={appTokens.colors.textMuted}>(none yet)</Text>
        ) : (
          snap.runs.data.slice(0, 5).map((r) => (
            <Box key={r.runId} flexDirection="row" gap={1}>
              <StatusPill tone={statusTone(r.status)} label={r.status.padEnd(10)} tokens={appTokens} />
              <Text color={appTokens.colors.textMuted}>{truncateMiddle(r.runId, 12)}</Text>
              <Text color={appTokens.colors.textPrimary}>{(r.intent ?? '-').padEnd(14)}</Text>
              <Text color={appTokens.colors.textMuted}>{r.updatedAt.slice(0, 19)}</Text>
            </Box>
          ))
        )
      )}

      <Divider title={`Goal chains (${snap.goals.data.length})`} />
      {renderSectionNotice(snap.goals, 'goals') ?? (
        snap.goals.data.length === 0 ? (
          <Text color={appTokens.colors.textMuted}>(none yet)</Text>
        ) : (
          snap.goals.data.slice(0, 4).map((g) => (
            <Box key={g.goalId} flexDirection="row" gap={1}>
              <StatusPill tone={statusTone(g.status)} label={g.status.padEnd(8)} tokens={appTokens} />
              <Text color={appTokens.colors.textMuted}>{truncateMiddle(g.goalId, 12)}</Text>
              <Text color={appTokens.colors.textPrimary}>{truncateMiddle(g.title, Math.max(12, contentWidth - 36))}</Text>
              {g.taskCount !== undefined ? (
                <Text color={appTokens.colors.textMuted}>{`(${g.taskCount} tasks)`}</Text>
              ) : null}
            </Box>
          ))
        )
      )}
    </Box>
  );
};

export default SupervisorPanel;
