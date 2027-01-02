/**
 * src/transcript/control.ts
 *
 * Pure control-plane primitives: run status FSM, approval policy toggles,
 * and busy-run message queue helpers. Zero React or I/O dependencies.
 */
import type { RunStatus } from './types.js';

export interface ApprovalPolicies {
  readonly approveWrites: boolean;
  readonly approveShell: boolean;
  readonly progressNotes: boolean;
}

export const DEFAULT_APPROVAL_POLICIES: ApprovalPolicies = {
  approveWrites: true,
  approveShell: false,
  progressNotes: true,
};

export interface QueuedMessage {
  readonly id: number;
  readonly text: string;
  readonly queuedAt: number;
}

export interface RunControlState {
  readonly status: RunStatus;
  readonly prevStatus: RunStatus | null;
  readonly paused: boolean;
  readonly runNumber: number;
  readonly runId: string;
  readonly turn: number;
  readonly sessionAllow: boolean;
  readonly elapsedMs: number;
  readonly policies: ApprovalPolicies;
  readonly queue: readonly QueuedMessage[];
}

export function createRunControlState(runNumber = 1, runId = `run_${runNumber}`): RunControlState {
  return {
    status: 'booting',
    prevStatus: null,
    paused: false,
    runNumber,
    runId,
    turn: 1,
    sessionAllow: false,
    elapsedMs: 0,
    policies: DEFAULT_APPROVAL_POLICIES,
    queue: [],
  };
}

export function isRunBusy(status: RunStatus): boolean {
  return status === 'running' || status === 'awaiting' || status === 'paused' || status === 'stalled';
}

export function transitionRunStatus(state: RunControlState, next: RunStatus): RunControlState {
  if (state.status === next) return state;
  if (next === 'paused') {
    if (state.paused) return state;
    return { ...state, prevStatus: state.status, status: 'paused', paused: true };
  }
  return { ...state, status: next, paused: false, prevStatus: null };
}

export function toggleRunPause(state: RunControlState): RunControlState {
  if (state.status === 'success' || state.status === 'cancelled' || state.status === 'booting') return state;
  if (state.paused) {
    const restored = state.prevStatus ?? 'running';
    return { ...state, status: restored, prevStatus: null, paused: false };
  }
  return { ...state, prevStatus: state.status, status: 'paused', paused: true };
}

export function togglePolicy(state: RunControlState, key: keyof ApprovalPolicies): RunControlState {
  return {
    ...state,
    policies: { ...state.policies, [key]: !state.policies[key] },
  };
}

const WRITE_TOOLS = new Set(['edit_file', 'write_file', 'write_files', 'delete_path']);
const SHELL_TOOLS = new Set(['run_shell', 'run_code', 'clone_repo']);

/** Consult Supervisor policy toggles before prompting for a write or shell tool. */
export function shouldPolicyApproveTool(toolName: string, policies: ApprovalPolicies): boolean {
  if (WRITE_TOOLS.has(toolName)) return policies.approveWrites;
  if (SHELL_TOOLS.has(toolName)) return policies.approveShell;
  return true;
}

export function enqueueMessage(state: RunControlState, id: number, text: string, queuedAt = Date.now()): RunControlState {
  return { ...state, queue: [...state.queue, { id, text, queuedAt }] };
}

export function dequeueMessage(state: RunControlState): { item: QueuedMessage | null; next: RunControlState } {
  if (state.queue.length === 0) return { item: null, next: state };
  const [item, ...rest] = state.queue;
  return { item: item ?? null, next: { ...state, queue: rest, turn: state.turn + 1 } };
}
