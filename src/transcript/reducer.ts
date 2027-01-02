/**
 * src/transcript/reducer.ts
 *
 * Pure reducer for transcript state. No React, no rendering, no I/O.
 * `append` is the per-token hot path — returns the same state reference
 * on no-op so React skips unrelated re-renders.
 */
import {
  initialTranscriptState,
  type TranscriptAction,
  type TranscriptEvent,
  type TranscriptState,
} from './types.js';

const PROTECTED_KEYS = new Set(['kind', 'id']);

function appendText(ev: TranscriptEvent, delta: string): TranscriptEvent {
  if (ev.kind === 'thinking' || ev.kind === 'assistant') {
    return { ...ev, text: ev.text + delta };
  }
  return ev;
}

function finishStreaming(ev: TranscriptEvent, durationMs?: number): TranscriptEvent {
  if (ev.kind === 'thinking' || ev.kind === 'assistant') {
    if (!ev.streaming && durationMs === undefined) return ev;
    const next = { ...ev, streaming: false };
    if (durationMs !== undefined) return { ...next, durationMs };
    return next;
  }
  return ev;
}

function finalizeEvent(ev: TranscriptEvent, cancelled: boolean): TranscriptEvent {
  if (ev.kind === 'thinking' && ev.streaming) {
    return { ...ev, streaming: false };
  }
  if (ev.kind === 'assistant' && ev.streaming) {
    const text = cancelled ? `${ev.text}…(interrupted)` : ev.text;
    return { ...ev, text, streaming: false };
  }
  if (ev.kind === 'tool' && (ev.status === 'running' || ev.status === 'pending')) {
    return { ...ev, status: 'interrupted' };
  }
  if (ev.kind === 'subagent' && ev.status === 'running') {
    const workers = ev.workers.map((w) =>
      w.status === 'running' ? { ...w, status: 'interrupted' as const } : w,
    );
    return { ...ev, status: 'interrupted', workers };
  }
  if (ev.kind === 'elicitation' && !ev.choice) {
    return { ...ev, choice: cancelled ? 'cancelled' : 'timed_out', resolvedAt: ev.resolvedAt ?? ev.timestamp };
  }
  return ev;
}

function applyPatch(ev: TranscriptEvent, patch: Readonly<Record<string, unknown>>): TranscriptEvent {
  for (const key of Object.keys(patch)) {
    if (PROTECTED_KEYS.has(key)) {
      throw new Error(`transcript/patch: refusing to mutate protected key "${key}" on event ${ev.id}`);
    }
  }
  return { ...ev, ...patch } as TranscriptEvent;
}

export function transcriptReducer(
  state: TranscriptState = initialTranscriptState,
  action: TranscriptAction,
): TranscriptState {
  switch (action.type) {
    case 'add': {
      const nextId = Math.max(state.nextId, action.ev.id + 1);
      return { ...state, events: [...state.events, action.ev], nextId };
    }

    case 'append': {
      let changed = false;
      const events = state.events.map((ev) => {
        if (ev.id !== action.id) return ev;
        const next = appendText(ev, action.delta);
        if (next === ev) return ev;
        changed = true;
        return next;
      });
      return changed ? { ...state, events } : state;
    }

    case 'patch': {
      let changed = false;
      const events = state.events.map((ev) => {
        if (ev.id !== action.id) return ev;
        changed = true;
        return applyPatch(ev, action.patch);
      });
      return changed ? { ...state, events } : state;
    }

    case 'finish': {
      let changed = false;
      const events = state.events.map((ev) => {
        if (ev.id !== action.id) return ev;
        const next = finishStreaming(ev, action.durationMs);
        if (next === ev) return ev;
        changed = true;
        return next;
      });
      return changed ? { ...state, events } : state;
    }

    case 'finalize': {
      const cancelled = action.status !== 'success';
      let changed = false;
      const events = state.events.map((ev) => {
        const next = finalizeEvent(ev, cancelled);
        if (next === ev) return ev;
        changed = true;
        return next;
      });
      return changed ? { ...state, events } : state;
    }

    case 'truncate': {
      if (action.keepFromIndex <= 0) return state;
      if (action.keepFromIndex >= state.events.length) return initialTranscriptState;
      return { ...state, events: state.events.slice(action.keepFromIndex) };
    }

    case 'clear': {
      return { ...initialTranscriptState, nextId: state.nextId };
    }

    default: {
      const _exhaustive: never = action;
      void _exhaustive;
      return state;
    }
  }
}
