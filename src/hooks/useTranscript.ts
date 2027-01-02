/**
 * src/hooks/useTranscript.ts
 *
 * Bridges React state with the pure transcript reducer + append-only
 * ExecutionJournal. Engine code receives only the journaled `cb` handle.
 */
import { useCallback, useMemo, useReducer, useRef } from 'react';
import {
  createExecutionJournal,
  createJournaledCallbacks,
  createTranscriptCallbacks,
  initialTranscriptState,
  replayJournal,
  transcriptReducer,
  type ExecutionJournal,
  type JournalRecord,
  type TranscriptCallbacks,
  type TranscriptState,
} from '../transcript/index.js';

export interface UseTranscriptResult {
  readonly state: TranscriptState;
  readonly cb: TranscriptCallbacks;
  readonly journal: ExecutionJournal;
  readonly records: readonly JournalRecord[];
  readonly chainHash: string;
  readonly clear: () => void;
  readonly replay: (savedRecords: readonly JournalRecord[]) => TranscriptState;
}

export function useTranscript(): UseTranscriptResult {
  const [state, dispatch] = useReducer(transcriptReducer, initialTranscriptState);
  const stateRef = useRef(state);
  stateRef.current = state;

  const journalRef = useRef<ExecutionJournal | null>(null);
  if (!journalRef.current) {
    journalRef.current = createExecutionJournal();
  }
  const journal = journalRef.current;

  const cb = useMemo(() => {
    const raw = createTranscriptCallbacks(dispatch, () => stateRef.current);
    return createJournaledCallbacks(raw, journal);
  }, [dispatch, journal]);

  const clear = useCallback(() => {
    journal.clear();
    dispatch({ type: 'clear' });
  }, [journal]);

  const replay = useCallback(
    (savedRecords: readonly JournalRecord[]) => {
      const replayed = replayJournal(savedRecords);
      journal.clear();
      dispatch({ type: 'clear' });
      for (const rec of savedRecords) {
        journal.record(rec.action, rec.ts);
        dispatch(rec.action);
      }
      return replayed;
    },
    [journal],
  );

  return {
    state,
    cb,
    journal,
    records: journal.records,
    chainHash: journal.chainHash,
    clear,
    replay,
  };
}
