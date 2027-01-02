/**
 * src/components/TranscriptView.tsx
 *
 * 3-tier responsive TERMINA cockpit over a single normalized TranscriptEvent[]
 * stream and optional append-only ExecutionJournal records.
 *
 * Layout tiers:
 *   - >= 140 cols: 3-pane (MISSION | CENTER | INSPECTOR)
 *   - 100–139 cols: 2-pane (CENTER | INSPECTOR toggle)
 *   - < 100 cols: single column (MISSION / INSPECTOR toggles)
 */
import React, { useMemo, useState } from 'react';
import { Box, Text, useInput } from '@nemesis-oss/termina-core';
import { ScrollBox } from '@nemesis-oss/termina-ui';
import {
  computeActivityProjection,
  DEFAULT_APPROVAL_POLICIES,
  type ApprovalPolicies,
  type ElicitationChoice,
  type JournalRecord,
  type TranscriptEvent,
  type TranscriptState,
} from '../transcript/index.js';
import { useCockpitNow, useSharedSpinner } from '../hooks/useCockpitClock.js';
import { loadLessons } from '../self-improve/lessons.js';
import { appAccents } from '../theme.js';
import {
  ContextPanel,
  LoopStrip,
  calcContext,
  calcEconomics,
  deriveLoopPhase,
  normalizeWaterfallItems,
  type TurnPhase,
} from './TurnStreamPanels.js';
import { ContextMeter } from './primitives/ContextMeter.js';
import {
  ArtifactModal,
  ChatProjectionView,
  CockpitGenUIView,
  CockpitObservatoryView,
  CockpitSupervisorView,
  InspectorPanel,
  MissionPanel,
  renderActivityEvent,
  TraceView,
  type RenderEventContext,
} from './cockpit/index.js';

export type CockpitViewMode = 'timeline' | 'trace' | 'chat' | 'genui' | 'observatory' | 'supervisor';

export interface TranscriptViewProps {
  readonly events: readonly TranscriptEvent[];
  readonly records?: readonly JournalRecord[];
  readonly chainHash?: string;
  readonly height: number;
  readonly isActive?: boolean;
  readonly width?: number | string;
  readonly phase?: TurnPhase;
  readonly initialView?: CockpitViewMode;
  readonly paused?: boolean;
  readonly turn?: number;
  readonly sessionAllow?: boolean;
  readonly policies?: ApprovalPolicies;
  readonly savedMeta?: { savedAt: number; events: number } | null;
  readonly onElicitationRespond?: (eventId: number, choice: ElicitationChoice) => void;
  readonly onElicitationReapprove?: (eventId: number) => void;
  readonly onPauseToggle?: () => void;
  readonly onCancel?: () => void;
  readonly onNewRun?: () => void;
  readonly onTogglePolicy?: (key: keyof ApprovalPolicies) => void;
  readonly onReplay?: () => void;
  readonly onExportMd?: () => void;
  readonly onExportJson?: () => void;
  readonly onCopyJson?: (activityId: string) => void;
}

/** Re-export pure event renderer for existing tests and consumers. */
export { renderActivityEvent as renderEvent, type RenderEventContext };
export type { TranscriptState };

const VIEW_TABS: ReadonlyArray<{ key: CockpitViewMode; label: string }> = [
  { key: 'chat', label: 'CHAT' },
  { key: 'timeline', label: 'TIMELINE' },
  { key: 'trace', label: 'TRACE' },
  { key: 'genui', label: 'GENUI' },
  { key: 'observatory', label: 'OBS' },
  { key: 'supervisor', label: 'SUP' },
];

export const TranscriptView: React.FC<TranscriptViewProps> = ({
  events,
  records = [],
  chainHash = '00000000',
  height,
  isActive = true,
  width,
  phase,
  initialView = 'timeline',
  paused = false,
  turn = 1,
  sessionAllow = false,
  policies = DEFAULT_APPROVAL_POLICIES,
  savedMeta = null,
  onElicitationRespond,
  onElicitationReapprove,
  onPauseToggle,
  onCancel,
  onNewRun,
  onTogglePolicy,
  onReplay,
  onExportMd,
  onExportJson,
  onCopyJson,
}) => {
  const [view, setView] = useState<CockpitViewMode>(initialView);
  const [followTail, setFollowTail] = useState(true);
  const [selectedActivityId, setSelectedActivityId] = useState<string | null>(null);
  const [expandedToolIds, setExpandedToolIds] = useState<Set<number>>(() => new Set());
  const [expandedDiffIds, setExpandedDiffIds] = useState<Set<number>>(() => new Set());
  const [traceFilter, setTraceFilter] = useState('');
  const [showMissionDrawer, setShowMissionDrawer] = useState(false);
  const [showInspectorDrawer, setShowInspectorDrawer] = useState(false);
  const [artifact, setArtifact] = useState<{ title: string; content: string } | null>(null);

  const numCols = typeof width === 'number' ? width : 100;
  const isThreePane = numCols >= 140 && height >= 14;
  const isTwoPane = !isThreePane && numCols >= 100 && height >= 14;
  const showMission = isThreePane || showMissionDrawer;
  const showInspector = isThreePane || isTwoPane || showInspectorDrawer;

  const projection = useMemo(() => computeActivityProjection(events, records), [events, records]);
  const derivedPhase = useMemo(() => deriveLoopPhase(events, phase), [events, phase]);
  const waterfallItems = useMemo(() => normalizeWaterfallItems(events), [events]);
  const economics = useMemo(() => calcEconomics(events), [events]);
  const context = useMemo(() => calcContext(events), [events]);
  const contextWindow = projection.metrics.contextWindow ?? undefined;
  const lessons = useMemo(() => loadLessons(), [events.length]);
  const recentLessons = useMemo(
    () => lessons.slice(0, 3).map((l) => `[${l.scope} x${l.count}] ${l.summary}`),
    [lessons],
  );
  const hasLiveWork = projection.status === 'running' || projection.status === 'awaiting';
  const spinnerFrame = useSharedSpinner(isActive && hasLiveWork);
  const nowMs = useCockpitNow(isActive && hasLiveWork);

  useInput(
    (input, key) => {
      if (artifact) {
        if (key.escape) setArtifact(null);
        return;
      }
      if (key.escape) {
        if (showMissionDrawer || showInspectorDrawer) {
          setShowMissionDrawer(false);
          setShowInspectorDrawer(false);
        } else {
          setSelectedActivityId(null);
        }
        return;
      }
      if (input === '1') setView('chat');
      else if (input === '2') setView('timeline');
      else if (input === '3') setView('genui');
      else if (input === '4') setView('observatory');
      else if (input === '5') setView('supervisor');
      else if (input === 't' || input === 'T') setView((v) => (v === 'trace' ? 'timeline' : 'trace'));
      else if (input === 'f' || input === 'F') setFollowTail((v) => !v);
      else if ((input === 'p' || input === 'P') && onPauseToggle) onPauseToggle();
      else if ((input === 'm' || input === 'M') && !isThreePane) setShowMissionDrawer((v) => !v);
      else if ((input === 'i' || input === 'I') && !isThreePane) setShowInspectorDrawer((v) => !v);
    },
    { isActive },
  );

  if (artifact) {
    return (
      <Box width={width} height={height} alignItems="center" justifyContent="center">
        <ArtifactModal
          title={artifact.title}
          content={artifact.content}
          width={Math.max(40, numCols - 4)}
          height={Math.max(8, height - 2)}
          isActive={isActive}
          onClose={() => setArtifact(null)}
        />
      </Box>
    );
  }

  const toggleId = (setter: React.Dispatch<React.SetStateAction<Set<number>>>) => (id: number) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderCtx: RenderEventContext = {
    isToolExpanded: (id) => expandedToolIds.has(id),
    onToggleTool: toggleId(setExpandedToolIds),
    isDiffExpanded: (id) => expandedDiffIds.has(id),
    onToggleDiff: toggleId(setExpandedDiffIds),
    selectedActivityId,
    onSelectActivity: (actId) => {
      setSelectedActivityId(actId);
      setFollowTail(false);
    },
    onOpenArtifact: (title, content) => setArtifact({ title, content }),
    nestedByParent: projection.nestedByParent,
    spinnerFrame,
    nowMs,
    ...(onElicitationRespond ? { onElicitationRespond } : {}),
    ...(onElicitationReapprove ? { onElicitationReapprove } : {}),
  };

  const missionWidth = showMission && isThreePane ? 28 : Math.min(30, numCols);
  const inspectorWidth = showInspector && (isThreePane || isTwoPane) ? 32 : Math.min(34, numCols);
  const centerWidth = Math.max(36, numCols - (isThreePane ? missionWidth + inspectorWidth : isTwoPane ? inspectorWidth : 0));
  const bodyHeight = Math.max(5, height - 2);

  const jumpToActivity = (actId: string) => {
    setSelectedActivityId(actId);
    setFollowTail(false);
    setView('timeline');
  };

  const viewInTrace = (actId: string) => {
    setSelectedActivityId(actId);
    setFollowTail(false);
    setView('trace');
  };

  const renderCenterBody = () => {
    if (view === 'trace') {
      return (
        <TraceView
          records={records}
          filter={traceFilter}
          selectedActivityId={selectedActivityId}
          height={bodyHeight - 1}
          onSelectActivity={(actId) => {
            setSelectedActivityId(actId);
            setFollowTail(false);
          }}
        />
      );
    }
    if (view === 'chat') {
      return (
        <ScrollBox height={bodyHeight - 1} followTail={followTail} showScrollbar={true} isActive={isActive}>
          <ChatProjectionView events={events} projection={projection} onJumpToActivity={jumpToActivity} />
        </ScrollBox>
      );
    }
    if (view === 'genui') {
      return (
        <ScrollBox height={bodyHeight - 1} followTail={false} showScrollbar={true} isActive={isActive}>
          <CockpitGenUIView projection={projection} records={records} width={centerWidth - 2} onSelectActivity={setSelectedActivityId} />
        </ScrollBox>
      );
    }
    if (view === 'observatory') {
      return (
        <ScrollBox height={bodyHeight - 1} followTail={false} showScrollbar={true} isActive={isActive}>
          <ContextPanel
            context={context}
            windowSize={contextWindow}
            width={Math.min(40, Math.max(16, centerWidth - 8))}
            estimated={economics.estimated}
          />
          <CockpitObservatoryView
            projection={projection}
            events={events}
            waterfallItems={waterfallItems}
            chainHash={chainHash}
            journalSeq={records.length || events.length}
            width={centerWidth - 2}
            selectedActivityId={selectedActivityId}
            onSelectActivity={setSelectedActivityId}
          />
        </ScrollBox>
      );
    }
    if (view === 'supervisor') {
      return (
        <ScrollBox height={bodyHeight - 1} followTail={false} showScrollbar={true} isActive={isActive}>
          <CockpitSupervisorView
            projection={projection}
            policies={policies}
            paused={paused}
            turn={turn}
            sessionAllow={sessionAllow}
            journalSeq={records.length || events.length}
            chainHash={chainHash}
            lessonCount={lessons.length}
            recentLessons={recentLessons}
            savedMeta={savedMeta}
            onPauseToggle={onPauseToggle}
            onCancel={onCancel}
            onNewRun={onNewRun}
            onTogglePolicy={onTogglePolicy}
            onReplay={onReplay}
            onExportMd={onExportMd}
            onExportJson={onExportJson}
          />
        </ScrollBox>
      );
    }
    if (events.length === 0) {
      return (
        <Box height={bodyHeight - 1} alignItems="center" justifyContent="center">
          <Text dimColor>Transcript is empty. Type a prompt to start streaming.</Text>
        </Box>
      );
    }
    return (
      <ScrollBox height={bodyHeight - 1} followTail={followTail} showScrollbar={true} isActive={isActive}>
        {projection.topLevelEvents.map((ev) => (
          <Box
            key={ev.id}
            flexDirection="column"
            onClick={() => {
              setSelectedActivityId(ev.activityId ?? `evt_${ev.id}`);
              setFollowTail(false);
            }}
          >
            {renderActivityEvent(ev, renderCtx)}
          </Box>
        ))}
      </ScrollBox>
    );
  };

  return (
    <Box flexDirection="column" width={width} height={height}>
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" paddingX={1} height={1}>
        <Box flexDirection="row" gap={2} alignItems="center">
          <Text bold color={appAccents.green}>◉ TERMINA</Text>
          {VIEW_TABS.map((t) => (
            <Box key={t.key} onClick={() => setView(t.key)}>
              <Text bold={view === t.key} color={view === t.key ? appAccents.amber : appAccents.muted}>
                {view === t.key ? `[${t.label}]` : t.label}
              </Text>
            </Box>
          ))}
        </Box>
        <Box flexDirection="row" gap={2} alignItems="center">
          {numCols >= 120 ? <LoopStrip phase={derivedPhase} /> : null}
          {projection.metrics.contextWindow && projection.metrics.contextPct !== null ? (
            <ContextMeter
              usedTokens={projection.metrics.inputTokens + projection.metrics.outputTokens}
              windowTokens={projection.metrics.contextWindow}
              estimated={projection.metrics.tokenProvenance === 'estimated'}
              barWidth={8}
            />
          ) : null}
          <Box onClick={() => setFollowTail((v) => !v)}>
            <Text color={followTail ? appAccents.green : appAccents.muted}>{followTail ? 'FOLLOW ▣' : 'FOLLOW ▢'}</Text>
          </Box>
          {view === 'trace' && traceFilter ? (
            <Box onClick={() => setTraceFilter('')}><Text color={appAccents.amber}>{`clr:${traceFilter}`}</Text></Box>
          ) : null}
          <Text dimColor>{`${records.length || events.length} evt`}</Text>
        </Box>
      </Box>

      <Box flexDirection="row" height={bodyHeight}>
        {showMission ? (
          <MissionPanel
            projection={projection}
            journalSeq={records.length || events.length}
            chainHash={chainHash}
            lessonCount={lessons.length}
            paused={paused}
            width={missionWidth}
            height={bodyHeight}
            spinnerFrame={spinnerFrame}
            onPauseToggle={onPauseToggle}
            onCancel={onCancel}
            onNewRun={onNewRun}
          />
        ) : null}

        <Box flexDirection="column" flexGrow={1} width={centerWidth} height={bodyHeight} borderStyle="single" borderColor={appAccents.greenDim}>
          {renderCenterBody()}
        </Box>

        {showInspector ? (
          <InspectorPanel
            projection={projection}
            events={events}
            records={records}
            selectedActivityId={selectedActivityId}
            width={inspectorWidth}
            height={bodyHeight}
            onOpenArtifact={(title, content) => setArtifact({ title, content })}
            onCopyJson={onCopyJson}
            onViewInTrace={viewInTrace}
          />
        ) : null}
      </Box>
    </Box>
  );
};
