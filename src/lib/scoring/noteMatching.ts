import type { MidiNote, NoteAttack, Technique } from '../../types';
import { hzToMidi } from '../audio/midiUtils';
import { MIN_MIDI } from '../audio/noteDetector';

// ============================================================================
// Note Matching - does what was played match what the tab asked for?
//
// Checking for a known note is far more reliable than naming an unknown one,
// so matching is always done against the expected pitches.
// ============================================================================

/** A guitar a little out of tune still passes; the neighbouring fret does not. */
const PITCH_TOLERANCE_SEMITONES = 0.6;
/** Bends, slides and the like start or end away from the written fret. */
const EXPRESSIVE_TOLERANCE_SEMITONES = 2.5;
/** How dominant a pitch must be among those that started at the attack. */
const MIN_NEW_PITCH_STRENGTH = 0.8;
/** Weaker evidence is enough when single-pitch detection agrees. */
const MIN_CONFIRMED_STRENGTH = 0.7;
/** Similarity (0-1) between the strum and the expected chord's pitch classes. */
const MIN_CHORD_SIMILARITY = 0.65;

const EXPRESSIVE: ReadonlySet<Technique> = new Set(['bend', 'slide', 'hammer-on', 'pull-off', 'vibrato']);

/** Pitch-class profile a chord is expected to produce, overtones included. */
export function chordTemplate(midis: MidiNote[]): number[] {
  const template = new Array<number>(12).fill(0);
  for (const midi of midis) {
    for (let h = 1; h <= 6; h++) {
      template[Math.round(midi + 12 * Math.log2(h)) % 12] += 0.6 ** (h - 1);
    }
  }
  const norm = Math.hypot(...template);
  return template.map((v) => v / norm);
}

export function chordSimilarity(chroma: number[], midis: MidiNote[]): number {
  return chordTemplate(midis).reduce((sum, v, i) => sum + v * chroma[i], 0);
}

export function attackMatches(attack: NoteAttack, expected: MidiNote[], technique?: Technique): boolean {
  if (technique === 'mute') return true; // a muted string has no pitch to check
  if (expected.length > 1) return chordSimilarity(attack.chroma, expected) >= MIN_CHORD_SIMILARITY;

  const [midi] = expected;
  const strength = attack.newPitches[midi - MIN_MIDI] ?? 0;
  if (strength >= MIN_NEW_PITCH_STRENGTH) return true;
  if (attack.frequency === null) return false;

  // Single-pitch detection can be fooled by a mix of ringing strings, so unless
  // the pitch is meant to move it needs some support from the spectrum.
  const distance = Math.abs(hzToMidi(attack.frequency) - midi);
  if (technique && EXPRESSIVE.has(technique)) return distance <= EXPRESSIVE_TOLERANCE_SEMITONES;
  return distance <= PITCH_TOLERANCE_SEMITONES && strength >= MIN_CONFIRMED_STRENGTH;
}
