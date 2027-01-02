import { z } from 'zod';
import { defineTool } from '@nemesis-oss/ollama-sdk';
import { rawOllama } from '../providers.js';
import { loadConfig } from '../config.js';

const PlanSchema = z.object({
  goal: z.string(),
  steps: z.array(z.object({
    id: z.number(),
    title: z.string(),
    files: z.array(z.string()).optional(),
    risk: z.enum(['low', 'medium', 'high']).optional(),
  })),
  risks: z.array(z.string()).optional(),
  tests: z.array(z.string()).optional(),
});

export const generatePlanTool = defineTool({
  name: 'generate_plan',
  description: 'Generate a structured implementation plan (steps, files, risks, tests) for a goal using a typed schema. Ollama provider only.',
  schema: z.object({ goal: z.string().describe('The goal or feature to plan') }),
  timeoutMs: 60_000,
  execute: async ({ goal }: { goal: string }) => {
    const client = rawOllama();
    if (!client) return 'generate_plan requires the Ollama provider (raw client unavailable).';
    const cfg = loadConfig();
    const model = cfg.provider.ollama?.defaultModel ?? 'llama3.1';
    try {
      const plan = await (client as any).chatWithSchema(
        { model, messages: [{ role: 'user', content: `Produce a concise implementation plan for: ${goal}` }] },
        PlanSchema,
      );
      return JSON.stringify(plan, null, 2);
    } catch (e: any) {
      return `Plan generation failed: ${e?.message ?? e}`;
    }
  },
});
