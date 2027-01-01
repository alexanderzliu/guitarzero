import type { MidiNote } from '../../types';

// ============================================================================
// Chord identification - names a set of sounding notes
// ============================================================================

/** Scale degrees as [semitones above the root, letter names above the root, description]. */
const DEGREES = {
  '1': [0, 0, 'root'],
  b9: [1, 1, 'flat 9th'],
  '2': [2, 1, '2nd'],
  '9': [2, 1, '9th'],
  '#9': [3, 1, 'sharp 9th'],
  b3: [3, 2, 'minor 3rd'],
  '3': [4, 2, 'major 3rd'],
  '4': [5, 3, '4th'],
  '11': [5, 3, '11th'],
  b5: [6, 4, 'flat 5th'],
  '5': [7, 4, '5th'],
  '#5': [8, 4, 'sharp 5th'],
  '6': [9, 5, '6th'],
  '13': [9, 5, '13th'],
  bb7: [9, 6, 'diminished 7th'],
  b7: [10, 6, 'minor 7th'],
  '7': [11, 6, 'major 7th'],
} as const satisfies Record<string, readonly [number, number, string]>;

export type Degree = keyof typeof DEGREES;

interface Quality {
  suffix: string;
  name: string;
  degrees: Degree[];
}

/** Most common first; earlier entries win when several names fit. */
const QUALITIES: Quality[] = [
  { suffix: '', name: 'major', degrees: ['1', '3', '5'] },
  { suffix: 'm', name: 'minor', degrees: ['1', 'b3', '5'] },
  { suffix: '5', name: 'power chord', degrees: ['1', '5'] },
  { suffix: '7', name: 'dominant 7th', degrees: ['1', '3', '5', 'b7'] },
  { suffix: 'm7', name: 'minor 7th', degrees: ['1', 'b3', '5', 'b7'] },
  { suffix: 'maj7', name: 'major 7th', degrees: ['1', '3', '5', '7'] },
  { suffix: 'sus4', name: 'suspended 4th', degrees: ['1', '4', '5'] },
  { suffix: 'sus2', name: 'suspended 2nd', degrees: ['1', '2', '5'] },
  { suffix: 'dim', name: 'diminished', degrees: ['1', 'b3', 'b5'] },
  { suffix: 'aug', name: 'augmented', degrees: ['1', '3', '#5'] },
  { suffix: '6', name: 'major 6th', degrees: ['1', '3', '5', '6'] },
  { suffix: 'm6', name: 'minor 6th', degrees: ['1', 'b3', '5', '6'] },
  { suffix: 'add9', name: 'added 9th', degrees: ['1', '3', '5', '9'] },
  { suffix: 'm(add9)', name: 'minor added 9th', degrees: ['1', 'b3', '5', '9'] },
  { suffix: '7sus4', name: '7th suspended 4th', degrees: ['1', '4', '5', 'b7'] },
  { suffix: 'dim7', name: 'diminished 7th', degrees: ['1', 'b3', 'b5', 'bb7'] },
  { suffix: 'm7b5', name: 'half-diminished', degrees: ['1', 'b3', 'b5', 'b7'] },
  { suffix: 'm(maj7)', name: 'minor major 7th', degrees: ['1', 'b3', '5', '7'] },
  { suffix: '9', name: 'dominant 9th', degrees: ['1', '3', '5', 'b7', '9'] },
  { suffix: 'm9', name: 'minor 9th', degrees: ['1', 'b3', '5', 'b7', '9'] },
  { suffix: 'maj9', name: 'major 9th', degrees: ['1', '3', '5', '7', '9'] },
  { suffix: '6/9', name: 'major 6th added 9th', degrees: ['1', '3', '5', '6', '9'] },
  { suffix: '7#9', name: 'dominant 7th sharp 9', degrees: ['1', '3', '5', 'b7', '#9'] },
  { suffix: '7b9', name: 'dominant 7th flat 9', degrees: ['1', '3', '5', 'b7', 'b9'] },
  { suffix: 'm11', name: 'minor 11th', degrees: ['1', 'b3', '5', 'b7', '9', '11'] },
  { suffix: '13', name: 'dominant 13th', degrees: ['1', '3', '5', 'b7', '9', '13'] },
];

/** Ranking penalties, in "places down the quality list". */
const INVERSION_PENALTY = 6;
const MISSING_FIFTH_PENALTY = 8;

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PITCHES = [0, 2, 4, 5, 7, 9, 11];
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MAJOR_ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_ROOTS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

export interface ChordTone {
  pitchClass: number;
  /** Spelled for this chord, e.g. Eb (not D#) in C minor. */
  note: string;
  degree: Degree;
  description: string;
}

export interface ChordMatch {
  /** e.g. "Am7" or "D/F#" */
  symbol: string;
  /** e.g. "A minor 7th" */
  fullName: string;
  tones: ChordTone[];
  missingFifth: boolean;
}

export const pitchClassOf = (midi: MidiNote): number => ((midi % 12) + 12) % 12;

export const pitchClassName = (pitchClass: number): string => SHARP_NAMES[pitchClass];

/** Spell a chord tone using the letter its degree calls for. */
function spell(root: string, degree: Degree): string {
  const [semitones, letterSteps] = DEGREES[degree];
  const rootLetter = LETTERS.indexOf(root[0]);
  const rootPitch = LETTER_PITCHES[rootLetter] + (root[1] === '#' ? 1 : root[1] === 'b' ? -1 : 0);
  const letter = (rootLetter + letterSteps) % 7;
  const accidental = ((rootPitch + semitones - LETTER_PITCHES[letter] + 18) % 12) - 6;
  return LETTERS[letter] + (accidental < 0 ? 'b' : '#').repeat(Math.abs(accidental));
}

/**
 * Name the chord formed by these notes, best guess first.
 * Many shapes have more than one valid name (C6 = Am7/C); the lowest note and
 * how common each name is decide the order.
 */
export function identifyChords(midis: MidiNote[]): ChordMatch[] {
  if (midis.length === 0) return [];
  const bass = pitchClassOf(Math.min(...midis));
  const pitches = new Set(midis.map(pitchClassOf));
  if (pitches.size < 2) return [];

  const ranked: Array<{ cost: number; match: ChordMatch }> = [];
  for (const root of pitches) {
    QUALITIES.forEach((quality, rank) => {
      const tones = quality.degrees.map((degree) => ({ degree, pitchClass: (root + DEGREES[degree][0]) % 12 }));
      const present = tones.filter((t) => pitches.has(t.pitchClass));
      if (present.length !== pitches.size) return; // some played note isn't in this chord
      const missing = tones.filter((t) => !pitches.has(t.pitchClass));
      // The fifth adds little, so guitarists often leave it out of bigger chords.
      const missingFifth = missing.length === 1 && missing[0].degree === '5' && quality.degrees.length >= 4;
      if (missing.length > 0 && !missingFifth) return;

      const rootName = (quality.degrees.includes('b3') ? MINOR_ROOTS : MAJOR_ROOTS)[root];
      const spelled = present.map((t) => ({
        ...t,
        note: spell(rootName, t.degree),
        description: DEGREES[t.degree][2],
      }));
      const bassName = spelled.find((t) => t.pitchClass === bass)!.note;
      const overBass = root === bass ? '' : `/${bassName}`;
      ranked.push({
        cost: rank + (overBass ? INVERSION_PENALTY : 0) + (missingFifth ? MISSING_FIFTH_PENALTY : 0),
        match: {
          symbol: `${rootName}${quality.suffix}${overBass}`,
          fullName: `${rootName} ${quality.name}${overBass ? ` with ${bassName} in the bass` : ''}`,
          tones: spelled,
          missingFifth,
        },
      });
    });
  }
  return ranked.sort((a, b) => a.cost - b.cost).map((r) => r.match);
}

const INTERVAL_NAMES = [
  'octave', 'minor 2nd', 'major 2nd', 'minor 3rd', 'major 3rd', 'perfect 4th',
  'tritone', 'perfect 5th', 'minor 6th', 'major 6th', 'minor 7th', 'major 7th',
];

/** Name of the distance from the lower to the higher of two notes. */
export function intervalName(a: MidiNote, b: MidiNote): string {
  return a === b ? 'unison' : INTERVAL_NAMES[Math.abs(a - b) % 12];
}
