/**
 * src/components/cockpit/ActivityCards.tsx
 *
 * Pure exhaustive renderer for all 19 normalized TranscriptEvent kinds.
 * Status vocabulary drives color (`running`->cyan, `ok`->green,
 * `fail_expected`->amber, `error`/`interrupted`->red, `awaiting`->magenta,
 * `proposed`->violet).
 */
import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';
import { Spinner } from '@nemesis-oss/termina-ui';
import { LinkButton } from '../ui/link-button/index.js';
import { Button } from '../ui/button/index.js';
import {
  buildSimpleDiff,
  computeDiffStats,
  type ElicitationChoice,
  type ToolEvent,
  type TranscriptEvent,
} from '../../transcript/index.js';
import { canRememberForSession } from '../../transcript/elicitation-policy.js';
import { appAccents } from '../../theme.js';

export interface RenderEventContext {
  readonly onElicitationRespond?: (eventId: number, choice: ElicitationChoice) => void;
  readonly onElicitationReapprove?: (eventId: number) => void;
  readonly isToolExpanded?: (eventId: number) => boolean;
  readonly onToggleTool?: (eventId: number) => void;
  readonly isDiffExpanded?: (eventId: number) => boolean;
  readonly onToggleDiff?: (eventId: number) => void;
  readonly onSelectActivity?: (activityId: string) => void;
  readonly onOpenArtifact?: (title: string, text: string) => void;
  readonly selectedActivityId?: string | null;
  readonly nestedByParent?: ReadonlyMap<string, readonly TranscriptEvent[]>;
  readonly spinnerFrame?: string;
  readonly nowMs?: number;
}

function formatDuration(ms: number): string {
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m ${s}s`;
}

function toolStatusVisual(status: ToolEvent['status']): { icon: string; color: string } {
  switch (status) {
    case 'success': return { icon: '✓', color: 'green' };
    case 'fail_expected': return { icon: '⚠', color: 'yellow' };
    case 'error': return { icon: '✗', color: 'red' };
    case 'blocked': return { icon: '⊘', color: 'red' };
    case 'interrupted': return { icon: '⊘', color: 'red' };
    case 'running': return { icon: '⏺', color: 'cyan' };
    case 'pending': return { icon: '○', color: 'gray' };
  }
}

function renderDiffLines(diff: string): React.ReactElement[] {
  return diff.split('\n').slice(0, 40).map((line, i) => {
    const color = line.startsWith('+') && !line.startsWith('+++')
      ? 'green'
      : line.startsWith('-') && !line.startsWith('---')
        ? 'red'
        : line.startsWith('@@')
          ? 'cyan'
          : 'gray';
    return <Text key={i} color={color}>{line}</Text>;
  });
}

function cardBorderColor(ev: TranscriptEvent, ctx?: RenderEventContext, fallback = appAccents.greenDim): string {
  const actId = ev.activityId ?? `evt_${ev.id}`;
  return ctx?.selectedActivityId === actId ? appAccents.amber : fallback;
}

function renderToolCard(ev: ToolEvent, ctx?: RenderEventContext): React.ReactElement {
  const expanded = ctx?.isToolExpanded?.(ev.id) ?? false;
  const hasDetails = Boolean(ev.result || ev.output || ev.error || ev.command);
  const { icon, color } = toolStatusVisual(ev.status);
  const catLabel = ev.category ? ev.category.toUpperCase() : undefined;
  const testBadge = ev.tests ? `${ev.tests.pass}/${ev.tests.pass + ev.tests.fail}` : undefined;
  const actId = ev.activityId ?? `evt_${ev.id}`;
  const isSelected = ctx?.selectedActivityId === actId;
  const durationLabel = ev.durationMs !== undefined
    ? `${Math.round(ev.durationMs)}ms`
    : ev.status === 'running' && ev.startedAt && ctx?.nowMs
      ? `${Math.max(0, ctx.nowMs - ev.startedAt)}ms`
      : undefined;

  return (
    <Box flexDirection="column" borderStyle={isSelected ? 'round' : undefined} borderColor={isSelected ? appAccents.amber : undefined}>
      <Box flexDirection="row" gap={1}>
        <Text color={color} bold>{icon}</Text>
        {catLabel ? <Text color={appAccents.blue}>[{catLabel}]</Text> : null}
        {hasDetails ? (
          <LinkButton
            label={ev.name}
            color={color}
            underline={false}
            bold
            onClick={() => {
              ctx?.onToggleTool?.(ev.id);
              ctx?.onSelectActivity?.(actId);
            }}
          />
        ) : (
          <Text bold>{ev.name}</Text>
        )}
        {testBadge ? (
          <Text color={ev.tests!.fail > 0 ? 'yellow' : 'green'} bold>{testBadge}</Text>
        ) : null}
        <Text dimColor> ({JSON.stringify(ev.arguments)})</Text>
        {ev.status === 'running' ? <Spinner type="dots" /> : null}
        {ev.exitCode !== undefined ? (
          <Text color={ev.exitCode === 0 ? 'green' : ev.expectedFail ? 'yellow' : 'red'}>
            exit {ev.exitCode}
          </Text>
        ) : null}
        {durationLabel ? <Text dimColor>{durationLabel}</Text> : null}
        {hasDetails ? <Text dimColor>{expanded ? '[-]' : '[+]'}</Text> : null}
        {!expanded && ev.result ? (
          <Text dimColor wrap="wrap">
            {' '}→ {ev.result.length > 80 ? `${ev.result.slice(0, 77)}…` : ev.result}
          </Text>
        ) : null}
        {!expanded && ev.error ? (
          <Text color="red"> — {ev.error.length > 80 ? `${ev.error.slice(0, 77)}…` : ev.error}</Text>
        ) : null}
      </Box>
      {ev.command && !expanded ? <Text color={appAccents.amber}>  $ {ev.command}</Text> : null}
      {expanded && hasDetails ? (
        <Box flexDirection="column" paddingLeft={2}>
          {ev.command ? <Text color={appAccents.amber}>$ {ev.command}</Text> : null}
          {ev.result ? <Text dimColor wrap="wrap">{ev.result}</Text> : null}
          {ev.output ? (
            <Box flexDirection="column">
              <Text dimColor wrap="wrap">{ev.output.slice(0, 600)}</Text>
              {ev.output.length > 600 && ctx?.onOpenArtifact ? (
                <LinkButton label="⤢ Full output" color="cyan" onClick={() => ctx.onOpenArtifact!(ev.name, ev.output!)} />
              ) : null}
            </Box>
          ) : null}
          {ev.error ? <Text color={ev.expectedFail ? 'yellow' : 'red'}> — {ev.error}</Text> : null}
          {ev.durationMs !== undefined ? <Text dimColor> ({ev.durationMs}ms)</Text> : null}
        </Box>
      ) : null}
    </Box>
  );
}

/** Pure exhaustive renderer for a single `TranscriptEvent`. */
export function renderActivityEvent(ev: TranscriptEvent, ctx?: RenderEventContext): React.ReactElement {
  switch (ev.kind) {
    case 'user':
      return (
        <Box flexDirection="row" gap={1}>
          <Text color="cyan" bold>❯</Text>
          <Text>{ev.text}</Text>
          {ev.queued ? <Text color="yellow" bold>[QUEUED]</Text> : null}
        </Box>
      );

    case 'thinking':
      return ev.streaming ? (
        <Box flexDirection="row">
          <Spinner label="Thinking" type="dots" />
          {ev.text ? <Text dimColor> {ev.text}</Text> : null}
        </Box>
      ) : (
        <Text dimColor italic>⏵ Thought for {formatDuration(ev.durationMs ?? 0)}</Text>
      );

    case 'assistant':
      return (
        <Text wrap="wrap">
          {ev.text}
          {ev.streaming ? ' ▌' : ''}
        </Text>
      );

    case 'plan': {
      const statusColor =
        ev.status === 'completed' ? 'green'
          : ev.status === 'blocked' ? 'red'
            : ev.status === 'in_progress' ? 'yellow'
              : 'gray';
      return (
        <Box flexDirection="row">
          <Text color="blue" bold>▶ </Text>
          <Text bold color={statusColor}>[{ev.taskId}]</Text>
          <Text> {ev.title}</Text>
          <Text dimColor> ({ev.status}, {ev.attempts}/{ev.maxAttempts})</Text>
          {ev.failureReason ? <Text color="red"> — {ev.failureReason}</Text> : null}
          {ev.note ? <Text color="green"> — {ev.note}</Text> : null}
        </Box>
      );
    }

    case 'tool':
      return renderToolCard(ev, ctx);

    case 'file_op': {
      const diff = ev.diff ?? (ev.before || ev.after ? buildSimpleDiff(ev.path, ev.before, ev.after) : '');
      const stats = diff ? computeDiffStats(diff) : null;
      const expanded = ctx?.isDiffExpanded?.(ev.id) ?? false;
      const status = ev.status ?? 'proposed';
      return (
        <Box flexDirection="column" borderStyle={diff ? 'single' : undefined} borderColor={cardBorderColor(ev, ctx, appAccents.violet)}>
          <Box flexDirection="row" gap={1}>
            <Text color={appAccents.violet} bold>✎</Text>
            <Text bold>{ev.op}</Text>
            <Text>{ev.path}</Text>
            {ev.toPath ? <Text dimColor>→ {ev.toPath}</Text> : null}
            <Text color={status === 'applied' ? 'green' : 'magenta'}>[{status}]</Text>
            {stats ? <Text><Text color="green">+{stats.add}</Text> <Text color="red">−{stats.del}</Text></Text> : null}
            {ev.bytes ? <Text dimColor>({ev.bytes} bytes)</Text> : null}
            {diff ? (
              <LinkButton
                label={expanded ? '▾ hide diff' : '▸ view diff'}
                color="cyan"
                underline={false}
                onClick={() => ctx?.onToggleDiff?.(ev.id)}
              />
            ) : null}
          </Box>
          {expanded && diff ? (
            <Box flexDirection="column" paddingLeft={2}>
              {renderDiffLines(diff)}
              {ctx?.onOpenArtifact ? (
                <LinkButton label="⤢ Full diff" color="cyan" onClick={() => ctx.onOpenArtifact!(ev.path, diff)} />
              ) : null}
            </Box>
          ) : null}
        </Box>
      );
    }

    case 'mcp': {
      const statusColor = ev.status === 'connected' ? 'green' : ev.status === 'error' ? 'red' : 'gray';
      return (
        <Box flexDirection="row">
          <Text color="blue" bold>⚡ </Text>
          <Text bold color={statusColor}>{ev.server}</Text>
          <Text dimColor> ({ev.status})</Text>
          {ev.toolName ? <Text> · {ev.toolName}</Text> : null}
          {ev.error ? <Text color="red"> — {ev.error}</Text> : null}
        </Box>
      );
    }

    case 'error':
      return (
        <Box flexDirection="column" borderStyle={ev.recovery ? 'single' : undefined} borderColor={appAccents.red}>
          <Text color="red" bold>✗ {ev.title ?? ev.category}: {ev.message}</Text>
          {ev.recovery ? <Text color="yellow">  recovery: {ev.recovery}</Text> : null}
        </Box>
      );

    case 'elicitation': {
      const remainingSec = ev.expiresAt && ctx?.nowMs
        ? Math.max(0, Math.floor((ev.expiresAt - ctx.nowMs) / 1000))
        : undefined;
      if (ev.autoApproved) {
        return <Text color="green">✓ auto-approved {ev.toolName}: {ev.prompt}</Text>;
      }
      return (
        <Box flexDirection="column" borderStyle="single" borderColor={cardBorderColor(ev, ctx, appAccents.magenta)}>
          <Box flexDirection="row" justifyContent="space-between">
            <Text color="yellow" bold>⚠ Confirm {ev.action ?? ev.toolName}</Text>
            {!ev.choice && remainingSec !== undefined ? (
              <Text color={remainingSec < 15 ? 'red' : 'magenta'}>timeout {remainingSec}s</Text>
            ) : null}
          </Box>
          <Text dimColor> {ev.prompt}</Text>
          {ev.choice ? (
            <Box flexDirection="row" gap={1}>
              <Text color={ev.choice === 'deny' || ev.choice === 'cancelled' ? 'red' : ev.choice === 'timed_out' ? 'yellow' : 'green'}>
                → {ev.choice}
              </Text>
              {ev.choice === 'timed_out' && ctx?.onElicitationReapprove ? (
                <Button label="↻ Request again" variant="primary" onClick={() => ctx.onElicitationReapprove!(ev.id)} />
              ) : null}
            </Box>
          ) : ctx?.onElicitationRespond ? (
            <Box flexDirection="row" gap={1}>
              <Button label="Allow once" variant="success" icon="✓" onClick={() => ctx.onElicitationRespond!(ev.id, 'allow_once')} />
              {canRememberForSession(ev.toolName) && (
                <Button label="Allow session" variant="primary" icon="✓" onClick={() => ctx.onElicitationRespond!(ev.id, 'allow_session')} />
              )}
              <Button label="Deny" variant="danger" icon="✖" onClick={() => ctx.onElicitationRespond!(ev.id, 'deny')} />
            </Box>
          ) : (
            <Text dimColor italic> (awaiting response…)</Text>
          )}
        </Box>
      );
    }

    case 'usage':
      return <Text dimColor>↳ usage {ev.scope}: {ev.tokens} tokens (ctx {ev.contextWindow}) ●</Text>;

    case 'system':
      return (
        <Box flexDirection="row">
          <Text color="gray" bold>◈ </Text>
          <Text dimColor italic>[{ev.category}] {ev.message}</Text>
        </Box>
      );

    case 'run': {
      if (ev.phase === 'started') {
        return (
          <Box flexDirection="row" gap={1}>
            <Text color={appAccents.amber} bold>◈ RUN STARTED</Text>
            {ev.runId ? <Text dimColor>{ev.runId}</Text> : null}
            {ev.provider ? <Text color="cyan">{ev.provider}</Text> : null}
            {ev.model ? <Text dimColor>/{ev.model}</Text> : null}
          </Box>
        );
      }
      const isOk = ev.status === 'success';
      return (
        <Box flexDirection="column" borderStyle="double" borderColor={isOk ? appAccents.green : appAccents.red} paddingX={1}>
          <Text bold color={isOk ? 'green' : 'red'}>
            {isOk ? '══ RUN SUCCESS' : `══ RUN ${ev.status.toUpperCase()}`}
            {ev.durationMs !== undefined ? ` · ${formatDuration(ev.durationMs)}` : ''}
            {' ══'}
          </Text>
          {ev.reason ? <Text dimColor>{ev.reason}</Text> : null}
        </Box>
      );
    }

    case 'turn':
      return <Text dimColor>── turn {ev.turn} {ev.phase}{ev.durationMs !== undefined ? ` (${ev.durationMs}ms)` : ''} ──</Text>;

    case 'phase':
      return <Text color={appAccents.amber} bold>◈ {ev.n}. {ev.title.toUpperCase()}</Text>;

    case 'skill':
      return <Text color={appAccents.violet}>◈ skill loaded · {ev.names.join(', ')}</Text>;

    case 'note':
      return ev.tone === 'cause' ? (
        <Box borderStyle="single" borderColor={appAccents.amber} paddingX={1}>
          <Text color={appAccents.amber} bold>✦ ROOT CAUSE: </Text>
          <Text>{ev.text}</Text>
        </Box>
      ) : (
        <Text dimColor>· {ev.text}</Text>
      );

    case 'subagent': {
      const actId = ev.activityId ?? `evt_${ev.id}`;
      const nested = ctx?.nestedByParent?.get(actId) ?? [];
      const icon = ev.status === 'completed' ? '✓' : ev.status === 'failed' || ev.status === 'interrupted' ? '✗' : (ctx?.spinnerFrame ?? '⠋');
      const color = ev.status === 'completed' ? 'green' : ev.status === 'running' ? 'cyan' : 'red';
      return (
        <Box flexDirection="column" borderStyle="single" borderColor={cardBorderColor(ev, ctx, appAccents.magenta)} paddingX={1}>
          <Text bold color={color}>{icon} SUBAGENTS ({ev.workers.length}) · {ev.status}</Text>
          {ev.workers.map((w) => (
            <Box key={w.id} flexDirection="column" paddingLeft={1}>
              <Text>
                <Text color={w.status === 'completed' ? 'green' : w.status === 'running' ? 'cyan' : 'red'}>
                  {w.status === 'completed' ? '✓' : w.status === 'running' ? (ctx?.spinnerFrame ?? '⠋') : '✗'} {w.name}
                </Text>
                <Text dimColor> ({w.role})</Text>
                {w.progress ? <Text dimColor> — {w.progress}</Text> : null}
                {w.finding ? <Text color="green"> · {w.finding}</Text> : null}
              </Text>
              {(w.calls ?? []).map((c, ci) => (
                <Text key={ci} dimColor>  ↳ {c.name} [{c.status}]{c.durationMs !== undefined ? ` ${c.durationMs}ms` : ''}</Text>
              ))}
            </Box>
          ))}
          {nested.map((ne) => (
            <Text key={ne.id} dimColor>  ↳ {ne.kind === 'tool' ? `${ne.name} [${ne.status}]` : ne.kind}</Text>
          ))}
        </Box>
      );
    }

    case 'model_route':
      return <Text dimColor>↳ route {ev.model} · {ev.reason}</Text>;

    case 'context_update':
      return <Text dimColor>↳ context {ev.pct}% ◆</Text>;

    default: {
      const _exhaustive: never = ev;
      void _exhaustive;
      return <Text dimColor>[unknown event]</Text>;
    }
  }
}
