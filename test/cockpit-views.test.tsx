import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import React from 'react';
import { renderToString } from '@nemesis-oss/termina-core';
import {
  computeActivityProjection,
  createExecutionJournal,
  createJournaledCallbacks,
  createTranscriptCallbacks,
  DEFAULT_APPROVAL_POLICIES,
  initialTranscriptState,
  makeAssistantEvent,
  makeFileOpEvent,
  makeNoteEvent,
  makePhaseEvent,
  makePlanEvent,
  makePlanStatusPatch,
  makeRunEvent,
  makeSkillEvent,
  makeSubagentEvent,
  makeToolEvent,
  makeToolResultPatch,
  makeUsageEvent,
  makeUserEvent,
  transcriptReducer,
  type TranscriptAction,
  type TranscriptState,
} from '../src/transcript/index.js';
import {
  ArtifactModal,
  ChatProjectionView,
  CockpitGenUIView,
  CockpitObservatoryView,
  CockpitSupervisorView,
  InspectorPanel,
  MissionPanel,
  SessionStrip,
  TraceView,
} from '../src/components/cockpit/index.js';
import { TranscriptView } from '../src/components/TranscriptView.js';
import { resolveTokens, PHOSPHOR_TRUECOLOR_COLORS } from '../src/design/tokens.js';

function seedCockpit() {
  let state: TranscriptState = initialTranscriptState;
  const journal = createExecutionJournal({ sessionId: 's_ui', runId: 'run_9', turnId: 'turn_1' });
  const raw = createTranscriptCallbacks((a: TranscriptAction) => {
    state = transcriptReducer(state, a);
  }, () => state);
  const cb = createJournaledCallbacks(raw, journal);

  cb.add(makeRunEvent(cb.nextId(), 'started', 'running', { runId: 'run_9', provider: 'ollama', model: 'qwen3:8b' }));
  cb.add(makeUserEvent(cb.nextId(), 'Fix expiring token boundary'));
  cb.add(makePhaseEvent(cb.nextId(), 1, 'Analyze'));
  cb.add(makeSkillEvent(cb.nextId(), ['rspec-quality']));
  const planId = cb.nextId();
  cb.add(makePlanEvent(planId, 'T1', 'Run specs', 'Reproduce failing auth specs'));
  cb.patch(planId, makePlanStatusPatch('completed'));
  cb.add(makeNoteEvent(cb.nextId(), 'Using < instead of <=', 'cause'));
  const tId = cb.nextId();
  cb.add(makeToolEvent(tId, 'rspec', { path: 'spec/auth_spec.rb' }, 'tc1', { category: 'verification', command: 'bundle exec rspec' }));
  cb.patch(tId, makeToolResultPatch('12 examples, 0 failures', 450, undefined, undefined, { exitCode: 0, tests: { pass: 12, fail: 0 } }));
  cb.add(makeSubagentEvent(cb.nextId(), [{ id: 'wa', name: 'Worker A', role: 'scan', status: 'completed', finding: 'clean' }], 'completed'));
  cb.add(makeFileOpEvent(cb.nextId(), 'edit', 'app/services/token_validator.rb', { status: 'applied', before: 'a < b', after: 'a <= b' }));
  const asstId = cb.nextId();
  cb.add(makeAssistantEvent(asstId));
  cb.append(asstId, 'Fixed boundary condition.');
  cb.finish(asstId, 200);
  cb.add(makeUsageEvent(cb.nextId(), 'input', 900, 16384));
  cb.add(makeUsageEvent(cb.nextId(), 'output', 180, 16384));
  cb.add(makeRunEvent(cb.nextId(), 'completed', 'success', { durationMs: 1200 }));

  const projection = computeActivityProjection(state.events, journal.records);
  return { events: state.events, records: journal.records, chainHash: journal.chainHash, projection };
}

describe('TERMINA phosphor palette tokens', () => {
  test('phosphor palette matches mock-tui/index.html colors while preserving slate default', () => {
    const p = resolveTokens('truecolor', false, 'phosphor');
    assert.equal(p.colors.bgCanvas, PHOSPHOR_TRUECOLOR_COLORS.bgCanvas);
    assert.equal(p.colors.primary, '#3dff8b');
    assert.equal(p.colors.warning, '#ffb02e');
    assert.equal(p.colors.secondary, '#39d7ff');
    const s = resolveTokens('truecolor', false, 'slate');
    assert.equal(s.colors.bgCanvas, '#10141D');
  });
});

describe('TERMINA cockpit panels and views', () => {
  const data = seedCockpit();

  test('SessionStrip renders run, plan progress, status, and clock', () => {
    const out = renderToString(
      React.createElement(SessionStrip, {
        sessionName: 'rails-auth-fix',
        runNumber: 102,
        providerName: 'ollama',
        modelName: 'qwen3:8b',
        planDone: 1,
        planTotal: 1,
        queueLength: 1,
        status: 'running',
        elapsedMs: 65_000,
        width: 140,
      }),
    );
    assert.match(out, /rails-auth-fix/);
    assert.match(out, /#A102/);
    assert.match(out, /1\/1/);
    assert.match(out, /1 queued/);
    assert.match(out, /01:05/);
  });

  test('MissionPanel and InspectorPanel render plan, agents, hash, correlation, and measured markers', () => {
    const mission = renderToString(
      React.createElement(MissionPanel, {
        projection: data.projection,
        journalSeq: data.records.length,
        chainHash: data.chainHash,
        paused: false,
        width: 28,
      }),
    );
    assert.match(mission, /MISSION/);
    assert.match(mission, /Run specs/);
    assert.match(mission, new RegExp(data.chainHash));

    const targetAct = data.events.find((e) => e.kind === 'tool')?.activityId ?? null;
    const insp = renderToString(
      React.createElement(InspectorPanel, {
        projection: data.projection,
        events: data.events,
        records: data.records,
        selectedActivityId: targetAct,
        width: 34,
      }),
    );
    assert.match(insp, /EVENT INSPECTOR/);
    assert.match(insp, /rspec/);
    assert.match(insp, /● measured/);
  });

  test('TraceView, ChatProjectionView, GenUI, Observatory, Supervisor, and ArtifactModal render cleanly', () => {
    const trace = renderToString(React.createElement(TraceView, { records: data.records, filter: 'rspec', height: 12 }));
    assert.match(trace, /TRACE/);
    assert.match(trace, /rspec/);

    const chat = renderToString(React.createElement(ChatProjectionView, { events: data.events, projection: data.projection }));
    assert.match(chat, /Fix expiring token boundary/);
    assert.match(chat, /Fixed boundary condition\./);
    assert.match(chat, /token_validator\.rb/);

    const genui = renderToString(React.createElement(CockpitGenUIView, { projection: data.projection, records: data.records, width: 90 }));
    assert.match(genui, /MISSION PROGRESS/);
    assert.match(genui, /QUALITY GATE/);
    assert.match(genui, /12\/12/);
    assert.match(genui, /LIVE WIRE/);

    const obs = renderToString(React.createElement(CockpitObservatoryView, {
      projection: data.projection,
      events: data.events,
      chainHash: data.chainHash,
      journalSeq: data.records.length,
      width: 90,
    }));
    assert.match(obs, /EXECUTION WATERFALL/);
    assert.match(obs, /EVENT THROUGHPUT/);
    assert.match(obs, /EVENT MIX/);

    const sup = renderToString(React.createElement(CockpitSupervisorView, {
      projection: data.projection,
      policies: DEFAULT_APPROVAL_POLICIES,
      paused: false,
      turn: 1,
      sessionAllow: false,
      journalSeq: data.records.length,
      chainHash: data.chainHash,
    }));
    assert.match(sup, /RUN CONTROL/);
    assert.match(sup, /APPROVAL POLICY/);
    assert.match(sup, /JOURNAL & REPLAY/);

    const art = renderToString(React.createElement(ArtifactModal, {
      title: 'spec output',
      content: 'line 1\nline 2',
      width: 60,
      height: 12,
      isActive: false,
      onClose: () => {},
    }));
    assert.match(art, /spec output/);
    assert.match(art, /line 1/);
  });

  test('TranscriptView renders 3-pane cockpit at >=140 cols', () => {
    const out = renderToString(React.createElement(TranscriptView, {
      events: data.events,
      records: data.records,
      chainHash: data.chainHash,
      width: 150,
      height: 30,
      isActive: false,
    }));
    assert.match(out, /MISSION/);
    assert.match(out, /EVENT INSPECTOR/);
    assert.match(out, /TIMELINE/);
    assert.match(out, /TRACE/);
  });
});
