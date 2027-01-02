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

function extractOutputContent(output: unknown): string {
  if (typeof output === 'string') return output;
  if (output && typeof output === 'object' && 'content' in output) {
    return String((output as { content?: unknown }).content ?? '');
  }
  return '';
}

function formatToolResult(result: unknown): string {
  if (typeof result === 'string') return result;
  if (result === undefined || result === null) return '';
  try { return JSON.stringify(result); } catch { return String(result); }
}

function isToolResultSuccess(result: unknown): boolean {
  if (!result || typeof result !== 'object') return true;
  const obj = result as Record<string, unknown>;
  return obj.ok !== false && obj.success !== false && obj.error === undefined;
}

function mapNexumEvent(raw: Record<string, unknown>, runId: string, sessionId = ''): RuntimeEvent | null {
  const kind = String(raw.type ?? '');
  if (kind === 'answer.delta') return { type: 'token', delta: String(raw.text ?? '') };
  if (kind === 'thought.delta') return { type: 'thinking', delta: String(raw.text ?? '') };
  if (kind === 'tool.started') {
    return { type: 'tool_call', name: String(raw.name ?? 'tool'), args: raw.args };
  }
  if (kind === 'tool.completed') {
    return {
      type: 'tool_result',
      name: String(raw.name ?? 'tool'),
      output: formatToolResult(raw.result),
      success: isToolResultSuccess(raw.result),
    };
  }
  if (kind === 'run.approval.required') {
    return {
      type: 'approval_request',
      id: String(raw.interactionId ?? ''),
      runId,
      tool: String(raw.tool ?? raw.title ?? 'action'),
      args: raw.detail !== undefined ? { title: raw.title, detail: raw.detail } : {},
      preview: typeof raw.summary === 'string' ? raw.summary : undefined,
    };
  }
  if (kind === 'run.failed') {
    return { type: 'error', message: String(raw.error ?? 'Run failed') };
  }
  if (kind === 'run.completed') {
    return { type: 'run_done', runId, sessionId: String(raw.sessionId ?? sessionId), content: extractOutputContent(raw.output) };
  }
  return null;
}

interface ParsedSseBlock {
  seq: number | null;
  data: Record<string, unknown>;
}

function parseSseBlock(block: string): ParsedSseBlock | null {
  let seq: number | null = null;
  let eventType: string | null = null;
  const dataLines: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('id:')) {
      const parsed = Number(line.slice(3).trim());
      if (Number.isInteger(parsed) && parsed > 0) seq = parsed;
    } else if (line.startsWith('event:')) {
      eventType = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }
  if (dataLines.length === 0) return null;
  try {
    const data = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
    if (seq === null && typeof data.seq === 'number' && Number.isInteger(data.seq) && data.seq > 0) seq = data.seq;
    if (data.type === undefined && eventType) data.type = eventType;
    return { seq, data };
  } catch {
    return null;
  }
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
    const started = await this.requestJson<{ run: { id: string; status: string } }>(
      `/sessions/${encodeURIComponent(sessionId)}/runs`,
      {
        method: 'POST',
        body: JSON.stringify({ goal: input.prompt, interactive: Boolean(input.onApproveTool) }),
        signal: input.signal,
      },
    );
    const runId = started.run.id;
    const finalContent = await this.followRunEvents(runId, { ...input, sessionId });
    const messages: ChatMessage[] = [...input.history, { role: 'assistant', content: finalContent, timestamp: Date.now() }];
    return { runId, sessionId, messages, model: 'nexum' };
  }

  async followRunEvents(
    runId: string,
    input: Pick<StartRunInput, 'onEvent' | 'signal' | 'onApproveTool'> & { sessionId?: string; afterSeq?: number },
  ): Promise<string> {
    let lastSeq = input.afterSeq ?? 0;
    const extraHeaders: Record<string, string> = { accept: 'text/event-stream' };
    if (lastSeq > 0) extraHeaders['last-event-id'] = String(lastSeq);
    const res = await this.fetchImpl(`${this.baseUrl}/runs/${encodeURIComponent(runId)}/events`, {
      headers: this.headers(extraHeaders),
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
          const parsed = parseSseBlock(block);
          if (!parsed) continue;
          if (parsed.seq !== null) {
            if (parsed.seq <= lastSeq) continue;
            lastSeq = parsed.seq;
          }
          const ev = mapNexumEvent(parsed.data, runId, input.sessionId);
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
