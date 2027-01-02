/**
 * src/toolbox/self-improve.ts
 *
 * Exposes the 3-slice self-improvement loop as agent tools:
 *   - recall_lessons  (read-only)
 *   - record_lesson   (writes deduplicated, redacted lesson to .agent/brain/lessons.jsonl)
 *   - file_self_issue (approval-gated: own-repo check + cap + dedup + needs-triage GitHub issue)
 *   - evolve_issue    (approval-gated: branch + fix + immutable verify gate + draft PR)
 */
import { z } from 'zod';
import { defineTool } from '@nemesis-oss/ollama-sdk';
import {
  createManualLesson,
  fileSelfIssue,
  formatLessonsForPrompt,
  loadLessons,
  recallRelevantLessons,
  recordLessons,
  runEvolveWithAgent,
} from '../self-improve/index.js';

export const recallLessonsTool = defineTool({
  name: 'recall_lessons',
  description: 'Recall top relevant lessons learned from past runs in .agent/brain/lessons.jsonl.',
  schema: z.object({
    query: z.string().describe('Task or error keywords to match against past lessons'),
    limit: z.number().int().min(1).max(15).optional().describe('Maximum number of lessons to return (default 5)'),
  }),
  timeoutMs: 10_000,
  execute: async ({ query, limit }) => {
    const matched = recallRelevantLessons(query, loadLessons(), limit ?? 5);
    return matched.length ? formatLessonsForPrompt(matched) : 'No matching lessons recorded yet.';
  },
});

export const recordLessonTool = defineTool({
  name: 'record_lesson',
  description: 'Persist a deduplicated, secret-redacted lesson backed by concrete evidence.',
  schema: z.object({
    scope: z.string().describe('Area or tool name (e.g. opencode-provider, rspec, git)'),
    summary: z.string().describe('Concise lesson describing what went wrong or what to avoid'),
    evidence: z.string().describe('Concrete error message, log excerpt, or failing test output'),
    recovery: z.string().optional().describe('Verified fix or mitigation'),
  }),
  timeoutMs: 10_000,
  execute: async ({ scope, summary, evidence, recovery }) => {
    const lesson = createManualLesson(scope, summary, evidence, recovery);
    const total = recordLessons([lesson]).length;
    return `Recorded lesson ${lesson.fingerprint} (total stored: ${total}).`;
  },
});

export const fileSelfIssueTool = defineTool({
  name: 'file_self_issue',
  description: 'File a deduplicated, evidence-backed GitHub issue in the verified current repository.',
  schema: z.object({
    title: z.string().describe('Short descriptive issue title'),
    summary: z.string().describe('Root cause or improvement summary'),
    evidence: z.string().describe('Concrete log excerpt, stack trace, or reproduction steps'),
    journalSeq: z.number().int().positive().optional().describe('Correlated journal sequence number'),
    logExcerpt: z.string().optional().describe('Optional redacted log excerpt'),
    label: z.string().optional().describe('Triage label (default: needs-triage)'),
    dryRun: z.boolean().optional().describe('If true, return payload without creating an issue'),
  }),
  timeoutMs: 30_000,
  execute: async ({ title, summary, evidence, journalSeq, logExcerpt, label, dryRun }) => {
    const res = await fileSelfIssue({ title, summary, evidence, journalSeq, logExcerpt, label, dryRun });
    if (res.status === 'created') return `Created issue (${res.fingerprint}): ${res.url}`;
    if (res.status === 'duplicate') return `Skipped duplicate (${res.fingerprint}): already open as #${res.existingIssueNumber}`;
    if (res.status === 'dry_run') return `DRY RUN (${res.repo}, label=${res.label}, fp=${res.fingerprint}): ${res.title}`;
    return `Rejected: ${res.reason}`;
  },
});

export const evolveIssueTool = defineTool({
  name: 'evolve_issue',
  description: 'Pick one ready-for-agent issue and run dry-run planning or the bounded branch -> fix -> verify -> draft PR cycle.',
  schema: z.object({
    issueNumber: z.number().int().positive().optional().describe('Specific issue number (defaults to first open ready-for-agent issue)'),
    dryRun: z.boolean().optional().describe('If true, report target issue and branch without modifying git or GitHub (default: true)'),
    maxAttempts: z.number().int().min(1).max(3).optional().describe('Max fix attempts (default: 1)'),
  }),
  timeoutMs: 300_000,
  execute: async ({ issueNumber, dryRun, maxAttempts }) => {
    const res = await runEvolveWithAgent({
      issueNumber,
      dryRun: dryRun ?? true,
      maxAttempts,
    });
    if (res.status === 'dry_run') return `DRY RUN: would branch ${res.branch} for #${res.issue.number} (${res.issue.title})`;
    if (res.status === 'pr_opened') return `Opened draft PR ${res.prUrl} for #${res.issue.number}`;
    return `Rejected: ${res.reason}`;
  },
});

export const selfImproveTools = [recallLessonsTool, recordLessonTool, fileSelfIssueTool, evolveIssueTool];
