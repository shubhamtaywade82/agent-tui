/**
 * Parallel subagent tool — delegates one or more independent tasks to isolated
 * agent runs executed concurrently with bounded parallelism. Each subagent
 * gets its own `sessionId` so providers like OpenCode can spread concurrent
 * calls across multiple API keys with distinct `x-opencode-session` headers.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { defineTool } from '@nemesis-oss/ollama-sdk';
import { truncateToolOutput } from '../utils/context.js';
import type { AgentRunOptions } from '../agent.js';

export const MAX_SUBAGENT_DEPTH = 1;
const DEFAULT_CONCURRENCY = 4;
const MAX_SUBAGENT_TASKS = 8;
const MAX_TASK_OUTPUT_CHARS = 2500;

export interface SubagentTaskInput {
  id?: string;
  prompt: string;
  provider?: string;
  model?: string;
  noTools?: boolean;
}

export interface SubagentOutcome {
  id: string;
  status: 'ok' | 'error';
  content?: string;
  error?: string;
  iterations?: number;
}

export type SubagentRunner = (
  prompt: string,
  opts: AgentRunOptions,
) => Promise<{ content: string; iterations: number }>;

async function defaultRunner(prompt: string, opts: AgentRunOptions) {
  // Dynamic import avoids a cycle: agent.ts imports toolbox/index.ts.
  const { runAgent } = await import('../agent.js');
  const res = await runAgent(prompt, [], opts);
  return { content: res.content, iterations: res.iterations };
}

/** Run tasks with at most `limit` in flight at once, preserving input order. */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const width = Math.max(1, Math.min(limit, items.length));
  let nextIndex = 0;

  async function consume(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx]!, idx);
    }
  }

  await Promise.all(Array.from({ length: width }, () => consume()));
  return results;
}

export type SubagentStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface ActiveWorkerSnapshot {
  id: string;
  sessionId: string;
  model?: string;
  status: SubagentStatus;
  startedAt: number;
  finishedAt?: number;
  iterations?: number;
  error?: string;
}

const MAX_RETAINED_WORKERS = 32;
const activeWorkers = new Map<string, { snap: ActiveWorkerSnapshot; ac: AbortController }>();

function pruneFinishedWorkers(): void {
  if (activeWorkers.size <= MAX_RETAINED_WORKERS) return;
  for (const [key, entry] of activeWorkers) {
    if (activeWorkers.size <= MAX_RETAINED_WORKERS) break;
    if (entry.snap.status !== 'running') activeWorkers.delete(key);
  }
}

export function listActiveWorkers(): ActiveWorkerSnapshot[] {
  return [...activeWorkers.values()].map((w) => ({ ...w.snap })).sort((a, b) => b.startedAt - a.startedAt);
}

export function cancelWorker(idOrSessionId: string): boolean {
  const entry = activeWorkers.get(idOrSessionId)
    ?? [...activeWorkers.values()].find((w) => w.snap.id === idOrSessionId && w.snap.status === 'running');
  if (!entry || entry.snap.status !== 'running') return false;
  entry.ac.abort(new Error('Cancelled by user'));
  entry.snap.status = 'cancelled';
  entry.snap.finishedAt = Date.now();
  return true;
}

/** Execute subagent tasks in parallel with isolated sessions and depth gating. */
export async function executeSubagents(
  tasks: readonly SubagentTaskInput[],
  opts: { maxConcurrency?: number; depth?: number; runner?: SubagentRunner; signal?: AbortSignal } = {},
): Promise<SubagentOutcome[]> {
  const depth = opts.depth ?? 0;
  if (depth >= MAX_SUBAGENT_DEPTH) {
    throw new Error(`Subagent depth limit (${MAX_SUBAGENT_DEPTH}) reached; nested spawning is blocked.`);
  }
  const runner = opts.runner ?? defaultRunner;
  const limit = Math.max(1, Math.min(opts.maxConcurrency ?? DEFAULT_CONCURRENCY, MAX_SUBAGENT_TASKS));

  return runWithConcurrency(tasks, limit, async (task, idx): Promise<SubagentOutcome> => {
    const id = task.id?.trim() || `sub-${idx + 1}`;
    const sessionId = `ses_sub_${randomUUID()}`;
    const ac = new AbortController();
    const onAbort = () => ac.abort(opts.signal?.reason);
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const snap: ActiveWorkerSnapshot = { id, sessionId, model: task.model, status: 'running', startedAt: Date.now() };
    pruneFinishedWorkers();
    activeWorkers.set(sessionId, { snap, ac });
    try {
      const res = await runner(task.prompt, {
        provider: task.provider,
        model: task.model,
        noTools: task.noTools ?? false,
        sessionId,
        subagentDepth: depth + 1,
        noStream: true,
        signal: ac.signal,
      });
      snap.status = 'completed';
      snap.finishedAt = Date.now();
      snap.iterations = res.iterations;
      return { id, status: 'ok', content: truncateToolOutput(res.content, MAX_TASK_OUTPUT_CHARS), iterations: res.iterations };
    } catch (err) {
      snap.status = ac.signal.aborted ? 'cancelled' : 'failed';
      snap.finishedAt = Date.now();
      snap.error = (err as Error).message;
      return { id, status: 'error', error: (err as Error).message };
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
    }
  });
}

function formatOutcomes(outcomes: readonly SubagentOutcome[]): string {
  return outcomes
    .map((o) =>
      o.status === 'ok'
        ? `## [${o.id}] OK (${o.iterations ?? 0} iter)\n${o.content ?? ''}`
        : `## [${o.id}] ERROR\n${o.error ?? 'Unknown error'}`,
    )
    .join('\n\n');
}

export const runSubagentsTool = defineTool({
  name: 'run_subagents',
  description:
    'Run 1 to 8 independent subagent tasks in parallel. Each subagent gets an isolated session (and spreads load across multiple OpenCode API keys when configured).',
  schema: z.object({
    tasks: z
      .array(
        z.object({
          id: z.string().optional().describe('Short label for this subagent task'),
          prompt: z.string().min(1).describe('Self-contained task prompt for the subagent'),
          provider: z.string().optional().describe('Optional provider override (ollama|openai|anthropic|opencode)'),
          model: z.string().optional().describe('Optional model override (defaults to active provider routing)'),
          noTools: z.boolean().optional().describe('Disable tools for pure reasoning/summarization subtasks'),
        }),
      )
      .min(1)
      .max(MAX_SUBAGENT_TASKS),
    maxConcurrency: z.number().int().min(1).max(MAX_SUBAGENT_TASKS).optional(),
  }),
  timeoutMs: 180_000,
  execute: async ({ tasks, maxConcurrency }) => {
    const outcomes = await executeSubagents(tasks, { maxConcurrency });
    return formatOutcomes(outcomes);
  },
});

export const subagentTools = [runSubagentsTool];
