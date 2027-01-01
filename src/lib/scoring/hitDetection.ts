import type { NoteAttack, ScoreResult } from '../../types';
import type { RenderNote } from '../tabs/tempoUtils';
import { attackMatches } from './noteMatching';

// ============================================================================
// Hit Detection - Pure Functions for Scoring Logic
// ============================================================================

/**
 * Timing tolerance windows in milliseconds.
 * Perfect is tightest, ok is most lenient.
 */
export interface TimingTolerances {
  perfectMs: number;
  goodMs: number;
  okMs: number;
}

export const DEFAULT_TIMING_TOLERANCES: TimingTolerances = {
  perfectMs: 50, // ±50ms
  goodMs: 100, // ±100ms
  okMs: 200, // ±200ms (also used as miss threshold)
};

/**
 * Classify timing accuracy based on offset from expected time.
 * Returns null if outside the ok window (miss).
 */
export function classifyTiming(
  offsetMs: number,
  tolerances: TimingTolerances = DEFAULT_TIMING_TOLERANCES
): ScoreResult | null {
  const absOffset = Math.abs(offsetMs);

  if (absOffset <= tolerances.perfectMs) return 'perfect';
  if (absOffset <= tolerances.goodMs) return 'good';
  if (absOffset <= tolerances.okMs) return 'ok';

  return null; // Outside tolerance window
}

/**
 * Result of matching a detected note against expected notes.
 */
export interface NoteMatchResult {
  note: RenderNote;
  offsetMs: number;
  result: ScoreResult;
}

/**
 * Find the tab event (single note or chord) that an attack plays, if any.
 * One attack satisfies at most one event: the matching one closest in time.
 * Returns an entry for every note of that event.
 */
export function findMatchingNotes(
  attack: NoteAttack,
  detectedTimeSec: number,
  pendingNotes: RenderNote[],
  tolerances: TimingTolerances = DEFAULT_TIMING_TOLERANCES
): NoteMatchResult[] {
  const events = new Map<string, RenderNote[]>();
  for (const note of pendingNotes) {
    if (Math.abs(detectedTimeSec - note.timeSec) * 1000 > tolerances.okMs) continue;
    const group = events.get(note.eventId);
    if (group) group.push(note);
    else events.set(note.eventId, [note]);
  }

  const nearestFirst = [...events.values()].sort(
    (a, b) => Math.abs(detectedTimeSec - a[0].timeSec) - Math.abs(detectedTimeSec - b[0].timeSec)
  );
  const played = nearestFirst.find((notes) =>
    attackMatches(attack, notes.map((n) => n.midi), notes[0].technique)
  );
  if (!played) return [];

  const offsetMs = (detectedTimeSec - played[0].timeSec) * 1000;
  const result = classifyTiming(offsetMs, tolerances);
  return result ? played.map((note) => ({ note, offsetMs, result })) : [];
}

/**
 * Check which notes should be marked as missed.
 * A note is missed when current time exceeds its time + ok tolerance, plus
 * `graceSec` for hits that were played in time but are still being analysed.
 */
export function findMissedNotes(
  currentTimeSec: number,
  pendingNotes: RenderNote[],
  graceSec: number = 0,
  tolerances: TimingTolerances = DEFAULT_TIMING_TOLERANCES
): RenderNote[] {
  const missThresholdSec = tolerances.okMs / 1000 + graceSec;

  return pendingNotes.filter((note) => {
    const timeSinceNote = currentTimeSec - note.timeSec;
    return timeSinceNote > missThresholdSec;
  });
}

/**
 * Create a unique key for a note (for tracking hit/miss state).
 */
export function getNoteKey(note: RenderNote): string {
  return `${note.eventId}-${note.noteIndex}`;
}
