/**
 * Local runtime adapter — wraps `src/agent.ts` + `src/session.ts` for
 * standalone, zero-infra operation (OpenCode Go dual-key, Ollama, OpenAI, Anthropic).
 */
import { randomUUID } from 'node:crypto';
import { runAgent } from '../agent.js';
import type { LLMProvider } from '../providers.js';
import { listSessions, loadSession } from '../session.js';
import type { ElicitationChoice } from '../transcript/types.js';
import type {
  RuntimeAdapter,
  RuntimeSession,
  RuntimeSessionMeta,
  StartRunInput,
} from './adapter.js';

export class LocalRuntimeAdapter implements RuntimeAdapter {
  readonly mode = 'local' as const;
  private readonly activeRuns = new Map<string, AbortController>();

  constructor(
    private readonly provider: LLMProvider | null,
    private readonly providerName: string,
  ) {}

  async listModels(signal?: AbortSignal): Promise<string[]> {
    if (!this.provider) return [];
    const listed = await this.provider.listModels(signal);
    return this.providerName === 'opencode'
      ? ['auto', ...listed.filter((m) => m !== 'auto')]
      : listed;
  }

  async listSessions(): Promise<RuntimeSessionMeta[]> {
    return listSessions();
  }

  async getSession(id: string): Promise<RuntimeSession | null> {
    return loadSession(id);
  }

  async startRun(input: StartRunInput) {
    const runId = `local_${randomUUID()}`;
    const ac = new AbortController();
    const onAbort = () => ac.abort(input.signal?.reason);
    input.signal?.addEventListener('abort', onAbort, { once: true });
    this.activeRuns.set(runId, ac);
    try {
      const result = await runAgent(input.prompt, input.history, {
        provider: this.providerName,
        providerInstance: this.provider ?? undefined,
        model: input.model,
        sessionId: input.sessionId,
        autoSave: true,
        signal: ac.signal,
        onPhase: (phase) => input.onEvent({ type: 'phase', phase }),
        onThinking: (delta) => input.onEvent({ type: 'thinking', delta }),
        onToken: (delta) => input.onEvent({ type: 'token', delta }),
        onAssistantMessage: (message) => input.onEvent({ type: 'assistant', message }),
        onModelRoute: (model, reason) => input.onEvent({ type: 'model_route', model, reason }),
        onToolCall: (name, args) => input.onEvent({ type: 'tool_call', name, args }),
        onToolResult: (name, output, success, meta) => input.onEvent({ type: 'tool_result', name, output, success, meta }),
        onApproveTool: input.onApproveTool,
      });
      const sessionId = result.sessionId ?? input.sessionId ?? runId;
      input.onEvent({ type: 'run_done', runId, sessionId, model: result.model, content: result.content });
      return { runId, sessionId, messages: result.messages, model: result.model };
    } finally {
      input.signal?.removeEventListener('abort', onAbort);
      this.activeRuns.delete(runId);
    }
  }

  async cancelRun(runId: string): Promise<boolean> {
    const ac = this.activeRuns.get(runId);
    if (!ac) return false;
    ac.abort(new Error('Cancelled by user'));
    return true;
  }

  async resolveApproval(_runId: string, _interactionId: string, _choice: ElicitationChoice): Promise<void> {
    // Local mode resolves approvals inline via `onApproveTool` during startRun.
  }
}
