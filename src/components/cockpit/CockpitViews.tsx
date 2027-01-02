/**
 * src/components/cockpit/CockpitViews.tsx
 *
 * Pure derived views over the single normalized journal + ActivityProjection:
 *   - TraceView             (raw journal wire rows + filter)
 *   - ChatProjectionView    (conversation + clickable activity jump chips)
 *   - CockpitGenUIView      (6 derived dashboard widgets)
 *   - CockpitObservatoryView(waterfall, 60s sparkline, tokens/turn, event mix)
 *   - CockpitSupervisorView (run control, policies, roster, journal replay/export)
 */
import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import { Sparkline } from '@nemesis-oss/termina-ui';
import type {
  ActivityProjection,
  ApprovalPolicies,
  JournalRecord,
  TranscriptEvent,
} from '../../transcript/index.js';
import { formatClockMmSs, formatMsDuration, formatTimeHms, formatTimeHmsMs } from '../../hooks/useCockpitClock.js';
import { appAccents } from '../../theme.js';
import { normalizeWaterfallItems, type WaterfallItem } from '../TurnStreamPanels.js';

function kindColor(kind: string): string {
  if (kind.startsWith('tool')) return appAccents.green;
  if (kind.startsWith('subagent') || kind.startsWith('elicitation')) return appAccents.magenta;
  if (kind.startsWith('file')) return appAccents.violet;
  if (kind === 'error' || kind === 'run.cancelled') return appAccents.red;
  if (kind === 'phase' || kind === 'note' || kind === 'run') return appAccents.amber;
  if (kind === 'usage' || kind === 'model_route' || kind === 'context_update') return appAccents.blue;
  return appAccents.cyan;
}

function traceDetail(rec: JournalRecord): string {
  const a = rec.action;
  if (a.type === 'add') {
    const ev = a.ev;
    switch (ev.kind) {
      case 'tool': return `${ev.name} [${ev.status}]`;
      case 'file_op': return `${ev.op} ${ev.path} (${ev.status ?? 'proposed'})`;
      case 'plan': return `${ev.taskId} → ${ev.status}`;
      case 'usage': return `${ev.scope} +${ev.tokens} tok ●`;
      case 'model_route': return `${ev.model} · ${ev.reason}`;
      case 'context_update': return `window ${ev.pct}% ◆`;
      case 'user': return ev.text.slice(0, 48);
      case 'assistant': return ev.streaming ? 'stream start' : `complete (${ev.text.length}ch)`;
      case 'note': return ev.text.slice(0, 48);
      case 'phase': return `◈ ${ev.n}. ${ev.title}`;
      case 'elicitation': return `${ev.toolName} → ${ev.choice ?? 'awaiting'}`;
      case 'run': return `${ev.phase} (${ev.status})`;
      default: return ev.kind;
    }
  }
  if (a.type === 'append') return `id=${a.id} +${a.delta.length}ch`;
  if (a.type === 'patch') return `id=${a.id} ${Object.keys(a.patch).join(',')}`;
  if (a.type === 'finish') return `id=${a.id} ${a.durationMs !== undefined ? `${a.durationMs}ms` : 'done'}`;
  return a.type;
}

/* ------------------------------------------------------------------ *
 * TraceView
 * ------------------------------------------------------------------ */

export interface TraceViewProps {
  readonly records: readonly JournalRecord[];
  readonly filter?: string;
  readonly selectedActivityId?: string | null;
  readonly height?: number;
  readonly onSelectActivity?: (activityId: string) => void;
}

export const TraceView: React.FC<TraceViewProps> = ({
  records,
  filter = '',
  selectedActivityId,
  height = 20,
  onSelectActivity,
}) => {
  const q = filter.trim().toLowerCase();
  const filtered = q
    ? records.filter((r) => `${r.seq} ${r.kind} ${r.activityId ?? ''} ${traceDetail(r)}`.toLowerCase().includes(q))
    : records;
  const visible = filtered.slice(-Math.max(1, height - 1));

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text dimColor>{`TRACE · ${filtered.length}/${records.length} rows${q ? ` (filter: ${q})` : ''}`}</Text>
      {visible.length === 0 ? (
        <Text dimColor>(no matching journal records)</Text>
      ) : (
        visible.map((r) => {
          const isSel = Boolean(selectedActivityId && r.activityId === selectedActivityId);
          return (
            <Box
              key={r.seq}
              flexDirection="row"
              gap={1}
              onClick={() => r.activityId && onSelectActivity?.(r.activityId)}
            >
              <Text color={isSel ? appAccents.amber : appAccents.muted}>{formatTimeHmsMs(r.ts)}</Text>
              <Text dimColor>{`#${String(r.seq).padStart(4, '0')}`}</Text>
              <Text color={kindColor(r.kind)} bold={isSel}>{r.kind.padEnd(14).slice(0, 14)}</Text>
              <Text color={isSel ? appAccents.amber : undefined}>{traceDetail(r)}</Text>
            </Box>
          );
        })
      )}
    </Box>
  );
};

/* ------------------------------------------------------------------ *
 * ChatProjectionView
 * ------------------------------------------------------------------ */

interface Chip {
  readonly label: string;
  readonly activityId: string;
  readonly color: string;
}

function chipForEvent(ev: TranscriptEvent): Chip | null {
  const activityId = ev.activityId ?? `evt_${ev.id}`;
  if (ev.kind === 'tool') {
    const icon = ev.status === 'success' ? '✓' : ev.status === 'fail_expected' ? '⚠' : ev.status === 'error' ? '✗' : '◌';
    return { label: `${icon} ${ev.name}`, activityId, color: ev.status === 'error' ? appAccents.red : ev.status === 'fail_expected' ? appAccents.amber : appAccents.green };
  }
  if (ev.kind === 'file_op') return { label: `✎ ${ev.path.split('/').pop()}`, activityId, color: appAccents.violet };
  if (ev.kind === 'subagent') return { label: `${ev.workers.length} workers ${ev.status === 'completed' ? '✓' : '…'}`, activityId, color: appAccents.magenta };
  if (ev.kind === 'note' && ev.tone === 'cause') return { label: '✦ root cause', activityId, color: appAccents.amber };
  if (ev.kind === 'skill') return { label: `skill · ${ev.names[0] ?? ''}`, activityId, color: appAccents.violet };
  return null;
}

export interface ChatProjectionViewProps {
  readonly events: readonly TranscriptEvent[];
  readonly projection: ActivityProjection;
  readonly onJumpToActivity?: (activityId: string) => void;
}

export const ChatProjectionView: React.FC<ChatProjectionViewProps> = ({
  events,
  projection,
  onJumpToActivity,
}) => {
  const rows: React.ReactElement[] = [];
  let pending: Chip[] = [];

  const flush = (key: string) => {
    if (pending.length === 0) return;
    const shown = pending.slice(0, 6);
    const extra = pending.length - shown.length;
    rows.push(
      <Box key={key} flexDirection="row" gap={1} flexWrap="wrap">
        <Text dimColor>└ activity ▸</Text>
        {shown.map((c, idx) => (
          <Box key={`${key}-${idx}`} onClick={() => onJumpToActivity?.(c.activityId)}>
            <Text color={c.color}>[{c.label}]</Text>
          </Box>
        ))}
        {extra > 0 ? <Text dimColor>{`+${extra} more`}</Text> : null}
      </Box>,
    );
    pending = [];
  };

  events.forEach((ev, idx) => {
    if (ev.kind === 'user') {
      flush(`act-u-${idx}`);
      rows.push(
        <Box key={`u-${ev.id}`} flexDirection="column">
          <Text color={appAccents.green} bold>{`❯ YOU · ${formatTimeHms(ev.timestamp)}${ev.queued ? ' · QUEUED' : ''}`}</Text>
          <Text>{ev.text}</Text>
        </Box>,
      );
    } else if (ev.kind === 'assistant') {
      flush(`act-a-${idx}`);
      rows.push(
        <Box key={`a-${ev.id}`} flexDirection="column">
          <Text color={appAccents.cyan} bold>{`✦ ASSISTANT · ${formatTimeHms(ev.timestamp)}`}</Text>
          <Text wrap="wrap">{ev.text}{ev.streaming ? ' ▊' : ''}</Text>
        </Box>,
      );
    } else if (ev.kind === 'run' && ev.phase !== 'started') {
      flush(`act-r-${idx}`);
      const m = projection.metrics;
      rows.push(
        <Text key={`r-${ev.id}`} color={ev.status === 'success' ? appAccents.green : appAccents.red} bold>
          {`══ RUN ${ev.status.toUpperCase()} · ${m.toolCalls} tools · ${m.testsPass} tests ✓ · ${formatMsDuration(ev.durationMs)} · ${m.inputTokens + m.outputTokens} tok ══`}
        </Text>,
      );
    } else {
      const chip = chipForEvent(ev);
      if (chip) pending.push(chip);
    }
  });
  flush('act-tail');

  if (rows.length === 0) {
    return <Box paddingX={1}><Text dimColor>conversation begins when the run starts…</Text></Box>;
  }
  return <Box flexDirection="column" paddingX={1} gap={1}>{rows}</Box>;
};

/* ------------------------------------------------------------------ *
 * CockpitGenUIView (6 derived widgets)
 * ------------------------------------------------------------------ */

export interface CockpitGenUIViewProps {
  readonly projection: ActivityProjection;
  readonly records: readonly JournalRecord[];
  readonly width: number;
  readonly onSelectActivity?: (activityId: string) => void;
}

export const CockpitGenUIView: React.FC<CockpitGenUIViewProps> = ({
  projection,
  records,
  width,
  onSelectActivity,
}) => {
  const m = projection.metrics;
  const done = projection.plan.filter((t) => t.status === 'completed').length;
  const totalTasks = projection.plan.length;
  const pct = totalTasks > 0 ? Math.round((done / totalTasks) * 100) : 0;
  const totalTests = m.testsPass + m.testsFail;
  const colW = Math.max(28, Math.floor((width - 4) / 2));
  const wire = records.slice(-5).reverse();

  return (
    <Box flexDirection="column" gap={1} paddingX={1}>
      <Box flexDirection="row" gap={1}>
        <Box flexDirection="column" width={colW} borderStyle="single" borderColor={appAccents.green} paddingX={1}>
          <Text bold color={appAccents.green}>┌─ MISSION PROGRESS ─┐</Text>
          <Text bold color={appAccents.green}>{`${pct}%`}</Text>
          <Text dimColor>{`${done} of ${totalTasks} tasks · ${projection.runId ?? 'local'}`}</Text>
          <Text color={appAccents.green}>{`${'▰'.repeat(done)}${'▱'.repeat(Math.max(0, totalTasks - done))}`}</Text>
        </Box>
        <Box flexDirection="column" width={colW} borderStyle="single" borderColor={appAccents.cyan} paddingX={1}>
          <Text bold color={appAccents.cyan}>┌─ QUALITY GATE ─┐</Text>
          <Text bold color={m.testsFail > 0 ? appAccents.amber : appAccents.green}>
            {totalTests > 0 ? `TESTS ${m.testsPass}/${totalTests}` : 'TESTS —'}
          </Text>
          <Text dimColor>{`errors: ${m.errors} · files applied: ${m.filesModified}`}</Text>
        </Box>
      </Box>

      <Box flexDirection="row" gap={1}>
        <Box flexDirection="column" width={colW} borderStyle="single" borderColor={appAccents.blue} paddingX={1}>
          <Text bold color={appAccents.blue}>┌─ TOKEN ECONOMICS ─┐</Text>
          <Text>{`input ${m.tokenProvenance === 'measured' ? '●' : '◆'}: ${m.inputTokens.toLocaleString()}`}</Text>
          <Text>{`output ${m.tokenProvenance === 'measured' ? '●' : '◆'}: ${m.outputTokens.toLocaleString()}`}</Text>
          <Text dimColor>{`context ◆: ${m.contextPct !== null ? `${m.contextPct}% (peak ${m.contextPeakPct}%)` : 'n/a'}`}</Text>
        </Box>
        <Box flexDirection="column" width={colW} borderStyle="single" borderColor={appAccents.violet} paddingX={1}>
          <Text bold color={appAccents.violet}>┌─ CHANGESET ─┐</Text>
          <Text>
            <Text color="green">{`+${projection.diffSummary.add}`}</Text>{' '}
            <Text color="red">{`−${projection.diffSummary.del}`}</Text>
            <Text dimColor>{` · ${m.filesModified} applied`}</Text>
          </Text>
          <Text dimColor>computed from file_op diff events</Text>
        </Box>
      </Box>

      <Box flexDirection="row" gap={1}>
        <Box flexDirection="column" width={colW} borderStyle="single" borderColor={appAccents.magenta} paddingX={1}>
          <Text bold color={appAccents.magenta}>┌─ AGENT MESH ─┐</Text>
          {projection.agents.length === 0 ? (
            <Text dimColor>runtime idle</Text>
          ) : (
            projection.agents.slice(0, 4).map((a) => (
              <Text key={a.id} color={a.status === 'running' ? appAccents.cyan : appAccents.green}>
                {`${a.name} · ${a.role} · ${a.status} (${a.eventCount} evt)`}
              </Text>
            ))
          )}
        </Box>
        <Box flexDirection="column" width={colW} borderStyle="single" borderColor={appAccents.amber} paddingX={1}>
          <Text bold color={appAccents.amber}>┌─ LIVE WIRE ─┐</Text>
          {wire.length === 0 ? (
            <Text dimColor>no events yet…</Text>
          ) : (
            wire.map((r) => (
              <Box key={r.seq} onClick={() => r.activityId && onSelectActivity?.(r.activityId)}>
                <Text dimColor wrap="truncate-end">
                  {`${formatTimeHms(r.ts)} `}<Text color={kindColor(r.kind)}>{r.kind}</Text>{` ${traceDetail(r).slice(0, 20)}`}
                </Text>
              </Box>
            ))
          )}
        </Box>
      </Box>
    </Box>
  );
};

/* ------------------------------------------------------------------ *
 * CockpitObservatoryView
 * ------------------------------------------------------------------ */

export interface CockpitObservatoryViewProps {
  readonly projection: ActivityProjection;
  readonly events: readonly TranscriptEvent[];
  readonly waterfallItems?: readonly WaterfallItem[];
  readonly chainHash: string;
  readonly journalSeq: number;
  readonly width: number;
  readonly selectedActivityId?: string | null;
  readonly onSelectActivity?: (activityId: string) => void;
}

export const CockpitObservatoryView: React.FC<CockpitObservatoryViewProps> = ({
  projection,
  events,
  waterfallItems,
  chainHash,
  journalSeq,
  width,
  selectedActivityId,
  onSelectActivity,
}) => {
  const m = projection.metrics;
  const spans = waterfallItems ?? normalizeWaterfallItems(events);
  const spanTotal = Math.max(1, m.elapsedMs, ...spans.map((e) => e.endMs));
  const trackW = Math.max(14, Math.min(36, width - 30));
  const kinds = Object.entries(m.kindCounts).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const maxK = kinds[0]?.[1] ?? 1;
  const tps = m.elapsedMs > 0 && m.outputTokens > 0 ? (m.outputTokens / (m.elapsedMs / 1000)).toFixed(1) : '0.0';

  return (
    <Box flexDirection="column" paddingX={1} gap={1}>
      <Box flexDirection="row" gap={3}>
        <Text>{`EVENTS ● `}<Text bold color={appAccents.green}>{journalSeq}</Text></Text>
        <Text>{`TOOLS ● `}<Text bold color={appAccents.green}>{m.toolCalls}</Text></Text>
        <Text>{`ELAPSED `}<Text bold color={appAccents.amber}>{formatClockMmSs(m.elapsedMs)}</Text></Text>
        <Text>{`TOK/S ◆ `}<Text bold color={appAccents.cyan}>{tps}</Text></Text>
      </Box>

      <Box flexDirection="column">
        <Text color={appAccents.muted} bold>EXECUTION WATERFALL · measured ●</Text>
        {spans.length === 0 ? (
          <Text dimColor>waiting for execution spans…</Text>
        ) : (
          spans.slice(-8).map((e) => {
            const actId = `evt_${e.id}`;
            const dur = Math.max(0, e.endMs - e.startMs);
            const left = Math.min(trackW - 1, Math.round((e.startMs / spanTotal) * trackW));
            const len = Math.max(1, Math.min(trackW - left, Math.round((dur / spanTotal) * trackW)));
            const isSel = selectedActivityId === actId;
            return (
              <Box key={e.id} flexDirection="row" gap={1} onClick={() => onSelectActivity?.(actId)}>
                <Text color={isSel ? appAccents.amber : appAccents.muted}>{e.title.slice(0, 14).padEnd(14)}</Text>
                <Text>{' '.repeat(left)}<Text color={kindColor(e.kind)}>{'█'.repeat(len)}</Text></Text>
                <Text dimColor>{formatMsDuration(dur)}</Text>
              </Box>
            );
          })
        )}
      </Box>

      <Box flexDirection="column">
        <Text color={appAccents.muted} bold>EVENT THROUGHPUT · last 60s ●</Text>
        <Sparkline data={[...projection.throughputBuckets]} width={Math.min(50, Math.max(20, width - 8))} />
        <Text dimColor>{`journal ${journalSeq} evt · hash ${chainHash}`}</Text>
      </Box>

      {m.perTurn.length > 0 ? (
        <Box flexDirection="column">
          <Text color={appAccents.muted} bold>TOKENS PER TURN ●</Text>
          {m.perTurn.map((t) => (
            <Text key={t.turn} dimColor>{`${t.turn.padEnd(8)} in ${t.inputTokens} / out ${t.outputTokens}`}</Text>
          ))}
        </Box>
      ) : null}

      <Box flexDirection="column">
        <Text color={appAccents.muted} bold>EVENT MIX ●</Text>
        {kinds.map(([k, count]) => {
          const len = Math.max(1, Math.round((count / maxK) * 18));
          return (
            <Text key={k}>
              <Text color={kindColor(k)}>{k.padEnd(14).slice(0, 14)}</Text>
              <Text color={kindColor(k)}>{'█'.repeat(len).padEnd(20)}</Text>
              <Text>{count}</Text>
            </Text>
          );
        })}
      </Box>
    </Box>
  );
};

/* ------------------------------------------------------------------ *
 * CockpitSupervisorView
 * ------------------------------------------------------------------ */

export interface CockpitSupervisorViewProps {
  readonly projection: ActivityProjection;
  readonly policies: ApprovalPolicies;
  readonly paused: boolean;
  readonly turn: number;
  readonly sessionAllow: boolean;
  readonly journalSeq: number;
  readonly chainHash: string;
  readonly lessonCount?: number;
  readonly recentLessons?: readonly string[];
  readonly savedMeta?: { savedAt: number; events: number } | null;
  readonly onPauseToggle?: () => void;
  readonly onCancel?: () => void;
  readonly onNewRun?: () => void;
  readonly onTogglePolicy?: (key: keyof ApprovalPolicies) => void;
  readonly onReplay?: () => void;
  readonly onExportMd?: () => void;
  readonly onExportJson?: () => void;
}

export const CockpitSupervisorView: React.FC<CockpitSupervisorViewProps> = ({
  projection,
  policies,
  paused,
  turn,
  sessionAllow,
  journalSeq,
  chainHash,
  lessonCount = 0,
  recentLessons = [],
  savedMeta,
  onPauseToggle,
  onCancel,
  onNewRun,
  onTogglePolicy,
  onReplay,
  onExportMd,
  onExportJson,
}) => (
  <Box flexDirection="column" paddingX={1} gap={1}>
    <Box flexDirection="column" borderStyle="single" borderColor={appAccents.amber} paddingX={1}>
      <Text bold color={appAccents.amber}>┌─ RUN CONTROL ─┐</Text>
      <Text bold>{`${projection.status.toUpperCase()} · ${projection.runId ?? 'local'} · turn ${turn}${sessionAllow ? ' · session-allow ✓' : ''}`}</Text>
      <Box flexDirection="row" gap={2}>
        {onPauseToggle ? <Box onClick={onPauseToggle}><Text color={appAccents.cyan}>{paused ? '[▶ RESUME]' : '[⏸ PAUSE]'}</Text></Box> : null}
        {onCancel ? <Box onClick={onCancel}><Text color={appAccents.red}>[⏹ CANCEL]</Text></Box> : null}
        {onNewRun ? <Box onClick={onNewRun}><Text color={appAccents.amber}>[↻ NEW RUN]</Text></Box> : null}
      </Box>
    </Box>

    <Box flexDirection="column" borderStyle="single" borderColor={appAccents.magenta} paddingX={1}>
      <Text bold color={appAccents.magenta}>┌─ APPROVAL POLICY ─┐</Text>
      {([
        ['approveWrites', 'Require approval for file writes'],
        ['approveShell', 'Require approval for shell commands'],
        ['progressNotes', 'Emit public progress notes'],
      ] as const).map(([key, label]) => (
        <Box key={key} flexDirection="row" gap={1} onClick={() => onTogglePolicy?.(key)}>
          <Text color={policies[key] ? appAccents.green : appAccents.muted}>{`[${policies[key] ? 'x' : ' '}]`}</Text>
          <Text>{label}</Text>
        </Box>
      ))}
    </Box>

    <Box flexDirection="column" borderStyle="single" borderColor={appAccents.cyan} paddingX={1}>
      <Text bold color={appAccents.cyan}>┌─ AGENT ROSTER ─┐</Text>
      {projection.agents.length === 0 ? (
        <Text dimColor>runtime idle</Text>
      ) : (
        projection.agents.map((a) => (
          <Text key={a.id}>{`${a.name.padEnd(14)} ${a.role.padEnd(14)} ${a.status.padEnd(10)} ${a.eventCount} evt`}</Text>
        ))
      )}
    </Box>

    <Box flexDirection="column" borderStyle="single" borderColor={appAccents.green} paddingX={1}>
      <Text bold color={appAccents.green}>┌─ JOURNAL & REPLAY ─┐</Text>
      <Text dimColor>{`mode: append-only ● · events: ${journalSeq} · hash: ${chainHash}`}</Text>
      <Text dimColor>{`saved session: ${savedMeta ? `${formatTimeHms(savedMeta.savedAt)} · ${savedMeta.events} evt` : 'none yet'}`}</Text>
      <Box flexDirection="row" gap={2}>
        {onReplay ? <Box onClick={onReplay}><Text color={savedMeta ? appAccents.green : appAccents.dim}>[⏮ REPLAY SAVED]</Text></Box> : null}
        {onExportMd ? <Box onClick={onExportMd}><Text color={appAccents.cyan}>[⤓ .MD]</Text></Box> : null}
        {onExportJson ? <Box onClick={onExportJson}><Text color={appAccents.cyan}>[⤓ .JSON]</Text></Box> : null}
      </Box>
    </Box>

    <Box flexDirection="column" borderStyle="single" borderColor={appAccents.violet} paddingX={1}>
      <Text bold color={appAccents.violet}>┌─ LESSONS & EVOLVE ─┐</Text>
      <Text dimColor>{`stored lessons: ${lessonCount} · recall: top-5 on run start`}</Text>
      {recentLessons.length === 0 ? (
        <Text dimColor>no lessons recorded yet (/lessons)</Text>
      ) : (
        recentLessons.slice(0, 3).map((line, i) => (
          <Text key={i} wrap="truncate-end">{`· ${line}`}</Text>
        ))
      )}
      <Text dimColor>commands: /lessons · /evolve [issue] [--run]</Text>
    </Box>
  </Box>
);
