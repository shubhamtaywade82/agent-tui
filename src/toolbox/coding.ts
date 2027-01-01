/**
 * Core surgical coding tools — exact search/replace editing with unified diff
 * preview, ripgrep search, and glob file discovery. Kept local (no MCP spawn)
 * and confined to the workspace via the helpers in `./files.ts`.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { z } from 'zod';
import { defineTool } from '@nemesis-oss/ollama-sdk';
import { log } from '../logger.js';
import { resolveReadable, resolveWorkspaceTarget } from './files.js';
import { runProcess, sandboxEnv } from './process.js';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage']);
const MAX_DIFF_LINES = 40;

/** Build a compact before/after diff preview for tool outputs and approval cards. */
export function formatEditDiff(path: string, target: string, replacement: string): string {
  const before = target.split('\n').slice(0, MAX_DIFF_LINES / 2).map((l) => `- ${l}`);
  const after = replacement.split('\n').slice(0, MAX_DIFF_LINES / 2).map((l) => `+ ${l}`);
  return `--- ${path}\n+++ ${path}\n${[...before, ...after].join('\n')}`;
}

function globToRegex(pattern: string): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === '*' && pattern[i + 1] === '*') {
      re += pattern[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += pattern[i + 2] === '/' ? 2 : 1;
    } else if (ch === '*') {
      re += '[^/]*';
    } else if (ch === '?') {
      re += '[^/]';
    } else {
      re += /[.+^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch;
    }
  }
  return new RegExp(`^${re}$`);
}

function walkGlob(dir: string, root: string, matcher: RegExp, limit: number, out: string[]): void {
  if (out.length >= limit) return;
  let entries: string[];
  try { entries = readdirSync(dir); } catch { return; }
  for (const entry of entries) {
    if (out.length >= limit) return;
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    let stat;
    try { stat = statSync(full); } catch { continue; }
    if (stat.isDirectory()) {
      walkGlob(full, root, matcher, limit, out);
      continue;
    }
    const rel = relative(root, full).replace(/\\/g, '/');
    if (matcher.test(rel)) out.push(rel);
  }
}

export const editFileTool = defineTool({
  name: 'edit_file',
  description: 'Replace an exact text block in an existing file inside the workspace. Fails if the target is missing or ambiguous (unless replaceAll=true). Returns a diff preview.',
  schema: z.object({
    path: z.string().describe('Workspace file path to edit'),
    target: z.string().min(1).describe('Exact existing text to replace'),
    replacement: z.string().describe('Replacement text'),
    replaceAll: z.boolean().optional().describe('Replace every occurrence instead of requiring a unique match'),
  }),
  timeoutMs: 10_000,
  execute: async ({ path, target, replacement, replaceAll }) => {
    const abs = resolveWorkspaceTarget(path);
    if (!abs) return `Refused: outside the workspace: ${path}`;
    if (!existsSync(abs)) return `File not found: ${path}`;
    const current = readFileSync(abs, 'utf8');
    const occurrences = current.split(target).length - 1;
    if (occurrences === 0) return `Target text not found in ${path}. Read the file and match whitespace exactly.`;
    if (occurrences > 1 && !replaceAll) {
      return `Target text matches ${occurrences} times in ${path}. Include more surrounding context or set replaceAll=true.`;
    }
    const updated = replaceAll ? current.replaceAll(target, replacement) : current.replace(target, () => replacement);
    writeFileSync(abs, updated, 'utf8');
    log.info('edit_file', { path: abs, occurrences: replaceAll ? occurrences : 1 });
    return `Edited ${path} (${replaceAll ? occurrences : 1} replacement${occurrences > 1 && replaceAll ? 's' : ''}):\n${formatEditDiff(path, target, replacement)}`;
  },
});

export const grepTool = defineTool({
  name: 'grep',
  description: 'Search files in the workspace using ripgrep (rg). Returns matching file:line:text entries.',
  schema: z.object({
    pattern: z.string().min(1).describe('Regex or literal search pattern'),
    path: z.string().optional().describe('Subdirectory or file to search (default cwd)'),
    glob: z.string().optional().describe('Optional file glob filter, e.g. "*.ts"'),
    maxResults: z.number().int().min(1).max(200).optional().describe('Max matching lines (default 50)'),
  }),
  timeoutMs: 15_000,
  execute: async ({ pattern, path, glob, maxResults }) => {
    const target = resolveReadable(path ?? '.');
    if (!target) return `Refused: outside the workspace: ${path}`;
    const limit = maxResults ?? 50;
    const args = ['--no-heading', '--line-number', '--color', 'never', '--max-count', String(limit)];
    if (glob) args.push('--glob', glob);
    args.push('--', pattern, target);
    const r = await runProcess('rg', args, { timeoutMs: 12_000, maxBufferBytes: 1024 * 1024, env: sandboxEnv() });
    if (r.exitCode === 1) return `No matches for "${pattern}"`;
    if (r.exitCode !== 0) return `grep failed: ${r.stderr.trim() || r.errorMessage || `exit ${r.exitCode}`}`;
    const lines = r.stdout.trim().split('\n').slice(0, limit);
    const root = resolveReadable('.') ?? process.cwd();
    return lines.map((l) => (l.startsWith(root) ? l.slice(root.length + 1) : l)).join('\n');
  },
});

export const globTool = defineTool({
  name: 'glob',
  description: 'Find workspace files matching a glob pattern (e.g. "src/**/*.ts", "test/*.test.ts").',
  schema: z.object({
    pattern: z.string().min(1).describe('Glob pattern relative to path'),
    path: z.string().optional().describe('Root directory (default cwd)'),
    maxResults: z.number().int().min(1).max(500).optional().describe('Max returned paths (default 100)'),
  }),
  timeoutMs: 10_000,
  execute: async ({ pattern, path, maxResults }) => {
    const root = resolveReadable(path ?? '.');
    if (!root) return `Refused: outside the workspace: ${path}`;
    if (!existsSync(root)) return `Path not found: ${path}`;
    const matches: string[] = [];
    walkGlob(root, root, globToRegex(pattern), maxResults ?? 100, matches);
    matches.sort();
    return matches.length ? matches.join('\n') : `No files matched "${pattern}"`;
  },
});

export const codingTools = [editFileTool, grepTool, globTool];
