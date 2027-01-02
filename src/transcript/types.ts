/**
 * src/transcript/types.ts
 *
 * Normalized transcript event model for agent-tui.
 *
 * DESIGN RULE (enforced by `callbacks.ts` and `journal.ts`): the agent engine
 * NEVER touches UI state directly. It emits events through `TranscriptCallbacks`.
 * Optional correlation fields (`seq`, `eventId`, `runId`, `turnId`,
 * `activityId`, `agentId`) allow the append-only journal and all 6 cockpit
 * views (Chat, Activity Timeline, Trace, GenUI, Observatory, Supervisor) to
 * project from a single deterministic stream.
 */

/* ------------------------------------------------------------------ *
 * Shared primitives
 * ------------------------------------------------------------------ */

/** Task lifecycle status — mirrors `TaskStatus` from src/tasks.ts. */
export type PlanStatus = 'pending' | 'in_progress' | 'completed' | 'blocked' | 'cancelled';

/** Tool execution status. `fail_expected` marks reproduced failures (amber). */
export type ToolStatus =
  | 'pending'
  | 'running'
  | 'success'
  | 'fail_expected'
  | 'error'
  | 'blocked'
  | 'interrupted';

/** Tool execution category — specializes card rendering without extra kinds. */
export type ToolCategory = 'fs' | 'search' | 'shell' | 'verification' | 'mcp';

/** MCP server connection status. */
export type McpStatus = 'connecting' | 'connected' | 'disconnected' | 'error';

/** User/system resolution for an elicitation prompt. */
export type ElicitationChoice =
  | 'allow_once'
  | 'allow_session'
  | 'deny'
  | 'timed_out'
  | 'cancelled';

/** Token usage scopes (matches ollama-sdk's `UsageScope`). */
export type UsageScope = 'input' | 'output' | 'thinking' | 'total';

/** File operation kind — drives DiffView rendering. */
export type FileOpKind = 'read' | 'write' | 'edit' | 'delete' | 'rename';

/** File change lifecycle status. */
export type FileOpStatus = 'proposed' | 'applied';

/** Metric honesty provenance: provider-measured vs locally estimated. */
export type MetricProvenance = 'measured' | 'estimated';

/** Run-level control-plane lifecycle status. */
export type RunStatus =
  | 'booting'
  | 'running'
  | 'paused'
  | 'awaiting'
  | 'stalled'
  | 'success'
  | 'cancelled';

/** Worker lifecycle status for subagent cards. */
export type SubagentWorkerStatus = 'running' | 'completed' | 'failed' | 'interrupted';

/** Structured test/verification summary attached to verification tool events. */
export interface VerificationTests {
  readonly pass: number;
  readonly fail: number;
}

/** Nested call summary folded into a parent subagent card's worker row. */
export interface WorkerCallEntry {
  readonly name: string;
  readonly status: ToolStatus;
  readonly result?: string;
  readonly durationMs?: number;
}

/** Individual worker row inside a grouped `subagent` activity. */
export interface SubagentWorker {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly status: SubagentWorkerStatus;
  readonly progress?: string;
  readonly finding?: string;
  readonly calls?: readonly WorkerCallEntry[];
}

/** Optional envelope & correlation metadata attached to every event. */
export interface EventEnvelope {
  /** Monotonic journal sequence number (assigned by journal sink). */
  readonly seq?: number;
  /** Stable event identifier (assigned by journal sink). */
  readonly eventId?: string;
  /** Owning session identifier. */
  readonly sessionId?: string;
  /** Owning run identifier. */
  readonly runId?: string;
  /** Owning turn identifier (e.g. `turn_1`). */
  readonly turnId?: string;
  /** Correlation key grouping lifecycle transitions into one activity card. */
  readonly activityId?: string;
  /** Owning agent (`main` or worker id). */
  readonly agentId?: string;
  /** Whether metrics carried by this event are measured or estimated. */
  readonly provenance?: MetricProvenance;
}

/* ------------------------------------------------------------------ *
 * Event kinds
 * ------------------------------------------------------------------ */

export interface UserEvent extends EventEnvelope {
  readonly kind: 'user';
  readonly id: number;
  readonly text: string;
  readonly timestamp: number;
  /** True when submitted while the runtime was busy and placed in the turn queue. */
  readonly queued?: boolean;
}

export interface ThinkingEvent extends EventEnvelope {
  readonly kind: 'thinking';
  readonly id: number;
  readonly text: string;
  readonly streaming: boolean;
  readonly timestamp: number;
  readonly durationMs?: number;
}

export interface AssistantEvent extends EventEnvelope {
  readonly kind: 'assistant';
  readonly id: number;
  readonly text: string;
  readonly streaming: boolean;
  readonly timestamp: number;
  readonly toolCallIds?: readonly number[];
  readonly durationMs?: number;
}

export interface PlanEvent extends EventEnvelope {
  readonly kind: 'plan';
  readonly id: number;
  readonly taskId: string;
  readonly title: string;
  readonly objective: string;
  readonly status: PlanStatus;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly timestamp: number;
  readonly failureReason?: string;
  readonly note?: string;
}

export interface ToolEvent extends EventEnvelope {
  readonly kind: 'tool';
  readonly id: number;
  readonly toolCallId?: string;
  readonly name: string;
  readonly arguments: Record<string, unknown>;
  readonly status: ToolStatus;
  readonly timestamp: number;
  readonly category?: ToolCategory;
  readonly command?: string;
  readonly meta?: string;
  readonly startedAt?: number;
  readonly result?: string;
  readonly output?: string;
  readonly error?: string;
  readonly durationMs?: number;
  readonly exitCode?: number;
  readonly tests?: VerificationTests;
  readonly expectedFail?: boolean;
  /** True when folded inside a parent subagent card rather than shown top-level. */
  readonly nested?: boolean;
  readonly parentActivityId?: string;
}

export interface FileOpEvent extends EventEnvelope {
  readonly kind: 'file_op';
  readonly id: number;
  readonly op: FileOpKind;
  readonly path: string;
  readonly toPath?: string;
  readonly timestamp: number;
  readonly status?: FileOpStatus;
  readonly content?: string;
  readonly before?: string;
  readonly after?: string;
  readonly diff?: string;
  readonly summary?: readonly string[];
  readonly bytes?: number;
}

export interface McpEvent extends EventEnvelope {
  readonly kind: 'mcp';
  readonly id: number;
  readonly server: string;
  readonly status: McpStatus;
  readonly timestamp: number;
  readonly error?: string;
  readonly toolName?: string;
  readonly toolArgs?: Record<string, unknown>;
}

export interface ErrorEvent extends EventEnvelope {
  readonly kind: 'error';
  readonly id: number;
  readonly category: string;
  readonly title?: string;
  readonly message: string;
  readonly recovery?: string;
  readonly timestamp: number;
  readonly detail?: string;
}

export interface ElicitationEvent extends EventEnvelope {
  readonly kind: 'elicitation';
  readonly id: number;
  readonly toolName: string;
  readonly arguments: Record<string, unknown>;
  readonly prompt: string;
  readonly action?: string;
  readonly detail?: string;
  readonly timestamp: number;
  /** Epoch ms deadline for timeout recovery. */
  readonly expiresAt?: number;
  readonly autoApproved?: boolean;
  readonly choice?: ElicitationChoice;
  readonly resolvedAt?: number;
}

export interface UsageEvent extends EventEnvelope {
  readonly kind: 'usage';
  readonly id: number;
  readonly scope: UsageScope;
  readonly tokens: number;
  readonly contextWindow: number;
  readonly timestamp: number;
}

export interface SystemEvent extends EventEnvelope {
  readonly kind: 'system';
  readonly id: number;
  readonly category: string;
  readonly message: string;
  readonly timestamp: number;
}

export interface RunEvent extends EventEnvelope {
  readonly kind: 'run';
  readonly id: number;
  readonly phase: 'started' | 'completed' | 'cancelled';
  readonly status: RunStatus;
  readonly timestamp: number;
  readonly provider?: string;
  readonly model?: string;
  readonly durationMs?: number;
  readonly reason?: string;
}

export interface TurnEvent extends EventEnvelope {
  readonly kind: 'turn';
  readonly id: number;
  readonly phase: 'started' | 'completed';
  readonly turn: number;
  readonly timestamp: number;
  readonly durationMs?: number;
}

export interface PhaseEvent extends EventEnvelope {
  readonly kind: 'phase';
  readonly id: number;
  readonly n: number;
  readonly title: string;
  readonly timestamp: number;
}

export interface SkillEvent extends EventEnvelope {
  readonly kind: 'skill';
  readonly id: number;
  readonly names: readonly string[];
  readonly timestamp: number;
}

export interface NoteEvent extends EventEnvelope {
  readonly kind: 'note';
  readonly id: number;
  readonly text: string;
  readonly tone?: 'progress' | 'cause' | 'info';
  readonly timestamp: number;
}

export interface SubagentEvent extends EventEnvelope {
  readonly kind: 'subagent';
  readonly id: number;
  readonly status: SubagentWorkerStatus;
  readonly workers: readonly SubagentWorker[];
  readonly timestamp: number;
  readonly durationMs?: number;
}

export interface ModelRouteEvent extends EventEnvelope {
  readonly kind: 'model_route';
  readonly id: number;
  readonly model: string;
  readonly reason: string;
  readonly timestamp: number;
}

export interface ContextUpdateEvent extends EventEnvelope {
  readonly kind: 'context_update';
  readonly id: number;
  /** Estimated context window occupancy percentage (0–100). */
  readonly pct: number;
  readonly timestamp: number;
}

/* ------------------------------------------------------------------ *
 * The discriminated union
 * ------------------------------------------------------------------ */

export type TranscriptEvent =
  | UserEvent
  | ThinkingEvent
  | AssistantEvent
  | PlanEvent
  | ToolEvent
  | FileOpEvent
  | McpEvent
  | ErrorEvent
  | ElicitationEvent
  | UsageEvent
  | SystemEvent
  | RunEvent
  | TurnEvent
  | PhaseEvent
  | SkillEvent
  | NoteEvent
  | SubagentEvent
  | ModelRouteEvent
  | ContextUpdateEvent;

/** Event kinds that accept `append` (streaming text). */
export type StreamingKind = 'thinking' | 'assistant';

/** All event kinds as a string literal union — useful for `assertNever` patterns. */
export type TranscriptKind = TranscriptEvent['kind'];

/* ------------------------------------------------------------------ *
 * Action types
 * ------------------------------------------------------------------ */

export interface AddAction {
  readonly type: 'add';
  readonly ev: TranscriptEvent;
}

export interface AppendAction {
  readonly type: 'append';
  readonly id: number;
  readonly delta: string;
}

export interface PatchAction {
  readonly type: 'patch';
  readonly id: number;
  readonly patch: Readonly<Record<string, unknown>>;
}

export interface FinishAction {
  readonly type: 'finish';
  readonly id: number;
  readonly durationMs?: number;
}

export interface FinalizeAction {
  readonly type: 'finalize';
  readonly status?: 'success' | 'cancelled';
  readonly reason?: string;
}

export interface TruncateAction {
  readonly type: 'truncate';
  readonly keepFromIndex: number;
}

export interface ClearAction {
  readonly type: 'clear';
}

export type TranscriptAction =
  | AddAction
  | AppendAction
  | PatchAction
  | FinishAction
  | FinalizeAction
  | TruncateAction
  | ClearAction;

/* ------------------------------------------------------------------ *
 * State shape
 * ------------------------------------------------------------------ */

export interface TranscriptState {
  readonly events: readonly TranscriptEvent[];
  readonly nextId: number;
}

export const initialTranscriptState: TranscriptState = { events: [], nextId: 1 };

/** Mint a new event id from the state's counter. */
export function mintId(state: TranscriptState): number {
  return state.nextId;
}
