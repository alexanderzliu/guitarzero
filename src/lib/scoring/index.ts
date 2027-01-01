// Barrel export for scoring module
export {
  classifyTiming,
  findMatchingNotes,
  findMissedNotes,
  getNoteKey,
  DEFAULT_TIMING_TOLERANCES,
  type TimingTolerances,
  type NoteMatchResult,
} from './hitDetection.js';

export { attackMatches, chordSimilarity } from './noteMatching.js';

export {
  getBasePoints,
  getStreakMultiplier,
  calculatePoints,
  updateStreak,
  applyHitResult,
  getTotalNotes,
  getTotalHits,
  calculateAccuracy,
  getGrade,
  POINTS_BY_RESULT,
  STREAK_MULTIPLIERS,
  INITIAL_SCORE_STATE,
  type ScoreState,
} from './scoreCalculator.js';
