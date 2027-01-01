/**
 * Runtime adapter contract — decouples the `agentic-tui` cockpit from the
 * underlying agent engine so it can drive either the zero-infra `local` loop
 * (`src/agent.ts`) or a remote `nexum` host (Protocol v1.0.0 HTTP+SSE).
 */
import type { ChatMessage } from '../providers.js';
import type { ElicitationChoice } from '../transcript/types.js';

export type RuntimeMode = 'local' | 'nexum';

export interface RuntimeSessionMeta {
  id: string;
  title: string;
  provider: string;
  model: string;
  messageCount: number;
  updatedAt: number;
  archived?: boolean;
}

export interface RuntimeSession extends RuntimeSessionMeta {
  messages: ChatMessage[];
}

export interface RuntimeToolMeta {
  durationMs?: number;
  exitCode?: number;
  retryCount?: number;
  artifactPath?: string;
  truncated?: boolean;
  taskId?: string;
  agentId?: string;
}

export type RuntimeEvent =
  | { type: 'phase'; phase: 'thinking' | 'responding' | 'executing-tools' | 'done' }
  | { type: 'thinking'; delta: string }
  | { type: 'token'; delta: string }
  | { type: 'assistant'; message: ChatMessage }
  | { type: 'model_route'; model: string; reason: string }
  | { type: 'tool_call'; name: string; args: unknown }
  | { type: 'tool_result'; name: string; output: string; success: boolean; meta?: RuntimeToolMeta }
  | { type: 'approval_request'; id: string; runId: string; tool: string; args: unknown; preview?: string }
  | { type: 'run_done'; runId: string; sessionId: string; model?: string; content: string }
  | { type: 'error'; message: string };

export interface StartRunInput {
  sessionId?: string;
  prompt: string;
  history: ChatMessage[];
  model?: string;
  signal?: AbortSignal;
  onEvent: (event: RuntimeEvent) => void;
  onApproveTool?: (name: string, args: unknown) => Promise<ElicitationChoice>;
}

export interface RuntimeAdapter {
  readonly mode: RuntimeMode;
  listModels(signal?: AbortSignal): Promise<string[]>;
  listSessions(): Promise<RuntimeSessionMeta[]>;
  getSession(id: string): Promise<RuntimeSession | null>;
  startRun(input: StartRunInput): Promise<{ runId: string; sessionId: string; messages: ChatMessage[]; model?: string }>;
  cancelRun(runId: string): Promise<boolean>;
  resolveApproval(runId: string, interactionId: string, choice: ElicitationChoice): Promise<void>;
}
