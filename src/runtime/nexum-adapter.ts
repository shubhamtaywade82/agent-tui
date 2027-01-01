/**
 * Nexum runtime adapter — HTTP+SSE client speaking Nexum Protocol v1.0.0
 * (`nexum/src/host/server.ts`). Keeps durable state, sandboxing, approvals,
 * and orchestration inside Nexum; the TUI subscribes to replayable events.
 */
import type { ChatMessage } from '../providers.js';
import type { ElicitationChoice } from '../transcript/types.js';
import type {
  RuntimeAdapter,
  RuntimeEvent,
  RuntimeSession,
  RuntimeSessionMeta,
  StartRunInput,
} from './adapter.js';

export interface NexumAdapterOptions {
  baseUrl: string;
  token?: string;
  fetchImpl?: typeof fetch;
}

function stripSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}

function mapNexumEvent(raw: Record<string, unknown>, runId: string): RuntimeEvent | null {
  const kind = String(raw.type ?? '');
  if (kind === 'token' || kind === 'text_delta') return { type: 'token', delta: String(raw.delta ?? raw.text ?? '') };
  if (kind === 'thinking' || kind === 'thinking_delta') return { type: 'thinking', delta: String(raw.delta ?? raw.text ?? '') };
  if (kind === 'tool_call' || kind === 'tool_start') return { type: 'tool_call', name: String(raw.tool ?? raw.name ?? 'tool'), args: raw.args ?? raw.input };
  if (kind === 'tool_result' || kind === 'tool_end') {
    return {
      type: 'tool_result',
      name: String(raw.tool ?? raw.name ?? 'tool'),
      output: String(raw.output ?? raw.result ?? ''),
      success: raw.success !== false && raw.error === undefined,
    };
  }
  if (kind === 'interaction_requested' || kind === 'approval_requested') {
    const interaction = (raw.interaction ?? raw) as Record<string, unknown>;
    return {
      type: 'approval_request',
      id: String(interaction.id ?? ''),
      runId,
      tool: String(interaction.tool ?? interaction.title ?? 'action'),
      args: interaction.args ?? {},
      preview: typeof interaction.summary === 'string' ? interaction.summary : undefined,
    };
  }
  if (kind === 'run_failed' || kind === 'error') return { type: 'error', message: String(raw.error ?? raw.message ?? 'Run failed') };
  if (kind === 'run_completed') {
    const output = raw.output as { content?: string } | string | undefined;
    const content = typeof output === 'string' ? output : (output?.content ?? '');
    return { type: 'run_done', runId, sessionId: String(raw.sessionId ?? ''), content };
  }
  return null;
}

function parseSseData(block: string): Record<string, unknown> | null {
  const line = block.split('\n').find((l) => l.startsWith('data:'));
  if (!line) return null;
  try { return JSON.parse(line.slice(5).trim()) as Record<string, unknown>; } catch { return null; }
}

export class NexumRuntimeAdapter implements RuntimeAdapter {
  readonly mode = 'nexum' as const;
  private readonly baseUrl: string;
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: NexumAdapterOptions) {
    this.baseUrl = stripSlash(opts.baseUrl);
    this.token = opts.token;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      accept: 'application/json',
      ...extra,
    };
  }

  private async requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers: this.headers({ 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(`Nexum ${init.method ?? 'GET'} ${path} → HTTP ${res.status}${body ? `: ${body.slice(0, 200)}` : ''}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return (await res.json()) as T;
  }

  async health(): Promise<{ status: string }> {
    return this.requestJson<{ status: string }>('/health');
  }

  async listModels(): Promise<string[]> {
    const caps = await this.requestJson<{ models?: string[] }>('/capabilities').catch(() => ({ models: [] as string[] }));
    return caps.models ?? ['nexum-default'];
  }

  async listSessions(): Promise<RuntimeSessionMeta[]> {
    const data = await this.requestJson<{ sessions?: Array<{ id: string; firstUserLine?: string; messageCount?: number; updatedAt?: number }> }>('/sessions');
    return (data.sessions ?? []).map((s) => ({
      id: s.id,
      title: s.firstUserLine || 'Nexum session',
      provider: 'nexum',
      model: 'nexum',
      messageCount: s.messageCount ?? 0,
      updatedAt: s.updatedAt ?? Date.now(),
    }));
  }

  async getSession(id: string): Promise<RuntimeSession | null> {
    const data = await this.requestJson<{ session?: { id: string; firstUserLine?: string; messageCount?: number; updatedAt?: number }; messages?: ChatMessage[] }>(`/sessions/${encodeURIComponent(id)}`).catch(() => null);
    if (!data?.session) return null;
    return {
      id: data.session.id,
      title: data.session.firstUserLine || 'Nexum session',
      provider: 'nexum',
      model: 'nexum',
      messageCount: data.session.messageCount ?? (data.messages?.length ?? 0),
      updatedAt: data.session.updatedAt ?? Date.now(),
      messages: data.messages ?? [],
    };
  }

  async startRun(input: StartRunInput) {
    let sessionId = input.sessionId;
    if (!sessionId) {
      const created = await this.requestJson<{ id: string }>('/sessions', { method: 'POST', body: '{}' });
      sessionId = created.id;
    }
    const started = await this.requestJson<{ id: string; status: string }>(`/sessions/${encodeURIComponent(sessionId)}/runs`, {
      method: 'POST',
      body: JSON.stringify({ goal: input.prompt }),
      signal: input.signal,
    });
    const finalContent = await this.followRunEvents(started.id, input);
    const messages: ChatMessage[] = [...input.history, { role: 'assistant', content: finalContent, timestamp: Date.now() }];
    return { runId: started.id, sessionId, messages, model: 'nexum' };
  }

  async followRunEvents(runId: string, input: Pick<StartRunInput, 'onEvent' | 'signal' | 'onApproveTool'>): Promise<string> {
    const res = await this.fetchImpl(`${this.baseUrl}/runs/${encodeURIComponent(runId)}/events`, {
      headers: this.headers({ accept: 'text/event-stream' }),
      signal: input.signal,
    });
    if (!res.ok || !res.body) throw new Error(`Nexum SSE /runs/${runId}/events → HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          const parsed = parseSseData(block);
          const ev = parsed ? mapNexumEvent(parsed, runId) : null;
          if (!ev) continue;
          if (ev.type === 'token') content += ev.delta;
          if (ev.type === 'run_done' && ev.content) content = ev.content;
          input.onEvent(ev);
          if (ev.type === 'approval_request' && ev.id && input.onApproveTool) {
            const choice = await input.onApproveTool(ev.tool, ev.args);
            await this.resolveApproval(runId, ev.id, choice);
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
    return content;
  }

  async cancelRun(runId: string): Promise<boolean> {
    const res = await this.requestJson<{ cancelled?: boolean }>(`/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST', body: '{}' });
    return Boolean(res.cancelled);
  }

  async resolveApproval(runId: string, interactionId: string, choice: ElicitationChoice): Promise<void> {
    await this.requestJson(`/runs/${encodeURIComponent(runId)}/interactions/${encodeURIComponent(interactionId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ approved: choice !== 'deny' }),
    });
  }
}
