import { z } from 'zod';
import { defineTool } from '@nemesis-oss/ollama-sdk';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

const BRAIN_DIR = resolve(process.cwd(), '.agent', 'brain');

function ensureDir() { if (!existsSync(BRAIN_DIR)) mkdirSync(BRAIN_DIR, { recursive: true }); }

export const brainTool = defineTool({
  name: 'brain',
  description: 'Persistent project knowledge wiki (Workspace Brain). Actions: list, read, write, search. Stores markdown pages under .agent/brain/.',
  schema: z.object({
    action: z.enum(['list', 'read', 'write', 'search']).describe('Operation'),
    page: z.string().optional().describe('Page name (without .md) for read/write'),
    content: z.string().optional().describe('Markdown content for write'),
    query: z.string().optional().describe('Search query for search'),
  }),
  timeoutMs: 30_000,
  execute: async ({ action, page, content, query }) => {
    ensureDir();
    if (action === 'list') {
      const files = readdirSync(BRAIN_DIR).filter((f) => f.endsWith('.md'));
      return files.length ? files.map((f) => f.replace(/\.md$/, '')).join('\n') : '[empty brain]';
    }
    if (action === 'read') {
      if (!page) return 'page required';
      const p = join(BRAIN_DIR, `${page}.md`);
      if (!existsSync(p)) return `not found: ${page}`;
      return readFileSync(p, 'utf8');
    }
    if (action === 'write') {
      if (!page || content === undefined) return 'page and content required';
      writeFileSync(join(BRAIN_DIR, `${page}.md`), content, 'utf8');
      // update index
      const idx = join(BRAIN_DIR, 'index.md');
      const existing = existsSync(idx) ? readFileSync(idx, 'utf8') : '# Brain index\n';
      if (!existing.includes(`- ${page}`)) writeFileSync(idx, existing + `- ${page}\n`, 'utf8');
      return `wrote ${page}`;
    }
    if (action === 'search') {
      if (!query) return 'query required';
      const q = query.toLowerCase();
      const hits: string[] = [];
      for (const f of readdirSync(BRAIN_DIR).filter((x) => x.endsWith('.md'))) {
        const txt = readFileSync(join(BRAIN_DIR, f), 'utf8');
        if (txt.toLowerCase().includes(q)) hits.push(f.replace(/\.md$/, ''));
      }
      return hits.length ? hits.join('\n') : 'no matches';
    }
    return 'unknown action';
  },
});
