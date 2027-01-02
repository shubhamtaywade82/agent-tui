/**
 * Deterministic verification gate — runs configured repository checks via
 * safe `runProcess` argv (never shell interpolation) and returns structured
 * evidence so completion never rests on model text alone.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { defineTool } from '@nemesis-oss/ollama-sdk';
import { runProcess, sandboxEnv } from './process.js';

export interface VerificationCheckSpec {
  id: string;
  command: string;
  args: string[];
  timeoutMs?: number;
}

export interface VerificationCheckResult {
  id: string;
  passed: boolean;
  exitCode: number | null;
  durationMs: number;
  summary: string;
}

export interface VerificationReport {
  passed: boolean;
  checks: VerificationCheckResult[];
  diffStat: string;
}

/** Detect sensible default checks from package.json scripts. */
export function detectVerificationChecks(cwd = process.cwd()): VerificationCheckSpec[] {
  const pkgPath = resolve(cwd, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
      const scripts = pkg.scripts ?? {};
      const out: VerificationCheckSpec[] = [];
      if (scripts.typecheck) out.push({ id: 'typecheck', command: 'npm', args: ['run', 'typecheck'], timeoutMs: 60_000 });
      if (scripts.test) out.push({ id: 'test', command: 'npm', args: ['test'], timeoutMs: 120_000 });
      if (out.length) return out;
    } catch { /* fall through to Ruby detection */ }
  }

  const gemfilePath = resolve(cwd, 'Gemfile');
  if (existsSync(gemfilePath)) {
    const out: VerificationCheckSpec[] = [];
    out.push({ id: 'rspec', command: 'bundle', args: ['exec', 'rspec'], timeoutMs: 300_000 });
    try { (require('node:child_process') as any).execSync('which rubycritic', { stdio: 'ignore' }); out.push({ id: 'rubycritic', command: 'bundle', args: ['exec', 'rubycritic', '--no-browser'], timeoutMs: 300_000 }); } catch { /* not installed */ }
    return out;
  }

  return [];
}

export async function runVerification(
  checks?: readonly VerificationCheckSpec[],
): Promise<VerificationReport> {
  const list = checks?.length ? checks : detectVerificationChecks();
  const results: VerificationCheckResult[] = [];
  for (const spec of list) {
    const started = Date.now();
    const res = await runProcess(spec.command, spec.args, {
      timeoutMs: spec.timeoutMs ?? 60_000,
      maxBufferBytes: 2 * 1024 * 1024,
      env: sandboxEnv(),
    });
    const tail = (res.stdout || res.stderr || res.errorMessage || '').trim().split('\n').slice(-4).join(' | ');
    results.push({
      id: spec.id,
      passed: res.exitCode === 0 && !res.timedOut,
      exitCode: res.exitCode,
      durationMs: Date.now() - started,
      summary: res.timedOut ? 'timed out' : tail.slice(0, 240),
    });
  }
  const git = await runProcess('git', ['diff', '--stat'], { timeoutMs: 10_000, maxBufferBytes: 256 * 1024, env: sandboxEnv() });
  const passed = results.length > 0 && results.every((c) => c.passed);
  return { passed, checks: results, diffStat: git.exitCode === 0 ? git.stdout.trim() : '' };
}

export const runVerificationTool = defineTool({
  name: 'run_verification',
  description: 'Run deterministic project verification checks (typecheck, test) and capture git diff --stat as completion evidence.',
  schema: z.object({}),
  timeoutMs: 180_000,
  execute: async () => {
    const report = await runVerification();
    const lines = report.checks.map((c) => `${c.passed ? 'PASS' : 'FAIL'} ${c.id} (${c.durationMs}ms): ${c.summary}`);
    return [`Verification: ${report.passed ? 'PASSED' : 'FAILED'}`, ...lines, report.diffStat ? `Diff:\n${report.diffStat}` : ''].filter(Boolean).join('\n');
  },
});

export const verifyTools = [runVerificationTool];
