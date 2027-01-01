import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NexumRuntimeAdapter } from '../src/runtime/nexum-adapter.js';
import type { RuntimeEvent } from '../src/runtime/adapter.js';
import { json, startStubServer } from './helpers/stub-http.js';

test('NexumRuntimeAdapter starts a run, streams SSE events, resolves approval, and cancels', async () => {
  const srv = await startStubServer((req) => {
    if (req.method === 'POST' && req.path === '/sessions') return json({ id: 'ses-1' });
    if (req.method === 'POST' && req.path === '/sessions/ses-1/runs') return json({ id: 'run-1', status: 'running' });
    if (req.method === 'GET' && req.path === '/runs/run-1/events') {
      const sse = [
        `data: ${JSON.stringify({ type: 'token', delta: 'hello ' })}\n\n`,
        `data: ${JSON.stringify({ type: 'approval_requested', interaction: { id: 'int-1', tool: 'run_shell', summary: 'npm test', args: { command: 'npm test' } } })}\n\n`,
        `data: ${JSON.stringify({ type: 'run_completed', sessionId: 'ses-1', output: { content: 'hello done' } })}\n\n`,
      ].join('');
      return { headers: { 'content-type': 'text/event-stream' }, body: sse };
    }
    if (req.method === 'POST' && req.path === '/runs/run-1/interactions/int-1/resolve') return json({ ok: true });
    if (req.method === 'POST' && req.path === '/runs/run-1/cancel') return json({ cancelled: true });
    return json({ error: 'not found' }, 404);
  });

  try {
    const adapter = new NexumRuntimeAdapter({ baseUrl: srv.baseUrl, token: 'tok-test' });
    const events: RuntimeEvent[] = [];
    const approvedTools: string[] = [];
    const result = await adapter.startRun({
      prompt: 'run checks',
      history: [],
      onEvent: (ev) => events.push(ev),
      onApproveTool: async (name) => { approvedTools.push(name); return 'allow_once'; },
    });

    assert.equal(result.sessionId, 'ses-1');
    assert.equal(result.runId, 'run-1');
    assert.deepEqual(approvedTools, ['run_shell']);
    assert.ok(events.some((e) => e.type === 'token' && e.delta === 'hello '));
    assert.ok(events.some((e) => e.type === 'approval_request' && e.id === 'int-1'));
    assert.ok(events.some((e) => e.type === 'run_done' && e.content === 'hello done'));

    const resolveReq = srv.requests.find((r) => r.path === '/runs/run-1/interactions/int-1/resolve');
    assert.ok(resolveReq);
    assert.equal(resolveReq!.headers.authorization, 'Bearer tok-test');
    assert.deepEqual(JSON.parse(resolveReq!.body.toString('utf8')), { approved: true });

    assert.equal(await adapter.cancelRun('run-1'), true);
  } finally {
    await srv.close();
  }
});

test('NexumRuntimeAdapter propagates HTTP errors with status code', async () => {
  const srv = await startStubServer(() => json({ error: 'conflict' }, 409));
  try {
    const adapter = new NexumRuntimeAdapter({ baseUrl: srv.baseUrl });
    await assert.rejects(
      adapter.startRun({ sessionId: 'ses-busy', prompt: 'hi', history: [], onEvent: () => {} }),
      (err: Error & { status?: number }) => err.status === 409,
    );
  } finally {
    await srv.close();
  }
});
