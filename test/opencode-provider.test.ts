import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasCredential, loadConfig } from '../src/config.js';
import { OpenCodeProvider } from '../src/opencode-provider.js';
import { getProviderAsync, resetProvider } from '../src/providers.js';
import { redactText } from '../src/utils/redact.js';
import { chatCompletion, json, startStubServer, withEnv } from './helpers/stub-http.js';

function goCatalog(baseUrl: string) {
  return {
    object: 'list',
    data: [
      {
        id: 'paid-model',
        object: 'model',
        created: 0,
        owned_by: 'opencode',
        type: 'chat',
        cost: { text: { input: { price: 1 }, output: { price: 2 } } },
        capabilities: { tools: { supported: true } },
        api: { 'chat-completions': { base_url: `${baseUrl}/inference/go/openai/v1` } },
        go: { monthly_usage: 100 },
      },
      {
        id: 'go-free-model',
        object: 'model',
        created: 0,
        owned_by: 'opencode',
        type: 'chat',
        cost: { text: { input: { price: 0 }, output: { price: 0 } } },
        capabilities: { tools: { supported: true } },
        api: { 'chat-completions': { base_url: `${baseUrl}/inference/go/openai/v1` } },
      },
      {
        id: 'embed-model',
        object: 'model',
        created: 0,
        owned_by: 'opencode',
        type: 'embeddings',
        cost: { text: { input: { price: 0 }, output: { price: 0 } } },
      },
    ],
  };
}

function generalCatalog(baseUrl: string) {
  return {
    object: 'list',
    data: [
      {
        id: 'zen-free-model',
        object: 'model',
        created: 0,
        owned_by: 'opencode',
        type: 'chat',
        cost: { text: { input: { price: 0 }, output: { price: 0 } } },
        capabilities: { tools: { supported: true } },
        api: { 'chat-completions': { base_url: `${baseUrl}/inference/openai/v1` } },
      },
      {
        id: 'responses-only-free',
        object: 'model',
        created: 0,
        owned_by: 'opencode',
        type: 'chat',
        cost: { text: { input: { price: 0 }, output: { price: 0 } } },
        api: { responses: { base_url: `${baseUrl}/inference/openai/v1` } },
      },
    ],
  };
}

function makeProvider(baseUrl: string, overrides: Record<string, string | undefined> = {}) {
  return withEnv(
    {
      AGENT_LOG_LEVEL: 'silent',
      AGENT_PROVIDER: 'opencode',
      OPENCODE_API_KEY: 'oc_sk_key_one_1234',
      OPENCODE_API_KEY_2: 'oc_sk_key_two_5678',
      OPENCODE_BASE_URL: `${baseUrl}/inference/go`,
      OPENCODE_FREE_CATALOG_URL: `${baseUrl}/inference/v1/models`,
      OPENCODE_ROUTING: 'free-first',
      OPENCODE_USE_FREE_MODELS: 'true',
      OPENCODE_MODEL: 'auto',
      OPENCODE_MODELS: undefined,
      OPENCODE_COOLDOWN_MS: '5000',
      ...overrides,
    },
    () => {
      resetProvider();
      const cfg = loadConfig();
      assert.equal(hasCredential('opencode', cfg), true);
      return new OpenCodeProvider(cfg);
    },
  );
}

test('OpenCode provider requires OPENCODE_API_KEY', async () => {
  await assert.rejects(
    withEnv({ AGENT_LOG_LEVEL: 'silent', AGENT_PROVIDER: 'opencode', OPENCODE_API_KEY: undefined, OPENCODE_API_KEY_2: undefined }, async () => {
      resetProvider();
      return getProviderAsync(loadConfig());
    }),
    /requires OPENCODE_API_KEY/,
  );
});

test('discovers all free chat-completions models across Go and general catalogs', async () => {
  let srv!: Awaited<ReturnType<typeof startStubServer>>;
  srv = await startStubServer((req) => {
    if (req.path === '/inference/go/v1/models') return json(goCatalog(srv.baseUrl));
    if (req.path === '/inference/v1/models') return json(generalCatalog(srv.baseUrl));
    return json({ error: 'unexpected' }, 500);
  });
  try {
    const provider = await makeProvider(srv.baseUrl);
    const free = await provider.listFreeModels();
    assert.deepEqual(free.map((m) => m.id), ['go-free-model', 'zen-free-model']);
    const all = await provider.listModels();
    assert.deepEqual(all, ['go-free-model', 'zen-free-model', 'paid-model']);
  } finally {
    await srv.close();
  }
});

test('routes concurrent requests across both API keys with distinct session headers', async () => {
  let srv!: Awaited<ReturnType<typeof startStubServer>>;
  srv = await startStubServer(async (req) => {
    if (req.path === '/inference/go/v1/models') return json(goCatalog(srv.baseUrl));
    if (req.path === '/inference/v1/models') return json(generalCatalog(srv.baseUrl));
    await new Promise((r) => setTimeout(r, 40));
    return json(chatCompletion({ content: `ok:${req.headers.authorization}` }));
  });
  try {
    const provider = await makeProvider(srv.baseUrl);
    await provider.discoverModels();
    const [a, b] = await Promise.all([
      provider.chat({ messages: [{ role: 'user', content: 'task a' }], sessionId: 'ses_a' }),
      provider.chat({ messages: [{ role: 'user', content: 'task b' }], sessionId: 'ses_b' }),
    ]);
    const auths = new Set([a.content, b.content]);
    assert.equal(auths.size, 2);
    const chatReqs = srv.requests.filter((r) => r.path.endsWith('/chat/completions'));
    assert.deepEqual(chatReqs.map((r) => r.headers['x-opencode-session']).sort(), ['ses_a', 'ses_b']);
    assert.equal(a.model, 'go-free-model');
  } finally {
    await srv.close();
  }
});

test('fails over from rate-limited key1 (429) to key2 and skips exhausted allowanceGuard', async () => {
  let srv!: Awaited<ReturnType<typeof startStubServer>>;
  srv = await startStubServer((req) => {
    if (req.path === '/inference/go/v1/models') return json(goCatalog(srv.baseUrl));
    if (req.path === '/inference/v1/models') return json({ object: 'list', data: [] });
    if (req.path === '/inference/go/v1/usage') {
      return json({
        usage: {
          rolling: { status: 'ok', percent: 10, resetsAt: '2027-01-01T12:00:00Z' },
          weekly: { status: 'ok', percent: 20, resetsAt: '2027-01-04T00:00:00Z' },
          monthly: { status: 'rate-limited', percent: 100, resetsAt: '2027-02-01T00:00:00Z' },
        },
      });
    }
    if (req.headers.authorization === 'Bearer oc_sk_key_one_1234') {
      return json({ error: { message: 'rate limit' } }, 429);
    }
    return json(chatCompletion({ content: 'served-by-key2' }));
  });
  try {
    const provider = await makeProvider(srv.baseUrl);
    const res = await provider.chat({ messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(res.content, 'served-by-key2');
    assert.equal(provider.poolStatus().find((s) => s.id === 'key1')?.coolingDown, true);
    assert.equal(provider.poolStatus().find((s) => s.id === 'key2')?.coolingDown, false);
  } finally {
    await srv.close();
  }
});

test('disables key1 on 401 and falls over to next free model on 403', async () => {
  let srv!: Awaited<ReturnType<typeof startStubServer>>;
  srv = await startStubServer((req) => {
    if (req.path === '/inference/go/v1/models') return json(goCatalog(srv.baseUrl));
    if (req.path === '/inference/v1/models') return json(generalCatalog(srv.baseUrl));
    if (req.headers.authorization === 'Bearer oc_sk_key_one_1234') {
      return json({ error: { message: 'invalid api key' } }, 401);
    }
    const body = JSON.parse(req.body.toString('utf8')) as { model: string };
    if (body.model === 'go-free-model') {
      return json({ error: { message: 'model forbidden' } }, 403);
    }
    return json(chatCompletion({ content: `ok:${body.model}` }));
  });
  try {
    const provider = await makeProvider(srv.baseUrl);
    const res = await provider.chat({ messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(res.content, 'ok:zen-free-model');
    assert.equal(res.model, 'zen-free-model');
    assert.equal(provider.poolStatus().find((s) => s.id === 'key1')?.disabled, true);
  } finally {
    await srv.close();
  }
});

test('streams content, reasoning_details, and fragmented tool calls', async () => {
  const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
    `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'go-free-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  const sse = [
    chunk({ reasoning_details: [{ text: 'step1 ' }, { text: 'step2' }] }),
    chunk({ content: 'Hi ' }),
    chunk({ content: 'there' }),
    chunk({ tool_calls: [{ index: 0, id: 'tc_1', type: 'function', function: { name: 'calc', arguments: '{"x":' } }] }),
    chunk({ tool_calls: [{ index: 0, function: { arguments: '42}' } }] }),
    chunk({}, 'tool_calls'),
    'data: [DONE]\n\n',
  ].join('');
  let srv!: Awaited<ReturnType<typeof startStubServer>>;
  srv = await startStubServer((req) => {
    if (req.path === '/inference/go/v1/models') return json(goCatalog(srv.baseUrl));
    if (req.path === '/inference/v1/models') return json({ object: 'list', data: [] });
    return { headers: { 'content-type': 'text/event-stream' }, body: sse };
  });
  try {
    const provider = await makeProvider(srv.baseUrl);
    const tokens: string[] = [];
    const thoughts: string[] = [];
    const res = await provider.chatStream(
      { messages: [{ role: 'user', content: 'hi' }] },
      { onToken: (d) => tokens.push(d), onThinking: (d) => thoughts.push(d) },
    );
    assert.equal(res.content, 'Hi there');
    assert.equal(res.thinking, 'step1 step2');
    assert.deepEqual(tokens, ['Hi ', 'there']);
    assert.deepEqual(thoughts, ['step1 step2']);
    assert.deepEqual(res.tool_calls, [{ id: 'tc_1', function: { name: 'calc', arguments: { x: 42 } } }]);
  } finally {
    await srv.close();
  }
});

test('redactText masks OpenCode oc_sk_ API keys', () => {
  assert.equal(redactText('Authorization failed for oc_sk_abcd1234EFGH5678'), 'Authorization failed for ***');
});

test('auto-free strictly uses Go unlimited free models only', async () => {
  const seen: string[] = [];
  let srv!: Awaited<ReturnType<typeof startStubServer>>;
  srv = await startStubServer((req) => {
    if (req.path === '/inference/go/v1/models') return json(goCatalog(srv.baseUrl));
    if (req.path === '/inference/v1/models') return json(generalCatalog(srv.baseUrl));
    const body = JSON.parse(req.body.toString('utf8')) as { model: string };
    seen.push(body.model);
    return json({ error: { message: 'model forbidden' } }, 403);
  });
  try {
    const provider = await makeProvider(srv.baseUrl, { OPENCODE_ROUTING: 'auto-free', OPENCODE_MODEL: 'auto' });
    await assert.rejects(() => provider.chat({ messages: [{ role: 'user', content: 'hi' }] }));
    assert.deepEqual(seen, ['go-free-model']);
    assert.ok(!seen.includes('zen-free-model'));
    assert.ok(!seen.includes('paid-model'));
  } finally {
    await srv.close();
  }
});

test('explicit model auto-free overrides free-first and only calls Go unlimited free models', async () => {
  const seen: string[] = [];
  let srv!: Awaited<ReturnType<typeof startStubServer>>;
  srv = await startStubServer((req) => {
    if (req.path === '/inference/go/v1/models') return json(goCatalog(srv.baseUrl));
    if (req.path === '/inference/v1/models') return json(generalCatalog(srv.baseUrl));
    const body = JSON.parse(req.body.toString('utf8')) as { model: string };
    seen.push(body.model);
    return json({ error: { message: 'model forbidden' } }, 403);
  });
  try {
    const provider = await makeProvider(srv.baseUrl, { OPENCODE_ROUTING: 'free-first', OPENCODE_MODEL: 'auto' });
    await assert.rejects(() => provider.chat({ model: 'auto-free', messages: [{ role: 'user', content: 'hi' }] }));
    assert.deepEqual(seen, ['go-free-model']);
    assert.ok(!seen.includes('zen-free-model'));
    assert.ok(!seen.includes('paid-model'));
  } finally {
    await srv.close();
  }
});

test('auto tries all paid models first and falls back to free models', async () => {
  const seen: string[] = [];
  let srv!: Awaited<ReturnType<typeof startStubServer>>;
  srv = await startStubServer((req) => {
    if (req.path === '/inference/go/v1/models') return json(goCatalog(srv.baseUrl));
    if (req.path === '/inference/v1/models') return json(generalCatalog(srv.baseUrl));
    const body = JSON.parse(req.body.toString('utf8')) as { model: string };
    seen.push(body.model);
    if (body.model === 'paid-model') return json({ error: { message: 'quota exhausted' } }, 403);
    return json(chatCompletion({ content: `ok:${body.model}` }));
  });
  try {
    const provider = await makeProvider(srv.baseUrl, { OPENCODE_ROUTING: 'auto', OPENCODE_MODEL: 'auto' });
    const res = await provider.chat({ messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(res.model, 'go-free-model');
    assert.equal(res.content, 'ok:go-free-model');
    assert.deepEqual(seen, ['paid-model', 'go-free-model']);
  } finally {
    await srv.close();
  }
});

test('aborting chatStream does not leave an unhandled finalResult rejection', async () => {
  const { createServer } = await import('node:http');
  const unhandled: unknown[] = [];
  const onUnhandled = (err: unknown) => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);
  const srv = createServer((req, res) => {
    const port = (srv.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    if (req.url === '/inference/go/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(goCatalog(baseUrl)));
      return;
    }
    if (req.url === '/inference/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(generalCatalog(baseUrl)));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"hel"}}]}\n\n');
    // Keep SSE stream open until client aborts.
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    const provider = await makeProvider(baseUrl);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 50);
    await assert.rejects(() => provider.chatStream({ messages: [{ role: 'user', content: 'hi' }], signal: ac.signal }));
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(unhandled.length, 0, `unexpected unhandledRejection: ${String(unhandled[0])}`);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    srv.close();
  }
});
