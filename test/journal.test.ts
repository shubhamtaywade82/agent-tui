import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  buildSimpleDiff,
  computeActivityProjection,
  computeDiffStats,
  createExecutionJournal,
  createJournaledCallbacks,
  createRunControlState,
  createTranscriptCallbacks,
  dequeueMessage,
  enqueueMessage,
  exportJournalJson,
  exportTranscriptMarkdown,
  initialTranscriptState,
  makeAssistantEvent,
  makeContextUpdateEvent,
  makeElicitationEvent,
  makeElicitationResolutionPatch,
  makeErrorEvent,
  makeFileOpEvent,
  makeModelRouteEvent,
  makeNoteEvent,
  makePhaseEvent,
  makePlanEvent,
  makePlanStatusPatch,
  makeRunEvent,
  makeSkillEvent,
  makeSubagentEvent,
  makeToolEvent,
  makeToolResultPatch,
  makeTurnEvent,
  makeUsageEvent,
  makeUserEvent,
  parseJournalJsonl,
  replayJournal,
  serializeJournalJsonl,
  shouldPolicyApproveTool,
  togglePolicy,
  toggleRunPause,
  transcriptReducer,
  transitionRunStatus,
  verifyJournalChain,
  type TranscriptAction,
  type TranscriptState,
} from '../src/transcript/index.js';

function createHarness() {
  let state: TranscriptState = initialTranscriptState;
  const journal = createExecutionJournal({ sessionId: 'sess_1', runId: 'run_1', turnId: 'turn_1' });
  const raw = createTranscriptCallbacks((a: TranscriptAction) => {
    state = transcriptReducer(state, a);
  }, () => state);
  const cb = createJournaledCallbacks(raw, journal);
  return { getState: () => state, journal, cb };
}

describe('ExecutionJournal — envelope, hash chain, replay equivalence', () => {
  test('stamps monotonic seq, eventId, correlation envelope, and verifies chain hash', () => {
    const h = createHarness();
    h.cb.add(makeRunEvent(h.cb.nextId(), 'started', 'running', { runId: 'run_1', provider: 'ollama', model: 'qwen3:8b' }));
    h.cb.add(makeUserEvent(h.cb.nextId(), 'Fix auth test'));
    const toolId = h.cb.nextId();
    h.cb.add(makeToolEvent(toolId, 'rspec', { path: 'spec/auth_spec.rb' }, 'tc_1', { category: 'verification', command: 'bundle exec rspec' }));
    h.cb.patch(toolId, makeToolResultPatch('12 examples, 0 failures', 420, undefined, undefined, { exitCode: 0, tests: { pass: 12, fail: 0 } }));

    const check = verifyJournalChain(h.journal.records);
    assert.equal(check.valid, true);
    assert.equal(h.journal.seq, 4);
    assert.equal(h.journal.records[0]?.eventId, 'evt_0001');
    assert.equal(h.journal.records[3]?.seq, 4);
    assert.equal(h.getState().events[0]?.sessionId, 'sess_1');
    assert.equal(h.getState().events[2]?.activityId, 'evt_3');
  });

  test('detects tampered hash or sequence gap in journal chain', () => {
    const h = createHarness();
    h.cb.add(makeUserEvent(h.cb.nextId(), 'one'));
    h.cb.add(makeUserEvent(h.cb.nextId(), 'two'));
    const tampered = h.journal.records.map((r, i) => (i === 1 ? { ...r, hash: 'DEADBEEF' } : r));
    const check = verifyJournalChain(tampered);
    assert.equal(check.valid, false);
    assert.equal(check.brokenAtSeq, 2);
  });

  test('replays JSONL journal through transcriptReducer to byte-identical state', () => {
    const h = createHarness();
    h.cb.add(makeRunEvent(h.cb.nextId(), 'started', 'running', { runId: 'run_1' }));
    h.cb.add(makeModelRouteEvent(h.cb.nextId(), 'qwen3:8b', 'default'));
    h.cb.add(makeContextUpdateEvent(h.cb.nextId(), 38));
    h.cb.add(makePhaseEvent(h.cb.nextId(), 1, 'Diagnose'));
    h.cb.add(makeSkillEvent(h.cb.nextId(), ['rspec-quality']));
    h.cb.add(makeNoteEvent(h.cb.nextId(), 'Boundary uses < instead of <=', 'cause'));
    const asstId = h.cb.nextId();
    h.cb.add(makeAssistantEvent(asstId));
    h.cb.append(asstId, 'Fixed ');
    h.cb.append(asstId, 'the bug.');
    h.cb.finish(asstId, 250);
    h.cb.add(makeUsageEvent(h.cb.nextId(), 'input', 1200, 16384));
    h.cb.add(makeUsageEvent(h.cb.nextId(), 'output', 300, 16384));
    h.cb.add(makeRunEvent(h.cb.nextId(), 'completed', 'success', { durationMs: 1400 }));

    const jsonl = serializeJournalJsonl(h.journal.records);
    const parsed = parseJournalJsonl(jsonl);
    const replayed = replayJournal(parsed);
    assert.deepEqual(replayed, h.getState());
  });
});

describe('transcriptReducer — finalize invariants', () => {
  test('flips running tools, streaming assistant, subagents, and pending approvals on cancel', () => {
    const h = createHarness();
    const asstId = h.cb.nextId();
    h.cb.add(makeAssistantEvent(asstId));
    h.cb.append(asstId, 'partial');
    const toolId = h.cb.nextId();
    h.cb.add(makeToolEvent(toolId, 'run_shell', { cmd: 'sleep 10' }));
    const subId = h.cb.nextId();
    h.cb.add(makeSubagentEvent(subId, [{ id: 'wa', name: 'Worker A', role: 'scan', status: 'running' }], 'running'));
    const elicId = h.cb.nextId();
    h.cb.add(makeElicitationEvent(elicId, 'write_file', { path: 'a.rb' }, 'Allow write?'));

    h.cb.finalize('cancelled', 'user abort');
    const evs = h.getState().events;
    const asst = evs.find((e) => e.id === asstId) as { streaming: boolean; text: string };
    assert.equal(asst.streaming, false);
    assert.equal(asst.text, 'partial…(interrupted)');
    assert.equal((evs.find((e) => e.id === toolId) as { status: string }).status, 'interrupted');
    assert.equal((evs.find((e) => e.id === subId) as { status: string }).status, 'interrupted');
    assert.equal((evs.find((e) => e.id === elicId) as { choice?: string }).choice, 'cancelled');
  });
});

describe('computeActivityProjection & exporters', () => {
  test('folds nested worker tools, tracks diffs, measured usage, and telemetry separately from top-level stream', () => {
    const h = createHarness();
    h.cb.add(makeRunEvent(h.cb.nextId(), 'started', 'running', { runId: 'run_42' }));
    h.cb.add(makeTurnEvent(h.cb.nextId(), 'started', 1));
    const planId = h.cb.nextId();
    h.cb.add(makePlanEvent(planId, 'T1', 'Fix validator', 'Fix <= boundary'));
    h.cb.patch(planId, makePlanStatusPatch('completed'));
    const subId = h.cb.nextId();
    h.cb.add(makeSubagentEvent(subId, [{ id: 'w1', name: 'Worker A', role: 'search', status: 'completed', finding: 'ok' }], 'completed'));
    h.cb.add(makeToolEvent(h.cb.nextId(), 'grep', { q: 'expires_at' }, 'tc_n', { nested: true, parentActivityId: `evt_${subId}`, agentId: 'w1' }));
    const fileId = h.cb.nextId();
    h.cb.add(makeFileOpEvent(fileId, 'edit', 'app/token_validator.rb', {
      status: 'proposed',
      before: 'token.expires_at < Time.current',
      after: 'token.expires_at <= Time.current',
    }));
    h.cb.patch(fileId, { status: 'applied' });
    const elicId = h.cb.nextId();
    h.cb.add(makeElicitationEvent(elicId, 'edit_file', {}, 'Apply patch?'));
    h.cb.patch(elicId, makeElicitationResolutionPatch('allow_once'));
    h.cb.add(makeUsageEvent(h.cb.nextId(), 'input', 500, 10_000));
    h.cb.add(makeUsageEvent(h.cb.nextId(), 'output', 200, 10_000));
    h.cb.add(makeModelRouteEvent(h.cb.nextId(), 'qwen3:8b', 'primary'));
    h.cb.add(makeContextUpdateEvent(h.cb.nextId(), 7));
    h.cb.add(makeErrorEvent(h.cb.nextId(), 'transient', 'Retried once', undefined, { recovery: 'Re-ran tool' }));
    const vId = h.cb.nextId();
    h.cb.add(makeToolEvent(vId, 'rspec', {}, 'tc_v', { category: 'verification' }));
    h.cb.patch(vId, makeToolResultPatch('12 passed', 300, undefined, undefined, { exitCode: 0, tests: { pass: 12, fail: 0 } }));
    h.cb.add(makeRunEvent(h.cb.nextId(), 'completed', 'success', { durationMs: 2500 }));

    const proj = computeActivityProjection(h.getState().events, h.journal.records);
    assert.equal(proj.status, 'success');
    assert.equal(proj.metrics.tokenProvenance, 'measured');
    assert.equal(proj.metrics.inputTokens, 500);
    assert.equal(proj.metrics.outputTokens, 200);
    assert.equal(proj.metrics.filesModified, 1);
    assert.equal(proj.metrics.testsPass, 12);
    assert.equal(proj.metrics.toolCalls, 1); // nested tool is folded
    assert.equal(proj.nestedByParent.get(`evt_${subId}`)?.length, 1);
    assert.deepEqual(proj.diffSummary, { add: 1, del: 1 });
    assert.ok(!proj.topLevelEvents.some((e) => e.kind === 'usage' || e.kind === 'model_route' || e.kind === 'context_update'));

    const md = exportTranscriptMarkdown(h.getState().events, { runId: 'run_42', chainHash: h.journal.chainHash });
    assert.match(md, /RUN SUCCESS/);
    assert.match(md, /token_validator\.rb/);
    assert.match(md, /● measured/);

    const json = JSON.parse(exportJournalJson(h.journal));
    assert.equal(json.chainHash, h.journal.chainHash);
    assert.equal(json.records.length, h.journal.seq);
  });

  test('buildSimpleDiff and computeDiffStats handle unified diff markers accurately', () => {
    const diff = buildSimpleDiff('a.ts', 'old', 'new1\nnew2');
    assert.deepEqual(computeDiffStats(diff), { add: 2, del: 1 });
  });
});

describe('control plane FSM, policies, and message queue', () => {
  test('pause restores previous status, policies toggle, and queue advances turns', () => {
    let ctrl = createRunControlState(102, 'run_102');
    ctrl = transitionRunStatus(ctrl, 'awaiting');
    ctrl = toggleRunPause(ctrl);
    assert.equal(ctrl.status, 'paused');
    ctrl = toggleRunPause(ctrl);
    assert.equal(ctrl.status, 'awaiting');

    assert.equal(shouldPolicyApproveTool('write_file', ctrl.policies), true);
    ctrl = togglePolicy(ctrl, 'approveWrites');
    assert.equal(shouldPolicyApproveTool('write_file', ctrl.policies), false);

    ctrl = enqueueMessage(ctrl, 1, 'show diff');
    const pop = dequeueMessage(ctrl);
    assert.equal(pop.item?.text, 'show diff');
    assert.equal(pop.next.turn, 2);
    assert.equal(pop.next.queue.length, 0);
  });
});
