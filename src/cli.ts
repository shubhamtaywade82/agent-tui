/**
 * Headless CLI — full non-interactive agent interface for scripting, piping,
 * batch processing, and automation. Supports:
 *
 *   agent-tui run "prompt"            one-shot prompt, streamed to stdout
 *   echo "prompt" | agent-tui run     read prompt from stdin
 *   agent-tui run "prompt" --json     emit structured JSON result
 *   agent-tui run "prompt" --no-tools text-only, no tool calling
 *   agent-tui repl                     interactive REPL
 *   agent-tui batch prompts.txt        run each line as a separate prompt
 *   agent-tui sessions list             list saved sessions
 *   agent-tui sessions show <id>       print a session transcript
 *   agent-tui tools list               list all available tools
 *   agent-tui models                    list available models
 *
 * Flags: --provider/-p, --model/-m, --max-iter, --no-stream, --no-tools,
 *        --no-thinking, --session/-s, --save, --json, --quiet/-q,
 *        --auto, --yolo (sets AGENT_AUTO for unattended TUI; headless uses higher iteration budget)
 */
import { runAgent, shutdownAgent, type AgentRunOptions } from './agent.js';
import { getProviderAsync, rawOpenCode } from './providers.js';
import { getToolRegistry } from './toolbox/index.js';
import { listSessions, loadSession, exportSessionMarkdown, saveSession } from './session.js';
import { loadConfig } from './config.js';
import { initLogger, log } from './logger.js';

const HELP = `
Agentic TUI — Headless CLI
==========================

USAGE:
  agent-tui <command> [options]

COMMANDS:
  run <prompt>          Run a one-shot prompt (streamed to stdout).
  repl                   Start an interactive REPL session.
  batch <file>           Run each line of a file as a separate prompt.
  sessions list          List all saved conversation sessions.
  sessions show <id>     Print a session transcript to stdout.
  sessions export <id>   Export a session to Markdown.
  tools list             List all available tools.
  tools describe <name>   Show a tool's parameter schema.
  models                 List available models from the active provider.
  doctor                 Diagnose provider/tool/MCP health.
  bootstrap              Clone all skill packs (ruby, react, node) into .agent/skills/.
  serve [port]           Start the HTTP API server (default 8787).

SUPERVISOR (orchestration layer — see docs/supervisor/):
  supervisor serve                Start the supervisor HTTP API (:7480).
  supervisor health               Liveness + retrieval mode + cost caps.
  supervisor runs list            Recent supervisor runs.
  supervisor runs show <id>       One run: state, steps, and errors.
  supervisor runs events <id>     A run's event-sourcing trail.
  supervisor goals list           Goal chains with task statuses.
  supervisor goals show <id>     One goal's task chain.

OPTIONS (apply to run/repl/batch):
  -p, --provider <name>   Provider: ollama | openai | anthropic | opencode
  -m, --model <name>      Override the model
  -p, --max-iter <n>      Max reasoning iterations (default 12)
      --no-stream         Disable streaming (wait for full response)
      --no-tools          Disable tool calling (text only)
      --no-thinking       Disable thinking/reasoning traces
  -s, --session <id>      Continue an existing session
      --save              Auto-save the session
      --json              Emit structured JSON result (for run/batch)
  -q, --quiet             Suppress logging to stderr
      --auto, --yolo      Unattended mode (TUI: auto-continue plan steps; env AGENT_AUTO=1)

EXAMPLES:
  agent-tui run "Explain the architecture of this project"
  cat error.log | agent-tui run "diagnose this error" --json
  agent-tui run "draw a cat" -p openai --json
  agent-tui batch questions.txt --json > answers.json
  agent-tui repl -p ollama -m qwen3:8b
  agent-tui sessions list
  agent-tui tools list
`;

interface ParsedArgs {
  command: string;
  positional: string[];
  flags: {
    provider?: string;
    model?: string;
    maxIter?: number;
    noStream?: boolean;
    noTools?: boolean;
    noThinking?: boolean;
    session?: string;
    save?: boolean;
    json?: boolean;
    quiet?: boolean;
    auto?: boolean;
    yes?: boolean;
    denyDangerous?: boolean;
  };
}

function parseArgs(argv: string[]): ParsedArgs {
  const flags: ParsedArgs['flags'] = {};
  const positional: string[] = [];
  const command = argv[0] ?? 'help';
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--auto' || a === '--yolo') {
      flags.auto = true;
      continue;
    }
    if (a === '-y' || a === '--yes') {
      flags.yes = true;
      continue;
    }
    if (a === '--deny-dangerous') {
      flags.denyDangerous = true;
      continue;
    }
    switch (a) {
      case '-p': case '--provider': flags.provider = argv[++i]; break;
      case '-m': case '--model': flags.model = argv[++i]; break;
      case '--max-iter': flags.maxIter = Number(argv[++i]); break;
      case '--no-stream': flags.noStream = true; break;
      case '--no-tools': flags.noTools = true; break;
      case '--no-thinking': flags.noThinking = true; break;
      case '-s': case '--session': flags.session = argv[++i]; break;
      case '--save': flags.save = true; break;
      case '--json': flags.json = true; break;
      case '-q': case '--quiet': flags.quiet = true; break;
      default: positional.push(a);
    }
  }
  return { command, positional, flags };
}

function optsFromFlags(f: ParsedArgs['flags']): AgentRunOptions {
  if (f.auto) process.env.AGENT_AUTO = '1';
  const cfg = loadConfig();
  const maxIterations = f.maxIter ?? (f.auto ? Math.max(cfg.maxIterations, 24) : undefined);
  return {
    provider: f.provider,
    model: f.model,
    maxIterations,
    noStream: f.noStream,
    noTools: f.noTools,
    noThinking: f.noThinking,
    sessionId: f.session,
  };
}

/** Read all of stdin as a string. */
function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let data = '';
    if (process.stdin.isTTY) return resolve('');
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => resolve(data.trim()));
  });
}

async function cmdRun(positional: string[], flags: ParsedArgs['flags']): Promise<number> {
  let prompt = positional.join(' ').trim();
  if (!prompt && !process.stdin.isTTY) prompt = await readStdin();
  if (!prompt) { console.error('Error: no prompt provided. Usage: agent-tui run "your prompt"'); return 1; }

  const opts = optsFromFlags(flags);
  const autoApprove = flags.yes || process.env.AGENT_AUTO_APPROVE === '1' || process.env.AGENT_AUTO_APPROVE === 'true';
  const denyDangerous = flags.denyDangerous || process.env.AGENT_DENY_DANGEROUS === '1';
  if (autoApprove || denyDangerous) {
    opts.onApproveTool = async () => (autoApprove ? 'allow_once' : 'deny');
  }
  const result = await runAgent(prompt, [], opts);

  if (flags.json) {
    process.stdout.write(JSON.stringify({
      content: result.content,
      thinking: result.thinking,
      toolCalls: result.toolCalls.map((tc) => tc.function.name),
      iterations: result.iterations,
      metrics: result.metrics,
      sessionId: result.sessionId,
    }, null, 2) + '\n');
  } else {
    if (result.thinking && !flags.quiet) {
      process.stderr.write('\x1b[90m--- thinking ---\x1b[0m\n');
      process.stderr.write('\x1b[90m' + result.thinking + '\x1b[0m\n');
    }
    process.stdout.write(result.content + '\n');
  }
  return 0;
}

async function cmdBatch(positional: string[], flags: ParsedArgs['flags']): Promise<number> {
  const file = positional[0];
  if (!file) { console.error('Usage: agent-tui batch <file>'); return 1; }
  const { readFileSync } = await import('node:fs');
  const lines = readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
  const results: any[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!flags.quiet) process.stderr.write(`[${i + 1}/${lines.length}] ${lines[i]!.slice(0, 60)}...\n`);
    const batchOpts = optsFromFlags(flags);
  const batchAutoApprove = flags.yes || process.env.AGENT_AUTO_APPROVE === '1' || process.env.AGENT_AUTO_APPROVE === 'true';
  const batchDenyDangerous = flags.denyDangerous || process.env.AGENT_DENY_DANGEROUS === '1';
  if (batchAutoApprove || batchDenyDangerous) batchOpts.onApproveTool = async () => (batchAutoApprove ? 'allow_once' : 'deny');
  const r = await runAgent(lines[i]!, [], batchOpts);
    if (flags.json) {
      results.push({ prompt: lines[i], content: r.content, toolCalls: r.toolCalls.map((tc) => tc.function.name) });
    } else {
      process.stdout.write(`=== Prompt: ${lines[i]} ===\n${r.content}\n\n`);
    }
  }
  if (flags.json) process.stdout.write(JSON.stringify(results, null, 2) + '\n');
  return 0;
}

async function cmdRepl(flags: ParsedArgs['flags']): Promise<number> {
  const { createInterface } = await import('node:readline');
  // REPL is interactive: keep info-level agent/run logs quiet unless the user
  // explicitly asks for them via AGENT_LOG_LEVEL.
  if (!process.env.AGENT_LOG_LEVEL) initLogger(flags.quiet ? 'silent' : 'warn');
  else if (flags.quiet) initLogger('silent');
  const cfg = loadConfig();
  const provider = await getProviderAsync();
  process.stderr.write(`\x1b[36mAgentic TUI REPL\x1b[0m — provider=${provider.name} model=${flags.model ?? cfg.provider[cfg.provider.active].defaultModel}\n`);
  process.stderr.write(`Type /help for commands, /exit to quit.\n\n`);

  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: '\x1b[32m❯ \x1b[0m' });
  let history: any[] = [];
  let sessionId = flags.session;

  return new Promise((resolve) => {
    rl.prompt();
    rl.on('line', async (line) => {
      const input = line.trim();
      if (!input) { rl.prompt(); return; }
      if (input === '/exit' || input === '/quit') { rl.close(); resolve(0); return; }
      if (input === '/help') {
        process.stdout.write('Commands: /clear /sessions /tools /models /save /exit\n');
        rl.prompt(); return;
      }
      if (input === '/clear') { history = []; process.stderr.write('(history cleared)\n'); rl.prompt(); return; }
      if (input === '/sessions') { listSessions().forEach((s) => process.stdout.write(`  ${s.id}  ${s.title}  (${s.messageCount} msgs)\n`)); rl.prompt(); return; }
      if (input.startsWith('/session ')) { sessionId = input.slice(9).trim(); const s = loadSession(sessionId); if (s) { history = s.messages; process.stderr.write(`Loaded session ${sessionId}\n`); } rl.prompt(); return; }
      try {
        const onApproveTool = (name: string, args: unknown) => new Promise<any>((resolve) => {
          let done = false;
          const tmp = createInterface({ input: process.stdin, output: process.stdout });
          const finish = (v: any) => { if (done) return; done = true; clearTimeout(t); tmp.close(); rl.resume(); resolve(v); };
          rl.pause();
          tmp.question(`\x1b[33mApprove tool "${name}"? [y]es/[s]ession/[n]o (default n): \x1b[0m`, (answer) => {
            const a = (answer || '').trim().toLowerCase();
            finish(a === 'y' || a === 'yes' ? 'allow_once' : a === 's' || a === 'session' ? 'allow_session' : 'deny');
          });
          const t = setTimeout(() => finish('deny'), 30000);
        });
        const result = await runAgent(input, history, { ...optsFromFlags(flags), sessionId, onToken: (d) => process.stdout.write(d), onApproveTool });
        history = result.messages;
        sessionId = result.sessionId;
        process.stdout.write('\n');
        if (flags.save && sessionId) saveSession(history, { id: sessionId });
      } catch (e: any) { process.stderr.write(`\x1b[31mError: ${e.message}\x1b[0m\n`); }
      rl.prompt();
    });
    rl.on('close', () => resolve(0));
  });
}

async function cmdSessions(positional: string[]): Promise<number> {
  const sub = positional[0] ?? 'list';
  if (sub === 'list') {
    const sessions = listSessions();
    if (!sessions.length) { console.log('No saved sessions.'); return 0; }
    console.log('Saved sessions:\n');
    for (const s of sessions) {
      console.log(`  ${s.id}  ${new Date(s.updatedAt).toLocaleString()}  [${s.provider}/${s.model}]  ${s.messageCount} msgs  "${s.title}"`);
    }
    return 0;
  }
  if (sub === 'show' || sub === 'export') {
    const id = positional[1];
    if (!id) { console.error('Usage: agent-tui sessions show <id>'); return 1; }
    if (sub === 'export') { const p = exportSessionMarkdown(id); console.log(`Exported to ${p}`); return 0; }
    const s = loadSession(id);
    if (!s) { console.error(`Session ${id} not found`); return 1; }
    for (const m of s.messages) {
      console.log(`\n--- ${m.role.toUpperCase()} ---`);
      if (m.thinking) console.log(`[thinking] ${m.thinking.slice(0, 200)}...`);
      if (m.tool_calls?.length) console.log(`[tool_calls: ${m.tool_calls.map((tc) => tc.function.name).join(', ')}]`);
      console.log(m.content);
    }
    return 0;
  }
  console.error(`Unknown sessions subcommand: ${sub}`);
  return 1;
}

async function cmdTools(positional: string[]): Promise<number> {
  const reg = await getToolRegistry();
  const defs = reg.definitions() as any[];
  if (positional[0] === 'describe') {
    const name = positional[1];
    const d = defs.find((d) => (d.function?.name ?? d.name) === name);
    if (!d) { console.error(`Tool ${name} not found`); return 1; }
    console.log(JSON.stringify(d, null, 2));
    return 0;
  }
  console.log(`Available tools (${defs.length}):\n`);
  for (const d of defs) {
    const fn = d.function ?? d;
    console.log(`  ${String(fn.name).padEnd(24)} ${String(fn.description ?? '').slice(0, 70)}`);
  }
  return 0;
}

async function cmdModels(): Promise<number> {
  const provider = await getProviderAsync();
  const models = await provider.listModels();
  console.log(`Models (${provider.name}):\n`);
  for (const m of models) console.log(`  ${m}`);
  return 0;
}

async function cmdDoctor(jsonMode = false): Promise<number> {
  const cfg = loadConfig();
  const { validateConfig } = await import('./config.js');
  const issues = validateConfig(cfg);
  const report: Record<string, unknown> = {
    runtime: cfg.runtime.mode,
    sandbox: cfg.runtime.sandbox,
    provider: cfg.provider.active,
    defaultModel: cfg.provider[cfg.provider.active].defaultModel,
    toolsMode: Array.isArray(cfg.tools) ? cfg.tools : cfg.tools,
    contextBudget: cfg.contextBudget,
    maxIterations: cfg.maxIterations,
    thinking: cfg.thinking,
    configIssues: issues,
  };
  try {
    const provider = await getProviderAsync(cfg);
    const models = await provider.listModels();
    report.providerStatus = 'ok';
    report.modelCount = models.length;
    report.sampleModels = models.slice(0, 5);
    const oc = rawOpenCode();
    if (oc) {
      const free = await oc.listFreeModels();
      report.openCodeKeys = oc.poolStatus();
      report.openCodeRouting = cfg.provider.opencode.routingMode;
      report.openCodeFreeModelCount = free.length;
    }
  } catch (e: any) {
    report.providerStatus = 'error';
    report.providerError = e.message;
  }
  try {
    const reg = await getToolRegistry(cfg);
    report.toolCount = reg.definitions().length;
  } catch (e: any) {
    report.toolError = e.message;
  }
  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
    return issues.length ? 1 : 0;
  }
  console.log('=== Agent TUI Doctor ===\n');
  console.log(`Runtime:          ${report.runtime} (sandbox: ${report.sandbox})`);
  console.log(`Active provider:  ${report.provider}`);
  console.log(`Default model:    ${report.defaultModel}`);
  console.log(`Toolset:          ${Array.isArray(report.toolsMode) ? report.toolsMode.join(',') : report.toolsMode}`);
  console.log(`Context budget:   ${report.contextBudget} tokens`);
  console.log(`Max iterations:   ${report.maxIterations}`);
  if (issues.length) console.log(`⚠ Config issues:  ${issues.join('; ')}`);
  console.log('');
  if (report.providerStatus === 'ok') {
    console.log(`✓ Provider "${report.provider}" initialized`);
    console.log(`✓ ${report.modelCount} models available: ${(report.sampleModels as string[]).join(', ')}${Number(report.modelCount) > 5 ? '...' : ''}`);
    if (Array.isArray(report.openCodeKeys)) {
      console.log(`✓ OpenCode keys: ${(report.openCodeKeys as Array<{ id: string; disabled: boolean; coolingDown: boolean }>).map((s) => `${s.id}(${s.disabled ? 'disabled' : s.coolingDown ? 'cooldown' : 'ready'})`).join(', ')}`);
      console.log(`✓ OpenCode routing: ${report.openCodeRouting} | free models: ${report.openCodeFreeModelCount}`);
    }
  } else {
    console.log(`✗ Provider failed: ${report.providerError}`);
  }
  if (report.toolCount !== undefined) console.log(`✓ Tool registry: ${report.toolCount} tools`);
  else console.log(`✗ Tool registry failed: ${report.toolError}`);
  return issues.length ? 1 : 0;
}

/** Clone all engineering skill packs (ruby, react, node) into .agent/skills/. */
async function cmdBootstrap(): Promise<number> {
  const { existsSync, mkdirSync, readdirSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const root = resolve(process.cwd(), '.agent/skills');
  mkdirSync(root, { recursive: true });

  const packs = [
    { id: 'ruby-agent-skills', repo: 'https://github.com/shubhamtaywade82/ruby-agent-skills.git' },
    { id: 'react-agent-skills', repo: 'https://github.com/shubhamtaywade82/react-agent-skills.git' },
    { id: 'node-agent-skills', repo: 'https://github.com/shubhamtaywade82/node-agent-skills.git' },
     { id: 'agentic-rails-pack', repo: 'https://github.com/shubhamtaywade82/agentic-rails-pack.git' },
  ];

  let totalSkills = 0;
  let failed = 0;
  for (const pack of packs) {
    const target = resolve(root, pack.id);
    try {
      if (existsSync(target)) {
        console.log(`✓ ${pack.id} already present — pulling latest`);
        try { execFileSync('git', ['-C', target, 'pull', '--ff-only'], { stdio: 'inherit' }); } catch { /* offline is fine */ }
      } else {
        console.log(`Cloning ${pack.id} ...`);
        execFileSync('git', ['clone', '--depth', '1', pack.repo, target], { stdio: 'inherit' });
      }
      const count = readdirSync(resolve(target, 'skills')).filter((d) => !d.startsWith('.')).length;
      totalSkills += count;
      console.log(`  → ${count} skills in ${pack.id}`);
    } catch (e: any) {
      console.error(`✗ ${pack.id} failed: ${e.message}`);
      failed++;
    }
  }

  if (failed === packs.length) {
    console.error('\n✗ All skill packs failed to clone.');
    return 1;
  }
  console.log(`\n✓ Bootstrap complete — ${totalSkills} skills across ${packs.length - failed} packs.`);
  console.log(`  Skills are auto-detected — no SKILLS_PATH env needed.`);
  console.log(`  Packs: ${packs.map((p) => p.id).join(', ')}`);
  return 0;
}

async function cmdKit(positional: string[], flags: ParsedArgs['flags']): Promise<number> {
  const { spawnSync } = await import('node:child_process');
  const args = positional.length ? positional : ['--help'];
  const r = spawnSync('kit', args, { stdio: 'inherit', env: process.env });
  return r.status ?? 0;
}

// ─── Supervisor subcommands ─────────────────────────────────────────────────
//
// Thin CLI over the running Agentic Supervisor's HTTP API (see
// docs/supervisor/). `supervisor serve` spawns the supervisor process in
// this same repo; every other subcommand is a read-mostly HTTP call to an
// already-running supervisor.

const SUPERVISOR_HELP = `
Agentic TUI — supervisor subcommands
====================================

USAGE:
  agent-tui supervisor <subcommand> [args]

SUBCOMMANDS:
  serve                      Start the supervisor HTTP API (:7480). Blocks.
                             Same as: npm run supervisor:serve
  health                     Liveness probe + retrieval mode + cost caps.
  runs list                  Recent runs (up to 20).
  runs show <runId>          One run: status, intent, response, errors.
  runs events <runId>        The run's event-sourcing trail.
  goals list                 Goal chains with task statuses.
  goals show <goalId>        One goal's task chain.

ENV:
  SUPERVISOR_HTTP_HOST   default 127.0.0.1
  SUPERVISOR_HTTP_PORT   default 7480
  SUPERVISOR_API_KEY     bearer token (required when the supervisor binds non-loopback)

The supervisor must already be running for every subcommand except 'serve'.
Start it with 'agent-tui supervisor serve' (or npm run supervisor:serve).
Setup guide: docs/supervisor/usage.md
`;

async function cmdSupervisor(positional: string[]): Promise<number> {
  const sub = positional[0] ?? '';

  if (sub === '' || sub === 'help' || sub === '--help' || sub === '-h') {
    console.log(SUPERVISOR_HELP);
    return 0;
  }

  if (sub === 'serve') {
    // Spawn the supervisor entrypoint. We do NOT import it directly — the
    // supervisor reads its own env at module-load time (zod config), and
    // mixing it into this process would double-register shutdown handlers.
    const { spawn } = await import('node:child_process');
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', new URL('./supervisor/main.ts', import.meta.url).pathname],
      { stdio: 'inherit', env: { ...process.env } },
    );
    child.on('exit', (code) => process.exit(code ?? 0));
    // Forward signals so Ctrl+C stops the supervisor cleanly.
    const stop = (sig: string) => child.kill(sig as NodeJS.Signals);
    process.on('SIGINT', () => stop('SIGINT'));
    process.on('SIGTERM', () => stop('SIGTERM'));
    return new Promise<number>(() => {});
  }

  // Everything else is an HTTP call — import the client lazily so a missing
  // supervisor doesn't slow down unrelated CLI commands.
  const sup = await import('./cli-supervisor.js');

  switch (sub) {
    case 'health': {
      const h = await sup.getHealth();
      console.log(`supervisor  ${sup.supervisorBaseUrl()}`);
      console.log(`ok          ${h.ok}`);
      console.log(`ts          ${h.ts}`);
      console.log(`retrieval   ${h.retrievalMode ?? '(unreported)'}`);
      if (h.costBudget) {
        const runCap = Number.isFinite(h.costBudget.maxCostPerRunUsd)
          ? `$${h.costBudget.maxCostPerRunUsd}`
          : 'no cap';
        const goalCap = Number.isFinite(h.costBudget.maxCostPerGoalUsd)
          ? `$${h.costBudget.maxCostPerGoalUsd}`
          : 'no cap';
        console.log(`cost caps   run=${runCap}  goal=${goalCap}`);
      }
      return 0;
    }

    case 'runs': {
      const action = positional[1] ?? 'list';
      if (action === 'list') {
        const { runs } = await sup.listRuns(20);
        if (runs.length === 0) {
          console.log('No runs yet. Start one with:');
          console.log(`  curl -sS ${sup.supervisorBaseUrl()}/v1/runs \\`);
          console.log("    -H 'content-type: application/json' \\");
          console.log("    -d '{\"objective\":\"Summarize these logs:\\nERROR db refused\"}'");
          return 0;
        }
        console.log(`${'RUN ID'.padEnd(38)}  ${'STATUS'.padEnd(12)}  ${'INTENT'.padEnd(18)}  UPDATED`);
        for (const r of runs) {
          console.log(
            `${r.runId.padEnd(38)}  ${(r.status ?? '').padEnd(12)}  ${(r.intent ?? '-').padEnd(18)}  ${r.updatedAt}`,
          );
        }
        return 0;
      }
      if (action === 'show') {
        const id = positional[2];
        if (!id) { console.error('usage: agent-tui supervisor runs show <runId>'); return 1; }
        const r = await sup.getRun(id);
        console.log(`runId        ${r.runId}`);
        console.log(`status       ${r.status}`);
        console.log(`intent       ${r.intent ?? '-'}`);
        console.log(`created      ${r.createdAt}`);
        console.log(`updated      ${r.updatedAt}`);
        if (r.finalResponse) {
          console.log('\n— final response —');
          console.log(r.finalResponse);
        }
        if (r.errorTrace && r.errorTrace.length > 0) {
          console.log('\n— error trace —');
          for (const e of r.errorTrace) console.log(`  ${e}`);
        }
        return 0;
      }
      if (action === 'events') {
        const id = positional[2];
        if (!id) { console.error('usage: agent-tui supervisor runs events <runId>'); return 1; }
        const { events } = await sup.getRunEvents(id);
        if (events.length === 0) { console.log('(no events)'); return 0; }
        for (const e of events) {
          const payload = JSON.stringify(e.payload);
          const short = payload.length > 90 ? `${payload.slice(0, 87)}…` : payload;
          console.log(`${e.occurredAt}  ${e.type.padEnd(22)}  ${short}`);
        }
        return 0;
      }
      console.error(`Unknown 'runs' action: ${action}\n${SUPERVISOR_HELP}`);
      return 1;
    }

    case 'goals': {
      const action = positional[1] ?? 'list';
      if (action === 'list') {
        const { goals } = await sup.listGoals(20);
        if (goals.length === 0) {
          console.log('No goals yet. Create one with:');
          console.log(`  curl -sS ${sup.supervisorBaseUrl()}/v1/goals \\`);
          console.log("    -H 'content-type: application/json' \\");
          console.log("    -d '{\"title\":\"…\",\"objective\":\"…\"}'");
          return 0;
        }
        console.log(`${'GOAL ID'.padEnd(38)}  ${'STATUS'.padEnd(10)}  TITLE`);
        for (const g of goals) {
          console.log(`${g.goalId.padEnd(38)}  ${(g.status ?? '').padEnd(10)}  ${g.title}`);
        }
        return 0;
      }
      if (action === 'show') {
        const id = positional[2];
        if (!id) { console.error('usage: agent-tui supervisor goals show <goalId>'); return 1; }
        const { goal, tasks } = await sup.getGoal(id);
        console.log(`goalId        ${goal.goalId}`);
        console.log(`title         ${goal.title}`);
        console.log(`status        ${goal.status}`);
        if (goal.objective) console.log(`objective     ${goal.objective}`);
        if (goal.acceptanceCriteria && goal.acceptanceCriteria.length > 0) {
          console.log('acceptance   ');
          for (const c of goal.acceptanceCriteria) console.log(`  - ${c}`);
        }
        console.log(`\ntasks (${tasks.length}):`);
        for (const t of tasks) {
          const attempts = t.attemptCount !== undefined ? ` (×${t.attemptCount})` : '';
          console.log(
            `  ${String(t.sequence).padStart(2)}  ${(t.status ?? '').padEnd(12)}  ${t.type.padEnd(14)}  ${t.title}${attempts}`,
          );
        }
        return 0;
      }
      console.error(`Unknown 'goals' action: ${action}\n${SUPERVISOR_HELP}`);
      return 1;
    }

    default:
      console.error(`Unknown supervisor subcommand: ${sub}\n${SUPERVISOR_HELP}`);
      return 1;
  }
}

/** Main CLI entry — returns exit code. */
export async function runCli(argv: string[]): Promise<number> {
  const { command, positional, flags } = parseArgs(argv);
  initLogger(flags.quiet ? 'error' : undefined);
  log.debug('CLI invoked', { command, positional, flags });

  let exit = 0;
  try {
    switch (command) {
      case 'run': exit = await cmdRun(positional, flags); break;
      case 'repl': exit = await cmdRepl(flags); break;
      case 'batch': exit = await cmdBatch(positional, flags); break;
      case 'sessions': exit = await cmdSessions(positional); break;
      case 'tools': exit = await cmdTools(positional); break;
      case 'models': exit = await cmdModels(); break;
      case 'doctor': exit = await cmdDoctor(Boolean(flags.json)); break;
      case 'bootstrap': exit = await cmdBootstrap(); break;
      case 'kit': exit = await cmdKit(positional, flags); break;
      case 'supervisor': exit = await cmdSupervisor(positional); break;
      case 'serve': {
        const { startServer } = await import('./server.js');
        const port = Number(positional[0] ?? 8787);
        await startServer(port);
        // Never resolve: index.ts exits the process as soon as runCli returns, which
        // closed the socket before it bound. The server's SIGINT/SIGTERM handler exits.
        return new Promise<number>(() => {});
      }
      case 'help': case '--help': case '-h': case '': console.log(HELP); break;
      default: console.error(`Unknown command: ${command}\n${HELP}`); exit = 1;
    }
  } catch (e: any) {
    console.error(`\x1b[31mError: ${e.message}\x1b[0m`);
    log.error('CLI error', { error: e.message, stack: e.stack });
    exit = 1;
  } finally {
    // `serve` blocks forever (the server's signal handlers exit); `supervisor
    // serve` has the same contract. Everything else shuts the agent down.
    const blocking = command === 'repl' || command === 'serve' ||
      (command === 'supervisor' && positional[0] === 'serve');
    if (!blocking) {
      await shutdownAgent().catch(() => {});
    }
  }
  return exit;
}

// When invoked directly, parse process.argv and exit with the code.
if (import.meta.url === `file://${process.argv[1]}`) {
  runCli(process.argv.slice(2)).then((code) => process.exit(code));
}
