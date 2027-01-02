/**
 * OpenCode Go provider built on `@nemesis-oss/ollama-sdk`'s `OpenCodeGoClient`.
 * Dual-key least-connections routing, 429/401/403/404 failover, free-model
 * catalog discovery, and per-session `x-opencode-session` affinity.
 */
import { randomUUID } from 'node:crypto';
import {
  OllamaAuthError,
  OpenCodeGoAccessError,
  OpenCodeGoAllowanceExceededError,
  OpenCodeGoClient,
  OpenCodeGoUsageLimitError,
  type OpenCodeGoModelItem,
  type OpenCodeGoUsageResponse,
} from '@nemesis-oss/ollama-sdk';
import type { AgentConfig } from './config.js';
import { log } from './logger.js';
import {
  parseArguments, toToolCalls, toWireMessages, toWireTool,
  type ChatOptions, type ChatResult, type LLMProvider, type StreamCallbacks, type ToolCall, type WireToolCall,
} from './providers.js';

const CATALOG_TTL_MS = 5 * 60_000;
const MODEL_COOLDOWN_MS = 10 * 60_000;
const CHAT_SUFFIX_RE = /\/openai\/v1\/?$/;
const FREE_ID_RE = /free/i;

export interface DiscoveredModel { id: string; routeBase: string; isFree: boolean; isGoCatalog: boolean; supportsTools: boolean; contextLimit: number }
interface KeySlot { id: string; apiKey: string; clientsByBase: Map<string, OpenCodeGoClient>; inFlight: number; cooldownUntil: number; lastUsedAt: number; disabled: boolean }
type PendingTool = { id?: string; name: string; args: string };
const stripSlash = (url: string) => (url.endsWith('/') ? url.slice(0, -1) : url);

function sameHost(a: string, b: string): boolean {
  try { return new URL(a).hostname.toLowerCase() === new URL(b).hostname.toLowerCase(); } catch { return false; }
}

function supportsChat(item: OpenCodeGoModelItem): boolean {
  if (item.type && item.type !== 'chat') return false;
  return !item.api || Boolean(item.api['chat-completions']);
}

function isFreeModel(item: OpenCodeGoModelItem): boolean {
  const text = (item.cost as { text?: { input?: { price?: number }; output?: { price?: number } } } | undefined)?.text;
  if (text?.input?.price === 0 && text?.output?.price === 0) return true;
  if ((item.go as { monthly_usage?: number | null } | undefined)?.monthly_usage === null) return true;
  return FREE_ID_RE.test(item.id);
}

function toDiscovered(item: OpenCodeGoModelItem, fallbackBase: string, isGoCatalog: boolean): DiscoveredModel {
  const rawBase = (item.api?.['chat-completions'] as { base_url?: string } | undefined)?.base_url;
  const routeBase = typeof rawBase === 'string' && rawBase ? stripSlash(rawBase.replace(CHAT_SUFFIX_RE, '')) : stripSlash(fallbackBase);
  const tools = (item.capabilities as { tools?: { supported?: boolean } } | undefined)?.tools;
  return { id: item.id, routeBase, isFree: isFreeModel(item), isGoCatalog, supportsTools: tools?.supported !== false, contextLimit: item.limit?.context ?? 0 };
}

function mergeCatalogs(goItems: readonly OpenCodeGoModelItem[], freeItems: readonly OpenCodeGoModelItem[], goBase: string): DiscoveredModel[] {
  const byId = new Map<string, DiscoveredModel>();
  const freeBase = stripSlash(goBase.replace(/\/go\/?$/, ''));
  for (const item of goItems) if (supportsChat(item)) byId.set(item.id, toDiscovered(item, goBase, true));
  for (const item of freeItems) if (supportsChat(item) && !byId.has(item.id)) byId.set(item.id, toDiscovered(item, freeBase, false));
  return [...byId.values()].sort((a, b) => Number(b.isFree) - Number(a.isFree) || Number(b.isGoCatalog) - Number(a.isGoCatalog));
}

function extractReasoning(delta: Record<string, unknown> | undefined): string {
  if (!delta) return '';
  if (typeof delta.reasoning_content === 'string') return delta.reasoning_content;
  if (!Array.isArray(delta.reasoning_details)) return '';
  return delta.reasoning_details.map((d) => (typeof d === 'string' ? d : (d as { text?: string })?.text ?? '')).join('');
}

function isModelUnavailable(err: unknown): boolean {
  if (err instanceof OpenCodeGoAccessError) return true;
  const e = err as { status?: number; statusCode?: number };
  return (e?.status ?? e?.statusCode) === 403 || (e?.status ?? e?.statusCode) === 404;
}

function retryDelayMs(err: unknown, fallbackMs: number): number {
  const e = err as { retryAfterMs?: number; resetAt?: number };
  if (typeof e?.retryAfterMs === 'number' && e.retryAfterMs > 0) return e.retryAfterMs;
  if (typeof e?.resetAt === 'number' && e.resetAt > Date.now()) return e.resetAt - Date.now();
  return fallbackMs;
}

function mergeToolDelta(pending: Map<string, PendingTool>, parts: readonly Record<string, unknown>[]): void {
  for (const raw of parts) {
    const p = raw as { index?: number; id?: string; function?: { name?: string; arguments?: string } };
    let key = String(p.index ?? 0);
    if (p.id && pending.get(key)?.id && pending.get(key)?.id !== p.id) key = `${key}:${p.id}`;
    const slot = pending.get(key) ?? { name: '', args: '' };
    if (p.id) slot.id = p.id;
    if (p.function?.name && !slot.name) slot.name = p.function.name;
    if (p.function?.arguments) slot.args += p.function.arguments;
    pending.set(key, slot);
  }
}

function finalizeStreamTools(pending: Map<string, PendingTool>, cb?: StreamCallbacks): ToolCall[] | undefined {
  const calls: ToolCall[] = [];
  for (const slot of pending.values()) {
    if (!slot.name) continue;
    const tc: ToolCall = { id: slot.id, function: { name: slot.name, arguments: parseArguments(slot.args) } };
    calls.push(tc);
    cb?.onToolCall?.(tc);
  }
  return calls.length ? calls : undefined;
}

export class OpenCodeProvider implements LLMProvider {
  readonly name = 'opencode' as const;
  readonly defaultModel: string;
  private readonly cfg: AgentConfig['provider']['opencode'];
  private readonly wallTimeMs: number;
  private readonly slots: KeySlot[];
  private readonly unavailableModels = new Map<string, number>();
  private readonly defaultSessionId = `ses_${randomUUID()}`;
  private catalog: DiscoveredModel[] = [];
  private catalogAt = 0;

  constructor(cfg: AgentConfig) {
    const oc = cfg.provider.opencode;
    if (!oc.apiKeys.length) throw new Error('OpenCode provider requires OPENCODE_API_KEY (and optional OPENCODE_API_KEY_2) in .env');
    this.cfg = oc;
    this.wallTimeMs = cfg.wallTimeMs;
    this.defaultModel = oc.defaultModel;
    this.slots = oc.apiKeys.map((apiKey, i) => ({
      id: `key${i + 1}`, apiKey, clientsByBase: new Map(), inFlight: 0, cooldownUntil: 0, lastUsedAt: 0, disabled: false,
    }));
  }

  private clientFor(slot: KeySlot, baseUrl: string): OpenCodeGoClient {
    const norm = stripSlash(baseUrl);
    const cached = slot.clientsByBase.get(norm);
    if (cached) return cached;
    // Leave allowanceGuard off so an exhausted paid window never blocks free models client-side.
    const client = new OpenCodeGoClient({ apiKey: slot.apiKey, baseUrl: norm, userAgent: this.cfg.userAgent, timeoutMs: this.wallTimeMs, allowanceGuard: false });
    slot.clientsByBase.set(norm, client);
    return client;
  }

  private pickSlot(exclude: Set<string>): KeySlot | null {
    const now = Date.now();
    const ready = this.slots.filter((s) => !s.disabled && !exclude.has(s.id) && s.cooldownUntil <= now);
    if (!ready.length) return null;
    ready.sort((a, b) => a.inFlight - b.inFlight || a.lastUsedAt - b.lastUsedAt);
    return ready[0]!;
  }

  private async fetchFreeCatalog(signal?: AbortSignal): Promise<readonly OpenCodeGoModelItem[]> {
    if (!this.cfg.useFreeModels || !this.cfg.freeCatalogUrl) return [];
    const headers: Record<string, string> = { 'User-Agent': this.cfg.userAgent };
    const slot = this.pickSlot(new Set());
    if (slot && sameHost(this.cfg.baseUrl, this.cfg.freeCatalogUrl)) headers.Authorization = `Bearer ${slot.apiKey}`;
    try {
      const res = await fetch(this.cfg.freeCatalogUrl, { headers, signal });
      if (!res.ok) return [];
      const body = (await res.json()) as { data?: OpenCodeGoModelItem[] };
      return Array.isArray(body.data) ? body.data : [];
    } catch (err) {
      log.warn('OpenCode free catalog fetch failed', { error: (err as Error).message });
      return [];
    }
  }

  async discoverModels(signal?: AbortSignal, force = false): Promise<DiscoveredModel[]> {
    if (!force && this.catalog.length && Date.now() - this.catalogAt < CATALOG_TTL_MS) return this.catalog;
    const slot = this.pickSlot(new Set()) ?? this.slots[0]!;
    const [goRes, freeItems] = await Promise.all([
      this.clientFor(slot, this.cfg.baseUrl).listModels(signal).catch(() => ({ data: [] as OpenCodeGoModelItem[] })),
      this.fetchFreeCatalog(signal),
    ]);
    this.catalog = mergeCatalogs(goRes.data ?? [], freeItems, this.cfg.baseUrl);
    this.catalogAt = Date.now();
    return this.catalog;
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    const ids = (await this.discoverModels(signal)).map((m) => m.id);
    return ids.length ? ids : this.cfg.models;
  }

  async listFreeModels(signal?: AbortSignal): Promise<DiscoveredModel[]> {
    return (await this.discoverModels(signal)).filter((m) => m.isFree);
  }

  async usage(signal?: AbortSignal): Promise<Array<{ key: string; usage?: OpenCodeGoUsageResponse; error?: string }>> {
    return Promise.all(this.slots.map(async (slot) => {
      try { return { key: slot.id, usage: await this.clientFor(slot, this.cfg.baseUrl).usage(signal) }; }
      catch (err) { return { key: slot.id, error: (err as Error).message }; }
    }));
  }

  poolStatus() {
    const now = Date.now();
    return this.slots.map((s) => ({ id: s.id, inFlight: s.inFlight, coolingDown: s.cooldownUntil > now, disabled: s.disabled }));
  }

  private async candidateModels(opts: ChatOptions): Promise<DiscoveredModel[]> {
    const catalog = await this.discoverModels(opts.signal);
    const byId = new Map(catalog.map((m) => [m.id, m]));
    const fallback = (id: string): DiscoveredModel => byId.get(id) ?? {
      id, routeBase: stripSlash(this.cfg.baseUrl), isFree: FREE_ID_RE.test(id), isGoCatalog: true, supportsTools: true, contextLimit: 0,
    };
    const explicit = opts.model?.trim();
    if (explicit && explicit !== 'auto' && explicit !== 'auto-free') return [fallback(explicit)];
    const now = Date.now();
    const needsTools = Boolean(opts.tools?.length);
    const pool = catalog.filter((m) => (this.unavailableModels.get(m.id) ?? 0) <= now && (!needsTools || m.supportsTools));
    const free = pool.filter((m) => m.isFree);
    // Go unlimited-usage free models (e.g. beam-contributor, iceman-contributor-free).
    const goFree = pool.filter((m) => m.isGoCatalog && m.isFree);
    const paid = pool.filter((m) => !m.isFree);
    if (explicit === 'auto-free') return goFree;
    if (this.cfg.models.length) return this.cfg.models.map(fallback);
    if (this.cfg.routingMode === 'auto-free') return goFree;
    if (this.cfg.routingMode === 'paid') return paid.length ? paid : pool;
    // `auto`: all paid models first, with free models as fallbacks.
    if (this.cfg.routingMode === 'auto') return [...paid, ...free];
    return this.cfg.useFreeModels ? [...free, ...paid] : pool;
  }

  private handleSlotError(slot: KeySlot, err: unknown): boolean {
    if (err instanceof OllamaAuthError && !(err instanceof OpenCodeGoAccessError)) {
      slot.disabled = true;
      log.warn('OpenCode key disabled after auth error', { key: slot.id });
      return true;
    }
    if (err instanceof OpenCodeGoUsageLimitError || err instanceof OpenCodeGoAllowanceExceededError) {
      const waitMs = retryDelayMs(err, this.cfg.cooldownMs);
      slot.cooldownUntil = Date.now() + waitMs;
      log.warn('OpenCode key rate-limited; failing over', { key: slot.id, waitMs });
      return true;
    }
    return false;
  }

  private async tryModel<T>(model: DiscoveredModel, opts: ChatOptions, invoke: (client: OpenCodeGoClient, modelId: string) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
    const tried = new Set<string>();
    let lastError: unknown;
    while (true) {
      if (opts.signal?.aborted) throw opts.signal.reason ?? new Error('Aborted');
      const slot = this.pickSlot(tried);
      if (!slot) return { ok: false, error: lastError };
      tried.add(slot.id);
      slot.inFlight += 1;
      slot.lastUsedAt = Date.now();
      try { return { ok: true, value: await invoke(this.clientFor(slot, model.routeBase), model.id) }; }
      catch (err) {
        if (opts.signal?.aborted) throw err;
        if (isModelUnavailable(err)) { this.unavailableModels.set(model.id, Date.now() + MODEL_COOLDOWN_MS); log.warn('OpenCode model unavailable; trying next', { model: model.id }); return { ok: false, error: err }; }
        if (!this.handleSlotError(slot, err)) throw err;
        lastError = err;
      } finally { slot.inFlight = Math.max(0, slot.inFlight - 1); }
    }
  }

  private async runWithFailover<T>(opts: ChatOptions, invoke: (client: OpenCodeGoClient, model: string) => Promise<T>): Promise<T> {
    const models = await this.candidateModels(opts);
    const freeOnly = opts.model?.trim() === 'auto-free' || this.cfg.routingMode === 'auto-free';
    if (!models.length) {
      throw new Error(freeOnly
        ? 'OpenCode provider found no available Go unlimited free chat-completions models'
        : 'OpenCode provider found no available chat-completions models');
    }
    let lastError: unknown;
    for (const model of models) {
      const attempt = await this.tryModel(model, opts, invoke);
      if (attempt.ok) return attempt.value;
      lastError = attempt.error ?? lastError;
    }
    throw lastError instanceof Error ? lastError : new Error('All OpenCode API keys and models are currently unavailable');
  }

  private buildRequest(opts: ChatOptions, model: string) {
    return { model, messages: toWireMessages(opts.messages) as never, ...(opts.tools?.length ? { tools: opts.tools.map(toWireTool) as never } : {}), temperature: opts.temperature ?? 0.7 };
  }

  async chat(opts: ChatOptions): Promise<ChatResult> {
    const sessionId = opts.sessionId ?? this.defaultSessionId;
    return this.runWithFailover(opts, async (client, model) => {
      const res = await client.session({ id: sessionId }).chatCompletions(this.buildRequest(opts, model), opts.signal);
      const msg = res.choices?.[0]?.message as { content?: string | null; tool_calls?: WireToolCall[]; reasoning_content?: string | null; reasoning_details?: unknown } | undefined;
      return { content: msg?.content ?? '', thinking: extractReasoning(msg as Record<string, unknown> | undefined) || undefined, tool_calls: toToolCalls(msg?.tool_calls), usage: res.usage ? { inputTokens: res.usage.prompt_tokens, outputTokens: res.usage.completion_tokens } : undefined, model };
    });
  }

  async chatStream(opts: ChatOptions, cb?: StreamCallbacks): Promise<ChatResult> {
    const sessionId = opts.sessionId ?? this.defaultSessionId;
    return this.runWithFailover(opts, async (client, model) => {
      const stream = await client.session({ id: sessionId }).chatStream(this.buildRequest(opts, model), opts.signal);
      // OpenAIChatCompletionStream rejects `finalResult` on abort even when we
      // only consume the async iterator; attach a handler to avoid crashing Node.
      (stream as { finalResult?: Promise<unknown> }).finalResult?.catch(() => undefined);
      let content = '';
      let thinking = '';
      const pending = new Map<string, PendingTool>();
      for await (const chunk of stream) {
        const delta = chunk.choices?.[0]?.delta as Record<string, unknown> | undefined;
        if (!delta) continue;
        if (typeof delta.content === 'string' && delta.content) { content += delta.content; cb?.onToken?.(delta.content); }
        const reasoning = extractReasoning(delta);
        if (reasoning) { thinking += reasoning; cb?.onThinking?.(reasoning); }
        if (Array.isArray(delta.tool_calls)) mergeToolDelta(pending, delta.tool_calls as Record<string, unknown>[]);
      }
      return { content, thinking: thinking || undefined, tool_calls: finalizeStreamTools(pending, cb), model };
    });
  }

  async generate(prompt: string, opts?: Partial<ChatOptions>): Promise<string> {
    return (await this.chat({ ...opts, messages: [{ role: 'user', content: prompt }] })).content;
  }

  async embed(): Promise<readonly number[][]> {
    throw new Error('OpenCode provider does not expose chat-completions embeddings; use ollama or openai provider for embed()');
  }
}
