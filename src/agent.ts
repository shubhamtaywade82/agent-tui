/**
 * Enhanced Agent — the core reasoning loop that ties together the multi-provider
 * LLM abstraction, the full tool registry (local + MCP), context budgeting,
 * and session persistence. Works for headless, CLI, and server modes.
 *
 * Replaces the minimal `runner` (calculator-only) with a full-featured agent
 * that can reason, call tools, observe results, and iterate — across Ollama,
 * OpenAI-compatible (including Z.ai GLM), and Anthropic providers.
 */
import { createProviderFor, getProviderAsync, parseTextToolCalls, rawOllama, type LLMProvider, type ChatMessage, type ToolCall, type StreamCallbacks } from './providers.js';
import { getToolRegistry, closeToolRegistry } from './toolbox/index.js';
import { resetSkillLookupBudget } from './tools.js';
import { withUntrustedContentRule } from './prompts.js';
import { budgetMessagesWithReport, resolveMessageTokenBudget, truncateToolOutput, type CompactionReport } from './utils/context.js';
import { ToolCallLedger } from './utils/tool-loop-guard.js';
import { loadConfig, type AgentConfig, type ProviderName } from './config.js';
import { redactText, redactValue } from './utils/redact.js';
import {
  createOllamaRunRoutingState,
  maybeEscalateOllamaModel,
  resolveOllamaModelForTaskAsync,
  type OllamaRunRoutingState,
} from './ollama-routing.js';
import { log, RunMetrics } from './logger.js';
import { formatLessonsForPrompt, loadLessons, recallRelevantLessons } from './self-improve/lessons.js';
import { saveSession, appendToConversationLog } from './session.js';
import { effectiveChoice, isDangerousTool } from './transcript/elicitation-policy.js';
import type { ElicitationChoice } from './transcript/types.js';
import { resolve } from 'node:path';
import { existsSync, readFileSync, appendFileSync, mkdirSync, writeFileSync, readdirSync, statSync, unlinkSync, chmodSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export interface AgentRunOptions {
  /** Override the configured provider. */
  provider?: string;
  /** Reuse an already-initialized provider instance (preserves key pools & caches). */
  providerInstance?: LLMProvider;
  /** Override the model. */
  model?: string;
  /** Max reasoning iterations. */
  maxIterations?: number;
  /** Disable tool calling (text-only response). */
  noTools?: boolean;
  /** Disable streaming (wait for full response). */
  noStream?: boolean;
  /** Disable thinking/reasoning traces. */
  noThinking?: boolean;
  /** Abort signal for cancellation. */
  signal?: AbortSignal;
  /** Streaming callbacks. */
  onThinking?: (delta: string) => void;
  onToken?: (delta: string) => void;
  onToolCall?: (name: string, args: any) => void;
  onToolResult?: (name: string, output: string, success: boolean, meta?: { durationMs: number; artifactPath?: string; truncated: boolean }) => void;
  onCompaction?: (report: CompactionReport) => void;
  onAssistantMessage?: (msg: ChatMessage) => void;
  onModelRoute?: (model: string, reason: string) => void;
  onPhase?: (phase: 'thinking' | 'responding' | 'executing-tools' | 'done') => void;
  /** Unified approval gate for dangerous tools across all providers and views. */
  onApproveTool?: (name: string, args: unknown) => Promise<ElicitationChoice>;
  /** Session id to continue, or undefined for no persistence. */
  sessionId?: string;
  /** Save session to disk when the run completes (even if sessionId was auto-generated). */
  autoSave?: boolean;
  /** Internal recursion guard for parallel subagents. */
  subagentDepth?: number;
  /** Optional shared Ollama mid-run routing counters (TUI can pass a ref). */
  ollamaRouting?: OllamaRunRoutingState;
}

export interface AgentRunResult {
  content: string;
  thinking?: string;
  toolCalls: ToolCall[];
  iterations: number;
  messages: ChatMessage[];
  metrics: Record<string, number>;
  model: string;
  sessionId?: string;
}

const DEFAULT_SYSTEM_PROMPT = `You are a highly capable AI assistant operating in a terminal environment. Your workspace is the current working directory.

TOOL SET — you have access to filesystem operations, web search, code execution, embeddings/RAG, image generation, vision analysis, TTS/ASR, and MCP servers (memory, git, time, fetch, sequential-thinking, Binance market data).

SKILLS — you have engineering skills packs available via the list_skills and read_skill tools. Three packs are supported: ruby-agent-skills (Ruby, Rails, OOP, Clean Code), react-agent-skills (React, TypeScript, components, hooks, state, testing), and node-agent-skills (Node.js, agents, change-safety, verification, preflight). SKILL LOADING (bounded): call list_skills AT MOST ONCE per task with one broad query. If a result clearly matches, call read_skill for it ONCE. If nothing matches, or a read_skill lookup fails, proceed immediately with the task — do not retry list_skills or read_skill with different wording. Skills are a quality bonus, never a blocker.

WORKFLOW — When a task requires multiple steps: (1) if it's a coding/engineering task, load relevant skills first; (2) use filesystem/git tools to inspect the current state; (3) reason step-by-step and call tools as needed; (4) verify your work with run_code or run_shell before reporting done. Keep responses focused and actionable.`;

function loadSystemPrompt(): string {
  const file = resolve(process.cwd(), 'AGENTS.md');
  if (existsSync(file)) {
    try { return withUntrustedContentRule(readFileSync(file, 'utf8')); } catch {}
  }
  return withUntrustedContentRule(DEFAULT_SYSTEM_PROMPT);
}

// ponytail: some models emit tool names with a prefix ("functions.run_shell")
// or a common alias ("bash") instead of the registered name — normalize once
// here rather than letting a mismatch silently kill the whole tool call.
const TOOL_NAME_ALIASES: Record<string, string> = {
  bash: 'run_shell', shell: 'run_shell', sh: 'run_shell', execute_command: 'run_shell', exec: 'run_shell',
};
function normalizeToolName(raw: string): string {
  const stripped = raw.trim().replace(/^(functions?|tools?)\./, '');
  return TOOL_NAME_ALIASES[stripped] ?? stripped;
}

const APPROVAL_TIMEOUT_MS = 5 * 60_000;
const ARTIFACTS_DIR = '.agent/artifacts';
const APPROVAL_AUDIT_LOG = '.agent/logs/approvals.jsonl';

const MAX_ARTIFACTS = 64;

function pruneArtifacts(dir: string): void {
  const entries = readdirSync(dir)
    .map((name) => {
      const full = resolve(dir, name);
      return { full, mtimeMs: statSync(full).mtimeMs };
    })
    .sort((a, b) => a.mtimeMs - b.mtimeMs);
  const excess = entries.length - MAX_ARTIFACTS;
  for (let i = 0; i < excess; i++) {
    unlinkSync(entries[i]!.full);
  }
}

export function persistArtifact(name: string, content: string): string | undefined {
  if (content.length <= 3500) return undefined;
  try {
    const dir = resolve(process.cwd(), ARTIFACTS_DIR);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const file = `${Date.now().toString(36)}-${name.replace(/[^A-Za-z0-9_-]/g, '_')}-${randomUUID().slice(0, 6)}.txt`;
    const full = resolve(dir, file);
    writeFileSync(full, redactText(content), { encoding: 'utf8', mode: 0o600 });
    chmodSync(full, 0o600);
    pruneArtifacts(dir);
    return `${ARTIFACTS_DIR}/${file}`;
  } catch {
    return undefined;
  }
}

function recordApprovalAudit(entry: { tool: string; choice: ElicitationChoice; args: unknown; reason?: string }): void {
  try {
    const full = resolve(process.cwd(), APPROVAL_AUDIT_LOG);
    const logDir = resolve(full, '..');
    mkdirSync(logDir, { recursive: true, mode: 0o700 });
    chmodSync(logDir, 0o700);
    const record = { ts: new Date().toISOString(), tool: entry.tool, choice: entry.choice, reason: entry.reason, args: redactValue(entry.args) };
    appendFileSync(full, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
    chmodSync(full, 0o600);
  } catch {
    // Non-fatal audit failure; runtime decision still applies.
  }
}

async function awaitApprovalWithTimeout(
  fn: (name: string, args: unknown) => Promise<ElicitationChoice>,
  name: string,
  args: unknown,
): Promise<{ choice: ElicitationChoice; reason?: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const decision = await Promise.race([
      fn(name, args),
      new Promise<ElicitationChoice>((resolve) => { timer = setTimeout(() => resolve('deny'), APPROVAL_TIMEOUT_MS); }),
    ]);
    return { choice: effectiveChoice(name, decision), reason: decision === 'deny' ? 'denied-or-timeout' : undefined };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Execute a batch of tool calls via the registry. */
async function executeToolCalls(
  toolCalls: ToolCall[],
  registry: any,
  metrics: RunMetrics,
  opts: AgentRunOptions,
  ledger: ToolCallLedger,
  sessionApproved: Set<string>,
): Promise<ChatMessage[]> {
  const results: ChatMessage[] = [];
  for (const tc of toolCalls) {
    const name = normalizeToolName(tc.function.name);
    const rawArgs = tc.function.arguments;
    const parsedArgs = typeof rawArgs === 'string' ? safeParseArgs(rawArgs) : null;
    if (typeof rawArgs === 'string' && parsedArgs && !parsedArgs.ok) {
      const parseError = JSON.stringify({ ok: false, error: 'invalid_tool_args', tool: name, message: parsedArgs.error });
      log.warn('tool_args_parse_failed', { tool: name, err: parsedArgs.error });
      results.push({ tool_call_id: tc.id, role: 'tool', content: parseError });
      opts.onToolResult?.(name, parseError, false);
      continue;
    }
    const args = typeof rawArgs === 'string'
      ? (parsedArgs as { ok: true; value: Record<string, unknown> }).value
      : (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {});
    opts.onToolCall?.(name, args);
    metrics.incToolCall();
    const blocked = ledger.beforeExecute(name, args);
    if (blocked) {
      if (opts.ollamaRouting) opts.ollamaRouting.loopBlocks += 1;
      opts.onToolResult?.(name, blocked, false, { durationMs: 0, truncated: false });
      results.push({ role: 'tool', content: blocked, tool_call_id: tc.id });
      log.warn('Tool blocked (loop guard)', { name });
      continue;
    }
    if (opts.onApproveTool && isDangerousTool(name) && !sessionApproved.has(name)) {
      const { choice, reason } = await awaitApprovalWithTimeout(opts.onApproveTool, name, args);
      recordApprovalAudit({ tool: name, choice, args, reason });
      if (choice === 'deny') {
        const msg = `Tool ${name} denied by user.`;
        opts.onToolResult?.(name, msg, false, { durationMs: 0, truncated: false });
        results.push({ role: 'tool', content: msg, tool_call_id: tc.id });
        log.info('Tool denied by user', { name });
        continue;
      }
      if (choice === 'allow_session') sessionApproved.add(name);
    }
    const started = Date.now();
    try {
      const execResults = await registry.executeToolCalls([{
        id: tc.id ?? name,
        function: { name, arguments: args },
      }]);
      const res = execResults[0];
      const output = res?.outputString ?? (res?.success ? 'Success' : 'Execution error');
      const success = res?.success ?? false;
      const durationMs = Date.now() - started;
      const artifactPath = persistArtifact(name, output);
      const truncated = output.length > 3500;
      const suffix = artifactPath ? `\n[Full output saved to ${artifactPath}]` : '';
      ledger.afterExecute(name, args, output);
      opts.onToolResult?.(name, truncateToolOutput(output, 3000) + suffix, success, { durationMs, artifactPath, truncated });
      results.push({
        role: 'tool',
        content: truncateToolOutput(output, 3500) + suffix,
        tool_call_id: tc.id,
      });
      log.info('Tool executed', { name, success, durationMs, outputLen: output.length, artifactPath });
    } catch (e: any) {
      const durationMs = Date.now() - started;
      const msg = redactText(`Tool ${name} error: ${e.message}`);
      opts.onToolResult?.(name, msg, false, { durationMs, truncated: false });
      results.push({ role: 'tool', content: msg, tool_call_id: tc.id });
      log.warn('Tool failed', { name, error: e.message });
    }
  }
  return results;
}

type ToolArgsParse =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; error: string };

function safeParseArgs(s: string): ToolArgsParse {
  try {
    const v = JSON.parse(s);
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return { ok: true, value: v as Record<string, unknown> };
    }
    return { ok: false, error: 'Tool arguments must be a JSON object.' };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Invalid JSON tool arguments.' };
  }
}

const TRIVIAL_PROMPT_RE = /^(hi|hello|hey|yo|thanks?|thank you|ok|okay|ping|test|bye|gm|gn)[!.?\s]*$/i;

function shouldEnableThinking(prompt: string, opts: AgentRunOptions, cfgThinking: boolean): boolean {
  if (opts.noThinking) return false;
  if (!cfgThinking) return false;
  // Avoid spending reasoning seconds/tokens on simple greetings and acks.
  return !TRIVIAL_PROMPT_RE.test(prompt.trim());
}

/**
 * Run the full agent loop: think → call tools → observe → respond.
 * Iterates up to maxIterations, then synthesizes a final response.
 */
export async function runAgent(
  userPrompt: string,
  history: ChatMessage[] = [],
  opts: AgentRunOptions = {},
): Promise<AgentRunResult> {
  const cfg = loadConfig();
  const activeProvider = (opts.provider?.trim() as ProviderName | undefined) ?? opts.providerInstance?.name ?? cfg.provider.active;
  const provider = opts.providerInstance
    ?? (opts.provider && activeProvider !== cfg.provider.active
      ? createProviderFor(activeProvider, cfg)
      : await getProviderAsync(cfg));
  const maxIter = opts.maxIterations ?? cfg.maxIterations;
  const metrics = new RunMetrics();
  resetSkillLookupBudget();

  const recalledBlock = formatLessonsForPrompt(recallRelevantLessons(userPrompt, loadLessons(), 5));
  const systemContent = recalledBlock ? `${loadSystemPrompt()}\n\n${recalledBlock}` : loadSystemPrompt();
  const hasSystem = history.some((m) => m.role === 'system');
  const messages: ChatMessage[] = hasSystem ? [...history] : [
    { role: 'system', content: systemContent },
    ...history,
    { role: 'user', content: userPrompt },
  ];
  if (!messages.some((m) => m.role === 'user' && m.content === userPrompt)) {
    messages.push({ role: 'user', content: userPrompt });
  }
  appendToConversationLog('user', userPrompt);

  let registry: any = null;
  if (!opts.noTools) {
    try { registry = await getToolRegistry(cfg); } catch (e: any) { log.warn('Tool registry unavailable', { error: e.message }); }
  }

  const routingState = opts.ollamaRouting ?? createOllamaRunRoutingState();
  const runOpts = { ...opts, ollamaRouting: routingState };

  let model = opts.model ?? cfg.provider[activeProvider].defaultModel;
  if (activeProvider === 'ollama') {
    const o = cfg.provider.ollama;
    const ollamaRaw = rawOllama();
    const routerGenerate =
      o.routerModel && ollamaRaw
        ? (p: string) => ollamaRaw.generateText({
          model: o.routerModel,
          prompt: p,
          options: { temperature: 0, num_predict: 8 },
        })
        : undefined;
    const pick = await resolveOllamaModelForTaskAsync(cfg, userPrompt, {
      explicitModel: opts.model,
      toolCount: registry?.definitions?.()?.length ?? 0,
      routerGenerate,
    });
    model = pick.model;
    if (!opts.model || pick.reason.startsWith('auto') || pick.reason.startsWith('router') || pick.reason.startsWith('mid-run')) {
      log.info('Ollama model route', { model: pick.model, tier: pick.tier, reason: pick.reason });
      opts.onModelRoute?.(pick.model, pick.reason);
    }
  }

  const rawToolDefs = registry ? registry.definitions() : undefined;
  const depth = opts.subagentDepth ?? 0;
  // Block nested subagent spawning at the tool-definition boundary.
  const toolDefs = depth >= 1 && rawToolDefs
    ? rawToolDefs.filter((d: { function?: { name?: string }; name?: string }) => (d.function?.name ?? d.name) !== 'run_subagents')
    : rawToolDefs;

  log.info('Agent run starting', { provider: provider.name, model, prompt: userPrompt.slice(0, 80), history: history.length });

  const tokenBudget = resolveMessageTokenBudget({
    configuredBudget: cfg.contextBudget,
    numCtx: cfg.numCtx > 0 ? cfg.numCtx : undefined,
    toolDefs,
    reserveTokens: cfg.contextReserve,
  });
  const ledger = new ToolCallLedger({ repeatLimit: cfg.toolRepeatLimit });
  const sessionApproved = new Set<string>();
  let allToolCalls: ToolCall[] = [];
  let finalContent = '';
  let finalThinking: string | undefined;
  let lastModel = model;

  try {
    for (let iter = 0; iter < maxIter; iter++) {
      metrics.incIteration();
      routingState.iterations += 1;
      if (activeProvider === 'ollama') {
        const mid = maybeEscalateOllamaModel(cfg, routingState, model, opts.model);
        if (mid) {
          model = mid.model;
          log.info('Ollama model route', { model: mid.model, tier: mid.tier, reason: mid.reason });
          opts.onModelRoute?.(mid.model, mid.reason);
        }
      }
      const { messages: budgeted, report } = budgetMessagesWithReport(messages, tokenBudget, ledger.compactionNote());
      if (report.droppedCount > 0) opts.onCompaction?.(report);
      opts.onPhase?.('thinking');

      const turnStartedAt = Date.now();
      let thinkingStart: number | undefined;
      let thinkingEnd: number | undefined;
      const enableThink = iter === 0 ? shouldEnableThinking(userPrompt, opts, cfg.thinking) : (!opts.noThinking && cfg.thinking);

      const result = opts.noStream
        ? await provider.chat({ model, messages: budgeted, tools: toolDefs, think: enableThink, temperature: cfg.temperature, signal: opts.signal, sessionId: opts.sessionId })
        : await provider.chatStream(
            { model, messages: budgeted, tools: toolDefs, think: enableThink, temperature: cfg.temperature, numCtx: cfg.numCtx, signal: opts.signal, timeoutMs: cfg.wallTimeMs, sessionId: opts.sessionId },
            {
              onThinking: (d) => {
                if (thinkingStart === undefined) thinkingStart = Date.now();
                thinkingEnd = Date.now();
                opts.onThinking?.(d);
              },
              onToken: (d) => { opts.onPhase?.('responding'); opts.onToken?.(d); },
            },
          );
      const durationMs = Date.now() - turnStartedAt;
      const thinkingMs = thinkingStart !== undefined ? Math.max(1, (thinkingEnd ?? Date.now()) - thinkingStart) : undefined;
      const msgMeta = {
        timestamp: Date.now(),
        model: result.model || lastModel,
        durationMs,
        thinkingMs,
        tokens: result.usage?.outputTokens,
      };

      if (result.model && result.model !== lastModel) {
        if (model === 'auto') opts.onModelRoute?.(result.model, provider.name);
        lastModel = result.model;
      }
      finalThinking = result.thinking ?? finalThinking;
      let toolCalls = result.tool_calls ?? [];
      let content = result.content ?? '';

      // Fallback: parse text-embedded tool calls for models that don't emit native tool_calls
      if ((!toolCalls.length) && content) {
        const parsed = parseTextToolCalls(content);
        if (parsed.length) { toolCalls = parsed; content = content.replace(/<function[\s\S]*?<\/function>|<tool_call>[\s\S]*?<\/tool_call>/g, '').trim(); }
      }

      allToolCalls.push(...toolCalls);

      if (toolCalls.length && registry) {
        opts.onPhase?.('executing-tools');
        const asstMsg: ChatMessage = { role: 'assistant', content, thinking: result.thinking, tool_calls: toolCalls, ...msgMeta };
        messages.push(asstMsg);
        opts.onAssistantMessage?.(asstMsg);
        routingState.toolCalls += toolCalls.length;
        const toolResults = await executeToolCalls(toolCalls, registry, metrics, runOpts, ledger, sessionApproved);
        messages.push(...toolResults);
        log.info('Iteration complete', { iter, toolCalls: toolCalls.length });
        continue;
      }

      // No tool calls → final response
      finalContent = content;
      const doneMsg: ChatMessage = { role: 'assistant', content, thinking: result.thinking, ...msgMeta };
      messages.push(doneMsg);
      opts.onAssistantMessage?.(doneMsg);
      break;
    }

    // If we exhausted iterations without a clean finish, synthesize
    if (!finalContent && messages.length > 2) {
      opts.onPhase?.('thinking');
      log.info('Synthesizing final response after max iterations', { iterations: maxIter });
      const synthBudget = budgetMessagesWithReport([...messages, { role: 'user' as const, content: 'Provide a final comprehensive response.' }], tokenBudget, ledger.compactionNote());
      const synth = opts.noStream
        ? await provider.chat({ model, messages: synthBudget.messages, think: false, signal: opts.signal, sessionId: opts.sessionId })
        : await provider.chatStream(
            { model, messages: synthBudget.messages, think: false, signal: opts.signal, sessionId: opts.sessionId },
            { onToken: (d) => { opts.onPhase?.('responding'); opts.onToken?.(d); } },
          );
      finalContent = synth.content;
      const synthMsg: ChatMessage = { role: 'assistant', content: synth.content, model: lastModel };
      messages.push(synthMsg);
      opts.onAssistantMessage?.(synthMsg);
    }

    appendToConversationLog('assistant', finalContent);
    opts.onPhase?.('done');

    let sessionId = opts.sessionId;
    if (opts.autoSave || sessionId !== undefined || process.env.AUTOSAVE_SESSION === '1') {
      const s = saveSession(messages, { id: sessionId, provider: provider.name, model: lastModel });
      sessionId = s.id;
    }

    const result: AgentRunResult = {
      content: finalContent,
      thinking: finalThinking,
      toolCalls: allToolCalls,
      iterations: metrics.summary().iterations,
      messages,
      metrics: metrics.summary(),
      model: lastModel,
      sessionId,
    };
    log.info('Agent run complete', { ...metrics.summary(), toolCalls: allToolCalls.length, contentLen: finalContent.length });
    return result;
  } catch (err: any) {
    const msg = err?.message ?? String(err);
    log.error('Agent run failed', { error: msg, iterations: metrics.summary().iterations });
    if (/context|too long|exceed/i.test(msg) && messages.length > 4) {
      log.warn('Context overflow — compacting and retrying once');
      const compacted = budgetMessagesWithReport(messages.slice(-4), tokenBudget, ledger.compactionNote()).messages;
      return runAgent(userPrompt, compacted, { ...opts, maxIterations: Math.min(opts.maxIterations ?? maxIter, 3) });
    }
    throw err;
  }
}

/** One-shot convenience: run a prompt and return just the text. */
export async function ask(prompt: string, opts?: AgentRunOptions): Promise<string> {
  const r = await runAgent(prompt, [], opts);
  return r.content;
}

/** Graceful shutdown — closes MCP servers. */
export async function shutdownAgent(): Promise<void> {
  await closeToolRegistry();
}
