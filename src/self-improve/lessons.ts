/**
 * src/self-improve/lessons.ts
 *
 * Slice 1 — Reflect & Recall:
 * Extracts structured, deduplicated, secret-redacted lessons from transcript
 * events (errors, failed/blocked/expected-fail/interrupted tools, denied or
 * timed-out approvals, cancelled runs) and persists them in
 * `.agent/brain/lessons.jsonl`. Recalls top-K relevant lessons at run start.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { TranscriptEvent } from '../transcript/types.js';
import { redactText } from '../utils/redact.js';

export type LessonKind = 'error' | 'tool_failure' | 'tool_blocked' | 'fail_expected' | 'approval_friction' | 'cancelled' | 'manual';

export interface LessonRecord {
  readonly fingerprint: string;
  readonly kind: LessonKind;
  readonly scope: string;
  readonly summary: string;
  readonly evidence: string;
  readonly journalSeq?: number;
  readonly recovery?: string;
  readonly count: number;
  readonly firstSeenAt: number;
  readonly lastSeenAt: number;
}

export const DEFAULT_LESSONS_PATH = resolve(process.cwd(), '.agent', 'brain', 'lessons.jsonl');
const MAX_SUMMARY = 220;
const MAX_EVIDENCE = 400;

export function lessonFingerprint(kind: LessonKind, scope: string, summary: string): string {
  const norm = `${kind}|${scope.toLowerCase().trim()}|${summary.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 140)}`;
  return createHash('sha256').update(norm).digest('hex').slice(0, 12);
}

function sanitize(text: string, maxLen: number): string {
  return redactText(text).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function buildLesson(
  kind: LessonKind,
  scope: string,
  summary: string,
  evidence: string,
  ts: number,
  recovery?: string,
  journalSeq?: number,
): LessonRecord {
  const cleanScope = sanitize(scope, 64) || 'general';
  const cleanSummary = sanitize(summary, MAX_SUMMARY);
  const cleanEvidence = sanitize(evidence, MAX_EVIDENCE);
  const cleanRecovery = recovery ? sanitize(recovery, MAX_SUMMARY) : undefined;
  return {
    fingerprint: lessonFingerprint(kind, cleanScope, cleanSummary),
    kind,
    scope: cleanScope,
    summary: cleanSummary,
    evidence: cleanEvidence,
    ...(journalSeq !== undefined ? { journalSeq } : {}),
    ...(cleanRecovery ? { recovery: cleanRecovery } : {}),
    count: 1,
    firstSeenAt: ts,
    lastSeenAt: ts,
  };
}

/** Extract evidence-backed lessons from a run's immutable transcript events. */
export function extractLessonsFromEvents(events: readonly TranscriptEvent[]): LessonRecord[] {
  const raw: LessonRecord[] = [];
  for (const ev of events) {
    if (ev.kind === 'error') {
      raw.push(buildLesson('error', ev.category, ev.message, ev.detail ?? ev.message, ev.timestamp, ev.recovery, ev.seq));
    } else if (
      ev.kind === 'tool' &&
      (ev.status === 'error' || ev.status === 'blocked' || ev.status === 'interrupted' || ev.status === 'fail_expected')
    ) {
      const kind: LessonKind =
        ev.status === 'blocked'
          ? 'tool_blocked'
          : ev.status === 'fail_expected'
            ? 'fail_expected'
            : 'tool_failure';
      const detail = ev.error ?? ev.result ?? `tool exited with status ${ev.status}`;
      raw.push(buildLesson(kind, ev.name, `${ev.name} ${ev.status}: ${detail}`, detail, ev.timestamp, undefined, ev.seq));
    } else if (ev.kind === 'elicitation' && (ev.choice === 'deny' || ev.choice === 'timed_out')) {
      raw.push(buildLesson('approval_friction', ev.toolName, `${ev.toolName} ${ev.choice}: ${ev.prompt}`, ev.prompt, ev.timestamp, undefined, ev.seq));
    } else if (ev.kind === 'run' && ev.phase === 'cancelled' && ev.reason) {
      raw.push(buildLesson('cancelled', ev.runId ?? 'run', `run cancelled: ${ev.reason}`, ev.reason, ev.timestamp, undefined, ev.seq));
    }
  }
  return mergeLessons([], raw);
}

/** Merge new lessons into existing ones by fingerprint, incrementing counts. */
export function mergeLessons(existing: readonly LessonRecord[], incoming: readonly LessonRecord[]): LessonRecord[] {
  const byFp = new Map<string, LessonRecord>();
  for (const l of existing) byFp.set(l.fingerprint, l);
  for (const next of incoming) {
    const prev = byFp.get(next.fingerprint);
    if (!prev) {
      byFp.set(next.fingerprint, next);
      continue;
    }
    byFp.set(next.fingerprint, {
      ...prev,
      count: prev.count + next.count,
      firstSeenAt: Math.min(prev.firstSeenAt, next.firstSeenAt),
      lastSeenAt: Math.max(prev.lastSeenAt, next.lastSeenAt),
      journalSeq: next.journalSeq ?? prev.journalSeq,
      recovery: next.recovery ?? prev.recovery,
      evidence: next.lastSeenAt >= prev.lastSeenAt ? next.evidence : prev.evidence,
    });
  }
  return [...byFp.values()].sort((a, b) => b.lastSeenAt - a.lastSeenAt || b.count - a.count);
}

export function loadLessons(filePath = DEFAULT_LESSONS_PATH): LessonRecord[] {
  if (!existsSync(filePath)) return [];
  try {
    return readFileSync(filePath, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line) as LessonRecord);
  } catch {
    return [];
  }
}

export function saveLessons(lessons: readonly LessonRecord[], filePath = DEFAULT_LESSONS_PATH): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const body = lessons.map((l) => JSON.stringify(l)).join('\n');
  writeFileSync(filePath, body ? `${body}\n` : '', 'utf8');
}

export function recordLessons(incoming: readonly LessonRecord[], filePath = DEFAULT_LESSONS_PATH): LessonRecord[] {
  if (incoming.length === 0) return loadLessons(filePath);
  const merged = mergeLessons(loadLessons(filePath), incoming);
  saveLessons(merged, filePath);
  return merged;
}

export function createManualLesson(scope: string, summary: string, evidence: string, recovery?: string): LessonRecord {
  return buildLesson('manual', scope, summary, evidence, Date.now(), recovery);
}

const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'when', 'what', 'have', 'does']);

function tokenize(text: string): Set<string> {
  const tokens = text.toLowerCase().split(/[^a-z0-9_]+/).filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  return new Set(tokens);
}

/** Rank and return top-K lessons relevant to a prompt (keyword overlap + frequency). */
export function recallRelevantLessons(
  prompt: string,
  lessons: readonly LessonRecord[],
  limit = 5,
): LessonRecord[] {
  if (lessons.length === 0 || limit <= 0) return [];
  const qTokens = tokenize(prompt);
  const scored = lessons.map((lesson) => {
    const lTokens = tokenize(`${lesson.scope} ${lesson.summary} ${lesson.recovery ?? ''}`);
    let overlap = 0;
    for (const t of qTokens) if (lTokens.has(t)) overlap += 1;
    const score = overlap * 3 + Math.min(lesson.count, 5) * 0.4;
    return { lesson, overlap, score };
  });
  return scored
    .filter((s) => qTokens.size === 0 || s.overlap > 0 || s.lesson.count >= 2)
    .sort((a, b) => b.score - a.score || b.lesson.lastSeenAt - a.lesson.lastSeenAt)
    .slice(0, limit)
    .map((s) => s.lesson);
}

export function formatLessonsForPrompt(lessons: readonly LessonRecord[]): string {
  if (lessons.length === 0) return '';
  const lines = lessons.map((l) => {
    const seq = l.journalSeq !== undefined ? ` #${l.journalSeq}` : '';
    const hint = l.recovery ? ` → Fix: ${l.recovery}` : '';
    return `- [${l.kind}:${l.scope} x${l.count}${seq}] ${l.summary}${hint}`;
  });
  return `RECALLED LESSONS (from past runs — avoid repeating these failures):\n${lines.join('\n')}`;
}
