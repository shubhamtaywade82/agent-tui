import React, { useState, useEffect, useMemo } from 'react';
import { existsSync, readFileSync, writeFileSync } from 'fs'; import { Box, Text, useInput } from '@nemesis-oss/termina-core';
import { TextInput } from './ui/text-input/index.js'; import { Divider } from './ui/divider/index.js';
import { OllamaClient, Message } from '@nemesis-oss/ollama-sdk'; import { ToastStack, useToast } from './ui/toast/index.js'; import { ScrollArea } from './ui/scroll-area/index.js';
import { useFocusManager, useTerminalSize } from './ui/hooks/index.js';
import { getActiveToolRegistry, consumeStream, dispatchSlashCommand, SLASH_COMMANDS, executeMcpCalls, loadAvailableSkills, loadUserConfig, saveUserConfig, findSkillFile } from '../tools.js';
import { ChatAccordion, renderSingleTurn, renderStreamingRows } from './ChatAccordion.js';
import { parseTextToolCalls } from '../utils/text-tool-calls.js';
import { GENUI_SYSTEM_INSTRUCTIONS } from '../toolbox/genui.js';
import { defaultChatSystemPrompt, withUntrustedContentRule } from '../prompts.js';
import { budgetMessages, estimateTokens, resolveMessageTokenBudget } from '../utils/context.js';
import { ApprovalCard } from './primitives/ApprovalCard.js';
import { ContextMeter } from './primitives/ContextMeter.js';
import { appTokens } from '../theme.js';
import { ToolCallLedger } from '../utils/tool-loop-guard.js';
import { loadConfig, type ProviderName } from '../config.js';
import type { LLMProvider } from '../providers.js';
import { runAgent } from '../agent.js';
import { formatEditDiff } from '../toolbox/coding.js';
import type { ElicitationChoice } from '../transcript/types.js';
import { log } from '../logger.js';
import {
  createOllamaRunRoutingState,
  maybeEscalateOllamaModel,
  resolveOllamaModelForTaskAsync,
} from '../ollama-routing.js';
import { autoMaxChains } from '../auto-mode.js';
import { getTaskRuntime, buildTaskPrompt, isPlanSatisfied } from '../tasks.js';
import { TranscriptView } from './TranscriptView.js';
import { useTranscript } from '../hooks/useTranscript.js';
import {
  runOllamaChat,
  makeUserEvent,
  makePlanEvent,
  makePlanStatusPatch,
  makeSystemEvent,
  createRunControlState,
  togglePolicy,
  toggleRunPause,
  transitionRunStatus,
  computeActivityProjection,
  exportJournalJson,
  exportTranscriptMarkdown,
  type ActivityProjection,
  type ApprovalPolicies,
  type JournalRecord,
  type RunControlState,
  type TranscriptEvent,
} from '../transcript/index.js';
import { listSessions, loadJournalSession, loadSession, saveJournalSession } from '../session.js';
import { extractLessonsFromEvents, recordLessons } from '../self-improve/lessons.js';
import { useElicitation } from '../hooks/useElicitation.js';
import { canRememberForSession, isDangerousTool } from '../transcript/elicitation-policy.js';
import { filterValidHistory, loadHistory, saveHistoryFile } from './chat/history.js';
import { prepareMessages } from './chat/messages.js';
import { cleanContinuation, isPrematureStall, resolvePendingContinuation } from './chat/continuation.js';
import { DEFAULT_PROMPTS, getMenuOptions } from './chat/menu.js';
import type { ChatMessage } from './chat/types.js';
import type { PendingContinuation } from './chat/continuation.js';
export type { ChatMessage } from './chat/types.js';
export type { PendingContinuation } from './chat/continuation.js';


export interface CockpitSnapshot {
  readonly events: readonly TranscriptEvent[];
  readonly records: readonly JournalRecord[];
  readonly projection: ActivityProjection;
  readonly chainHash: string;
  readonly control: RunControlState;
  readonly savedMeta: { savedAt: number; events: number } | null;
  readonly onPauseToggle: () => void;
  readonly onCancel: () => void;
  readonly onNewRun: () => void;
  readonly onTogglePolicy: (key: keyof ApprovalPolicies) => void;
  readonly onReplay: () => void;
  readonly onExportMd: () => void;
  readonly onExportJson: () => void;
}

interface ChatProps {
  client: OllamaClient | null; provider?: LLMProvider | null; providerName?: ProviderName; messages: ChatMessage[]; theme?: any; isActive?: boolean;
  onSendMessage: (u?: string, a?: string, t?: string, x?: Partial<ChatMessage>) => void; setMessages?: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  models?: string[]; isConnected?: boolean; columns?: number; rows?: number; selectedModel?: string; onSelectModel?: (m: string) => void;
  isSelectingModel?: boolean; onOpenModal?: (m: 'model' | 'clear' | 'skills') => void;
  /** Auto-continue through tasks / turn limits without Y/N prompts. */
  autoMode?: boolean;
  /** Receives live journal + projection snapshots for sibling cockpit tabs. */
  onCockpitSnapshot?: (snapshot: CockpitSnapshot) => void;
}

const Chat: React.FC<ChatProps> = ({
  client, provider, providerName = 'ollama', messages, onSendMessage, setMessages, models = [], theme, isActive = true,
  columns: propCols, rows: propRows, selectedModel: propModel, isSelectingModel = false, onSelectModel, onOpenModal,
  autoMode = false,
  onCockpitSnapshot,
}) => {
  const [input, setInput] = useState(''); const [selectedCmdIndex, setSelectedCmdIndex] = useState(0);
  const [phase, setPhase] = useState<'idle' | 'thinking' | 'responding' | 'executing-tools'>('idle');
  const [activeTool, setActiveTool] = useState<{ name: string; args?: any } | undefined>();
  const [activeSkill, setActiveSkill] = useState<string | undefined>();
  const [streamedThinking, setStreamedThinking] = useState(''); const [streamedContent, setStreamedContent] = useState('');
  const [viewMode, setViewMode] = useState<'stream' | 'accordion' | 'transcript'>('stream'); const [expandThinking, setExpandThinking] = useState(false);
  const [registry, setRegistry] = useState<any>(null); const [scrollOffset, setScrollOffset] = useState(0);
  const [inputStyle, setInputStyle] = useState<'box' | 'line'>(() => loadUserConfig().inputStyle || 'line');
  const [pendingContinuation, setPendingContinuation] = useState<PendingContinuation | null>(null);
  const [pendingApproval, setPendingApproval] = useState<{
    name: string;
    preview: string;
    resolve: (choice: ElicitationChoice) => void;
  } | null>(null);
  const sessionIdRef = React.useRef<string | undefined>(undefined);
  // Mouse/keyboard per-turn view state. Keyed by turn index — the messages
  // array is append-only within a run, so indices stay stable.
  const [collapsedTurns, setCollapsedTurns] = useState<Set<number>>(() => new Set());
  const [expandedThinkingTurns, setExpandedThinkingTurns] = useState<Set<number>>(() => new Set());
  const [expandedToolCallKeys, setExpandedToolCallKeys] = useState<Set<string>>(() => new Set());
  // Live scroll telemetry from ScrollArea — powers the footer jump pills.
  const [scrollInfo, setScrollInfo] = useState<{ offset: number; total: number }>({ offset: 0, total: 0 });
  const selectedModel = propModel || models[0] || 'qwen3:8b'; const { toasts, show, dismiss } = useToast();
  // Step 5 batch 2: the transcript state + callbacks for the 'transcript' viewMode.
  // Lives alongside the existing ChatMessage[] state — both flows can run, only
  // one is visible at a time based on viewMode.
  const {
    state: transcriptState,
    cb: transcriptCb,
    journal: transcriptJournal,
    records: transcriptRecords,
    chainHash: transcriptChainHash,
    clear: clearTranscript,
    replay: replayTranscript,
  } = useTranscript();
  const transcriptEventsRef = React.useRef(transcriptState.events);
  transcriptEventsRef.current = transcriptState.events;
  const [runControl, setRunControl] = useState<RunControlState>(() => createRunControlState(102, 'run_102'));
  const [savedJournalMeta, setSavedJournalMeta] = useState<{ savedAt: number; events: number; sessionId: string } | null>(null);
  const transcriptAbortRef = React.useRef<AbortController | null>(null);
  // Step 5 batch 3: refs for slash-command-set state that the next
  // runOllamaChat call should pick up. /skills <name> stores the skill body
  // here; /system <prompt> stores the system prompt here. They get
  // injected into the messages array on the next runTranscriptPrompt call.
  const transcriptSkillRef = React.useRef<string | null>(null);
  const transcriptSystemPromptRef = React.useRef<string | null>(null);
  // Step 5 batch 5.5: a dedicated ToolCallLedger for the transcript path.
  // Separate from loopLedgerRef (used by runAgentLoop) so the two paths
  // don't interfere. The ledger persists across turns within a session
  // so a re-read in turn 5 is caught even if turn 4 already read the file.
  // Reset when /clear is dispatched in transcript mode.
  const transcriptLedgerRef = React.useRef<ToolCallLedger | null>(null);
  // Step 5 batch 7: the elicitation hook — async confirmation gate for
  // dangerous tools. When the model requests a tool that modifies state
  // (write_file, delete_path, run_shell, etc.), the onToolCall callback
  // awaits requestElicitation() before executing. The tool execution
  // PAUSES until the user clicks Allow/Deny in the TranscriptView.
  const {
    requestElicitation,
    respondToElicitation: rawRespondToElicitation,
    resetSessionPermissions: resetElicitationSession,
  } = useElicitation(transcriptCb);

  const term = useTerminalSize(); const columns = propCols ?? term.columns; const rows = propRows ?? term.rows;
  const { isFocused, setFocus } = useFocusManager({ count: 2, initialIndex: 0, nextKey: 'none', prevKey: 'none' });
  const isInputFocused = isFocused(0); const isChatFocused = isFocused(1);
  const [history, setHistory] = useState<string[]>(() => {
    const userMsgs = [...messages].reverse().filter((m) => m.role === 'user' && m.content.trim()).map((m) => m.content.trim());
    return filterValidHistory([...userMsgs, ...loadHistory()]);
  });
  const [ghostText, setGhostText] = useState(''); const [dismissedInput, setDismissedInput] = useState('');
  const lastReq = React.useRef(0); const abortRef = React.useRef<AbortController | null>(null);
  const chatAbortRef = React.useRef<AbortController | null>(null); const userCancelledRef = React.useRef(false);
  const loopLedgerRef = React.useRef<ToolCallLedger | null>(null);
  const runModelRef = React.useRef<string | undefined>(undefined);
  const routingStateRef = React.useRef<ReturnType<typeof createOllamaRunRoutingState> | null>(null);
  // Token batching: stream deltas land here and flush to React state on a
  // ~40ms cadence. Without this, every token triggers a full conversation
  // re-render (messageRows rebuild + Yoga relayout), which is the main
  // source of the jittery, unprofessional streaming feel.
  const streamBufRef = React.useRef({ thinking: '', content: '' });
  const streamFlushTimerRef = React.useRef<NodeJS.Timeout | null>(null);
  // Per-turn element cache: completed turns render identical elements across
  // stream flushes, so only the active turn rebuilds per flush.
  const turnCacheRef = React.useRef(new Map<ChatMessage, { key: string; rows: React.ReactElement[] }>());

  const promptPool = useMemo(() => Array.from(new Set([...history.filter((h) => !h.startsWith('/')), ...DEFAULT_PROMPTS])), [history]);
  const activeMenu = useMemo(() => dismissedInput === input ? [] : getMenuOptions(input, models, ghostText, promptPool), [input, models, ghostText, promptPool, dismissedInput]);
  const menuOverhead = activeMenu.length > 0 ? 7 : 0;
  const toastOverhead = toasts.length > 0 ? 2 : 0;
  // Plan-continuation panel: outer rounded border (2 rows) + label row +
  // optional detail row + margin row + bordered button row (3 rows).
  // Subtracting it from the chat viewport is what keeps the total frame
  // exactly `rows` tall — the old build overflowed here, which pushed the
  // whole UI down line by line.
  const contOverhead = pendingContinuation ? (pendingContinuation.detail ? 8 : 7) : 0;
  const approvalOverhead = pendingApproval ? 8 : 0;
  const missionOverhead = (() => {
    try { return getTaskRuntime().listTasks().length > 0 ? 1 : 0; } catch { return 0; }
  })();
  const contextStripOverhead = 1;
  const chatHeight = Math.max(3, rows - 7 - menuOverhead - toastOverhead - contOverhead - approvalOverhead - missionOverhead - contextStripOverhead);
  const contextWindow = useMemo(() => loadConfig().numCtx || 32768, []);
  const estimatedContextTokens = useMemo(
    () => messages.reduce((sum, m) => sum + estimateTokens(m.content || '') + estimateTokens(m.thinking || ''), 0),
    [messages],
  );

  useEffect(() => {
    setSelectedCmdIndex(0); abortRef.current?.abort();
    if (!input || input.startsWith('/') || phase !== 'idle' || !client) { setGhostText(''); return; }
    const timer = setTimeout(async () => {
      if (input.trim().length < 2) return;
      const id = ++lastReq.current; const ac = new AbortController(); abortRef.current = ac;
      try {
        const comp = models.find((m) => /0\.[58]b|1b|tiny/i.test(m)) || selectedModel;
        const prompt = `Instruction: Autocomplete prefix with 3 to 6 words.\n\nInput: How do I\nCompletion: install ruby gems\n\nInput: ${input}\nCompletion:`;
        const stream = await client.generateStream({
          model: comp, prompt, options: { num_predict: 8, temperature: 0.2, stop: ['\n', 'Input:', 'Completion:'] },
          signal: ac.signal,
        });
        let acc = '';
        for await (const chunk of stream) {
          if (id !== lastReq.current || ac.signal.aborted) break;
          if (chunk.type === 'token' && chunk.data?.delta) {
            acc += chunk.data.delta;
            const c = cleanContinuation(input, acc);
            if (c) { const b = input.endsWith(' ') ? input : input + ' '; setGhostText(b + c.replace(/^\s+/, '')); }
          }
        }
      } catch {}
    }, 100);
    return () => { lastReq.current++; abortRef.current?.abort(); clearTimeout(timer); };
  }, [input, client, selectedModel, models, phase]);
  useEffect(() => { getActiveToolRegistry().then(setRegistry).catch(() => undefined); }, []);

  const toggleStyle = (target?: 'box' | 'line') => {
    const next = target || (inputStyle === 'box' ? 'line' : 'box');
    setInputStyle(next);
    const saved = saveUserConfig({ inputStyle: next });
    if (saved) show(`Input style: ${next}`, 'info', 1500);
    else show(`Input style: ${next} for this session (config not saved)`, 'warning', 4000);
  };

  const toggleTurnCollapse = (mi: number) =>
    setCollapsedTurns((prev) => { const n = new Set(prev); if (n.has(mi)) n.delete(mi); else n.add(mi); return n; });
  const toggleTurnThinking = (mi: number) =>
    setExpandedThinkingTurns((prev) => { const n = new Set(prev); if (n.has(mi)) n.delete(mi); else n.add(mi); return n; });
  const toggleToolCallExpanded = (key: string) =>
    setExpandedToolCallKeys((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  const flushStreamBuffer = () => {
    if (streamFlushTimerRef.current) { clearTimeout(streamFlushTimerRef.current); streamFlushTimerRef.current = null; }
    const buf = streamBufRef.current;
    if (!buf.thinking && !buf.content) return;
    if (buf.thinking) setStreamedThinking((p) => p + buf.thinking);
    if (buf.content) { setPhase('responding'); setStreamedContent((p) => p + buf.content); }
    streamBufRef.current = { thinking: '', content: '' };
  };
  const bufferStreamDelta = (kind: 'thinking' | 'content', d: string) => {
    streamBufRef.current[kind] += d;
    if (!streamFlushTimerRef.current) {
      streamFlushTimerRef.current = setTimeout(() => { streamFlushTimerRef.current = null; flushStreamBuffer(); }, 40);
    }
  };

  const acceptContinuation = () => {
    if (!pendingContinuation) return;
    const cont = pendingContinuation;
    setPendingContinuation(null);
    show(`Continuing: ${cont.label}`, 'info', 2000);
    void handleContinuation(cont);
  };
  const pauseContinuation = () => {
    if (!pendingContinuation) return;
    setPendingContinuation(null);
    show('Plan paused', 'info', 2000);
  };

  const formatApprovalPreview = (name: string, args: unknown): string => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (name === 'edit_file' && typeof a.path === 'string' && typeof a.target === 'string' && typeof a.replacement === 'string') {
      return formatEditDiff(a.path, a.target, a.replacement);
    }
    if (typeof a.command === 'string') return `$ ${a.command}`;
    if (typeof a.code === 'string') return a.code.slice(0, 200);
    if (typeof a.path === 'string') return `path: ${a.path}`;
    try { return JSON.stringify(args).slice(0, 200); } catch { return String(args); }
  };

  const requestInlineApproval = (name: string, args: unknown): Promise<ElicitationChoice> =>
    new Promise((resolve) => {
      setPendingApproval({ name, preview: formatApprovalPreview(name, args), resolve });
    });

  const resolveApproval = (choice: ElicitationChoice) => {
    if (!pendingApproval) return;
    const { resolve } = pendingApproval;
    setPendingApproval(null);
    resolve(choice);
  };

  useInput((inp, key) => {
    if (!isActive || isSelectingModel) return;
    if (pendingApproval) {
      if (inp === 'y' || inp === 'Y') { resolveApproval('allow_once'); return; }
      if ((inp === 's' || inp === 'S') && canRememberForSession(pendingApproval.name)) { resolveApproval('allow_session'); return; }
      if (inp === 'n' || inp === 'N' || key.escape) { resolveApproval('deny'); return; }
      return;
    }
    if (pendingContinuation) {
      if (inp === 'y' || inp === 'Y') {
        acceptContinuation();
        return;
      }
      // Bare Enter must never chain another loop — pause instead, unless a
      // typed message is waiting (TextInput submits that one separately).
      if (inp === 'n' || inp === 'N' || key.escape || (key.return && !input.trim())) {
        pauseContinuation();
        return;
      }
    }
    if (key.ctrl && (inp === 'a' || inp === '\x01')) return setViewMode((v) => v === 'stream' ? 'accordion' : v === 'accordion' ? 'transcript' : 'stream');
    if (key.ctrl && (inp === 'b' || inp === '\x02')) return toggleStyle();
    if (inp === 't' && isChatFocused) return setExpandThinking((p) => !p);
    if ((key.escape || key.tab) && isChatFocused) setFocus(0);
  });

  const handleContinuation = async (cont: PendingContinuation) => {
    if (cont.taskId) {
      const rt = getTaskRuntime();
      try { rt.start(cont.taskId); } catch {}
    }
    onSendMessage(cont.prompt);
    resetStream('thinking');
    await runAgentLoop([...messages, { role: 'user', content: cont.prompt, timestamp: Date.now() }], activeSkill);
  };

  const resetStream = (p: typeof phase = 'idle') => {
    // Discard anything still buffered — committed content already reached the
    // transcript via onSendMessage by the time resetStream runs.
    if (streamFlushTimerRef.current) { clearTimeout(streamFlushTimerRef.current); streamFlushTimerRef.current = null; }
    streamBufRef.current = { thinking: '', content: '' };
    setPhase(p); setStreamedThinking(''); setStreamedContent(''); setActiveTool(undefined);
    if (p === 'idle') { setActiveSkill(undefined); setCollapsedTurns(new Set()); setExpandedThinkingTurns(new Set()); setExpandedToolCallKeys(new Set()); }
  };

  const pickModelForRun = async (prompt: string, toolCount = 0): Promise<string> => {
    const cfg = loadConfig();
    if (providerName !== 'ollama') return selectedModel;
    const explicitModel = cfg.provider.ollama.routingMode === 'auto' ? undefined : selectedModel;
    const routerGenerate =
      client && cfg.provider.ollama.routerModel
        ? (p: string) => client.generateText({
          model: cfg.provider.ollama.routerModel,
          prompt: p,
          options: { temperature: 0, num_predict: 8 },
        })
        : undefined;
    const pick = await resolveOllamaModelForTaskAsync(cfg, prompt, {
      explicitModel,
      toolCount,
      routerGenerate,
    });
    if (
      pick.reason.startsWith('auto')
      || pick.reason === 'cloud-first'
      || pick.reason.startsWith('router')
      || pick.reason.startsWith('mid-run')
    ) {
      show(`Model route: ${pick.model} (${pick.reason})`, 'info', 2800);
    }
    return pick.model;
  };

  const runPrompt = async (text: string) => {
    if (phase !== 'idle') { show('Agent is busy; try again once it finishes', 'warning', 2500); return; }
    // Transcript view mode routes through the new contract (step 5 batch 2).
    // The existing 'stream' / 'accordion' modes keep using runAgentLoop.
    if (viewMode === 'transcript' && client) {
      await runTranscriptPrompt(text);
      return;
    }
    runModelRef.current = await pickModelForRun(text, registry?.definitions?.()?.length ?? 0);
    onSendMessage(text); resetStream('thinking');
    await runAgentLoop([...messages, { role: 'user', content: text, timestamp: Date.now() }]);
  };

  /**
   * Parallel transcript path (step 5 batches 2 + 4 + 3 + 5). Uses the step-2
   * TranscriptCallbacks contract + step-3 runOllamaChat bridge. The bridge
   * supports multi-turn tool execution (batch 4): when the model requests
   * a tool, the onToolCall callback delegates to the existing ToolRegistry,
   * the result is appended to the conversation, and the bridge loops for
   * another model turn. Batch 3 added skill + system prompt injection via
   * the transcriptSkillRef / transcriptSystemPromptRef refs. Batch 5 adds
   * auto-mode continuation: after each runOllamaChat completes, if there
   * is a pending task in the runtime, the loop dispatches a plan event
   * (in_progress), chains another runOllamaChat with the task's prompt,
   * and patches the plan event to completed / blocked based on the result.
   *
   * Still missing vs runAgentLoop: context-compaction ledger (the loop
   * will eventually OOM long sessions — fix in a future batch).
   */
  const runTranscriptPrompt = async (text: string) => {
    if (!client) { show('Ollama client not ready', 'error', 2500); return; }
    setPhase('thinking');
    transcriptAbortRef.current = new AbortController();
    // Mint the user event + dispatch the runOllamaChat bridge.
    transcriptCb.add(makeUserEvent(transcriptCb.nextId(), text));
    try {
      // Resolve the tool registry lazily — same one runAgentLoop uses.
      const reg = registry || await getActiveToolRegistry();
      if (!registry && reg) setRegistry(reg);
      const cfg = loadConfig();

      // Build the message list for this run. Includes:
      //   - The system prompt (from transcriptSystemPromptRef if set by
      //     /system, else the legacy saved systemPrompt, else undefined).
      //   - Recent user/assistant messages from the legacy ChatMessage[]
      //     state (last 8) for context continuity.
      //   - The skill body (from transcriptSkillRef if set by /skills).
      //   - The new user message.
      const historyMsgs = messages
        .filter((m) => m.role === 'system' || m.role === 'user')
        .slice(-8)
        .map((m) => ({ role: m.role, content: m.content } as Message));
      const systemPrompt = transcriptSystemPromptRef.current
        ?? messages.find((m) => m.role === 'system')?.content;
      const skillBody = transcriptSkillRef.current;
      const sysMsg: Message | null = systemPrompt || skillBody
        ? {
            role: 'system',
            content: [
              systemPrompt ? systemPrompt : '',
              skillBody ? `\n\n[AUTHORITATIVE SKILL]\n${skillBody}` : '',
            ].join('').trim() || 'You are a helpful assistant.',
          }
        : null;

      // The shared onToolCall callback — reused across the initial run and
      // any auto-mode continuation chains. Integrates the ToolCallLedger
      // (step 5 batch 5.5) so repeated identical tool calls get short-
      // circuited: the model sees a "[Loop guard] Blocked..." message
      // instead of the real result, breaking out of re-read loops that
      // happen when context compaction hides prior results.
      const ledger = transcriptLedgerRef.current ?? (transcriptLedgerRef.current = new ToolCallLedger());
      const onToolCall = reg ? async (tc: any) => {
        const name = tc?.function?.name ?? '<unknown>';
        const args = tc?.function?.arguments ?? {};

        // Step 5 batch 7: elicitation gate. If the tool is dangerous
        // (writes files, deletes, runs shell commands, etc.), pause
        // execution and ask the user for confirmation before proceeding.
        // The TranscriptView shows clickable Allow/Deny buttons; the
        // engine awaits the response here.
        if (isDangerousTool(name) && !autoMode) {
          const promptText = `Allow ${name}(${JSON.stringify(args).slice(0, 60)}${JSON.stringify(args).length > 60 ? '…' : ''})?`;
          const choice = await requestElicitation(name, args, promptText);
          if (choice === 'deny') {
            return {
              result: 'User denied the tool call.',
              durationMs: 0,
              status: 'blocked' as const,
            };
          }
          // 'allow_once' or 'allow_session' — proceed with execution.
        }

        // Step 5 batch 5.5: ask the ledger if this call should be short-circuited.
        const blocked = ledger.beforeExecute(name, args);
        if (blocked) {
          return {
            result: blocked,
            durationMs: 0,
            status: 'blocked' as const,
          };
        }
        const execStartedAt = Date.now();
        try {
          const results = await reg.executeToolCalls([tc]);
          const r = results[0];
          const result = r?.outputString || (r?.success ? 'Success' : 'Execution error');
          // Record the call so future duplicate calls get blocked.
          ledger.afterExecute(name, args, r?.outputString ?? result);
          return {
            result,
            error: r?.success ? undefined : r.error.message,
            durationMs: Date.now() - execStartedAt,
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          // Still record the failed attempt — the ledger counts attempts,
          // not just successes.
          ledger.afterExecute(name, args, `Error: ${message}`);
          return {
            result: `Tool threw: ${message}`,
            error: message,
            durationMs: Date.now() - execStartedAt,
          };
        }
      } : undefined;

      // Initial run.
      let currentMessages: Message[] = [
        ...(sysMsg ? [sysMsg] : []),
        ...historyMsgs,
        { role: 'user' as const, content: text },
      ];
      let result = await runOllamaChat(client, transcriptCb, {
        model: selectedModel,
        messages: currentMessages,
        think: true,
        signal: transcriptAbortRef.current.signal,
        contextWindow: cfg.numCtx || 32768,
        onToolCall,
        maxToolIterations: autoMaxChains(),
      });

      // Step 5 batch 5: auto-mode continuation loop. After the initial
      // runOllamaChat completes, check for pending task continuations.
      // If autoMode is on, chain another run (up to autoMaxChains),
      // dispatching plan events for each task lifecycle.
      let autoChains = 0;
      const maxAuto = autoMaxChains();
      while (autoMode) {
        // Check if the plan is fully satisfied — if so, stop.
        if (isPlanSatisfied()) {
          show('Plan complete — all tasks finished', 'success', 3000);
          break;
        }
        // resolvePendingContinuation mirrors the existing runAgentLoop
        // logic: returns the next ready task, or a turn_limit prompt.
        const cont = resolvePendingContinuation(!result.hitIterationLimit);
        if (!cont) break;
        if (autoChains >= maxAuto) {
          show(`Auto mode stopped after ${maxAuto} continuations — confirm to proceed`, 'warning', 4000);
          setPendingContinuation(cont);
          break;
        }
        autoChains += 1;
        show(`Auto [${autoChains}/${maxAuto}]: ${cont.label}`, 'info', 2500);

        // For task continuations, dispatch a plan event + patch it as
        // the chained turn progresses. For turn-limit continuations
        // (no taskId), just chain another runOllamaChat without a plan event.
        let planEventId: number | null = null;
        if (cont.taskId) {
          try { getTaskRuntime().start(cont.taskId); } catch {}
          const task = getTaskRuntime().getTask(cont.taskId);
          if (task) {
            planEventId = transcriptCb.nextId();
            transcriptCb.add(makePlanEvent(
              planEventId,
              task.id,
              task.title,
              task.objective,
              task.maxAttempts,
            ));
            transcriptCb.patch(planEventId, makePlanStatusPatch('in_progress', {
              attempts: task.attempts,
            }));
          }
        }

        // Chain another runOllamaChat with the continuation prompt.
        currentMessages = [
          ...(sysMsg ? [sysMsg] : []),
          { role: 'user' as const, content: cont.prompt },
        ];
        try {
          result = await runOllamaChat(client, transcriptCb, {
            model: selectedModel,
            messages: currentMessages,
            think: true,
            signal: transcriptAbortRef.current.signal,
            contextWindow: cfg.numCtx || 32768,
            onToolCall,
            maxToolIterations: autoMaxChains(),
          });
          // Patch the plan event based on the result.
          if (planEventId !== null) {
            if (result.hitIterationLimit) {
              transcriptCb.patch(planEventId, makePlanStatusPatch('blocked', {
                attempts: autoChains,
                failureReason: 'Hit iteration limit',
              }));
            } else if (cont.taskId) {
              try {
                getTaskRuntime().complete(cont.taskId, { note: 'Auto-completed' });
                transcriptCb.patch(planEventId, makePlanStatusPatch('completed', {
                  attempts: autoChains,
                  note: 'Auto-completed',
                }));
              } catch (err) {
                const reason = err instanceof Error ? err.message : String(err);
                try { getTaskRuntime().fail(cont.taskId, reason); } catch {}
                transcriptCb.patch(planEventId, makePlanStatusPatch('blocked', {
                  attempts: autoChains,
                  failureReason: reason,
                }));
              }
            }
          }
        } catch (err) {
          // Chained turn errored — patch the plan event as blocked.
          const reason = err instanceof Error ? err.message : String(err);
          if (planEventId !== null && cont.taskId) {
            try { getTaskRuntime().fail(cont.taskId, reason); } catch {}
            transcriptCb.patch(planEventId, makePlanStatusPatch('blocked', {
              attempts: autoChains,
              failureReason: reason,
            }));
          }
          throw err;
        }
      }

      const iterSuffix = result.iterations > 1 ? ` · ${result.iterations} turns` : '';
      const limitSuffix = result.hitIterationLimit ? ' · hit iteration limit' : '';
      const autoSuffix = autoChains > 0 ? ` · ${autoChains} auto-chains` : '';
      show(`Done in ${(result.durationMs / 1000).toFixed(1)}s${iterSuffix}${limitSuffix}${autoSuffix}`, 'info', 2200);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      show(`Transcript error: ${message}`, 'error', 3500);
    } finally {
      const lessons = extractLessonsFromEvents(transcriptEventsRef.current);
      if (lessons.length > 0) recordLessons(lessons);
      transcriptAbortRef.current = null;
      setPhase('idle');
    }
  };

  const executeSlashCommand = (cmd: string): boolean => {
    if (cmd === '/accordion') return (setViewMode((v) => v === 'stream' ? 'accordion' : 'stream'), true);
    if (cmd === '/transcript') return (setViewMode('transcript'), true);
    if (cmd.startsWith('/style')) { const a = cmd.split(/\s+/)[1]; toggleStyle(a === 'box' || a === 'line' ? a : undefined); return true; }
    return dispatchSlashCommand(cmd, {
      messages, model: selectedModel, setModel: onSelectModel, models, showToast: show, registry,
      clearMessages: () => { sessionIdRef.current = undefined; onSendMessage('/clear'); },
      setMessages: setMessages ?? (() => {}),
      addSystemCard: (t) => onSendMessage(undefined, t, undefined, { role: 'system', content: t, timestamp: Date.now() }),
      openModal: onOpenModal,
      runPrompt: (text) => { void runPrompt(text); },
      listSessions: () => {
        const list = listSessions().slice(0, 15);
        if (!list.length) return 'No saved sessions yet.';
        return `Saved sessions (${list.length}):\n${list.map((s) => `• ${s.id} [${s.provider}/${s.model}] ${s.messageCount} msgs — "${s.title}"`).join('\n')}\nUse /resume <id> (or /resume for latest).`;
      },
      resumeSession: (id) => {
        const target = id ?? listSessions()[0]?.id;
        if (!target) { show('No saved sessions to resume', 'warning', 2500); return false; }
        const loaded = loadSession(target);
        if (!loaded) { show(`Session not found: ${target}`, 'error', 3000); return false; }
        sessionIdRef.current = loaded.id;
        setMessages?.(() => loaded.messages.map((m) => ({ ...m, timestamp: m.timestamp ?? Date.now() })) as ChatMessage[]);
        show(`Resumed session ${loaded.id} (${loaded.messages.length} msgs)`, 'info', 2500);
        return true;
      },
    });
  };

  /**
   * Step 5 batch 3: transcript-specific slash command dispatcher.
   * Handles commands that need to operate on the transcript state instead
   * of the legacy ChatMessage[] state. Returns true if the command was
   * recognized and handled; false to fall through to the existing
   * executeSlashCommand (for commands that work the same in both modes
   * like /help, /tools, /mcp, /quit).
   */
  const executeTranscriptSlashCommand = (rawInput: string): boolean => {
    if (!rawInput.startsWith('/')) return false;
    const [cmd, ...rest] = rawInput.trim().split(/\s+/);
    const arg = rest.join(' ');
    switch (cmd?.toLowerCase()) {
      case '/clear':
        transcriptCb.clear();
        // Reset the loop-guard ledger so a fresh session starts with no
        // counts — without this, re-running the same prompt after /clear
        // would immediately hit the duplicate-call guard.
        transcriptLedgerRef.current = null;
        // Also reset skill + system-prompt refs so /clear truly starts fresh.
        transcriptSkillRef.current = null;
        transcriptSystemPromptRef.current = null;
        // Reset session-level tool permissions — after /clear, the user
        // needs to re-approve dangerous tools even if they previously
        // chose "allow_session".
        resetElicitationSession();
        show('Transcript cleared', 'info', 2000);
        return true;
      case '/compact': {
        // Compaction affects BOTH the UI transcript (cb.truncate) AND
        // the model's context (setMessages). The legacy /compact does
        // the same: it inserts a "[Compacted context: N turns]" system
        // message at the front of the model's messages and drops the
        // older messages. Without the setMessages call, the model
        // would still see all the old context (the transcript events
        // are UI-only — they don't feed back into the model's context).
        const total = transcriptState.events.length;
        if (total <= 3) { show('Transcript too short to compact', 'warning', 2500); return true; }
        const keepFromIndex = total - 2;
        const droppedCount = total - 2;
        // Summarize the dropped events for the system message (both UI + model).
        const dropped = transcriptState.events.slice(0, keepFromIndex);
        const droppedSummary = dropped
          .map((ev) => {
            if (ev.kind === 'user') return `user: ${ev.text.slice(0, 40)}`;
            if (ev.kind === 'assistant') return `assistant: ${ev.text.slice(0, 40)}`;
            if (ev.kind === 'thinking') return ev.text ? `thinking: ${ev.text.slice(0, 30)}` : 'thinking';
            if (ev.kind === 'tool') return `tool(${ev.name}): ${ev.status}`;
            if (ev.kind === 'plan') return `plan[${ev.taskId}]: ${ev.status}`;
            if (ev.kind === 'error') return `error(${ev.category})`;
            if (ev.kind === 'usage') return `usage(${ev.scope}: ${ev.tokens})`;
            if (ev.kind === 'system') return `system(${ev.category})`;
            return ev.kind;
          })
          .join('; ')
          .slice(0, 200);
        // 1. Truncate the transcript UI events.
        transcriptCb.truncate(keepFromIndex);
        // 2. Emit a system event so the user sees what was compacted.
        transcriptCb.add(makeSystemEvent(
          transcriptCb.nextId(),
          'compacted',
          `${droppedCount} events dropped: ${droppedSummary}`,
        ));
        // 3. Mutate the model's messages state to compact its context.
        //    This mirrors the legacy /compact: insert a system message
        //    summarizing the compaction, then keep only the last 2 messages.
        if (setMessages) {
          setMessages((prev) => {
            if (prev.length <= 3) return prev;
            const olderMsgCount = prev.length - 2;
            return [
              { role: 'system' as const, content: `[Compacted context: ${olderMsgCount} earlier turns summarized]`, timestamp: Date.now() },
              ...prev.slice(-2),
            ];
          });
        }
        show(`Compacted ${droppedCount} events`, 'info', 2500);
        return true;
      }
      case '/save': {
        const file = arg || `transcript-${new Date().toISOString().slice(0, 10)}.md`;
        const body = transcriptState.events.map((ev) => {
          const ts = new Date(ev.timestamp).toISOString().slice(11, 19);
          if (ev.kind === 'user') return `### USER [${ts}]\n\n${ev.text}`;
          if (ev.kind === 'assistant') return `### ASSISTANT [${ts}]\n\n${ev.text}`;
          if (ev.kind === 'thinking') return `### THINKING [${ts}]\n\n${ev.text || '(empty)'}`;
          if (ev.kind === 'tool') return `### TOOL [${ts}] ${ev.name} (${ev.status})\n\nargs: ${JSON.stringify(ev.arguments)}\nresult: ${ev.result ?? '(none)'}`;
          if (ev.kind === 'error') return `### ERROR [${ts}] ${ev.category}\n\n${ev.message}`;
          if (ev.kind === 'usage') return `### USAGE [${ts}] ${ev.scope}: ${ev.tokens} tokens`;
          if (ev.kind === 'system') return `### SYSTEM [${ts}] ${ev.category}\n\n${ev.message}`;
          if (ev.kind === 'plan') return `### PLAN [${ts}] ${ev.taskId} (${ev.status})\n\n${ev.title}: ${ev.objective}`;
          if (ev.kind === 'file_op') return `### FILE_OP [${ts}] ${ev.op} ${ev.path}${ev.toPath ? ` -> ${ev.toPath}` : ''}`;
          if (ev.kind === 'mcp') return `### MCP [${ts}] ${ev.server} (${ev.status})${ev.toolName ? ` · ${ev.toolName}` : ''}`;
          if (ev.kind === 'elicitation') return `### ELICITATION [${ts}] ${ev.toolName} -> ${ev.choice ?? '(pending)'}`;
          // Exhaustiveness — if a new event kind is added in types.ts,
          // this line becomes unreachable and TS flags it.
          return `### UNKNOWN [${ts}]\n\n${JSON.stringify(ev, null, 2)}`;
        }).join('\n\n---\n\n');
        try {
          writeFileSync(file, `# Transcript (${new Date().toLocaleString()})\n\n${body}\n`, 'utf8');
          show(`Saved to ${file}`, 'info', 3000);
        } catch (err) { show(`Failed to save: ${String(err)}`, 'error', 4000); }
        return true;
      }
      case '/context': {
        const events = transcriptState.events;
        const byKind = new Map<string, number>();
        for (const ev of events) byKind.set(ev.kind, (byKind.get(ev.kind) ?? 0) + 1);
        const breakdown = [...byKind.entries()].map(([k, n]) => `${k}: ${n}`).join(' · ');
        show(`Transcript: ${events.length} events (${breakdown})`, 'info', 3500);
        return true;
      }
      case '/skills': {
        if (arg) {
          const file = findSkillFile(arg);
          if (file) {
            const body = readFileSync(file, 'utf8');
            transcriptSkillRef.current = body;
            show(`Loaded skill for next transcript run: ${arg}`, 'info', 2500);
          } else {
            show(`Skill ${arg} not found in any pack`, 'error', 3000);
          }
        } else if (onOpenModal) {
          onOpenModal('skills');
        } else {
          const list = loadAvailableSkills().slice(0, 15).map((s) => `• ${s.name} [${s.pack}]`).join('\n');
          show(`Available Skills:\n${list}`, 'info', 4000);
        }
        return true;
      }
      case '/system': {
        if (arg === 'reset' || arg === 'clear') {
          transcriptSystemPromptRef.current = null;
          const saved = saveUserConfig({ systemPrompt: undefined });
          if (saved) show('System prompt reset to default', 'info', 2000);
          else show('System prompt reset for this session (config not saved)', 'warning', 4000);
        } else if (arg) {
          transcriptSystemPromptRef.current = arg;
          const saved = saveUserConfig({ systemPrompt: arg });
          if (saved) show('System prompt set for next transcript run', 'info', 2000);
          else show('System prompt set for this session (config not saved)', 'warning', 4000);
        } else {
          const sp = transcriptSystemPromptRef.current ?? '(default)';
          show(`System prompt: ${sp}`, 'info', 3500);
        }
        return true;
      }
      // Commands that work the same in both modes fall through to false:
      // /help, /tools, /mcp, /model, /tasks, /quit, /accordion, /transcript, /style
      default:
        return false;
    }
  };

  const runAgentLoop = async (initialHistory: ChatMessage[], _skillName?: string) => {
    const lastUser = [...initialHistory].reverse().find((m) => m.role === 'user');
    const promptText = lastUser?.content ?? '';
    const ac = new AbortController();
    chatAbortRef.current = ac;
    const isMirroringTranscript = viewMode === 'transcript';
    let transcriptAsstId: number | null = null;
    if (isMirroringTranscript && promptText) {
      transcriptCb.add(makeUserEvent(transcriptCb.nextId(), promptText));
    }
    try {
      let currentHistory = initialHistory;
      let autoChains = 0;
      const maxAuto = autoMaxChains();
      while (true) {
        const result = await runAgent(promptText, currentHistory as any, {
          provider: providerName,
          providerInstance: provider ?? undefined,
          model: runModelRef.current || selectedModel,
          sessionId: sessionIdRef.current,
          autoSave: true,
          signal: ac.signal,
          noThinking: false,
          onThinking: (d) => bufferStreamDelta('thinking', d),
          onToken: (d) => {
            bufferStreamDelta('content', d);
            if (isMirroringTranscript) {
              if (transcriptAsstId === null) {
                transcriptAsstId = transcriptCb.nextId();
                transcriptCb.add({ id: transcriptAsstId, kind: 'assistant', text: d, streaming: true, timestamp: Date.now() });
              } else {
                transcriptCb.append(transcriptAsstId, d);
              }
            }
          },
          onPhase: (p) => { if (p === 'done') setPhase('idle'); else setPhase(p); },
          onModelRoute: (m, reason) => show(`Model route: ${m} (${reason})`, 'info', 2500),
          onToolCall: (name, args) => {
            flushStreamBuffer();
            setActiveTool({ name, args });
            show(`Executing: ${name}...`, 'info', 2000);
          },
          onToolResult: (name, output, success) => {
            setActiveTool(undefined);
            onSendMessage(undefined, output, undefined, { role: 'tool', content: output, timestamp: Date.now() });
            if (!success) show(`${name}: ${output.slice(0, 80)}`, 'warning', 2500);
          },
          onAssistantMessage: (msg) => {
            flushStreamBuffer();
            onSendMessage(undefined, msg.content, msg.thinking, { ...msg, timestamp: msg.timestamp ?? Date.now() } as Partial<ChatMessage>);
            streamBufRef.current = { thinking: '', content: '' };
            setStreamedThinking('');
            setStreamedContent('');
          },
          onApproveTool: autoMode ? async () => 'allow_session' : (name, args) => requestInlineApproval(name, args),
        });
        if (transcriptAsstId !== null) { transcriptCb.finish(transcriptAsstId); transcriptAsstId = null; }
        sessionIdRef.current = result.sessionId ?? sessionIdRef.current;
        currentHistory = result.messages as ChatMessage[];

        if (isPlanSatisfied()) { show('Plan complete — all tasks finished', 'success', 3000); break; }
        const cont = resolvePendingContinuation(true);
        if (!cont) break;
        if (!autoMode || autoChains >= maxAuto) { setPendingContinuation(cont); break; }
        autoChains += 1;
        show(`Auto [${autoChains}/${maxAuto}]: ${cont.label}`, 'info', 2500);
        if (cont.taskId) { try { getTaskRuntime().start(cont.taskId); } catch {} }
        onSendMessage(cont.prompt);
        currentHistory = [...currentHistory, { role: 'user', content: cont.prompt, timestamp: Date.now() }];
        resetStream('thinking');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (userCancelledRef.current) { userCancelledRef.current = false; return; }
      if (/abort/i.test(msg)) {
        show('Stream interrupted (timeout or connection lost)', 'warning', 4000);
        onSendMessage(undefined, '⚠️ Stream interrupted (timeout or connection lost)');
      } else {
        show(`Error: ${msg}`, 'error', 4000);
        onSendMessage(undefined, `⚠️ Error: ${msg}`);
      }
    } finally {
      if (isMirroringTranscript) {
        const lessons = extractLessonsFromEvents(transcriptEventsRef.current);
        if (lessons.length > 0) recordLessons(lessons);
      }
      setPendingApproval(null);
      resetStream('idle');
    }
  };

  const handleSendMessage = async (message: string) => {
    const trimmed = message.trim();
    if (!trimmed || (!client && !provider) || phase !== 'idle') return;
    if (pendingContinuation) setPendingContinuation(null);
    abortRef.current?.abort(); setGhostText('');
    const saveEntry = (t: string) => {
      const s = t.trim();
      if (s.length <= 3) return;
      setHistory((prev) => {
        const next = [s, ...prev.filter((i) => i !== s)].slice(0, 500);
        saveHistoryFile(next);
        return next;
      });
    };
    let cmd = trimmed;
    if (trimmed.startsWith('/')) {
      if (trimmed === '/' || !SLASH_COMMANDS.some((c) => c.name === trimmed.split(/\s+/)[0])) {
        const sel = activeMenu[selectedCmdIndex] || activeMenu[0];
        if (sel) { if (sel.args && trimmed === '/') return setInput(sel.name + ' '); cmd = sel.name; }
      }
      saveEntry(cmd); setInput(''); setSelectedCmdIndex(0);
      // Step 5 batch 3: in transcript mode, try the transcript-specific
      // dispatcher first. If it returns false (command not recognized as
      // transcript-specific), fall through to the existing dispatcher so
      // commands like /help, /tools, /mcp, /quit work in both modes.
      if (viewMode === 'transcript' && executeTranscriptSlashCommand(cmd)) return;
      return executeSlashCommand(cmd) ? undefined : (show(`Unknown command: ${cmd}. Type /help for manual`, 'error', 3000), undefined);
    }
    // Step 5 batch 2 fix: route non-slash input through the transcript path
    // when in transcript viewMode. (Original batch 2 wiring only hooked
    // runPrompt, which is invoked by slash commands like /tasks — not by
    // normal Enter-key submit.)
    if (viewMode === 'transcript' && client) {
      saveEntry(trimmed); setInput(''); setSelectedCmdIndex(0);
      await runTranscriptPrompt(trimmed);
      return;
    }
    runModelRef.current = await pickModelForRun(trimmed, registry?.definitions?.()?.length ?? 0);
    saveEntry(trimmed); setInput(''); setScrollOffset(Infinity); onSendMessage(trimmed); resetStream('thinking');
    await runAgentLoop([...messages, { role: 'user', content: trimmed, timestamp: Date.now() }]);
  };

  const handleArrow = (d: -1 | 1): boolean => !activeMenu.length ? false : (setSelectedCmdIndex((p) => (d === 1 ? (p + 1) % activeMenu.length : p <= 0 ? activeMenu.length - 1 : p - 1)), true);
  const handleTab = (): boolean => {
    const sel = activeMenu[selectedCmdIndex] || activeMenu[0];
    if (sel) { setInput(sel.name.includes(' ') || !sel.args ? sel.name : sel.name + ' '); setSelectedCmdIndex(0); return true; }
    return input === '' ? (setFocus(1), true) : false;
  };
  // Mouse equivalent of Tab+Enter on a suggestion row: slash commands with
  // arguments fill the input for completion, everything else runs at once.
  const runMenuCommand = (c: { name: string; args?: string }) => {
    if (c.name.startsWith('/') && c.args) {
      setInput(c.name.includes(' ') ? c.name : `${c.name} `);
      setSelectedCmdIndex(0); setFocus(0);
      return;
    }
    setInput(''); setSelectedCmdIndex(0);
    void handleSendMessage(c.name);
  };

  const maxWidth = Math.max(20, columns - 8);
  const messageRows = useMemo(() => {
    const rows: React.ReactElement[] = [];
    const cache = turnCacheRef.current;
    // Prune entries for messages that left the transcript (/clear, compaction).
    if (cache.size > messages.length + 64) {
      const alive = new Set(messages);
      for (const k of cache.keys()) if (!alive.has(k)) cache.delete(k);
    }
    messages.forEach((msg, mi) => {
      const clickableToolCalls = !collapsedTurns.has(mi) && (msg.tool_calls?.length ?? 0) > 0;
      // Cache key: layout inputs + this turn's view flags + tool-call
      // expansion bits. Completed turns keep the same message object
      // identity across stream flushes, so they hit the cache and only the
      // active turn rebuilds per 40ms flush.
      const toolBits = (msg.tool_calls ?? []).map((_: any, tci: number) => (expandedToolCallKeys.has(`${mi}:${tci}`) ? 1 : 0)).join('');
      const key = `${maxWidth}|${expandThinking || expandedThinkingTurns.has(mi) ? 1 : 0}|${collapsedTurns.has(mi) ? 1 : 0}|${toolBits}`;
      const cached = cache.get(msg);
      if (cached && cached.key === key) { rows.push(...cached.rows); return; }
      const built = renderSingleTurn(msg, mi, {
        theme,
        maxWidth,
        expandThinking: expandThinking || expandedThinkingTurns.has(mi),
        collapsed: collapsedTurns.has(mi),
        onAction: (act: string, vals: Record<string, unknown>) => {
          void handleSendMessage(`[UI Action] ${act}: ${JSON.stringify(vals)}`);
        },
        onToggleCollapse: () => toggleTurnCollapse(mi),
        onToggleThinking: () => toggleTurnThinking(mi),
        onToggleToolCall: clickableToolCalls ? (tci: number) => toggleToolCallExpanded(`${mi}:${tci}`) : undefined,
        isToolCallExpanded: clickableToolCalls ? (tci: number) => expandedToolCallKeys.has(`${mi}:${tci}`) : undefined,
      });
      if (cache.size > 512) cache.clear();
      cache.set(msg, { key, rows: built });
      rows.push(...built);
    });
    if (phase !== 'idle') {
      if (messages.length > 0) rows.push(<Box key="st-gap"><Text>{' '}</Text></Box>);
      rows.push(...renderStreamingRows({ phase, model: selectedModel, thinking: streamedThinking, content: streamedContent, activeTool, activeSkill }, { theme, maxWidth, expandThinking }));
    }
    return rows;
  }, [messages, phase, streamedThinking, streamedContent, selectedModel, theme, maxWidth, expandThinking, activeTool, activeSkill, collapsedTurns, expandedThinkingTurns, expandedToolCallKeys]);

  const totalRows = scrollInfo.total || messageRows.length;
  const maxScrollOffset = Math.max(0, totalRows - chatHeight);
  const rowsBelow = Math.max(0, totalRows - chatHeight - Math.min(scrollInfo.offset, maxScrollOffset));
  const menuStart = Math.min(Math.max(0, selectedCmdIndex - 1), Math.max(0, activeMenu.length - 4));
  const visibleCommands = activeMenu.slice(menuStart, menuStart + 4);

  const reversedHistory = useMemo(() => [...history].reverse(), [history]);
  const textInputNode = (
    <TextInput
      value={input} onChange={(v) => { setInput(v); if (dismissedInput && dismissedInput !== v) setDismissedInput(''); }}
      onSubmit={handleSendMessage} onUpArrow={() => handleArrow(-1)} onDownArrow={() => handleArrow(1)}
      onPageUp={() => (setScrollOffset((p) => Math.max(0, p - 6)), true)} onPageDown={() => (setScrollOffset((p) => Math.min(maxScrollOffset, p + 6)), true)}
      onTab={handleTab} onEscape={() => activeMenu.length > 0 ? (setDismissedInput(input), true) : input.startsWith('/') ? (setInput(''), setSelectedCmdIndex(0), true) : false}
      history={reversedHistory} focus={isActive && !isSelectingModel && isInputFocused} theme={theme}
      placeholder={isChatFocused ? 'Chat scroll focused — Press Tab or Esc to type...' : phase === 'thinking' ? '⚡ Thinking... [Esc stop]' : phase === 'executing-tools' ? '🔧 Running tools...' : phase === 'responding' ? 'Streaming... [Esc stop]' : 'Type prompt or /command...'}
      disabled={phase !== 'idle'} showCounter={true} suggestions={activeMenu[selectedCmdIndex] ? [activeMenu[selectedCmdIndex]!.name, ...promptPool] : promptPool} ghostText={ghostText}
      onCancel={() => {
        if (phase !== 'idle') {
          userCancelledRef.current = true;
          chatAbortRef.current?.abort();
          transcriptAbortRef.current?.abort();
          resetStream('idle');
          show('Cancelled', 'warning', 2000);
        }
      }}
    />
  );

  const cockpitProjection = useMemo(
    () => computeActivityProjection(transcriptState.events, transcriptRecords),
    [transcriptState.events, transcriptRecords],
  );

  const handleCockpitPauseToggle = () => setRunControl((prev) => toggleRunPause(prev));

  const handleCockpitCancel = () => {
    userCancelledRef.current = true;
    chatAbortRef.current?.abort();
    transcriptAbortRef.current?.abort();
    transcriptCb.finalize('cancelled', 'Cancelled by user');
    const lessons = extractLessonsFromEvents(transcriptState.events);
    if (lessons.length > 0) recordLessons(lessons);
    setRunControl((prev) => transitionRunStatus(prev, 'cancelled'));
    resetStream('idle');
    show('Run cancelled — journal preserved', 'warning', 2200);
  };

  const handleCockpitNewRun = () => {
    clearTranscript();
    transcriptLedgerRef.current = null;
    transcriptSkillRef.current = null;
    transcriptSystemPromptRef.current = null;
    resetElicitationSession();
    setRunControl((prev) => createRunControlState(prev.runNumber + 1, `run_${prev.runNumber + 1}`));
    show('New run initialized', 'info', 2000);
  };

  const handleTogglePolicy = (key: keyof ApprovalPolicies) => {
    setRunControl((prev) => {
      const next = togglePolicy(prev, key);
      show(`Policy ${key}: ${next.policies[key] ? 'ON' : 'OFF'}`, 'info', 1800);
      return next;
    });
  };

  const handleExportMd = () => {
    const file = `transcript-${runControl.runId}.md`;
    try {
      const md = exportTranscriptMarkdown(transcriptState.events, {
        title: `TERMINA · ${runControl.runId}`,
        runId: runControl.runId,
        chainHash: transcriptChainHash,
      });
      writeFileSync(file, md, 'utf8');
      show(`Exported ${file}`, 'info', 2500);
    } catch (err) {
      show(`Export failed: ${String(err)}`, 'error', 3500);
    }
  };

  const handleExportJson = () => {
    const file = `journal-${runControl.runId}.json`;
    try {
      writeFileSync(file, exportJournalJson(transcriptJournal), 'utf8');
      const saved = saveJournalSession(messages as any, transcriptRecords, {
        id: sessionIdRef.current,
        provider: providerName,
        model: selectedModel,
        runId: runControl.runId,
        journalHash: transcriptChainHash,
      });
      sessionIdRef.current = saved.id;
      setSavedJournalMeta({ savedAt: saved.updatedAt, events: transcriptRecords.length, sessionId: saved.id });
      show(`Exported ${file}`, 'info', 2500);
    } catch (err) {
      show(`Export failed: ${String(err)}`, 'error', 3500);
    }
  };

  const handleReplaySaved = () => {
    const id = savedJournalMeta?.sessionId ?? listSessions().find((s) => (s.journalCount ?? 0) > 0)?.id;
    if (!id) { show('No saved journal session yet', 'warning', 2200); return; }
    const loaded = loadJournalSession(id);
    if (!loaded) { show(`Could not load journal: ${id}`, 'error', 2800); return; }
    replayTranscript(loaded.records);
    setViewMode('transcript');
    show(`Replayed ${loaded.records.length} journal events`, 'info', 2500);
  };

  const cockpitHandlersRef = React.useRef({
    onPauseToggle: handleCockpitPauseToggle,
    onCancel: handleCockpitCancel,
    onNewRun: handleCockpitNewRun,
    onTogglePolicy: handleTogglePolicy,
    onReplay: handleReplaySaved,
    onExportMd: handleExportMd,
    onExportJson: handleExportJson,
  });
  cockpitHandlersRef.current = {
    onPauseToggle: handleCockpitPauseToggle,
    onCancel: handleCockpitCancel,
    onNewRun: handleCockpitNewRun,
    onTogglePolicy: handleTogglePolicy,
    onReplay: handleReplaySaved,
    onExportMd: handleExportMd,
    onExportJson: handleExportJson,
  };

  useEffect(() => {
    onCockpitSnapshot?.({
      events: transcriptState.events,
      records: transcriptRecords,
      projection: cockpitProjection,
      chainHash: transcriptChainHash,
      control: runControl,
      savedMeta: savedJournalMeta ? { savedAt: savedJournalMeta.savedAt, events: savedJournalMeta.events } : null,
      onPauseToggle: () => cockpitHandlersRef.current.onPauseToggle(),
      onCancel: () => cockpitHandlersRef.current.onCancel(),
      onNewRun: () => cockpitHandlersRef.current.onNewRun(),
      onTogglePolicy: (key) => cockpitHandlersRef.current.onTogglePolicy(key),
      onReplay: () => cockpitHandlersRef.current.onReplay(),
      onExportMd: () => cockpitHandlersRef.current.onExportMd(),
      onExportJson: () => cockpitHandlersRef.current.onExportJson(),
    });
  }, [onCockpitSnapshot, transcriptState.events, transcriptRecords, cockpitProjection, transcriptChainHash, runControl, savedJournalMeta]);

  return (
    <Box flexDirection="column" width={columns}>
      <Box paddingX={1} width={columns} flexDirection="row" justifyContent="space-between" alignItems="center">
        <Text color={appTokens.colors.textMuted}>{`view: ${viewMode} · ${selectedModel}`}</Text>
        <ContextMeter usedTokens={estimatedContextTokens} windowTokens={contextWindow} estimated={true} barWidth={10} tokens={appTokens} />
      </Box>
      <Box paddingX={1} width={columns} onClick={() => setFocus(1)}>
        {messages.length === 0 ? (
          <Box height={chatHeight} width="100%" flexDirection="column" alignItems="center" justifyContent="center">
            <Box borderStyle="round" borderColor="cyan" paddingX={2} flexDirection="column" alignItems="center" width={Math.min(74, columns - 4)}>
              <Box flexDirection="row" gap={1}><Text bold color="cyan">⚡ AGENTIC HARNESS</Text><Text color="gray">│ <Text color="white" bold>Autonomous Agent Cockpit</Text></Text></Box>
              <Text color="gray">
                {providerName !== 'ollama' ? <>Provider: <Text color="cyan" bold>{providerName}</Text> • </> : null}
                Model: <Text color="cyan" bold>{selectedModel}</Text> • <Text color="green">● MCP Active</Text>
              </Text>
              <Text color="gray"><Text color="yellow">❯ </Text>Type prompt to reason & tools • <Text color="cyan">/model</Text> switch • <Text color="cyan">/skills</Text> load</Text>
              {autoMode && <Text color="green">Auto mode — continues through plan steps without Y/N prompts</Text>}
              <Text color="gray" dimColor>[Tab Autocomplete • Ctrl+O Model • Ctrl+T View • Ctrl+A: Stream/Accordion/Transcript]</Text>
            </Box>
          </Box>
        ) : viewMode === 'accordion' ? (
          <ChatAccordion
            messages={messages}
            height={chatHeight}
            width={columns - 4}
            focus={isActive && isChatFocused}
            theme={theme}
            onAction={(act, vals) => {
              void handleSendMessage(`[UI Action] ${act}: ${JSON.stringify(vals)}`);
            }}
          />
        ) : viewMode === 'transcript' ? (
          <TranscriptView
            events={transcriptState.events}
            records={transcriptRecords}
            chainHash={transcriptChainHash}
            height={chatHeight}
            isActive={isActive && isChatFocused}
            width={columns}
            phase={phase === 'thinking' ? 'reason' : phase === 'executing-tools' ? 'act' : phase === 'responding' ? 'respond' : 'idle'}
            paused={runControl.paused}
            turn={runControl.turn}
            sessionAllow={runControl.sessionAllow}
            policies={runControl.policies}
            savedMeta={savedJournalMeta ? { savedAt: savedJournalMeta.savedAt, events: savedJournalMeta.events } : null}
            onPauseToggle={handleCockpitPauseToggle}
            onCancel={handleCockpitCancel}
            onNewRun={handleCockpitNewRun}
            onTogglePolicy={handleTogglePolicy}
            onReplay={handleReplaySaved}
            onExportMd={handleExportMd}
            onExportJson={handleExportJson}
            onElicitationRespond={(eventId, choice) => {
              rawRespondToElicitation(eventId, choice);
              if (choice === 'allow_session') setRunControl((prev) => ({ ...prev, sessionAllow: true }));
              if (choice === 'deny') {
                show('Tool call denied', 'warning', 2000);
              } else {
                show(`Tool call ${choice === 'allow_session' ? 'allowed for session' : 'allowed once'}`, 'info', 2000);
              }
            }}
          />
        ) : (
          <Box width="100%" onClick={() => { if (!isChatFocused) setFocus(1); }}>
            <ScrollArea
              height={chatHeight} width="100%" scrollOffset={scrollOffset}
              onScrollOffsetChange={setScrollOffset}
              onScroll={(o, t) => setScrollInfo({ offset: o, total: t })}
              focus={isActive && isChatFocused} autoScroll={true} theme={theme}
            >
              {messageRows}
            </ScrollArea>
          </Box>
        )}
      </Box>

      {toasts.length > 0 && <Box flexDirection="column" paddingX={1} width={columns}><Text>{' '}</Text><ToastStack toasts={toasts.slice(-1)} onDismiss={dismiss} theme={theme} /></Box>}

      {activeMenu.length > 0 && (
        <Box borderStyle="round" borderColor="cyan" paddingX={1} flexDirection="column" width={columns} height={7}>
          <Box flexDirection="row" justifyContent="space-between">
            <Text bold color="cyan">⚡ Suggestions & Commands</Text>
            <Text color="gray" dimColor>↑/↓ Nav • Tab Select • Enter Run • Click runs ({selectedCmdIndex + 1}/{activeMenu.length})</Text>
          </Box>
          {visibleCommands.map((c) => (
            <Box key={c.name} flexDirection="row" gap={1} onClick={() => runMenuCommand(c)}>
              <Text bold color={c === activeMenu[selectedCmdIndex] ? 'cyan' : 'yellow'} inverse={c === activeMenu[selectedCmdIndex]}>{c === activeMenu[selectedCmdIndex] ? '❯ ' : '  '}{c.name}</Text>
              {c.args && <Text color={c === activeMenu[selectedCmdIndex] ? 'white' : 'gray'}>{c.args}</Text>}
              <Text color="gray" dimColor={c !== activeMenu[selectedCmdIndex]}>— {c.desc}</Text>
            </Box>
          ))}
        </Box>
      )}

      {pendingApproval && (
        <ApprovalCard
          toolName={pendingApproval.name}
          server={providerName}
          riskLevel={isDangerousTool(pendingApproval.name) ? 'high' : 'medium'}
          preview={pendingApproval.preview}
          onResolve={resolveApproval}
          width={columns}
          tokens={appTokens}
        />
      )}

      {pendingContinuation && (
        <Box borderStyle="round" borderColor="yellow" paddingX={1} flexDirection="column" width={columns}>
          <Box flexDirection="row" gap={1}>
            <Text bold color="yellow">⚡ Plan Continuation</Text>
            <Text color="gray">│</Text>
            <Text bold color="white">{pendingContinuation.label}</Text>
          </Box>
          {pendingContinuation.detail && <Text color="gray" dimColor>{pendingContinuation.detail}</Text>}
          <Box flexDirection="row" gap={2} marginTop={1} alignItems="center">
            <Box onClick={acceptContinuation} borderStyle="round" borderColor="green" paddingX={1}>
              <Text color="green" bold>▶ Continue with task</Text>
            </Box>
            <Box onClick={pauseContinuation} borderStyle="round" borderColor="red" paddingX={1}>
              <Text color="red" bold>⏸ Pause</Text>
            </Box>
            <Text color="gray" dimColor>or press Y / N</Text>
          </Box>
        </Box>
      )}

      {inputStyle === 'box' ? (
        <Box onClick={() => { if (!isInputFocused) setFocus(0); }} borderStyle="round" borderColor={isInputFocused ? (theme?.colors?.focus ?? 'cyan') : (theme?.colors?.border ?? 'gray')} paddingX={1} width={columns}>{textInputNode}</Box>
      ) : (
        <Box flexDirection="column" width={columns} onClick={() => { if (!isInputFocused) setFocus(0); }}>
          <Divider width={columns} theme={theme} color={isInputFocused ? (theme?.colors?.focus ?? 'cyan') : undefined} />
          <Box paddingX={1} width={columns}>{textInputNode}</Box>
          <Divider width={columns} theme={theme} color={isInputFocused ? (theme?.colors?.focus ?? 'cyan') : undefined} />
        </Box>
      )}

      <Box paddingX={1} width={columns} flexDirection="row" justifyContent="space-between">
        <Box onClick={() => setFocus(isChatFocused ? 0 : 1)}>
          <Text color="gray" dimColor>{isChatFocused ? '↑/↓ Scroll • Wheel works anywhere • Esc/Tab Type' : `PgUp/PgDn Scroll • Tab/→ Complete • Ctrl+→ Word • ↑/↓ History • Ctrl+B Style [${inputStyle}]`}</Text>
        </Box>
        <Box flexDirection="row" gap={1}>
          {viewMode === 'stream' && scrollInfo.offset > 0 && (
            <Box onClick={() => setScrollOffset(0)}><Text color="yellow">▲ Top</Text></Box>
          )}
          {viewMode === 'stream' && rowsBelow > 0 && (
            <Box onClick={() => setScrollOffset(maxScrollOffset)}><Text color="green" bold>▼ {rowsBelow} below — Jump to latest</Text></Box>
          )}
          {viewMode === 'stream' && rowsBelow === 0 && scrollInfo.offset > 0 && maxScrollOffset > 0 && (
            <Box onClick={() => setScrollOffset(maxScrollOffset)}><Text color="yellow">▼ Bottom</Text></Box>
          )}
          {viewMode === 'accordion' && <Box onClick={() => setViewMode('transcript')}><Text color="cyan">[Accordion]</Text></Box>}
          {viewMode === 'transcript' && <Box onClick={() => setViewMode('stream')}><Text color="green">[Transcript · {transcriptState.events.length} events{phase !== 'idle' ? ' · streaming' : ''}]</Text></Box>}
        </Box>
      </Box>
    </Box>
  );
};

export default Chat;