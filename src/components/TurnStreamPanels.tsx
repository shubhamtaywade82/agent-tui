import React from 'react';
import { Box, Text } from '@nemesis-oss/termina-core';

export type TurnPhase = 'idle' | 'reason' | 'act' | 'observe' | 'respond' | 'done';
export const PHASES: readonly TurnPhase[] = ['idle', 'reason', 'act', 'observe', 'respond', 'done'];

export const PHASE_COLORS: Record<TurnPhase, string> = {
  idle: 'gray',
  reason: 'yellow',
  act: 'blue',
  observe: 'magenta',
  respond: 'green',
  done: 'green',
};

export const KIND_COLORS = {
  thinking: 'yellow',
  tool: 'blue',
  text: 'green',
} as const;

export const LoopStrip: React.FC<{ phase: TurnPhase }> = ({ phase }) => (
  <Box>
    {PHASES.map((p, idx) => {
      const isActive = p === phase;
      return (
        <Box key={p}>
          <Text
            color={isActive ? 'black' : 'gray'}
            backgroundColor={isActive ? PHASE_COLORS[p] : undefined}
            bold={isActive}
          >
            {` ${p.toUpperCase()} `}
          </Text>
          {idx < PHASES.length - 1 ? <Text dimColor>{p === 'observe' ? '↺' : '→'}</Text> : null}
        </Box>
      );
    })}
  </Box>
);

export const DiffLine: React.FC<{ line: string }> = ({ line }) => {
  const isAdd = line.startsWith('+');
  const isDel = line.startsWith('-');
  const isHunk = line.startsWith('@@');
  const bg = isAdd ? '#003200' : isDel ? '#3c0000' : undefined;
  const color = isAdd ? 'green' : isDel ? 'red' : isHunk ? 'cyan' : 'gray';
  return (
    <Box backgroundColor={bg}>
      <Text color={color}>{line}</Text>
    </Box>
  );
};

export interface ContextBreakdown {
  system: number;
  history: number;
  thinking: number;
  tools: number;
  text: number;
}

const CONTEXT_COLORS: Record<keyof ContextBreakdown, string> = {
  system: '#5f5f87',
  history: '#5f875f',
  thinking: '#afaf00',
  tools: '#005faf',
  text: '#00af00',
};

export const ContextPanel: React.FC<{
  context: ContextBreakdown;
  windowSize?: number;
  width?: number;
  estimated?: boolean;
}> = ({ context, windowSize, width = 24, estimated = false }) => {
  const total = Object.values(context).reduce((sum, v) => sum + v, 0);
  if (!windowSize || windowSize <= 0) {
    return (
      <Box flexDirection="column" paddingX={1}>
        <Text dimColor wrap="truncate-end">
          {`context · ${estimated ? '~' : ''}${total.toLocaleString()} tok · window n/a`}
        </Text>
        <Text color="#444444">{'░'.repeat(width)}</Text>
      </Box>
    );
  }
  const segments = (Object.keys(CONTEXT_COLORS) as Array<keyof ContextBreakdown>).map((k) => ({
    key: k,
    cells: Math.min(width, Math.round((context[k] / windowSize) * width)),
    color: CONTEXT_COLORS[k],
  }));
  const used = Math.min(width, segments.reduce((sum, s) => sum + s.cells, 0));
  const pct = ((total / windowSize) * 100).toFixed(1);

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text dimColor wrap="truncate-end">
        {`context · ${estimated ? '~' : ''}${pct}%`}
      </Text>
      <Text>
        {segments.map((s) => (
          <Text key={s.key} color={s.color}>{'█'.repeat(s.cells)}</Text>
        ))}
        <Text color="#222222">{'░'.repeat(Math.max(0, width - used))}</Text>
      </Text>
    </Box>
  );
};

export interface WaterfallItem {
  id: number;
  title: string;
  kind: 'thinking' | 'tool' | 'text';
  startMs: number;
  endMs: number;
}

export interface TimelineSegment {
  kind: 'thinking' | 'tool' | 'text';
  startMs: number;
  endMs: number;
}

function normalizeSegments<T extends { startMs: number; endMs: number }>(
  items: readonly T[],
  totalMs: number,
): { items: Array<T & { relStart: number; relEnd: number }>; span: number } {
  if (items.length === 0) return { items: [], span: Math.max(1, totalMs) };
  const minStart = Math.min(...items.map((i) => i.startMs));
  const maxEnd = Math.max(...items.map((i) => i.endMs));
  // Treat values larger than 10^9 as Unix epoch ms and shift them to run-relative offsets.
  const isEpoch = minStart > 1_000_000_000;
  const origin = isEpoch ? minStart : 0;
  const itemsNorm = items.map((i) => ({
    ...i,
    relStart: Math.max(0, i.startMs - origin),
    relEnd: Math.max(i.startMs - origin, i.endMs - origin),
  }));
  const span = Math.max(1, totalMs, maxEnd - origin);
  return { items: itemsNorm, span };
}

export function normalizeWaterfallItems(events: readonly any[]): WaterfallItem[] {
  const timed = events.filter(
    (e) => (e.kind === 'thinking' || e.kind === 'tool' || e.kind === 'assistant') && typeof e.durationMs === 'number' && e.durationMs > 0,
  );
  if (timed.length === 0) return [];
  const origin = Math.min(...events.map((e) => (typeof e.timestamp === 'number' ? e.timestamp : Infinity)));
  const base = Number.isFinite(origin) ? origin : 0;
  return timed.map((e) => {
    const startMs = Math.max(0, (e.timestamp ?? base) - base);
    const kind: WaterfallItem['kind'] = e.kind === 'thinking' ? 'thinking' : e.kind === 'tool' ? 'tool' : 'text';
    const title = e.kind === 'tool' ? String(e.name ?? 'tool') : e.kind;
    return { id: e.id, title, kind, startMs, endMs: startMs + e.durationMs };
  });
}

export const Waterfall: React.FC<{ items: readonly WaterfallItem[]; totalMs: number; trackWidth?: number }> = ({
  items,
  totalMs,
  trackWidth = 12,
}) => {
  const visible = items.slice(-5);
  const { items: norm, span } = normalizeSegments(visible, totalMs);
  return (
    <Box flexDirection="column" paddingX={1}>
      <Text dimColor>{`waterfall · ${span < 1000 ? `${Math.round(span)}ms` : `${(span / 1000).toFixed(1)}s`}`}</Text>
      {norm.map((it) => {
        const left = Math.min(trackWidth - 1, Math.round((it.relStart / span) * trackWidth));
        const width = Math.max(1, Math.round(((it.relEnd - it.relStart) / span) * trackWidth));
        const barLen = Math.min(width, trackWidth - left);
        return (
          <Text key={it.id} wrap="truncate-end">
            <Text dimColor>{`${it.title.slice(0, 8).padEnd(8)} `}</Text>
            <Text>{' '.repeat(left)}</Text>
            <Text color={KIND_COLORS[it.kind]}>{'█'.repeat(barLen)}</Text>
          </Text>
        );
      })}
    </Box>
  );
};

export interface EconomicsMetrics {
  inputTokens: number;
  outputTokens: number;
  elapsedMs: number;
  iterations: number;
  toolCalls: number;
  wireCount: number;
  costUsd?: number | null;
  estimated?: boolean;
}

export const Economics: React.FC<{ metrics: EconomicsMetrics }> = ({ metrics }) => {
  const elapsed = Math.max(0.001, metrics.elapsedMs / 1000);
  const velocity = metrics.outputTokens > 0 ? Math.round(metrics.outputTokens / elapsed) : 0;
  const prefix = metrics.estimated ? '~' : '';
  const costLabel = typeof metrics.costUsd === 'number' ? `$${metrics.costUsd.toFixed(4)}` : 'n/a';
  const rows: Array<[string, string, string]> = [
    ['input', `${prefix}${metrics.inputTokens.toLocaleString()}`, 'blue'],
    ['output', `${prefix}${metrics.outputTokens.toLocaleString()}`, 'magenta'],
    ['velocity', `${velocity} tok/s`, 'cyan'],
    ['cost', costLabel, typeof metrics.costUsd === 'number' ? 'green' : 'gray'],
    ['iterations', String(metrics.iterations), 'white'],
    ['tool calls', String(metrics.toolCalls), 'blue'],
    ['events', String(metrics.wireCount), 'white'],
  ];
  return (
    <Box flexDirection="column" paddingX={1}>
      <Text dimColor>{`token economics${metrics.estimated ? ' (~est)' : ''}`}</Text>
      {rows.map(([label, value, color]) => (
        <Text key={label}>
          <Text dimColor>{label.padEnd(10)}</Text>
          <Text color={color} bold={color !== 'gray'}>{value}</Text>
        </Text>
      ))}
    </Box>
  );
};

export const Timeline: React.FC<{
  segments: readonly TimelineSegment[];
  totalMs: number;
  width: number;
}> = ({ segments, totalMs, width }) => {
  const { items: norm, span } = normalizeSegments(segments, totalMs);
  const cells = Array.from({ length: width }, () => '─');
  for (const s of norm) {
    const from = Math.min(width - 1, Math.floor((s.relStart / span) * width));
    const to = Math.max(from + 1, Math.ceil((s.relEnd / span) * width));
    for (let i = from; i < Math.min(to, width); i++) cells[i] = '█';
  }
  return <Text color="gray">{cells.join('')}</Text>;
};

export function toWireLabel(ev: any): string {
  switch (ev.kind) {
    case 'user': return `[srv] user "${ev.text?.slice(0, 18)}"`;
    case 'thinking': return ev.streaming ? '[dlt] thinking...' : `[srv] thought (${((ev.durationMs ?? 0) / 1000).toFixed(1)}s)`;
    case 'assistant': return ev.streaming ? `[dlt] token "${ev.text?.slice(-16)}"` : '[srv] message_stop';
    case 'tool': return `[tool] ${ev.name} ${ev.status}`;
    case 'file_op': return `[tool] ${ev.op} ${ev.path?.slice(-16)}`;
    case 'plan': return `[sys] plan [${ev.taskId}] ${ev.status}`;
    case 'mcp': return `[sys] mcp ${ev.server} ${ev.status}`;
    case 'usage': return `[srv] usage ${ev.scope} ${ev.tokens}`;
    case 'error': return `[sys] error ${ev.category}`;
    default: return `[sys] ${ev.category || ev.kind}`;
  }
}

export function deriveLoopPhase(events: readonly any[], phase?: TurnPhase): TurnPhase {
  if (phase) return phase;
  if (events.length === 0) return 'idle';
  const last = events[events.length - 1]!;
  if (last.kind === 'thinking' && last.streaming) return 'reason';
  if (last.kind === 'tool' && last.status === 'running') return 'act';
  if (last.kind === 'tool' && (last.status === 'success' || last.status === 'error')) return 'observe';
  if (last.kind === 'assistant' && last.streaming) return 'respond';
  if (last.kind === 'usage' || (last.kind === 'assistant' && !last.streaming)) return 'done';
  return 'idle';
}

export function calcEconomics(events: readonly any[]): EconomicsMetrics {
  let measuredInput = 0;
  let measuredOutput = 0;
  let hasUsage = false;
  let estInput = 0;
  let estOutput = 0;
  let toolCalls = 0;
  const start = events[0]?.timestamp ?? 0;
  const end = events[events.length - 1]?.timestamp ?? start;

  for (const e of events) {
    if (e.kind === 'usage') {
      hasUsage = true;
      if (e.scope === 'input') measuredInput += e.tokens ?? 0;
      else if (e.scope === 'output' || e.scope === 'thinking') measuredOutput += e.tokens ?? 0;
    } else if (e.kind === 'user') {
      estInput += Math.round((e.text?.length ?? 0) / 4);
    } else if (e.kind === 'thinking' || e.kind === 'assistant') {
      estOutput += Math.round((e.text?.length ?? 0) / 4);
    } else if (e.kind === 'tool') {
      toolCalls++;
    }
  }

  return {
    inputTokens: hasUsage ? measuredInput : estInput,
    outputTokens: hasUsage ? measuredOutput : estOutput,
    elapsedMs: Math.max(0, end - start),
    iterations: events.length === 0 ? 0 : Math.max(1, toolCalls > 0 ? 2 : 1),
    toolCalls,
    wireCount: events.length,
    costUsd: null,
    estimated: !hasUsage,
  };
}

export function calcContext(events: readonly any[]): ContextBreakdown {
  let system = 0;
  let thinking = 0;
  let text = 0;
  let tools = 0;
  let history = 0;
  for (const e of events) {
    if (e.kind === 'system') system += Math.round((e.message?.length ?? 0) / 4);
    else if (e.kind === 'thinking') thinking += Math.round((e.text?.length ?? 0) / 4);
    else if (e.kind === 'assistant') text += Math.round((e.text?.length ?? 0) / 4);
    else if (e.kind === 'tool') tools += Math.round(((e.result?.length ?? 0)) / 4);
    else if (e.kind === 'user') history += Math.round((e.text?.length ?? 0) / 4);
  }
  return { system, history, thinking, tools, text };
}
