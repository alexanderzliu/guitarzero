import type { ScoreResult } from '../../types';
import {
  findMatchingNotes,
  findMissedNotes,
  getNoteKey,
  applyHitResult,
  DEFAULT_TIMING_TOLERANCES,
  INITIAL_SCORE_STATE,
  type ScoreState,
} from '../../lib/scoring';
import { createHitEvent, createMissEvent, type PlayEventRecord } from '../../lib/session';
import type { RenderNote } from '../../lib/tabs/tempoUtils';
import type { TimedAttack } from './noteIntake';

export interface ScoringEngine {
  reset: () => void;
  getScoreState: () => ScoreState;
  processAttacks: (params: {
    attacks: TimedAttack[];
    allNotes: RenderNote[];
    onPlayEvent?: (event: PlayEventRecord) => void;
  }) => ScoreResult | null;
  processMisses: (params: {
    songTimeSec: number;
    graceSec: number;
    allNotes: RenderNote[];
    onPlayEvent?: (event: PlayEventRecord) => void;
  }) => ScoreResult | null;
  annotateVisibleNotes: (visibleNotes: RenderNote[]) => RenderNote[];
}

export function createScoringEngine(): ScoringEngine {
  let scoreState: ScoreState = INITIAL_SCORE_STATE;
  let hitNotes: Set<string> = new Set();
  const noteResults: Map<string, ScoreResult> = new Map();
  const hitTimestamps: Map<string, number> = new Map();

  const reset = () => {
    scoreState = INITIAL_SCORE_STATE;
    hitNotes = new Set();
    noteResults.clear();
    hitTimestamps.clear();
  };

  const processAttacks: ScoringEngine['processAttacks'] = (params) => {
    if (params.attacks.length === 0) return null;

    let frameLastHit: ScoreResult | null = null;

    for (const { attack, songTimeSec } of params.attacks) {
      const pendingNotes = params.allNotes.filter((n) => !hitNotes.has(getNoteKey(n)));
      const matches = findMatchingNotes(
        attack,
        songTimeSec,
        pendingNotes,
        DEFAULT_TIMING_TOLERANCES
      );

      for (const match of matches) {
        const noteKey = getNoteKey(match.note);
        if (hitNotes.has(noteKey)) continue;

        hitNotes.add(noteKey);
        noteResults.set(noteKey, match.result);
        hitTimestamps.set(noteKey, songTimeSec);
        scoreState = applyHitResult(scoreState, match.result);
        frameLastHit = match.result;

        if (params.onPlayEvent) {
          params.onPlayEvent(
            createHitEvent(match.note, match.result, match.offsetMs, attack.midi, songTimeSec)
          );
        }
      }
    }

    return frameLastHit;
  };

  const processMisses: ScoringEngine['processMisses'] = (params) => {
    const pendingNotes = params.allNotes.filter((n) => !hitNotes.has(getNoteKey(n)));
    const missedNotes = findMissedNotes(params.songTimeSec, pendingNotes, params.graceSec);
    if (missedNotes.length === 0) return null;

    let frameLastHit: ScoreResult | null = null;
    for (const note of missedNotes) {
      const noteKey = getNoteKey(note);
      if (hitNotes.has(noteKey)) continue;
      hitNotes.add(noteKey);
      noteResults.set(noteKey, 'miss');
      scoreState = applyHitResult(scoreState, 'miss');
      frameLastHit = 'miss';

      if (params.onPlayEvent) {
        params.onPlayEvent(createMissEvent(note, params.songTimeSec));
      }
    }

    return frameLastHit;
  };

  const annotateVisibleNotes: ScoringEngine['annotateVisibleNotes'] = (visibleNotes) => {
    if (noteResults.size === 0 && hitTimestamps.size === 0) return visibleNotes;

    return visibleNotes.map((note) => {
      const noteKey = getNoteKey(note);
      const hitResult = noteResults.get(noteKey);
      if (!hitResult) return note;
      const hitTimestampSec = hitTimestamps.get(noteKey);
      return { ...note, hitResult, hitTimestampSec };
    });
  };

  return {
    reset,
    getScoreState: () => scoreState,
    processAttacks,
    processMisses,
    annotateVisibleNotes,
  };
}
