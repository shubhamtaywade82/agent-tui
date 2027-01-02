import React, { useMemo, useState } from 'react';
import { Box, Text, useInput } from '@nemesis-oss/termina-core';
import { CodeBlock } from '@nemesis-oss/termina-ui';
import {
  createGenUIRuntime,
  GenUIRenderer,
} from '@nemesis-oss/termina-genui';
import {
  genUiRegistry,
  genUiAdapter,
  createUniversalActionDispatcher,
} from '../toolbox/genui.js';
import { appTokens } from '../theme.js';
import { Card, StatusPill } from './primitives/index.js';
import {
  STARTER_ARTIFACTS,
  formatGenUIErrors,
  validateGenUIAction,
  type GenUIArtifact,
} from './genui/artifacts.js';
import type { ActivityProjection, JournalRecord } from '../transcript/index.js';
import { CockpitGenUIView } from './cockpit/CockpitViews.js';

interface ActionLogEntry {
  readonly ts: string;
  readonly action: string;
  readonly allowed: boolean;
  readonly detail: string;
}

export interface GenUIPanelProps {
  width: number;
  height: number;
  theme?: any;
  isActive?: boolean;
  sessionArtifacts?: readonly GenUIArtifact[];
  projection?: ActivityProjection;
  records?: readonly JournalRecord[];
  onSelectActivity?: (activityId: string) => void;
}

export const GenUIPanel: React.FC<GenUIPanelProps> = ({
  width,
  height,
  isActive = true,
  sessionArtifacts = [],
  projection,
  records = [],
  onSelectActivity,
}) => {
  const artifacts = useMemo(
    () => [...sessionArtifacts, ...STARTER_ARTIFACTS],
    [sessionArtifacts],
  );
  const [activeIdx, setActiveIdx] = useState(0);
  const [showCode, setShowCode] = useState(false);
  const [showCockpit, setShowCockpit] = useState(false);
  const [actionLog, setActionLog] = useState<ActionLogEntry[]>([]);

  const current = artifacts[Math.min(activeIdx, Math.max(0, artifacts.length - 1))] ?? STARTER_ARTIFACTS[0]!;
  const runtime = useMemo(() => createGenUIRuntime(), []);
  const parsed = useMemo(() => genUiAdapter.parse(current.code), [current.code]);
  const diagnostics = useMemo(() => formatGenUIErrors(parsed.errors as any), [parsed.errors]);
  const errorLines = useMemo(
    () => (parsed.errors ?? []).map((e: any) => Number(e.line)).filter((n) => Number.isFinite(n) && n > 0),
    [parsed.errors],
  );

  const dispatcher = useMemo(() => {
    const allowedActions = current.allowedActions ?? [];
    return createUniversalActionDispatcher((act, vals) => {
      const check = validateGenUIAction(act, allowedActions);
      const entry: ActionLogEntry = {
        ts: new Date().toTimeString().slice(0, 8),
        action: act,
        allowed: check.allowed,
        detail: check.allowed ? JSON.stringify(vals) : (check.reason ?? 'denied'),
      };
      setActionLog((prev) => [...prev, entry].slice(-5));
    });
  }, [current.allowedActions]);

  useInput(
    (input, key) => {
      if (!isActive || artifacts.length === 0) return;
      const digit = Number(input) - 1;
      if (input === '0' && projection) setShowCockpit((p) => !p);
      else if (digit >= 0 && digit < artifacts.length) { setShowCockpit(false); setActiveIdx(digit); }
      else if (key.rightArrow || input === 'n' || key.tab) setActiveIdx((p) => (p + 1) % artifacts.length);
      else if (key.leftArrow || input === 'p') setActiveIdx((p) => (p <= 0 ? artifacts.length - 1 : p - 1));
      else if (input === 'v' || input === 'c') setShowCode((p) => !p);
    },
    { isActive },
  );

  const innerWidth = Math.max(24, width - 2);
  return (
    <Box flexDirection="column" width={width} height={height} paddingX={1} gap={1}>
      <Box flexDirection="row" justifyContent="space-between" borderStyle="single" borderColor={appTokens.colors.borderSubtle} paddingX={1}>
        <Box flexDirection="row" gap={2}>
          <Text bold color={appTokens.colors.primary}>GENUI WORKSPACE</Text>
          {projection ? (
            <Box onClick={() => setShowCockpit((p) => !p)}>
              <Text bold={showCockpit} color={showCockpit ? appTokens.colors.warning : appTokens.colors.textMuted}>
                [0] Live
              </Text>
            </Box>
          ) : null}
          {artifacts.slice(0, 6).map((s, i) => (
            <Box key={s.id} onClick={() => { setShowCockpit(false); setActiveIdx(i); }}>
              <Text bold={!showCockpit && i === activeIdx} color={!showCockpit && i === activeIdx ? appTokens.colors.secondary : appTokens.colors.textMuted}>
                {`[${i + 1}] ${s.title}${s.source === 'session' ? ' *' : ''}`}
              </Text>
            </Box>
          ))}
        </Box>
        <Box onClick={() => setShowCode((p) => !p)}>
          <Text color={appTokens.colors.textMuted}>[Tab/0-6 Switch • V Source]</Text>
        </Box>
      </Box>

      <Box flexDirection="column" flexGrow={1}>
        {showCockpit && projection ? (
          <CockpitGenUIView
            projection={projection}
            records={records}
            width={innerWidth}
            onSelectActivity={onSelectActivity}
          />
        ) : showCode ? (
          <Card title={`openui-lang Source (${current.title})`} meta={current.source ?? 'starter'} width={innerWidth} tokens={appTokens}>
            <CodeBlock code={current.code} language="openui-lang" showLineNumbers highlightLines={errorLines} />
          </Card>
        ) : (
          <Box flexDirection="column">
            {parsed.root ? (
              <GenUIRenderer
                node={parsed.root}
                registry={genUiRegistry}
                runtime={runtime}
                actionDispatcher={dispatcher}
              />
            ) : (
              <Card title="GenUI Parse Error" width={innerWidth} tokens={appTokens}>
                <StatusPill tone="error" label="Failed to render GenUI element tree" tokens={appTokens} />
              </Card>
            )}
          </Box>
        )}

        {diagnostics.length > 0 ? (
          <Box marginTop={1}>
            <Card title="Diagnostics" meta={`${diagnostics.length}`} width={innerWidth} tokens={appTokens}>
              {diagnostics.map((d, idx) => (
                <StatusPill key={idx} tone="warning" label={d} tokens={appTokens} />
              ))}
            </Card>
          </Box>
        ) : null}
      </Box>

      {actionLog.length > 0 ? (
        <Card title="Action Audit Log" meta={`${actionLog.length}/5`} width={innerWidth} tokens={appTokens}>
          {actionLog.map((e, i) => (
            <Box key={`${e.ts}-${i}`} flexDirection="row" gap={1}>
              <Text color={appTokens.colors.textMuted}>{e.ts}</Text>
              <StatusPill tone={e.allowed ? 'success' : 'error'} label={e.allowed ? `allowed:${e.action}` : `denied:${e.action}`} tokens={appTokens} />
              <Text color={appTokens.colors.textMuted}>{e.detail.slice(0, Math.max(12, innerWidth - 36))}</Text>
            </Box>
          ))}
        </Card>
      ) : null}
    </Box>
  );
};

export default GenUIPanel;
