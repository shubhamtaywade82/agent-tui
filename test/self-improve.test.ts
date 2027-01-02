import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createManualLesson,
  extractLessonsFromEvents,
  fileSelfIssue,
  formatLessonsForPrompt,
  loadLessons,
  mergeLessons,
  parseGitHubOwnerRepo,
  recallRelevantLessons,
  recordLessons,
  resetIssueRunCounter,
  runEvolveCycle,
  slugifyBranch,
  verifyOwnRepo,
  type ProcessRunner,
} from '../src/self-improve/index.js';
import React from 'react';
import { renderToString } from '@nemesis-oss/termina-core';
import { CockpitSupervisorView, MissionPanel } from '../src/components/cockpit/index.js';
import { computeActivityProjection, DEFAULT_APPROVAL_POLICIES } from '../src/transcript/index.js';
import {
  makeElicitationEvent,
  makeErrorEvent,
  makeRunEvent,
  makeToolEvent,
  type TranscriptEvent,
} from '../src/transcript/index.js';
import { canRememberForSession, isDangerousTool } from '../src/transcript/elicitation-policy.js';

function mockResult(stdout: string, exitCode = 0, stderr = '') {
  return {
    stdout,
    stderr,
    exitCode,
    signal: null,
    timedOut: false,
    truncated: false,
    durationMs: 1,
    ...(exitCode !== 0 && !stderr ? { errorMessage: 'failed' } : {}),
  };
}

describe('Reflect & Recall (lessons)', () => {
  test('extracts redacted, deduplicated lessons from errors, failed tools, denials, and cancels', () => {
    const t0 = 1_700_000_000_000;
    const events: TranscriptEvent[] = [
      makeErrorEvent(1, 'opencode_abort', 'Bearer sk-1234567890abcdefghijklmnop failed', undefined, { recovery: 'catch finalResult' }),
      makeErrorEvent(2, 'opencode_abort', 'Bearer sk-1234567890abcdefghijklmnop failed', undefined, { recovery: 'catch finalResult' }),
      { ...makeToolEvent(3, 'run_shell', {}), status: 'error', error: 'exit 1', seq: 7 } as TranscriptEvent,
      { ...makeToolEvent(4, 'read_files', {}), status: 'blocked', result: 'loop guard', seq: 8 } as TranscriptEvent,
      { ...makeToolEvent(7, 'rspec', {}), status: 'fail_expected', result: '2 failures reproduced', seq: 9 } as TranscriptEvent,
      { ...makeElicitationEvent(5, 'write_file', {}, 'Write .env?'), choice: 'deny', resolvedAt: t0 + 10 } as TranscriptEvent,
      makeRunEvent(6, 'cancelled', 'cancelled', { runId: 'run_9', reason: 'user abort' }),
    ];
    const extracted = extractLessonsFromEvents(events);
    assert.equal(extracted.length, 6);
    assert.ok(extracted.some((l) => l.kind === 'fail_expected' && l.journalSeq === 9));
    const abortLesson = extracted.find((l) => l.kind === 'error');
    assert.ok(abortLesson);
    assert.equal(abortLesson.count, 2);
    assert.doesNotMatch(abortLesson.summary, /sk-1234567890/);
    assert.match(abortLesson.summary, /\*\*\*/);
    assert.equal(abortLesson.recovery, 'catch finalResult');
  });

  test('persists JSONL lessons, merges counts, and recalls top-K relevant entries', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-tui-lessons-'));
    const file = join(dir, 'lessons.jsonl');
    try {
      const l1 = createManualLesson('opencode-provider', 'Attach catch to finalResult on abort', 'OllamaAbortError', 'add .catch');
      const l2 = createManualLesson('rspec', 'Fix token expiry boundary <=', 'expected unauthorized got 200', 'use <=');
      recordLessons([l1, l2], file);
      recordLessons([l1], file);

      const loaded = loadLessons(file);
      assert.equal(loaded.length, 2);
      const merged = mergeLessons(loaded, []);
      assert.equal(merged.find((l) => l.scope === 'opencode-provider')?.count, 2);

      const recalled = recallRelevantLessons('handle abort finalResult in opencode stream', loaded, 1);
      assert.equal(recalled.length, 1);
      assert.equal(recalled[0]?.scope, 'opencode-provider');
      const formatted = formatLessonsForPrompt(recalled);
      assert.match(formatted, /RECALLED LESSONS/);
      assert.match(formatted, /add \.catch/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Self-issue filer safety guardrails', () => {
  test('refuses filing without evidence or outside allowed repo', async () => {
    const noEv = await fileSelfIssue({ title: 'Bug', summary: 'Bad', evidence: '   ' });
    assert.equal(noEv.status, 'rejected');

    const runner: ProcessRunner = async (cmd, args) => {
      if (cmd === 'gh' && args[0] === 'repo') return mockResult(JSON.stringify({ nameWithOwner: 'other/repo' }));
      return mockResult('');
    };
    const wrongRepo = await fileSelfIssue({
      title: 'Bug',
      summary: 'Bad',
      evidence: 'stack trace',
      allowedRepo: 'me/agent-tui',
      run: runner,
    });
    assert.equal(wrongRepo.status, 'rejected');
    assert.match(wrongRepo.reason, /other\/repo/);
  });

  test('deduplicates open issues by fingerprint and supports dry-run with redaction', async () => {
    const dryRunner: ProcessRunner = async (cmd, args) => {
      if (cmd === 'gh' && args[0] === 'repo') return mockResult(JSON.stringify({ nameWithOwner: 'me/agent-tui' }));
      if (cmd === 'gh' && args[0] === 'issue' && args[1] === 'list') return mockResult('[]');
      throw new Error('should not invoke create in dry-run');
    };
    const dry = await fileSelfIssue({
      title: 'Abort crash',
      summary: 'finalResult rejects on Esc',
      evidence: 'token=ghp_1234567890abcdefghij12345',
      allowedRepo: 'me/agent-tui',
      dryRun: true,
      run: dryRunner,
    });
    assert.equal(dry.status, 'dry_run');
    assert.equal(dry.label, 'needs-triage');
    assert.doesNotMatch(dry.body, /ghp_1234567890/);

    const dupRunner: ProcessRunner = async (cmd, args) => {
      if (cmd === 'gh' && args[0] === 'repo') return mockResult(JSON.stringify({ nameWithOwner: 'me/agent-tui' }));
      if (cmd === 'gh' && args[0] === 'issue' && args[1] === 'list') {
        return mockResult(JSON.stringify([{ number: 77, title: 'Other', body: `<!-- fingerprint:${dry.fingerprint} -->` }]));
      }
      throw new Error('should not invoke create on duplicate');
    };
    const dup = await fileSelfIssue({
      title: 'Abort crash',
      summary: 'finalResult rejects on Esc',
      evidence: 'stack',
      allowedRepo: 'me/agent-tui',
      run: dupRunner,
    });
    assert.equal(dup.status, 'duplicate');
    assert.equal(dup.existingIssueNumber, 77);
  });

  test('file_self_issue and evolve_issue require explicit per-call approval', () => {
    assert.equal(isDangerousTool('file_self_issue'), true);
    assert.equal(isDangerousTool('evolve_issue'), true);
    assert.equal(canRememberForSession('file_self_issue'), false);
    assert.equal(canRememberForSession('evolve_issue'), false);
    assert.equal(isDangerousTool('recall_lessons'), false);
  });
});

describe('Bounded /evolve worker', () => {
  test('slugifies branch names cleanly', () => {
    assert.equal(slugifyBranch(66, 'Fix Esc Abort Crash!'), 'fix/issue-66-fix-esc-abort-crash');
  });

  test('refuses dirty working tree and protected verify.ts edits', async () => {
    const dirtyRunner: ProcessRunner = async (cmd, args) => {
      if (cmd === 'gh' && args[0] === 'repo') return mockResult(JSON.stringify({ nameWithOwner: 'me/agent-tui' }));
      if (cmd === 'git' && args[0] === 'status') return mockResult(' M src/App.tsx\n');
      return mockResult('');
    };
    const dirtyRes = await runEvolveCycle({ allowedRepo: 'me/agent-tui', run: dirtyRunner, executeFix: async () => {} });
    assert.equal(dirtyRes.status, 'rejected');
    assert.match(dirtyRes.reason, /dirty/i);

    const gateRunner: ProcessRunner = async (cmd, args) => {
      if (cmd === 'gh' && args[0] === 'repo') return mockResult(JSON.stringify({ nameWithOwner: 'me/agent-tui' }));
      if (cmd === 'git' && args[0] === 'status') return mockResult('');
      if (cmd === 'gh' && args[0] === 'issue') return mockResult(JSON.stringify([{ number: 12, title: 'Fix bug', body: 'details' }]));
      if (cmd === 'git' && args[0] === 'checkout') return mockResult('');
      if (cmd === 'git' && args[0] === 'diff') return mockResult('src/toolbox/verify.ts\n');
      return mockResult('');
    };
    const gateRes = await runEvolveCycle({ allowedRepo: 'me/agent-tui', run: gateRunner, executeFix: async () => {} });
    assert.equal(gateRes.status, 'rejected');
    assert.match(gateRes.reason, /protected verification gate/);
  });

  test('opens a draft PR only when verification passes', async () => {
    const calls: string[] = [];
    const runner: ProcessRunner = async (cmd, args) => {
      calls.push(`${cmd} ${args.join(' ')}`);
      if (cmd === 'gh' && args[0] === 'repo') return mockResult(JSON.stringify({ nameWithOwner: 'me/agent-tui' }));
      if (cmd === 'git' && args[0] === 'status') return mockResult('');
      if (cmd === 'gh' && args[0] === 'issue') return mockResult(JSON.stringify([{ number: 42, title: 'Fix abort', body: 'repro' }]));
      if (cmd === 'git' && args[0] === 'diff') return mockResult('src/opencode-provider.ts\n');
      if (cmd === 'gh' && args[0] === 'pr') return mockResult('https://github.com/me/agent-tui/pull/99\n');
      return mockResult('');
    };

    const failVerify = await runEvolveCycle({
      allowedRepo: 'me/agent-tui',
      run: runner,
      verify: async () => ({ passed: false, checks: [{ id: 'test', passed: false, exitCode: 1, durationMs: 5, summary: 'fail' }], diffStat: '' }),
      executeFix: async () => {},
    });
    assert.equal(failVerify.status, 'rejected');
    assert.ok(!calls.some((c) => c.startsWith('gh pr create')));

    const ok = await runEvolveCycle({
      allowedRepo: 'me/agent-tui',
      run: runner,
      verify: async () => ({ passed: true, checks: [{ id: 'test', passed: true, exitCode: 0, durationMs: 5, summary: 'ok' }], diffStat: '1 file' }),
      executeFix: async () => {},
    });
    assert.equal(ok.status, 'pr_opened');
    assert.equal(ok.prUrl, 'https://github.com/me/agent-tui/pull/99');
    assert.ok(calls.some((c) => c.includes('gh pr create --draft')));
  });

  test('fails closed on fork mismatch, enforces per-run issue cap, and blocks deleted tests', async () => {
    assert.equal(parseGitHubOwnerRepo('git@github.com:me/agent-tui.git'), 'me/agent-tui');
    assert.equal(parseGitHubOwnerRepo('https://github.com/me/agent-tui.git'), 'me/agent-tui');

    const forkRunner: ProcessRunner = async (cmd, args) => {
      if (cmd === 'gh' && args[0] === 'repo') return mockResult(JSON.stringify({ nameWithOwner: 'upstream/agent-tui' }));
      if (cmd === 'git' && args[0] === 'remote') return mockResult('https://github.com/me/agent-tui.git\n');
      return mockResult('');
    };
    const prevEnv = process.env.AGENT_SELF_ISSUE_REPO;
    delete process.env.AGENT_SELF_ISSUE_REPO;
    try {
      const check = await verifyOwnRepo(undefined, forkRunner);
      assert.equal(check.ok, false);
    } finally {
      if (prevEnv !== undefined) process.env.AGENT_SELF_ISSUE_REPO = prevEnv;
    }

    resetIssueRunCounter();
    const createRunner: ProcessRunner = async (cmd, args) => {
      if (cmd === 'gh' && args[0] === 'repo') return mockResult(JSON.stringify({ nameWithOwner: 'me/agent-tui' }));
      if (cmd === 'gh' && args[0] === 'issue' && args[1] === 'list') return mockResult('[]');
      if (cmd === 'gh' && args[0] === 'issue' && args[1] === 'create') return mockResult('https://github.com/me/agent-tui/issues/1\n');
      return mockResult('');
    };
    const first = await fileSelfIssue({
      title: 'Issue one',
      summary: 'Summary one',
      evidence: 'err',
      journalSeq: 12,
      logExcerpt: 'Authorization: Bearer secret-token-value',
      allowedRepo: 'me/agent-tui',
      maxIssuesPerRun: 1,
      run: createRunner,
    });
    assert.equal(first.status, 'created');
    const second = await fileSelfIssue({
      title: 'Issue two',
      summary: 'Summary two',
      evidence: 'err',
      allowedRepo: 'me/agent-tui',
      maxIssuesPerRun: 1,
      run: createRunner,
    });
    assert.equal(second.status, 'rejected');
    assert.match(second.reason, /cap reached/i);
    resetIssueRunCounter();

    const delTestRunner: ProcessRunner = async (cmd, args) => {
      if (cmd === 'gh' && args[0] === 'repo') return mockResult(JSON.stringify({ nameWithOwner: 'me/agent-tui' }));
      if (cmd === 'git' && args[0] === 'status') return mockResult('');
      if (cmd === 'gh' && args[0] === 'issue') return mockResult(JSON.stringify([{ number: 7, title: 'Fix', body: 'b' }]));
      if (cmd === 'git' && args[0] === 'diff' && args.includes('--diff-filter=D')) return mockResult('test/auth.test.ts\n');
      if (cmd === 'git' && args[0] === 'diff') return mockResult('src/auth.ts\n');
      return mockResult('');
    };
    const delRes = await runEvolveCycle({ allowedRepo: 'me/agent-tui', run: delTestRunner, executeFix: async () => {} });
    assert.equal(delRes.status, 'rejected');
    assert.match(delRes.reason, /deleted test file/i);
  });

  test('runs supervisor evals when src/supervisor files change and renders lessons in Mission/Supervisor', async () => {
    const evalRunner: ProcessRunner = async (cmd, args) => {
      if (cmd === 'gh' && args[0] === 'repo') return mockResult(JSON.stringify({ nameWithOwner: 'me/agent-tui' }));
      if (cmd === 'git' && args[0] === 'status') return mockResult('');
      if (cmd === 'gh' && args[0] === 'issue') return mockResult(JSON.stringify([{ number: 8, title: 'Router tweak', body: 'b' }]));
      if (cmd === 'git' && args[0] === 'diff' && args.includes('--diff-filter=D')) return mockResult('');
      if (cmd === 'git' && args[0] === 'diff') return mockResult('src/supervisor/engine.ts\n');
      return mockResult('');
    };
    const evalFail = await runEvolveCycle({
      allowedRepo: 'me/agent-tui',
      run: evalRunner,
      verify: async () => ({ passed: true, checks: [{ id: 'test', passed: true, exitCode: 0, durationMs: 5, summary: 'ok' }], diffStat: '1 file' }),
      runEvals: async () => ({ passed: false, detail: 'golden score dropped' }),
      executeFix: async () => {},
    });
    assert.equal(evalFail.status, 'rejected');
    assert.match(evalFail.reason, /eval gate failed/i);

    const proj = computeActivityProjection([]);
    const missionOut = renderToString(React.createElement(MissionPanel, {
      projection: proj,
      journalSeq: 3,
      chainHash: 'ABCDEF01',
      lessonCount: 4,
      paused: false,
      width: 28,
    }));
    assert.match(missionOut, /lessons 4/);

    const supOut = renderToString(React.createElement(CockpitSupervisorView, {
      projection: proj,
      policies: DEFAULT_APPROVAL_POLICIES,
      paused: false,
      turn: 1,
      sessionAllow: false,
      journalSeq: 3,
      chainHash: 'ABCDEF01',
      lessonCount: 2,
      recentLessons: ['[opencode x2] catch finalResult on abort'],
    }));
    assert.match(supOut, /LESSONS & EVOLVE/);
    assert.match(supOut, /catch finalResult on abort/);
  });
});
