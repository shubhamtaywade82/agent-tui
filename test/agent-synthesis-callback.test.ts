import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runAgent } from '../src/agent.js';
import type { ChatMessage, LLMProvider } from '../src/providers.js';

describe('BUG-001: max-iteration synthesis emits onAssistantMessage', () => {
  test('invokes onAssistantMessage with synthesized response after hitting maxIterations', async () => {
    let calls = 0;
    const fakeProvider: LLMProvider = {
      name: 'ollama',
      defaultModel: 'fake-model',
      listModels: async () => ['fake-model'],
      chat: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            model: 'fake-model',
            toolCalls: [{ function: { name: 'calculator', arguments: { expression: '2 + 2' } } }],
          };
        }
        return { content: 'SYNTHESIZED FINAL REPORT', model: 'fake-model' };
      },
      chatStream: async () => ({ content: 'SYNTHESIZED FINAL REPORT', model: 'fake-model' }),
      generate: async () => '',
      embed: async () => [],
    };

    const committed: ChatMessage[] = [];
    const result = await runAgent('compute and summarize', [], {
      providerInstance: fakeProvider,
      model: 'fake-model',
      maxIterations: 1,
      noStream: true,
      autoSave: false,
      onAssistantMessage: (msg) => committed.push(msg),
    });

    assert.equal(result.content, 'SYNTHESIZED FINAL REPORT');
    const last = committed.at(-1);
    assert.equal(last?.role, 'assistant');
    assert.equal(last?.content, 'SYNTHESIZED FINAL REPORT');
  });
});
