import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NexumRuntimeAdapter } from '../src/runtime/nexum-adapter.js';
import type { RuntimeEvent } from '../src/runtime/adapter.js';
import { json, startStubServer } from './helpers/stub-http.js';

function sseFrame(seq: number, type: string, payload: Record<string, unknown>): string {
  return `id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify({ seq, type, ...payload })}\n\n`;
}

test('NexumRuntimeAdapter speaks Nexum Protocol v1.0.0 ({ run }, dotted SSE, approvals, cancel)', async () => {
  const srv = await startStubServer((req) => {
    if (req.method === 'POST' && req.path === '/sessions') return json({ id: 'ses-1', createdAt: 1 }, 201);
    if (req.method === 'POST' && req.path === '/sessions/ses-1/runs') {
      return json({ run: { id: 'run-1', sessionId: 'ses-1', status: 'queued', goal: 'run checks', createdAt: 2 } }, 201);
    }
    if (req.method === 'GET' && req.path === '/runs/run-1/events') {
      const sse = [
        sseFrame(1, 'thought.delta', { runId: 'run-1', text: 'checking', ts: 3 }),
        sseFrame(2, 'answer.delta', { runId: 'run-1', text: 'hello ', ts: 4 }),
        sseFrame(3, 'tool.started', { runId: 'run-1', callId: 'c1', name: 'run_shell', args: { command: 'npm test' }, ts: 5 }),
        sseFrame(4, 'tool.completed', { runId: 'run-1', callId: 'c1', name: 'run_shell', result: { ok: true, out: 'ok' }, ts: 6 }),
        sseFrame(5, 'run.approval.required', { runId: 'run-1', interactionId: 'int-1', title: 'Run shell', summary: 'npm test', tool: 'run_shell', ts: 7 }),
        sseFrame(6, 'run.completed', { runId: 'run-1', output: { format: 'markdown', content: 'hello done' }, ts: 8 }),
      ].join('');
      return { headers: { 'content-type': 'text/event-stream' }, body: sse };
    }
    if (req.method === 'POST' && req.path === '/runs/run-1/interactions/int-1/resolve') return json({ resolved: true });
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
    assert.equal(result.messages.at(-1)?.content, 'hello done');
    assert.deepEqual(approvedTools, ['run_shell']);
    assert.ok(events.some((e) => e.type === 'thinking' && e.delta === 'checking'));
    assert.ok(events.some((e) => e.type === 'token' && e.delta === 'hello '));
    assert.ok(events.some((e) => e.type === 'tool_call' && e.name === 'run_shell'));
    assert.ok(events.some((e) => e.type === 'tool_result' && e.name === 'run_shell' && e.success === true));
    assert.ok(events.some((e) => e.type === 'approval_request' && e.id === 'int-1' && e.preview === 'npm test'));
    assert.ok(events.some((e) => e.type === 'run_done' && e.sessionId === 'ses-1' && e.content === 'hello done'));

    const runReq = srv.requests.find((r) => r.path === '/sessions/ses-1/runs');
    assert.deepEqual(JSON.parse(runReq!.body.toString('utf8')), { goal: 'run checks', interactive: true });

    const resolveReq = srv.requests.find((r) => r.path === '/runs/run-1/interactions/int-1/resolve');
    assert.ok(resolveReq);
    assert.equal(resolveReq!.headers.authorization, 'Bearer tok-test');
    assert.deepEqual(JSON.parse(resolveReq!.body.toString('utf8')), { approved: true });

    assert.equal(await adapter.cancelRun('run-1'), true);
  } finally {
    await srv.close();
  }
});

test('NexumRuntimeAdapter sends Last-Event-ID and deduplicates replayed events', async () => {
  const srv = await startStubServer((req) => {
    if (req.method === 'GET' && req.path === '/runs/run-2/events') {
      const sse = [
        sseFrame(2, 'answer.delta', { runId: 'run-2', text: 'dup ', ts: 1 }),
        sseFrame(3, 'answer.delta', { runId: 'run-2', text: 'fresh', ts: 2 }),
        sseFrame(3, 'answer.delta', { runId: 'run-2', text: 'dup-again', ts: 3 }),
        sseFrame(4, 'run.completed', { runId: 'run-2', output: { format: 'text', content: 'fresh' }, ts: 4 }),
      ].join('');
      return { headers: { 'content-type': 'text/event-stream' }, body: sse };
    }
    return json({ error: 'not found' }, 404);
  });

  try {
    const adapter = new NexumRuntimeAdapter({ baseUrl: srv.baseUrl });
    const tokens: string[] = [];
    const content = await adapter.followRunEvents('run-2', {
      afterSeq: 2,
      onEvent: (ev) => { if (ev.type === 'token') tokens.push(ev.delta); },
    });
    assert.equal(srv.requests[0]!.headers['last-event-id'], '2');
    assert.deepEqual(tokens, ['fresh']);
    assert.equal(content, 'fresh');
  } finally {
    await srv.close();
  }
});

test('NexumRuntimeAdapter maps run.failed and propagates HTTP 409 Conflict', async () => {
  const srv = await startStubServer((req) => {
    if (req.method === 'POST' && req.path === '/sessions/ses-busy/runs') {
      return json({ error: 'run_in_progress', runId: 'run-active' }, 409);
    }
    if (req.method === 'GET' && req.path === '/runs/run-fail/events') {
      return {
        headers: { 'content-type': 'text/event-stream' },
        body: sseFrame(1, 'run.failed', { runId: 'run-fail', error: 'sandbox denied', ts: 1 }),
      };
    }
    return json({ error: 'not found' }, 404);
  });
  try {
    const adapter = new NexumRuntimeAdapter({ baseUrl: srv.baseUrl });
    await assert.rejects(
      adapter.startRun({ sessionId: 'ses-busy', prompt: 'hi', history: [], onEvent: () => {} }),
      (err: Error & { status?: number }) => err.status === 409,
    );
    const errors: string[] = [];
    await adapter.followRunEvents('run-fail', {
      onEvent: (ev) => { if (ev.type === 'error') errors.push(ev.message); },
    });
    assert.deepEqual(errors, ['sandbox denied']);
  } finally {
    await srv.close();
  }
});
