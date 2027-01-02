import { z } from 'zod';
import { defineTool } from '@nemesis-oss/ollama-sdk';
import { getProviderAsync } from '../providers.js';
import { loadConfig } from '../config.js';
import { runVerification } from './verify.js';

export const orchestrateTool = defineTool({
  name: 'orchestrate',
  description: 'Run a multi-stage pipeline (Plan -> Build -> Verify) for a goal using the configured provider, returning a combined report.',
  schema: z.object({ goal: z.string().describe('The goal to orchestrate') }),
  timeoutMs: 300_000,
  execute: async ({ goal }: { goal: string }) => {
    const provider = await getProviderAsync();
    const cfg = loadConfig();
    const model = cfg.provider[cfg.provider.active]?.defaultModel;
    const out: string[] = [];

    out.push('## Stage 1: Plan');
    const planRes = await provider.chat({ model, messages: [{ role: 'user', content: `Produce a concise implementation plan for: ${goal}` }], noTools: true } as any);
    const plan = planRes.content ?? '';
    out.push(plan);

    out.push('\n## Stage 2: Build');
    const buildRes = await provider.chat({ model, messages: [{ role: 'user', content: `Implement the following plan. Return only the code changes summary.\n\nPLAN:\n${plan}` }], noTools: true } as any);
    out.push(buildRes.content ?? '');

    out.push('\n## Stage 3: Verify');
    const report = await runVerification();
    out.push(`passed=${report.passed}`);
    for (const c of report.checks) out.push(`- ${c.id}: ${c.passed ? 'PASS' : 'FAIL'} (${c.durationMs}ms) ${c.summary}`);
    if (report.diffStat) out.push(`\nDiff:\n${report.diffStat}`);

    return out.join('\n');
  },
});