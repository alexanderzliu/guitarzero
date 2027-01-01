import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import type { Tab, GameState, MidiNote, LoopConfig } from '../types';
import { useAudioInput } from './useAudioInput';
import {
  prepareRenderNotes,
  getVisibleNotes,
  getTabDuration,
  getBpmAtTick,
  secToTick,
  type RenderNote,
} from '../lib/tabs/tempoUtils';
import { DEFAULT_TIMING_TOLERANCES, INITIAL_SCORE_STATE, type ScoreState } from '../lib/scoring';
import type { PlayEventRecord } from '../lib/session';
import { createCountdownClock, getSongTimeSec, getPlayStartTimeForSongTime, applyPauseToPlayStart, rebaseForSpeed, isActiveGameplayState } from './gameEngine/clock';
import { buildLoopConfig, getLoopStartSec, getNotesToScore, shouldRestartLoop } from './gameEngine/looping';
import { getScoringDelaySec, toSongTime } from './gameEngine/noteIntake';
import { createScoringEngine } from './gameEngine/scoringEngine';

// ============================================================================
// Game Engine Hook - State Machine for Tab Playback
// ============================================================================

const DEFAULT_LOOK_AHEAD_SEC = 4;
const DEFAULT_SPEED = 1.0;
const COUNTDOWN_BEATS = 4; // 4 beat count-in
const LOOK_BEHIND_SEC = 0.5; // Time window to show passed notes
const MIN_SPEED = 0.25;
const MAX_SPEED = 2.0;
const MIN_LOOK_AHEAD_SEC = 2;
const MAX_LOOK_AHEAD_SEC = 8;

export interface GameEngineConfig {
  tab: Tab;
  initialSpeed?: number;
  initialLookAhead?: number;
  /** Callback fired for each play event (hit or miss) during gameplay */
  onPlayEvent?: (event: PlayEventRecord) => void;
}

export interface GameEngineState {
  gameState: GameState;
  currentTimeSec: number;
  countdownValue: number; // 4, 3, 2, 1, 0
  beatActive: boolean; // True at the start of each countdown beat
  speed: number;
  lookAheadSec: number;
  visibleNotes: RenderNote[];
  // Scoring state
  scoreState: ScoreState;
  // Practice mode looping
  loopConfig: LoopConfig | null;
  loopCount: number; // How many times we've looped
  // Onset detection feedback
  timeSinceLastOnsetSec: number | null; // Time since last detected onset
}

export interface UseGameEngineReturn extends GameEngineState {
  // All pre-computed notes (for scoring in Phase 4)
  allNotes: RenderNote[];
  duration: number; // Total song duration in seconds

  // Actions
  start: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  setSpeed: (speed: number) => void;
  setLookAhead: (sec: number) => void;
  setLoopSection: (sectionId: string | null) => void;

  // Section info for practice mode UI
  sections: Array<{ id: string; name: string }>;

  // Audio state passthrough
  isAudioRunning: boolean;
  startAudio: () => Promise<void>;
  getCurrentTime: () => number;

  // Current audio detection (for debug display)
  currentPitch: { midi: MidiNote | null; clarity: number } | null;
}

interface GameEngineUiState {
  gameState: GameState;
  currentTimeSec: number;
  countdownValue: number;
  beatActive: boolean;
  speed: number;
  lookAheadSec: number;
  visibleNotes: RenderNote[];
  loopConfig: LoopConfig | null;
  loopCount: number;
  scoreState: ScoreState;
  timeSinceLastOnsetSec: number | null;
}

export function useGameEngine(config: GameEngineConfig): UseGameEngineReturn {
  const { tab, initialSpeed = DEFAULT_SPEED, initialLookAhead = DEFAULT_LOOK_AHEAD_SEC, onPlayEvent } = config;

  // Audio input for timing
  const audioInput = useAudioInput();

  // Pre-compute all render notes once (useMemo for synchronous availability)
  const allNotes = useMemo(() => prepareRenderNotes(tab), [tab]);
  const tabDuration = useMemo(() => getTabDuration(tab), [tab]);

  // Minimal UI-facing state (everything else stays in refs/engines)
  const [ui, setUi] = useState<GameEngineUiState>(() => ({
    gameState: 'idle',
    currentTimeSec: 0,
    countdownValue: COUNTDOWN_BEATS,
    beatActive: false,
    speed: initialSpeed,
    lookAheadSec: initialLookAhead,
    visibleNotes: [],
    loopConfig: null,
    loopCount: 0,
    scoreState: INITIAL_SCORE_STATE,
    timeSinceLastOnsetSec: null,
  }));

  // Refs for RAF loop (avoid stale closures)
  const gameStateRef = useRef<GameState>('idle');
  const playStartTimeRef = useRef<number>(0);
  const pausedAtTimeRef = useRef<number>(0);
  const pausedFromCountdownRef = useRef<boolean>(false);
  const speedRef = useRef<number>(initialSpeed);
  const lookAheadRef = useRef<number>(initialLookAhead);
  const rafIdRef = useRef<number>(0);
  const gameLoopRef = useRef<() => void>(() => {});
  const loopConfigRef = useRef<LoopConfig | null>(null);

  const scheduleNextFrame = useCallback(() => {
    rafIdRef.current = requestAnimationFrame(() => gameLoopRef.current());
  }, []);

  // Scoring engine (kept in a ref so it stays mutable and stable)
  const scoringEngineRef = useRef(createScoringEngine());

  // Refs for memoized values (to use in RAF loop)
  const allNotesRef = useRef(allNotes);
  const tabDurationRef = useRef(tabDuration);
  const notesToScoreRef = useRef(allNotes);
  useEffect(() => {
    allNotesRef.current = allNotes;
    notesToScoreRef.current = getNotesToScore(allNotes, loopConfigRef.current);
    tabDurationRef.current = tabDuration;
  }, [allNotes, tabDuration]);

  // Count-in runs at the tempo of the place we start from, at the chosen speed
  const makeCountdownClock = useCallback(() => {
    const startTick = secToTick(getLoopStartSec(loopConfigRef.current), tab.tempoMap, tab.ppq);
    return createCountdownClock(getBpmAtTick(startTick, tab.tempoMap) * speedRef.current, COUNTDOWN_BEATS);
  }, [tab]);
  const countdownClockRef = useRef(createCountdownClock(120, COUNTDOWN_BEATS));

  // Get current audio time (ref to avoid stale closure)
  const audioInputRef = useRef(audioInput);
  useEffect(() => {
    audioInputRef.current = audioInput;
  }, [audioInput]);

  // Callback ref for play events (to avoid stale closure in RAF loop)
  const onPlayEventRef = useRef(onPlayEvent);
  useEffect(() => {
    onPlayEventRef.current = onPlayEvent;
  }, [onPlayEvent]);

  /**
   * Main game loop - runs via requestAnimationFrame
   */
  const gameLoop = useCallback(() => {
    const audioInput = audioInputRef.current;
    const audioTime = audioInput.getCurrentTime();
    const speed = speedRef.current;
    const loopConfig = loopConfigRef.current;
    const loopStartSec = getLoopStartSec(loopConfig);

    // The song clock runs through the count-in too (before the start position),
    // so notes scroll in and the first one isn't a surprise.
    let songTimeSec = getSongTimeSec(audioTime, playStartTimeRef.current, speed);

    if (gameStateRef.current === 'countdown') {
      const clock = countdownClockRef.current;
      const frame = clock.getFrame(clock.countdownDurationSec - (loopStartSec - songTimeSec) / speed);
      if (!frame.isDone) {
        setUi((s) => ({
          ...s,
          currentTimeSec: songTimeSec,
          visibleNotes: getVisibleNotes(notesToScoreRef.current, songTimeSec, lookAheadRef.current / speed, LOOK_BEHIND_SEC),
          countdownValue: frame.countdownValue,
          beatActive: frame.beatActive,
        }));
        scheduleNextFrame();
        return;
      }
      // Attacks queued during the count-in are kept: a first note played slightly
      // early is still a hit, and anything earlier is outside the timing window.
      gameStateRef.current = 'playing';
      setUi((s) => ({ ...s, gameState: 'playing', countdownValue: 0, beatActive: false }));
    }

    if (gameStateRef.current !== 'playing') return;

    const scoring = scoringEngineRef.current;

    if (loopConfig && shouldRestartLoop(loopConfig, songTimeSec)) {
      // Move the song origin by exactly one loop so the beat never slips.
      const loopLengthSec = loopConfig.endSec - loopConfig.startSec;
      const passes = Math.ceil((songTimeSec - loopConfig.endSec + 1e-6) / loopLengthSec);
      playStartTimeRef.current += (passes * loopLengthSec) / speed;
      songTimeSec -= passes * loopLengthSec;
      scoring.reset();
      setUi((s) => ({ ...s, loopCount: s.loopCount + 1 }));
    }

    const inputOffsetSec = audioInput.inputOffsetSec;
    const scoringDelaySec = getScoringDelaySec(inputOffsetSec, speed);
    scoring.processAttacks({
      attacks: toSongTime({
        attacks: audioInput.drainNotes(),
        playStartTimeSec: playStartTimeRef.current,
        speed,
        inputOffsetSec,
      }),
      allNotes: notesToScoreRef.current,
      onPlayEvent: onPlayEventRef.current,
    });
    scoring.processMisses({
      songTimeSec,
      graceSec: scoringDelaySec,
      allNotes: notesToScoreRef.current,
      onPlayEvent: onPlayEventRef.current,
    });

    // Let the last note be scored before finishing.
    const duration = tabDurationRef.current;
    const lastNoteSec = allNotesRef.current.at(-1)?.timeSec ?? 0;
    const settledSec = lastNoteSec + DEFAULT_TIMING_TOLERANCES.okMs / 1000 + scoringDelaySec;
    if (!loopConfig && songTimeSec >= duration && songTimeSec > settledSec) {
      gameStateRef.current = 'finished';
      setUi((s) => ({
        ...s,
        gameState: 'finished',
        currentTimeSec: duration,
        visibleNotes: [],
        scoreState: scoring.getScoreState(),
      }));
      return; // Stop the loop
    }

    const visibleNotes = scoring.annotateVisibleNotes(
      getVisibleNotes(
        allNotesRef.current,
        songTimeSec,
        lookAheadRef.current / speed, // Adjust look-ahead by speed
        LOOK_BEHIND_SEC
      )
    );
    const lastOnset = audioInput.lastOnset;
    setUi((s) => ({
      ...s,
      currentTimeSec: Math.min(songTimeSec, duration),
      visibleNotes,
      scoreState: scoring.getScoreState(),
      timeSinceLastOnsetSec: lastOnset ? audioTime - lastOnset.timestampSec : null,
    }));

    scheduleNextFrame();
  }, [scheduleNextFrame]);

  useEffect(() => {
    gameLoopRef.current = gameLoop;
  }, [gameLoop]);

  /**
   * Start the game (begins countdown)
   */
  const start = useCallback(() => {
    if (!audioInputRef.current.isRunning) {
      console.warn('Audio must be running to start game');
      return;
    }

    // Drop anything played before starting.
    audioInputRef.current.drainNotes();
    scoringEngineRef.current.reset();
    cancelAnimationFrame(rafIdRef.current);

    // The song starts one count-in from now
    const startTime = getLoopStartSec(loopConfigRef.current);
    countdownClockRef.current = makeCountdownClock();
    playStartTimeRef.current = getPlayStartTimeForSongTime(
      audioInputRef.current.getCurrentTime() + countdownClockRef.current.countdownDurationSec,
      startTime,
      speedRef.current
    );
    gameStateRef.current = 'countdown';

    setUi({
      gameState: 'countdown',
      currentTimeSec: startTime,
      countdownValue: COUNTDOWN_BEATS,
      beatActive: false,
      speed: speedRef.current,
      lookAheadSec: lookAheadRef.current,
      visibleNotes: [],
      loopConfig: loopConfigRef.current,
      loopCount: 0,
      scoreState: INITIAL_SCORE_STATE,
      timeSinceLastOnsetSec: null,
    });

    // Start game loop
    scheduleNextFrame();
  }, [makeCountdownClock, scheduleNextFrame]);

  /**
   * Pause the game (works during playing or countdown)
   */
  const pause = useCallback(() => {
    if (!isActiveGameplayState(gameStateRef.current)) return;

    pausedFromCountdownRef.current = gameStateRef.current === 'countdown';
    gameStateRef.current = 'paused';
    pausedAtTimeRef.current = audioInputRef.current.getCurrentTime();
    cancelAnimationFrame(rafIdRef.current);

    setUi((s) => ({
      ...s,
      gameState: 'paused',
    }));
  }, []);

  /**
   * Resume from pause
   */
  const resume = useCallback(() => {
    if (gameStateRef.current !== 'paused') return;

    // Ignore anything played while paused.
    audioInputRef.current.drainNotes();

    // Adjust start time to account for pause duration
    const resumeAtTimeSec = audioInputRef.current.getCurrentTime();
    playStartTimeRef.current = applyPauseToPlayStart(playStartTimeRef.current, pausedAtTimeRef.current, resumeAtTimeSec);

    const resumeToCountdown = pausedFromCountdownRef.current;
    gameStateRef.current = resumeToCountdown ? 'countdown' : 'playing';

    setUi((s) => ({
      ...s,
      gameState: resumeToCountdown ? 'countdown' : 'playing',
    }));

    // Resume game loop
    scheduleNextFrame();
  }, [scheduleNextFrame]);

  /**
   * Stop and reset to beginning
   */
  const stop = useCallback(() => {
    cancelAnimationFrame(rafIdRef.current);
    gameStateRef.current = 'idle';
    scoringEngineRef.current.reset();

    setUi({
      gameState: 'idle',
      currentTimeSec: 0,
      countdownValue: COUNTDOWN_BEATS,
      beatActive: false,
      speed: speedRef.current,
      lookAheadSec: lookAheadRef.current,
      visibleNotes: [],
      loopConfig: loopConfigRef.current,
      loopCount: 0,
      scoreState: INITIAL_SCORE_STATE,
      timeSinceLastOnsetSec: null,
    });
  }, []);

  /**
   * Set playback speed
   */
  const setSpeed = useCallback((speed: number) => {
    const clampedSpeed = Math.max(MIN_SPEED, Math.min(MAX_SPEED, speed));
    const atTimeSec =
      gameStateRef.current === 'paused' ? pausedAtTimeRef.current : audioInputRef.current.getCurrentTime();
    playStartTimeRef.current = rebaseForSpeed(atTimeSec, playStartTimeRef.current, speedRef.current, clampedSpeed);
    speedRef.current = clampedSpeed;
    countdownClockRef.current = makeCountdownClock();
    setUi((s) => ({ ...s, speed: clampedSpeed }));
  }, [makeCountdownClock]);

  /**
   * Set look-ahead time
   */
  const setLookAhead = useCallback((sec: number) => {
    const clampedSec = Math.max(MIN_LOOK_AHEAD_SEC, Math.min(MAX_LOOK_AHEAD_SEC, sec));
    lookAheadRef.current = clampedSec;
    setUi((s) => ({ ...s, lookAheadSec: clampedSec }));
  }, []);

  /**
   * Set loop section for practice mode.
   * Pass null to disable looping.
   */
  const setLoopSection = useCallback(
    (sectionId: string | null) => {
      if (sectionId === null) {
        loopConfigRef.current = null;
        notesToScoreRef.current = allNotesRef.current;
        setUi((s) => ({ ...s, loopConfig: null, loopCount: 0 }));
        return;
      }

      const newLoopConfig = buildLoopConfig(tab, sectionId);
      if (!newLoopConfig) {
        console.warn(`Section not found or empty: ${sectionId}`);
        return;
      }

      loopConfigRef.current = newLoopConfig;
      notesToScoreRef.current = getNotesToScore(allNotesRef.current, newLoopConfig);
      setUi((s) => ({ ...s, loopConfig: newLoopConfig, loopCount: 0 }));
    },
    [tab]
  );

  // Extract section info for UI
  const sections = useMemo(
    () => tab.sections.map((s) => ({ id: s.id, name: s.name })),
    [tab]
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafIdRef.current);
    };
  }, []);

  return {
    ...ui,
    allNotes,
    duration: tabDuration,
    start,
    pause,
    resume,
    stop,
    setSpeed,
    setLookAhead,
    setLoopSection,
    sections,
    isAudioRunning: audioInput.isRunning,
    startAudio: audioInput.start,
    getCurrentTime: audioInput.getCurrentTime,
    currentPitch: audioInput.currentPitch
      ? { midi: audioInput.currentPitch.midi, clarity: audioInput.currentPitch.clarity }
      : null,
  };
}
