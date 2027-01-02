import { z } from 'zod';
import { defineTool } from '@nemesis-oss/ollama-sdk';
import { rawOllama } from '../providers.js';
import { loadConfig } from '../config.js';

export const classifyIntentTool = defineTool({
  name: 'classify_intent',
  description: 'Classify a user request into one of the provided intent categories using a calibrated System One decision (Ollama only). Returns the chosen intent + confidence.',
  schema: z.object({
    state: z.string().describe('The user request or context to classify'),
    criteria: z.record(z.string()).describe('Map of intent key -> description'),
  }),
  timeoutMs: 30_000,
  execute: async ({ state, criteria }: { state: string; criteria: Record<string, string> }) => {
    const client = rawOllama();
    if (!client) return 'classify_intent requires the Ollama provider.';
    const cfg = loadConfig();
    const model = (cfg.provider as any)?.ollama?.systemOneModel ?? cfg.provider.ollama?.defaultModel ?? 'llama3.1';
    try {
      const result = await (client as any).decision.choice({ model, state, instructions: 'Classify the primary intent.', criteria });
      return JSON.stringify(result, null, 2);
    } catch (e: any) {
      return `Intent classification failed: ${e?.message ?? e}`;
    }
  },
});
