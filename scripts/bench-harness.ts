/**
 * Reproducible harness benchmark runner (MarkTechPost / FrontierHarness style).
 * Measures pass rate, steps per success, tool errors, and latency per verified task.
 *
 * Usage:
 *   npx tsx scripts/bench-harness.ts --dry-run
 *   npx tsx scripts/bench-harness.ts --runs 3 --out results/harness-bench.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { runAgent } from '../src/agent.js';
import { loadConfig } from '../src/config.js';
import { runVerification } from '../src/toolbox/verify.js';

interface BenchTask {
  id: string;
  prompt: string;
  verify: boolean;
}

const DEFAULT_TASKS: BenchTask[] = [
  { id: 'locate-provider', prompt: 'Use grep to find where OpenCodeProvider is exported and report the file path.', verify: false },
  { id: 'count-core-tools', prompt: 'Read src/toolbox/index.ts and list the names in CORE_TOOL_NAMES.', verify: false },
  { id: 'typecheck-only', prompt: 'Run run_verification and report whether typecheck and tests pass.', verify: true },
];

function argValue(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const runs = Math.max(1, Number(argValue('--runs', '1')));
  const outPath = argValue('--out', 'results/harness-bench.json');
  const cfg = loadConfig();

  if (dryRun) {
    console.log(JSON.stringify({ dryRun: true, provider: cfg.provider.active, model: cfg.provider[cfg.provider.active].defaultModel, runs, tasks: DEFAULT_TASKS.map((t) => t.id) }, null, 2));
    return;
  }

  const results: Array<Record<string, unknown>> = [];
  for (const task of DEFAULT_TASKS) {
    for (let attempt = 1; attempt <= runs; attempt++) {
      const started = Date.now();
      let toolErrors = 0;
      try {
        const res = await runAgent(task.prompt, [], {
          maxIterations: 8,
          noStream: true,
          onToolResult: (_n, _o, ok) => { if (!ok) toolErrors += 1; },
        });
        const verified = task.verify ? (await runVerification()).passed : Boolean(res.content.trim());
        results.push({
          taskId: task.id, attempt, passed: verified, model: res.model,
          iterations: res.iterations, toolCalls: res.toolCalls.length, toolErrors,
          durationMs: Date.now() - started,
        });
      } catch (err) {
        results.push({
          taskId: task.id, attempt, passed: false, error: (err as Error).message,
          toolErrors, durationMs: Date.now() - started,
        });
      }
    }
  }

  const passed = results.filter((r) => r.passed).length;
  const summary = {
    generatedAt: new Date().toISOString(),
    runtime: cfg.runtime.mode,
    provider: cfg.provider.active,
    passRate: results.length ? passed / results.length : 0,
    results,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(summary, null, 2), 'utf8');
  console.log(`Saved benchmark report to ${outPath} (${passed}/${results.length} passed)`);
}

main().catch((err) => { console.error(err); process.exit(1); });
