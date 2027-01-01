export interface ContextMessage {
  role?: any;
  content: string;
  tool_calls?: readonly any[] | any[];
  tool_call_id?: string;
  timestamp?: number;
  [key: string]: any;
}

export const estimateTokens = (text: string): number => Math.ceil((text || '').length / 3.5);

/** llama.cpp-style expansion: tool JSON in prompt ≈ chars / 2.2 */
export function estimateToolSchemaTokens(toolDefs: unknown): number {
  if (!toolDefs) return 0;
  try {
    return Math.ceil(JSON.stringify(toolDefs).length / 2.2);
  } catch {
    return 0;
  }
}

/**
 * Message history token budget from model window minus tools, response reserve,
 * and configured ceiling (AGENT_CONTEXT_BUDGET).
 */
export function resolveMessageTokenBudget(params: {
  configuredBudget: number;
  numCtx?: number;
  toolDefs?: unknown;
  reserveTokens?: number;
  minBudget?: number;
}): number {
  const min = params.minBudget ?? 2048;
  const reserve = params.reserveTokens ?? 4096;
  const toolTokens = estimateToolSchemaTokens(params.toolDefs);
  if (params.numCtx && params.numCtx > 0) {
    const fromWindow = params.numCtx - toolTokens - reserve;
    return Math.max(min, Math.min(params.configuredBudget, fromWindow));
  }
  const headroom = Math.max(min, params.configuredBudget - toolTokens);
  return headroom;
}

export function truncateToolOutput(raw: string, maxChars = 3500): string {
  if (!raw || raw.length <= maxChars) return raw;
  const trimmed = raw.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr) && arr.length > 15) {
        const sliced = arr.slice(-15);
        const header = `[Showing latest 15 of ${arr.length} records for context efficiency]:\n`;
        const res = header + JSON.stringify(sliced, null, 2);
        if (res.length <= maxChars) return res;
      }
    } catch {}
  }
  const slicePoint = Math.max(0, maxChars - 80);
  const cleanSlice = raw.slice(0, slicePoint);
  return `${cleanSlice}\n... [truncated ${raw.length - slicePoint} chars to fit context window]`;
}

const FILE_TOOLS = new Set(['read_files', 'edit_file', 'write_file', 'delete_path', 'grep', 'glob']);

function extractTouchedFiles(msgs: readonly ContextMessage[]): string[] {
  const files = new Set<string>();
  for (const m of msgs) {
    for (const tc of m.tool_calls ?? []) {
      const name = String(tc?.function?.name ?? '');
      if (!FILE_TOOLS.has(name)) continue;
      const args = tc?.function?.arguments ?? {};
      if (typeof args.path === 'string') files.add(args.path);
      if (Array.isArray(args.paths)) args.paths.forEach((p: unknown) => { if (typeof p === 'string') files.add(p); });
    }
  }
  return [...files].slice(0, 12);
}

export interface CompactionReport {
  droppedCount: number;
  keptCount: number;
  goals: string[];
  filesTouched: string[];
  errors: string[];
}

function summarizeDropped(dropped: readonly ContextMessage[], keptCount: number): CompactionReport {
  return {
    droppedCount: dropped.length,
    keptCount,
    goals: dropped.filter((m) => m.role === 'user' && m.content?.trim()).slice(-3).map((m) => m.content.trim().slice(0, 140).replace(/\s+/g, ' ')),
    filesTouched: extractTouchedFiles(dropped),
    errors: dropped.filter((m) => m.role === 'tool' && /(error|refused|failed|denied)/i.test(m.content || '')).slice(-3).map((m) => (m.content || '').trim().slice(0, 120).replace(/\s+/g, ' ')),
  };
}

/** Deterministic structured recap of messages evicted from the context window. */
export function buildCompactionSummary(dropped: readonly ContextMessage[]): string {
  if (!dropped.length) return '';
  const r = summarizeDropped(dropped, 0);
  const sections: string[] = [`[Compacted session state: ${r.droppedCount} earlier messages]`];
  if (r.goals.length) sections.push(`Goals:\n${r.goals.map((g) => `- ${g}`).join('\n')}`);
  if (r.filesTouched.length) sections.push(`Files touched: ${r.filesTouched.join(', ')}`);
  if (r.errors.length) sections.push(`Recent errors:\n${r.errors.map((e) => `- ${e}`).join('\n')}`);
  return sections.join('\n');
}

export function budgetMessagesWithReport<T extends ContextMessage>(
  messages: T[],
  maxTokens = 9000,
  compactionHint?: string | null,
): { messages: T[]; report: CompactionReport } {
  const empty: CompactionReport = { droppedCount: 0, keptCount: 0, goals: [], filesTouched: [], errors: [] };
  if (!messages.length) return { messages: [], report: empty };
  let systemMsg = messages.find((m) => m.role === 'system');
  const nonSystem = messages.filter((m) => m.role !== 'system');
  if (!nonSystem.length) return { messages: systemMsg ? [systemMsg] : [], report: empty };

  const pruned: T[] = nonSystem.map((msg, idx) => {
    const isLatestTurn = idx >= nonSystem.length - 2;
    if (!isLatestTurn && msg.role === 'tool' && (msg.content || '').length > 200) {
      return { ...msg, content: `[Tool execution completed: output compacted for context budget]` };
    }
    return msg;
  });

  let totalTokens = (systemMsg ? estimateTokens(systemMsg.content) : 0) + pruned.reduce((acc, m) => acc + estimateTokens(m.content), 0);
  let startIdx = 0;
  while (totalTokens > maxTokens && startIdx < pruned.length - 1) {
    totalTokens -= estimateTokens(pruned[startIdx]!.content);
    startIdx++;
  }

  const windowed = startIdx > 0 ? pruned.slice(startIdx) : pruned;
  const dropped = startIdx > 0 ? nonSystem.slice(0, startIdx) : [];
  const report = summarizeDropped(dropped, windowed.length);
  if (startIdx > 0) {
    const recap = [buildCompactionSummary(dropped), compactionHint].filter(Boolean).join('\n\n');
    if (recap) {
      systemMsg = systemMsg
        ? { ...systemMsg, content: `${systemMsg.content || ''}\n\n${recap}` }
        : ({ role: 'system', content: recap } as T);
    }
  }
  return { messages: systemMsg ? [systemMsg, ...windowed] : windowed, report };
}

export function budgetMessages<T extends ContextMessage>(
  messages: T[],
  maxTokens = 9000,
  compactionHint?: string | null,
): T[] {
  return budgetMessagesWithReport(messages, maxTokens, compactionHint).messages;
}
