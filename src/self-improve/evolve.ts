/**
 * src/self-improve/evolve.ts
 *
 * Slice 3 — Bounded `/evolve` Worker:
 * Picks one `ready-for-agent` issue, verifies own-repo + clean tree, creates
 * an isolated branch, runs Plan -> Build -> Verify with recalled lessons,
 * enforces the immutable verification gate (blocking weakened gates or
 * deleted tests), optionally runs evals for supervisor changes, pushes the
 * branch, and opens a Draft PR linked to `Fixes #<n>`. Never touches `main`.
 */
import { runVerification, type VerificationReport } from '../toolbox/verify.js';
import { runProcess, sandboxEnv } from '../toolbox/process.js';
import { verifyOwnRepo, type ProcessRunner } from './issue-filer.js';
import { formatLessonsForPrompt, loadLessons, recallRelevantLessons } from './lessons.js';

export interface ReadyIssue {
  readonly number: number;
  readonly title: string;
  readonly body: string;
}

export interface EvalSummary {
  readonly passed: boolean;
  readonly detail: string;
}

export interface EvolveOptions {
  readonly issueNumber?: number;
  readonly allowedRepo?: string;
  readonly baseBranch?: string;
  readonly maxAttempts?: number;
  readonly dryRun?: boolean;
  readonly run?: ProcessRunner;
  readonly verify?: () => Promise<VerificationReport>;
  readonly runEvals?: () => Promise<EvalSummary>;
  readonly executeFix: (issue: ReadyIssue, branchName: string, attempt: number, recalledLessons: string) => Promise<void>;
}

export type EvolveResult =
  | { readonly status: 'pr_opened'; readonly issue: ReadyIssue; readonly branch: string; readonly prUrl: string; readonly verification: VerificationReport; readonly evals?: EvalSummary }
  | { readonly status: 'dry_run'; readonly issue: ReadyIssue; readonly branch: string }
  | { readonly status: 'rejected'; readonly reason: string; readonly verification?: VerificationReport };

const PROTECTED_GATE_FILES = new Set([
  'src/toolbox/verify.ts',
  'vitest.config.ts',
  'tsconfig.json',
]);

const PROTECTED_BRANCHES = new Set(['main', 'master']);

const defaultRunner: ProcessRunner = (cmd, args, opts) =>
  runProcess(cmd, [...args], {
    timeoutMs: opts?.timeoutMs ?? 30_000,
    maxBufferBytes: opts?.maxBufferBytes ?? 512 * 1024,
    env: opts?.env ?? sandboxEnv(),
  });

export function slugifyBranch(issueNumber: number, title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return `fix/issue-${issueNumber}${slug ? `-${slug}` : ''}`;
}

async function pickIssue(issueNumber: number | undefined, run: ProcessRunner): Promise<ReadyIssue | null> {
  if (issueNumber !== undefined) {
    const res = await run('gh', ['issue', 'view', String(issueNumber), '--json', 'number,title,body']);
    if (res.exitCode !== 0) return null;
    try { return JSON.parse(res.stdout) as ReadyIssue; } catch { return null; }
  }
  const res = await run('gh', ['issue', 'list', '--state', 'open', '--label', 'ready-for-agent', '--limit', '1', '--json', 'number,title,body']);
  if (res.exitCode !== 0) return null;
  try {
    const list = JSON.parse(res.stdout) as ReadyIssue[];
    return list[0] ?? null;
  } catch {
    return null;
  }
}

function findGateViolation(changedFiles: readonly string[], deletedFiles: readonly string[]): string | null {
  const touchedGate = changedFiles.find((f) => PROTECTED_GATE_FILES.has(f));
  if (touchedGate) return `Rejected: patch modified protected verification gate (${touchedGate})`;
  const deletedTest = deletedFiles.find((f) => /^test\//.test(f));
  if (deletedTest) return `Rejected: patch deleted test file (${deletedTest})`;
  return null;
}

export async function runEvolveCycle(opts: EvolveOptions): Promise<EvolveResult> {
  const run = opts.run ?? defaultRunner;
  const verify = opts.verify ?? (() => runVerification());
  const baseBranch = opts.baseBranch ?? 'main';
  const maxAttempts = Math.max(1, Math.min(3, opts.maxAttempts ?? 1));

  const repoCheck = await verifyOwnRepo(opts.allowedRepo, run);
  if (!repoCheck.ok) return { status: 'rejected', reason: repoCheck.reason };

  const dirty = await run('git', ['status', '--porcelain']);
  if (dirty.exitCode !== 0) return { status: 'rejected', reason: 'Could not check git status' };
  if (dirty.stdout.trim()) {
    return { status: 'rejected', reason: 'Working tree is dirty — commit or stash changes before /evolve' };
  }

  const issue = await pickIssue(opts.issueNumber, run);
  if (!issue) return { status: 'rejected', reason: 'No open ready-for-agent issue found' };

  const branch = slugifyBranch(issue.number, issue.title);
  if (opts.dryRun) return { status: 'dry_run', issue, branch };

  const checkout = await run('git', ['checkout', '-b', branch]);
  if (checkout.exitCode !== 0) {
    return { status: 'rejected', reason: `Failed to create branch ${branch}: ${checkout.stderr.trim()}` };
  }

  const curBranch = (await run('git', ['branch', '--show-current'])).stdout.trim();
  if (PROTECTED_BRANCHES.has(curBranch)) {
    return { status: 'rejected', reason: `Refusing to operate directly on protected branch ${curBranch}` };
  }

  const recalled = formatLessonsForPrompt(recallRelevantLessons(`${issue.title}\n${issue.body}`, loadLessons(), 5));
  let changedFiles: string[] = [];
  let verification: VerificationReport | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await opts.executeFix(issue, branch, attempt, recalled);

    const changed = await run('git', ['diff', '--name-only']);
    changedFiles = changed.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
    const deleted = await run('git', ['diff', '--diff-filter=D', '--name-only']);
    const deletedFiles = deleted.stdout.split('\n').map((s) => s.trim()).filter(Boolean);

    const violation = findGateViolation(changedFiles, deletedFiles);
    if (violation) return { status: 'rejected', reason: violation };
    if (changedFiles.length === 0) {
      return { status: 'rejected', reason: 'No files changed — refusing to open empty PR' };
    }

    verification = await verify();
    if (verification.passed) break;
  }

  if (!verification?.passed) {
    return { status: 'rejected', reason: 'Verification gate failed — draft PR blocked', verification };
  }

  let evalResult: EvalSummary | undefined;
  const touchesSupervisor = changedFiles.some((f) => f.startsWith('src/supervisor/'));
  if (touchesSupervisor && opts.runEvals) {
    evalResult = await opts.runEvals();
    if (!evalResult.passed) {
      return { status: 'rejected', reason: `Supervisor eval gate failed: ${evalResult.detail}`, verification };
    }
  }

  const addRes = await run('git', ['add', '--', ...changedFiles]);
  if (addRes.exitCode !== 0) return { status: 'rejected', reason: `git add failed: ${addRes.stderr.trim()}` };

  const commitMsg = `fix: ${issue.title.slice(0, 60)}\n\nFixes #${issue.number}`;
  const commitRes = await run('git', ['commit', '-m', commitMsg]);
  if (commitRes.exitCode !== 0) return { status: 'rejected', reason: `git commit failed: ${commitRes.stderr.trim()}` };

  const pushRes = await run('git', ['push', '-u', 'origin', branch]);
  if (pushRes.exitCode !== 0) return { status: 'rejected', reason: `git push failed: ${pushRes.stderr.trim()}` };

  const prBody = [
    `Fixes #${issue.number}`,
    '',
    '## Automated verification',
    ...verification.checks.map((c) => `- **${c.id}**: ${c.passed ? 'PASS' : 'FAIL'} (${c.durationMs}ms)`),
    ...(evalResult ? [`- **supervisor:evals**: ${evalResult.passed ? 'PASS' : 'FAIL'} (${evalResult.detail})`] : []),
  ].join('\n');

  const prRes = await run('gh', [
    'pr', 'create',
    '--draft',
    '--base', baseBranch,
    '--head', branch,
    '--title', `fix: ${issue.title.slice(0, 60)}`,
    '--body', prBody,
  ]);
  if (prRes.exitCode !== 0) return { status: 'rejected', reason: `gh pr create failed: ${prRes.stderr.trim()}` };

  return { status: 'pr_opened', issue, branch, prUrl: prRes.stdout.trim(), verification, ...(evalResult ? { evals: evalResult } : {}) };
}

/** Convenience driver wired to `runAgent` for live `/evolve` runs. */
export async function runEvolveWithAgent(opts: {
  readonly issueNumber?: number;
  readonly allowedRepo?: string;
  readonly dryRun?: boolean;
  readonly maxAttempts?: number;
  readonly model?: string;
}): Promise<EvolveResult> {
  const { runAgent } = await import('../agent.js');
  return runEvolveCycle({
    issueNumber: opts.issueNumber,
    allowedRepo: opts.allowedRepo,
    dryRun: opts.dryRun,
    maxAttempts: opts.maxAttempts,
    runEvals: async () => {
      const res = await defaultRunner('npm', ['run', 'supervisor:evals'], { timeoutMs: 180_000 });
      return { passed: res.exitCode === 0 && !res.timedOut, detail: (res.stdout || res.stderr).trim().slice(-160) || 'evals completed' };
    },
    executeFix: async (issue, branch, attempt, recalled) => {
      const prompt = [
        `Fix GitHub issue #${issue.number}: ${issue.title}`,
        `Branch: ${branch} (attempt ${attempt})`,
        'Rules: keep the diff minimal, do not edit src/toolbox/verify.ts or delete tests, run targeted tests.',
        recalled ? `\n${recalled}` : '',
        issue.body ? `\nIssue body:\n${issue.body}` : '',
      ].filter(Boolean).join('\n');
      await runAgent(prompt, [], {
        model: opts.model ?? (process.env.OPENCODE_MODEL === 'auto-free' ? 'auto-free' : undefined),
        maxIterations: 8,
      });
    },
  });
}
