import { describe, expect, it } from 'vitest';
import type { NoteAttack } from '../../types';
import type { RenderNote } from '../../lib/tabs/tempoUtils';
import { MIN_MIDI, MAX_MIDI } from '../../lib/audio/noteDetector';
import { midiToHz } from '../../lib/audio/midiUtils';
import { getSongTimeSec, rebaseForSpeed } from './clock';
import { getNotesToScore } from './looping';
import { getScoringDelaySec, toSongTime } from './noteIntake';
import { createScoringEngine } from './scoringEngine';

const note = (eventId: string, timeSec: number, midi: number, extra: Partial<RenderNote> = {}): RenderNote => ({
  eventId, noteIndex: 0, timeSec, durationSec: 0.2, string: 1, fret: 0, midi, isChord: false, ...extra,
});

const attack = (midi: number, timestampSec = 0): NoteAttack => ({
  timestampSec,
  rmsDb: -20,
  frequency: midiToHz(midi),
  midi,
  clarity: 0.95,
  chroma: Array.from({ length: 12 }, (_, i) => (i === midi % 12 ? 1 : 0)),
  newPitches: Array.from({ length: MAX_MIDI - MIN_MIDI + 1 }, (_, i) => (i + MIN_MIDI === midi ? 1 : 0)),
});

describe('scoring', () => {
  it('lets one attack hit only one of two nearby identical notes', () => {
    const engine = createScoringEngine();
    const notes = [note('a', 1, 64), note('b', 1.15, 64)];
    engine.processAttacks({ attacks: [{ attack: attack(64), songTimeSec: 1.13 }], allNotes: notes });
    expect(engine.annotateVisibleNotes(notes).map((n) => n.hitResult)).toEqual([undefined, 'perfect']);
  });

  it('rejects the wrong fret', () => {
    const engine = createScoringEngine();
    engine.processAttacks({ attacks: [{ attack: attack(65), songTimeSec: 1 }], allNotes: [note('a', 1, 64)] });
    expect(engine.getScoreState().score).toBe(0);
  });

  it('accepts any attack for a muted string', () => {
    const engine = createScoringEngine();
    const notes = [note('a', 1, 64, { technique: 'mute' })];
    engine.processAttacks({ attacks: [{ attack: attack(50), songTimeSec: 1 }], allNotes: notes });
    expect(engine.getScoreState().perfectCount).toBe(1);
  });

  it('does not call a note missed while a late hit may still be in analysis', () => {
    const engine = createScoringEngine();
    const graceSec = getScoringDelaySec(0.08, 1);
    const allNotes = [note('a', 1, 64)];
    engine.processMisses({ songTimeSec: 1.21 + graceSec - 0.02, graceSec, allNotes });
    expect(engine.getScoreState().missCount).toBe(0);
    engine.processMisses({ songTimeSec: 1.21 + graceSec, graceSec, allNotes });
    expect(engine.getScoreState().missCount).toBe(1);
  });
});

describe('song clock', () => {
  it('compensates input latency', () => {
    const [timed] = toSongTime({ attacks: [attack(64, 10.08)], playStartTimeSec: 9, speed: 0.5, inputOffsetSec: 0.08 });
    expect(timed.songTimeSec).toBeCloseTo(0.5);
  });

  it('keeps its place when the speed changes', () => {
    const start = rebaseForSpeed(20, 10, 1, 0.5);
    expect(getSongTimeSec(20, start, 0.5)).toBeCloseTo(10);
  });
});

it('scores only the looped section', () => {
  const notes = [note('a', 0, 64), note('b', 2, 64), note('c', 4, 64)];
  const loop = { sectionId: 's', sectionName: 's', startSec: 2, endSec: 4 };
  expect(getNotesToScore(notes, loop).map((n) => n.eventId)).toEqual(['b']);
  expect(getNotesToScore(notes, null)).toHaveLength(3);
});
