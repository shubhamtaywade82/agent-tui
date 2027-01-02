/**
 * src/transcript/callbacks.ts
 *
 * Callback contract separating the agent engine from React/renderers.
 * Factories construct normalized TranscriptEvent payloads with consistent defaults.
 */
import type { Dispatch } from 'react';
import type {
  ElicitationChoice,
  ElicitationEvent,
  FileOpKind,
  FileOpStatus,
  PlanStatus,
  RunStatus,
  SubagentWorker,
  ToolCategory,
  ToolStatus,
  TranscriptAction,
  TranscriptEvent,
  TranscriptState,
  UsageScope,
  VerificationTests,
} from './types.js';
import { mintId } from './types.js';

export interface TranscriptCallbacks {
  nextId(): number;
  add(ev: TranscriptEvent): void;
  append(id: number, delta: string): void;
  patch(id: number, patch: Readonly<Record<string, unknown>>): void;
  finish(id: number, durationMs?: number): void;
  finalize(status?: 'success' | 'cancelled', reason?: string): void;
  truncate(keepFromIndex: number): void;
  clear(): void;
}

export function createTranscriptCallbacks(
  dispatch: Dispatch<TranscriptAction>,
  getState: () => TranscriptState,
): TranscriptCallbacks {
  return {
    nextId: () => mintId(getState()),
    add: (ev) => dispatch({ type: 'add', ev }),
    append: (id, delta) => dispatch({ type: 'append', id, delta }),
    patch: (id, patch) => dispatch({ type: 'patch', id, patch }),
    finish: (id, durationMs) => dispatch({ type: 'finish', id, durationMs }),
    finalize: (status, reason) => dispatch({ type: 'finalize', status, reason }),
    truncate: (keepFromIndex) => dispatch({ type: 'truncate', keepFromIndex }),
    clear: () => dispatch({ type: 'clear' }),
  };
}

/* ------------------------------------------------------------------ *
 * Event factories
 * ------------------------------------------------------------------ */

export function makeUserEvent(id: number, text: string, queued = false): TranscriptEvent {
  return { kind: 'user', id, text, timestamp: Date.now(), ...(queued ? { queued: true } : {}) };
}

export function makeThinkingEvent(id: number): TranscriptEvent {
  return { kind: 'thinking', id, text: '', streaming: true, timestamp: Date.now() };
}

export function makeAssistantEvent(id: number): TranscriptEvent {
  return { kind: 'assistant', id, text: '', streaming: true, timestamp: Date.now() };
}

export function makePlanEvent(
  id: number,
  taskId: string,
  title: string,
  objective: string,
  maxAttempts = 3,
): TranscriptEvent {
  return {
    kind: 'plan',
    id,
    taskId,
    title,
    objective,
    status: 'pending',
    attempts: 0,
    maxAttempts,
    timestamp: Date.now(),
  };
}

export interface ToolEventExtras {
  readonly category?: ToolCategory;
  readonly command?: string;
  readonly meta?: string;
  readonly nested?: boolean;
  readonly parentActivityId?: string;
  readonly agentId?: string;
  readonly activityId?: string;
}

export function makeToolEvent(
  id: number,
  name: string,
  args: Record<string, unknown>,
  toolCallId?: string,
  extras?: ToolEventExtras,
): TranscriptEvent {
  const now = Date.now();
  return {
    kind: 'tool',
    id,
    name,
    arguments: args,
    status: 'running' as ToolStatus,
    timestamp: now,
    startedAt: now,
    toolCallId,
    ...extras,
  };
}

export function makeFileOpEvent(
  id: number,
  op: FileOpKind,
  path: string,
  extras: {
    toPath?: string;
    status?: FileOpStatus;
    content?: string;
    before?: string;
    after?: string;
    diff?: string;
    summary?: readonly string[];
    bytes?: number;
  } = {},
): TranscriptEvent {
  return { kind: 'file_op', id, op, path, status: 'proposed', timestamp: Date.now(), ...extras };
}

export function makeErrorEvent(
  id: number,
  category: string,
  message: string,
  detail?: string,
  extras?: { title?: string; recovery?: string },
): TranscriptEvent {
  return { kind: 'error', id, category, message, timestamp: Date.now(), detail, ...extras };
}

export function makeUsageEvent(id: number, scope: UsageScope, tokens: number, contextWindow: number): TranscriptEvent {
  return { kind: 'usage', id, scope, tokens, contextWindow, provenance: 'measured', timestamp: Date.now() };
}

export function makeSystemEvent(id: number, category: string, message: string): TranscriptEvent {
  return { kind: 'system', id, category, message, timestamp: Date.now() };
}

export function makeElicitationEvent(
  id: number,
  toolName: string,
  args: Record<string, unknown>,
  prompt: string,
  extras?: { expiresAt?: number; action?: string; detail?: string; autoApproved?: boolean },
): TranscriptEvent {
  return { kind: 'elicitation', id, toolName, arguments: args, prompt, timestamp: Date.now(), ...extras };
}

export function makeRunEvent(
  id: number,
  phase: 'started' | 'completed' | 'cancelled',
  status: RunStatus,
  extras: { runId?: string; provider?: string; model?: string; durationMs?: number; reason?: string } = {},
): TranscriptEvent {
  return { kind: 'run', id, phase, status, timestamp: Date.now(), ...extras };
}

export function makeTurnEvent(
  id: number,
  phase: 'started' | 'completed',
  turn: number,
  durationMs?: number,
): TranscriptEvent {
  return { kind: 'turn', id, phase, turn, timestamp: Date.now(), ...(durationMs !== undefined ? { durationMs } : {}) };
}

export function makePhaseEvent(id: number, n: number, title: string): TranscriptEvent {
  return { kind: 'phase', id, n, title, timestamp: Date.now() };
}

export function makeSkillEvent(id: number, names: readonly string[]): TranscriptEvent {
  return { kind: 'skill', id, names, timestamp: Date.now() };
}

export function makeNoteEvent(id: number, text: string, tone: 'progress' | 'cause' | 'info' = 'progress'): TranscriptEvent {
  return { kind: 'note', id, text, tone, timestamp: Date.now() };
}

export function makeSubagentEvent(
  id: number,
  workers: readonly SubagentWorker[],
  status: 'running' | 'completed' | 'failed' | 'interrupted' = 'running',
): TranscriptEvent {
  return { kind: 'subagent', id, workers, status, timestamp: Date.now() };
}

export function makeModelRouteEvent(id: number, model: string, reason: string): TranscriptEvent {
  return { kind: 'model_route', id, model, reason, timestamp: Date.now() };
}

export function makeContextUpdateEvent(id: number, pct: number): TranscriptEvent {
  return { kind: 'context_update', id, pct, provenance: 'estimated', timestamp: Date.now() };
}

/* ------------------------------------------------------------------ *
 * Patch helpers
 * ------------------------------------------------------------------ */

export function makeElicitationResolutionPatch(choice: ElicitationChoice): Readonly<Record<string, unknown>> {
  return { choice, resolvedAt: Date.now() };
}

export function makePlanStatusPatch(
  status: PlanStatus,
  extra: { failureReason?: string; note?: string; attempts?: number } = {},
): Readonly<Record<string, unknown>> {
  return { status, ...extra };
}

export interface ToolResultExtras {
  readonly exitCode?: number;
  readonly tests?: VerificationTests;
  readonly expectedFail?: boolean;
  readonly output?: string;
}

export function makeToolResultPatch(
  result: string,
  durationMs: number,
  error?: string,
  statusOverride?: ToolStatus,
  extras?: ToolResultExtras,
): Readonly<Record<string, unknown>> {
  const status: ToolStatus = statusOverride
    ? statusOverride
    : extras?.expectedFail
      ? 'fail_expected'
      : error
        ? 'error'
        : 'success';
  return {
    status,
    result,
    durationMs,
    ...(error ? { error } : {}),
    ...extras,
  };
}

export type { ElicitationEvent };
