/**
 * src/self-improve/issue-filer.ts
 *
 * Slice 2 — Safe Self-Issue Filer:
 * Verifies target repository ownership (fail-closed against allowlist or
 * origin remote), enforces a per-run issue cap, deduplicates against open
 * GitHub issues by deterministic fingerprint, redacts secrets, enforces
 * evidence, and creates `needs-triage` issues via safe `runProcess` argv.
 */
import { createHash } from 'node:crypto';
import { runProcess, sandboxEnv } from '../toolbox/process.js';
import { redactText } from '../utils/redact.js';

export interface ProcessOutput {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly errorMessage?: string;
}

export type ProcessRunner = (
  command: string,
  args: readonly string[],
  opts?: { timeoutMs?: number; maxBufferBytes?: number; env?: NodeJS.ProcessEnv },
) => Promise<ProcessOutput>;

export interface SelfIssueInput {
  readonly title: string;
  readonly summary: string;
  readonly evidence: string;
  readonly journalSeq?: number;
  readonly logExcerpt?: string;
  readonly label?: string;
  readonly allowedRepo?: string;
  readonly maxIssuesPerRun?: number;
  readonly dryRun?: boolean;
  readonly run?: ProcessRunner;
}

export type SelfIssueResult =
  | { readonly status: 'created'; readonly repo: string; readonly url: string; readonly fingerprint: string }
  | { readonly status: 'duplicate'; readonly repo: string; readonly existingIssueNumber: number; readonly fingerprint: string }
  | { readonly status: 'dry_run'; readonly repo: string; readonly title: string; readonly body: string; readonly label: string; readonly fingerprint: string }
  | { readonly status: 'rejected'; readonly reason: string };

const DEFAULT_MAX_ISSUES_PER_RUN = 2;
let filedThisRun = 0;

export function resetIssueRunCounter(): void {
  filedThisRun = 0;
}

export function getFiledIssuesThisRun(): number {
  return filedThisRun;
}

const defaultRunner: ProcessRunner = (cmd, args, opts) =>
  runProcess(cmd, [...args], {
    timeoutMs: opts?.timeoutMs ?? 20_000,
    maxBufferBytes: opts?.maxBufferBytes ?? 512 * 1024,
    env: opts?.env ?? sandboxEnv(),
  });

export function issueFingerprint(title: string, summary: string): string {
  const norm = `${title}|${summary}`.toLowerCase().replace(/\s+/g, ' ').trim();
  return createHash('sha256').update(norm).digest('hex').slice(0, 12);
}

/** Parse owner/repo from HTTPS or SSH GitHub remote URLs. */
export function parseGitHubOwnerRepo(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  const https = trimmed.match(/^https:\/\/github\.com\/([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i);
  if (https?.[1]) return https[1];
  const ssh = trimmed.match(/^git@github\.com:([^/\s]+\/[^/\s]+?)(?:\.git)?$/i);
  if (ssh?.[1]) return ssh[1];
  return null;
}

/** Resolve target GitHub repo and fail closed unless it matches allowlist or origin remote. */
export async function verifyOwnRepo(
  allowedRepo: string | undefined,
  run: ProcessRunner = defaultRunner,
): Promise<{ ok: true; repo: string } | { ok: false; reason: string }> {
  const res = await run('gh', ['repo', 'view', '--json', 'nameWithOwner']);
  if (res.exitCode !== 0) {
    return { ok: false, reason: `Could not resolve GitHub repo via gh: ${res.stderr.trim() || res.errorMessage || 'unknown error'}` };
  }
  let repo = '';
  try {
    repo = String((JSON.parse(res.stdout) as { nameWithOwner?: string }).nameWithOwner ?? '').trim();
  } catch {
    return { ok: false, reason: 'Invalid JSON returned by gh repo view' };
  }
  if (!repo) return { ok: false, reason: 'gh repo view returned empty nameWithOwner' };

  const explicit = (allowedRepo ?? process.env.AGENT_SELF_ISSUE_REPO ?? '').trim();
  if (explicit) {
    if (repo.toLowerCase() !== explicit.toLowerCase()) {
      return { ok: false, reason: `Refusing to file issue in ${repo}: allowlist requires ${explicit}` };
    }
    return { ok: true, repo };
  }

  // Fallback allowlist: must match this clone's own `origin` remote (guards forks targeting upstream).
  const remoteRes = await run('git', ['remote', 'get-url', 'origin']);
  if (remoteRes.exitCode !== 0) {
    return { ok: false, reason: `Refusing to act on ${repo}: set AGENT_SELF_ISSUE_REPO or configure git origin remote` };
  }
  const originRepo = parseGitHubOwnerRepo(remoteRes.stdout);
  if (!originRepo || repo.toLowerCase() !== originRepo.toLowerCase()) {
    return { ok: false, reason: `Refusing to act on ${repo}: does not match git origin (${originRepo ?? 'unknown'})` };
  }
  return { ok: true, repo };
}

function buildIssueBody(fp: string, summary: string, evidence: string, journalSeq?: number, logExcerpt?: string): string {
  const parts = [
    `<!-- fingerprint:${fp} -->`,
    '## Summary',
    summary,
    '',
    '## Evidence',
    ...(journalSeq !== undefined ? [`- Journal seq: \`#${String(journalSeq).padStart(4, '0')}\``] : []),
    '```text',
    evidence.slice(0, 3000),
    '```',
  ];
  if (logExcerpt?.trim()) {
    parts.push('', '## Log Excerpt', '```text', redactText(logExcerpt).trim().slice(0, 1500), '```');
  }
  return parts.join('\n');
}

export async function fileSelfIssue(input: SelfIssueInput): Promise<SelfIssueResult> {
  const run = input.run ?? defaultRunner;
  const cleanTitle = redactText(input.title).trim();
  const cleanSummary = redactText(input.summary).trim();
  const cleanEvidence = redactText(input.evidence).trim();
  const label = (input.label ?? 'needs-triage').trim() || 'needs-triage';
  const envCap = Number(process.env.AGENT_MAX_SELF_ISSUES);
  const cap = input.maxIssuesPerRun ?? (Number.isFinite(envCap) && envCap > 0 ? envCap : DEFAULT_MAX_ISSUES_PER_RUN);

  if (!cleanTitle || !cleanSummary) {
    return { status: 'rejected', reason: 'Issue title and summary are required' };
  }
  if (!cleanEvidence) {
    return { status: 'rejected', reason: 'Evidence is required — refusing to file speculative issue' };
  }
  if (!input.dryRun && filedThisRun >= cap) {
    return { status: 'rejected', reason: `Per-run issue cap reached (${filedThisRun}/${cap})` };
  }

  const repoCheck = await verifyOwnRepo(input.allowedRepo, run);
  if (!repoCheck.ok) return { status: 'rejected', reason: repoCheck.reason };

  const fp = issueFingerprint(cleanTitle, cleanSummary);
  const body = buildIssueBody(fp, cleanSummary, cleanEvidence, input.journalSeq, input.logExcerpt);

  const listRes = await run('gh', ['issue', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title,body']);
  if (listRes.exitCode === 0 && listRes.stdout.trim()) {
    try {
      const issues = JSON.parse(listRes.stdout) as Array<{ number: number; title?: string; body?: string }>;
      const dup = issues.find(
        (i) => (i.body ?? '').includes(`fingerprint:${fp}`) || (i.title ?? '').trim().toLowerCase() === cleanTitle.toLowerCase(),
      );
      if (dup) {
        return { status: 'duplicate', repo: repoCheck.repo, existingIssueNumber: dup.number, fingerprint: fp };
      }
    } catch {
      // Unparseable list output should not mask a valid repo check.
    }
  }

  if (input.dryRun) {
    return { status: 'dry_run', repo: repoCheck.repo, title: cleanTitle, body, label, fingerprint: fp };
  }

  const createRes = await run('gh', ['issue', 'create', '--title', cleanTitle, '--body', body, '--label', label]);
  if (createRes.exitCode !== 0) {
    return { status: 'rejected', reason: `gh issue create failed: ${createRes.stderr.trim() || createRes.errorMessage || 'unknown error'}` };
  }
  filedThisRun += 1;
  return { status: 'created', repo: repoCheck.repo, url: createRes.stdout.trim(), fingerprint: fp };
}
