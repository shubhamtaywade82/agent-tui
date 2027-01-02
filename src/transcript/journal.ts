/**
 * src/transcript/journal.ts
 *
 * Append-only execution journal, integrity chain hash, deterministic replay
 * through `transcriptReducer`, activity projection selector, and Markdown /
 * JSON exporters.
 *
 * Wrapping `TranscriptCallbacks` keeps the reducer pure and makes local vs
 * Nexum runs produce identical replayable journals.
 */
import type { TranscriptCallbacks } from './callbacks.js';
import { transcriptReducer } from './reducer.js';
import {
  initialTranscriptState,
  type MetricProvenance,
  type RunStatus,
  type TranscriptAction,
  type TranscriptEvent,
  type TranscriptState,
} from './types.js';

export interface JournalRecord {
  readonly seq: number;
  readonly eventId: string;
  readonly ts: number;
  readonly sessionId: string;
  readonly runId: string;
  readonly turnId: string;
  readonly activityId?: string;
  readonly agentId?: string;
  readonly kind: string;
  readonly hash: string;
  readonly action: TranscriptAction;
}

export interface JournalEnvelopeOptions {
  readonly sessionId?: string;
  readonly runId?: string;
  readonly turnId?: string;
  readonly agentId?: string;
}

export interface ExecutionJournal {
  readonly records: readonly JournalRecord[];
  readonly seq: number;
  readonly hashInt: number;
  readonly chainHash: string;
  readonly sessionId: string;
  readonly runId: string;
  readonly turnId: string;
  setContext(ctx: Partial<JournalEnvelopeOptions>): void;
  record(action: TranscriptAction, ts?: number): JournalRecord;
  clear(): void;
}

export function computeHashStep(prevHash: number, seq: number, kind: string): number {
  return (prevHash * 31 + seq + kind.length * 7) >>> 0;
}

export function formatChainHash(hashInt: number): string {
  return (hashInt >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function actionKindLabel(action: TranscriptAction): string {
  return action.type === 'add' ? action.ev.kind : `action.${action.type}`;
}

function actionActivityId(action: TranscriptAction): string | undefined {
  if (action.type === 'add') return action.ev.activityId ?? `evt_${action.ev.id}`;
  if ('id' in action) return `evt_${action.id}`;
  return undefined;
}

function actionAgentId(action: TranscriptAction, fallback: string): string | undefined {
  if (action.type === 'add') return action.ev.agentId ?? fallback;
  return fallback;
}

/** Create an append-only execution journal with deterministic chain hashing. */
export function createExecutionJournal(opts: JournalEnvelopeOptions = {}): ExecutionJournal {
  let records: JournalRecord[] = [];
  let seq = 0;
  let hashInt = 0;
  let sessionId = opts.sessionId ?? 'session_local';
  let runId = opts.runId ?? 'run_1';
  let turnId = opts.turnId ?? 'turn_1';
  let agentId = opts.agentId ?? 'main';

  return {
    get records() { return records; },
    get seq() { return seq; },
    get hashInt() { return hashInt; },
    get chainHash() { return formatChainHash(hashInt); },
    get sessionId() { return sessionId; },
    get runId() { return runId; },
    get turnId() { return turnId; },
    setContext(ctx) {
      if (ctx.sessionId) sessionId = ctx.sessionId;
      if (ctx.runId) runId = ctx.runId;
      if (ctx.turnId) turnId = ctx.turnId;
      if (ctx.agentId) agentId = ctx.agentId;
    },
    record(action, ts = Date.now()) {
      seq += 1;
      const kind = actionKindLabel(action);
      hashInt = computeHashStep(hashInt, seq, kind);
      const rec: JournalRecord = {
        seq,
        eventId: `evt_${String(seq).padStart(4, '0')}`,
        ts,
        sessionId,
        runId,
        turnId,
        activityId: actionActivityId(action),
        agentId: actionAgentId(action, agentId),
        kind,
        hash: formatChainHash(hashInt),
        action,
      };
      records = [...records, rec];
      return rec;
    },
    clear() {
      records = [];
      seq = 0;
      hashInt = 0;
    },
  };
}

/** Decorate a `TranscriptCallbacks` instance so every action is appended to the journal. */
export function createJournaledCallbacks(
  inner: TranscriptCallbacks,
  journal: ExecutionJournal,
): TranscriptCallbacks {
  return {
    nextId: () => inner.nextId(),
    add(ev) {
      const rec = journal.record({ type: 'add', ev }, ev.timestamp);
      const stamped: TranscriptEvent = {
        ...ev,
        seq: ev.seq ?? rec.seq,
        eventId: ev.eventId ?? rec.eventId,
        sessionId: ev.sessionId ?? rec.sessionId,
        runId: ev.runId ?? rec.runId,
        turnId: ev.turnId ?? rec.turnId,
        activityId: ev.activityId ?? rec.activityId,
        agentId: ev.agentId ?? rec.agentId,
      };
      inner.add(stamped);
    },
    append(id, delta) {
      journal.record({ type: 'append', id, delta });
      inner.append(id, delta);
    },
    patch(id, patch) {
      journal.record({ type: 'patch', id, patch });
      inner.patch(id, patch);
    },
    finish(id, durationMs) {
      journal.record({ type: 'finish', id, durationMs });
      inner.finish(id, durationMs);
    },
    finalize(status, reason) {
      journal.record({ type: 'finalize', status, reason });
      inner.finalize(status, reason);
    },
    truncate(keepFromIndex) {
      journal.record({ type: 'truncate', keepFromIndex });
      inner.truncate(keepFromIndex);
    },
    clear() {
      journal.record({ type: 'clear' });
      inner.clear();
    },
  };
}

/** Verify monotonic seq ordering and integrity chain hash across all records. */
export function verifyJournalChain(records: readonly JournalRecord[]): { valid: boolean; brokenAtSeq?: number; chainHash: string } {
  let h = 0;
  for (let i = 0; i < records.length; i++) {
    const rec = records[i]!;
    if (rec.seq !== i + 1) return { valid: false, brokenAtSeq: rec.seq, chainHash: formatChainHash(h) };
    h = computeHashStep(h, rec.seq, rec.kind);
    if (rec.hash !== formatChainHash(h)) return { valid: false, brokenAtSeq: rec.seq, chainHash: formatChainHash(h) };
  }
  return { valid: true, chainHash: formatChainHash(h) };
}

/** Replay journal records through `transcriptReducer` to reproduce identical state. */
export function replayJournal(
  records: readonly JournalRecord[],
  seed: TranscriptState = initialTranscriptState,
): TranscriptState {
  let state = seed;
  for (const rec of records) {
    if (rec.action.type === 'add') {
      const stamped: TranscriptEvent = {
        ...rec.action.ev,
        seq: rec.action.ev.seq ?? rec.seq,
        eventId: rec.action.ev.eventId ?? rec.eventId,
        sessionId: rec.action.ev.sessionId ?? rec.sessionId,
        runId: rec.action.ev.runId ?? rec.runId,
        turnId: rec.action.ev.turnId ?? rec.turnId,
        activityId: rec.action.ev.activityId ?? rec.activityId,
        agentId: rec.action.ev.agentId ?? rec.agentId,
      };
      state = transcriptReducer(state, { type: 'add', ev: stamped });
    } else {
      state = transcriptReducer(state, rec.action);
    }
  }
  return state;
}

export function serializeJournalJsonl(records: readonly JournalRecord[]): string {
  return records.map((r) => JSON.stringify(r)).join('\n');
}

export function parseJournalJsonl(raw: string): JournalRecord[] {
  return raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as JournalRecord);
}

/* ------------------------------------------------------------------ *
 * Activity projection selector (derived from immutable events)
 * ------------------------------------------------------------------ */

export interface AgentRosterEntry {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly status: string;
  readonly eventCount: number;
}

export interface TurnTokenBucket {
  readonly turn: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface ToolCategoryCounts {
  readonly fs: number;
  readonly search: number;
  readonly shell: number;
  readonly verification: number;
  readonly mcp: number;
}

export interface ProjectionMetrics {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly tokenProvenance: MetricProvenance;
  readonly contextPct: number | null;
  readonly contextPeakPct: number | null;
  readonly contextWindow: number | null;
  readonly toolCalls: number;
  readonly modelTurns: number;
  readonly filesModified: number;
  readonly testsPass: number;
  readonly testsFail: number;
  readonly errors: number;
  readonly elapsedMs: number;
  readonly toolCounts: ToolCategoryCounts;
  readonly perTurn: readonly TurnTokenBucket[];
  readonly kindCounts: Readonly<Record<string, number>>;
}

export interface DiffStats {
  readonly add: number;
  readonly del: number;
}

export interface ActivityProjection {
  readonly status: RunStatus;
  readonly runId: string | null;
  readonly plan: readonly Extract<TranscriptEvent, { kind: 'plan' }>[];
  readonly agents: readonly AgentRosterEntry[];
  readonly metrics: ProjectionMetrics;
  readonly topLevelEvents: readonly TranscriptEvent[];
  readonly nestedByParent: ReadonlyMap<string, readonly TranscriptEvent[]>;
  readonly throughputBuckets: readonly number[];
  readonly diffSummary: DiffStats;
  readonly pendingApprovalId: number | null;
}

export function computeDiffStats(diff: string): DiffStats {
  let add = 0;
  let del = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) add += 1;
    else if (line.startsWith('-') && !line.startsWith('---')) del += 1;
  }
  return { add, del };
}

/** Build a simple unified diff preview from `before` and `after` strings. */
export function buildSimpleDiff(path: string, before = '', after = ''): string {
  const bLines = before ? before.split('\n') : [];
  const aLines = after ? after.split('\n') : [];
  const lines = [`--- a/${path}`, `+++ b/${path}`, `@@ -1,${bLines.length} +1,${aLines.length} @@`];
  for (const l of bLines) lines.push(`-${l}`);
  for (const l of aLines) lines.push(`+${l}`);
  return lines.join('\n');
}

function classifyToolCategory(name: string, explicit?: string): keyof ToolCategoryCounts {
  if (explicit === 'fs' || explicit === 'search' || explicit === 'shell' || explicit === 'verification' || explicit === 'mcp') {
    return explicit;
  }
  if (/rspec|rubocop|test|verify|lint/i.test(name)) return 'verification';
  if (/grep|glob|search|find/i.test(name)) return 'search';
  if (/shell|exec|code|git|clone/i.test(name)) return 'shell';
  if (/mcp/i.test(name)) return 'mcp';
  return 'fs';
}

function computeThroughputBuckets(events: readonly TranscriptEvent[]): number[] {
  const buckets = new Array<number>(60).fill(0);
  if (events.length === 0) return buckets;
  const end = events[events.length - 1]!.timestamp;
  for (const ev of events) {
    const secsAgo = Math.floor((end - ev.timestamp) / 1000);
    if (secsAgo >= 0 && secsAgo < 60) buckets[59 - secsAgo] = (buckets[59 - secsAgo] ?? 0) + 1;
  }
  return buckets;
}

/** Pure projection fold over immutable transcript events. */
export function computeActivityProjection(
  events: readonly TranscriptEvent[],
  records: readonly JournalRecord[] = [],
): ActivityProjection {
  let status: RunStatus = events.length === 0 ? 'booting' : 'running';
  let runId: string | null = null;
  let measuredIn = 0;
  let measuredOut = 0;
  let hasUsage = false;
  let estIn = 0;
  let estOut = 0;
  let contextPct: number | null = null;
  let contextPeakPct: number | null = null;
  let contextWindow: number | null = null;
  let toolCalls = 0;
  let modelTurns = 0;
  let filesModified = 0;
  let testsPass = 0;
  let testsFail = 0;
  let errors = 0;
  let pendingApprovalId: number | null = null;
  let diffAdd = 0;
  let diffDel = 0;
  const toolCounts = { fs: 0, search: 0, shell: 0, verification: 0, mcp: 0 };
  const kindCounts: Record<string, number> = {};
  const turnMap = new Map<string, { inTok: number; outTok: number }>();
  const agentMap = new Map<string, AgentRosterEntry>();
  const planMap = new Map<string, Extract<TranscriptEvent, { kind: 'plan' }>>();
  const nestedByParent = new Map<string, TranscriptEvent[]>();
  const topLevelEvents: TranscriptEvent[] = [];

  const ensureAgent = (id: string, name: string, role: string, st: string) => {
    const prev = agentMap.get(id);
    agentMap.set(id, {
      id,
      name: prev?.name ?? name,
      role: prev?.role ?? role,
      status: st || prev?.status || 'running',
      eventCount: (prev?.eventCount ?? 0) + 1,
    });
  };

  for (const ev of events) {
    kindCounts[ev.kind] = (kindCounts[ev.kind] ?? 0) + 1;
    if (ev.runId) runId = ev.runId;
    if (ev.agentId) ensureAgent(ev.agentId, ev.agentId === 'main' ? 'main-agent' : ev.agentId, ev.agentId === 'main' ? 'orchestrator' : 'worker', '');

    if (ev.kind === 'run') {
      status = ev.status;
      if (ev.phase === 'started') ensureAgent('main', 'main-agent', 'orchestrator', 'running');
      if (ev.phase === 'completed' || ev.phase === 'cancelled') {
        const cur = agentMap.get('main');
        if (cur) agentMap.set('main', { ...cur, status: ev.phase === 'completed' ? 'completed' : 'cancelled' });
      }
    } else if (ev.kind === 'model_route') {
      modelTurns += 1;
    } else if (ev.kind === 'context_update') {
      contextPct = ev.pct;
      contextPeakPct = contextPeakPct === null ? ev.pct : Math.max(contextPeakPct, ev.pct);
    } else if (ev.kind === 'usage') {
      hasUsage = true;
      if (ev.contextWindow > 0) contextWindow = ev.contextWindow;
      const tKey = ev.turnId ?? 'turn_1';
      const bucket = turnMap.get(tKey) ?? { inTok: 0, outTok: 0 };
      if (ev.scope === 'input') { measuredIn += ev.tokens; bucket.inTok += ev.tokens; }
      else if (ev.scope === 'output' || ev.scope === 'thinking') { measuredOut += ev.tokens; bucket.outTok += ev.tokens; }
      turnMap.set(tKey, bucket);
    } else if (ev.kind === 'user') {
      estIn += Math.round(ev.text.length / 4);
    } else if (ev.kind === 'assistant' || ev.kind === 'thinking') {
      estOut += Math.round(ev.text.length / 4);
    } else if (ev.kind === 'plan') {
      planMap.set(ev.taskId, ev);
    } else if (ev.kind === 'tool') {
      if (ev.nested && ev.parentActivityId) {
        const arr = nestedByParent.get(ev.parentActivityId) ?? [];
        arr.push(ev);
        nestedByParent.set(ev.parentActivityId, arr);
        continue;
      }
      toolCalls += 1;
      const cat = classifyToolCategory(ev.name, ev.category);
      toolCounts[cat] += 1;
      if (ev.tests) {
        testsPass += ev.tests.pass;
        testsFail += ev.tests.fail;
      }
      if (ev.status === 'error') errors += 1;
    } else if (ev.kind === 'subagent') {
      for (const w of ev.workers) {
        ensureAgent(w.id, w.name, w.role, w.status);
      }
    } else if (ev.kind === 'file_op') {
      if (ev.status === 'applied') filesModified += 1;
      const patch = ev.diff ?? (ev.before || ev.after ? buildSimpleDiff(ev.path, ev.before, ev.after) : '');
      if (patch) {
        const ds = computeDiffStats(patch);
        diffAdd += ds.add;
        diffDel += ds.del;
      }
    } else if (ev.kind === 'elicitation') {
      if (!ev.choice) {
        pendingApprovalId = ev.id;
        status = 'awaiting';
      } else if (ev.choice === 'timed_out') {
        status = 'stalled';
      }
    } else if (ev.kind === 'error') {
      errors += 1;
    }

    if (ev.kind !== 'usage' && ev.kind !== 'model_route' && ev.kind !== 'context_update') {
      topLevelEvents.push(ev);
    }
  }

  for (const r of records) {
    kindCounts[r.kind] = kindCounts[r.kind] ?? 1;
  }

  const firstTs = events[0]?.timestamp ?? 0;
  const lastTs = events[events.length - 1]?.timestamp ?? firstTs;
  const totalTok = hasUsage ? measuredIn + measuredOut : estIn + estOut;
  if (contextPct === null && contextWindow && contextWindow > 0 && totalTok > 0) {
    contextPct = Math.min(100, Math.round((totalTok / contextWindow) * 100));
    contextPeakPct = contextPct;
  }

  return {
    status,
    runId,
    plan: [...planMap.values()],
    agents: [...agentMap.values()],
    metrics: {
      inputTokens: hasUsage ? measuredIn : estIn,
      outputTokens: hasUsage ? measuredOut : estOut,
      tokenProvenance: hasUsage ? 'measured' : 'estimated',
      contextPct,
      contextPeakPct,
      contextWindow,
      toolCalls,
      modelTurns: modelTurns || (events.some((e) => e.kind === 'assistant') ? 1 : 0),
      filesModified,
      testsPass,
      testsFail,
      errors,
      elapsedMs: Math.max(0, lastTs - firstTs),
      toolCounts,
      perTurn: [...turnMap.entries()].map(([turn, v]) => ({ turn, inputTokens: v.inTok, outputTokens: v.outTok })),
      kindCounts,
    },
    topLevelEvents,
    nestedByParent,
    throughputBuckets: computeThroughputBuckets(events),
    diffSummary: { add: diffAdd, del: diffDel },
    pendingApprovalId,
  };
}

/* ------------------------------------------------------------------ *
 * Exporters (reconstructed from events / journal)
 * ------------------------------------------------------------------ */

export function exportJournalJson(
  journal: Pick<ExecutionJournal, 'records' | 'seq' | 'chainHash' | 'sessionId' | 'runId'>,
): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      sessionId: journal.sessionId,
      runId: journal.runId,
      seq: journal.seq,
      chainHash: journal.chainHash,
      records: journal.records,
    },
    null,
    2,
  );
}

export function exportTranscriptMarkdown(
  events: readonly TranscriptEvent[],
  meta: { title?: string; runId?: string; chainHash?: string } = {},
): string {
  const proj = computeActivityProjection(events);
  const lines: string[] = [
    `# ${meta.title ?? 'TERMINA Transcript'}`,
    '',
    `- Run: ${meta.runId ?? proj.runId ?? 'local'}`,
    `- Status: ${proj.status.toUpperCase()}`,
    `- Events: ${events.length}${meta.chainHash ? ` · Chain hash: ${meta.chainHash}` : ''}`,
    `- Tokens (${proj.metrics.tokenProvenance === 'measured' ? '● measured' : '◆ estimated'}): ${proj.metrics.inputTokens} in / ${proj.metrics.outputTokens} out`,
    `- Tools ●: ${proj.metrics.toolCalls} · Files applied: ${proj.metrics.filesModified} · Tests: ${proj.metrics.testsPass} pass / ${proj.metrics.testsFail} fail · Errors: ${proj.metrics.errors}`,
    '',
    '---',
    '',
  ];

  for (const ev of events) {
    switch (ev.kind) {
      case 'user': lines.push(`### USER${ev.queued ? ' (QUEUED)' : ''}\n\n${ev.text}\n`); break;
      case 'phase': lines.push(`## ◈ ${ev.n}. ${ev.title}\n`); break;
      case 'skill': lines.push(`> Skill loaded: ${ev.names.join(', ')}\n`); break;
      case 'note': lines.push(`> ${ev.tone === 'cause' ? 'ROOT CAUSE: ' : ''}${ev.text}\n`); break;
      case 'tool':
        lines.push(`- **Tool \`${ev.name}\`** (${ev.status}${ev.durationMs !== undefined ? `, ${ev.durationMs}ms` : ''})${ev.tests ? ` · tests ${ev.tests.pass}/${ev.tests.pass + ev.tests.fail}` : ''}`);
        if (ev.command) lines.push(`  \`$ ${ev.command}\``);
        if (ev.result) lines.push(`  Result: ${ev.result.slice(0, 400)}`);
        if (ev.error) lines.push(`  Error: ${ev.error}`);
        break;
      case 'file_op': {
        const diff = ev.diff ?? (ev.before || ev.after ? buildSimpleDiff(ev.path, ev.before, ev.after) : '');
        lines.push(`### FILE \`${ev.path}\` (${ev.status ?? 'proposed'})\n`);
        if (diff) lines.push('```diff', diff, '```\n');
        break;
      }
      case 'elicitation':
        lines.push(`> **Approval** \`${ev.toolName}\`: ${ev.prompt} → **${ev.choice ?? 'awaiting'}**\n`);
        break;
      case 'subagent':
        lines.push(`### SUBAGENTS (${ev.status})\n`);
        for (const w of ev.workers) {
          lines.push(`- ${w.name} (${w.role}): ${w.status}${w.finding ? ` — ${w.finding}` : ''}`);
        }
        lines.push('');
        break;
      case 'assistant': lines.push(`### ASSISTANT\n\n${ev.text}\n`); break;
      case 'error': lines.push(`> **ERROR** (${ev.category}): ${ev.message}${ev.recovery ? `\n> Recovery: ${ev.recovery}` : ''}\n`); break;
      case 'run':
        if (ev.phase !== 'started') lines.push(`---\n\n**RUN ${ev.status.toUpperCase()}**${ev.reason ? ` — ${ev.reason}` : ''}\n`);
        break;
      default: break;
    }
  }

  lines.push('\n_Legend: ● measured · ◆ estimated_');
  return lines.join('\n');
}
