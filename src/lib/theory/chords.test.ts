import { describe, expect, it } from 'vitest';
import { TUNINGS } from '../../types';
import { identifyChords } from './chords';
import { CHORD_SHAPES, type Fingering } from './shapes';

const midis = (f: Fingering) => f.flatMap((fret, i) => (fret === null ? [] : [TUNINGS.standard[i] + fret]));

describe('identifyChords', () => {
  for (const { group, shapes } of CHORD_SHAPES) {
    it.each(shapes)(`${group}: $symbol shape is named $symbol`, ({ symbol, fingering }) => {
      expect(identifyChords(midis(fingering))[0]?.symbol).toBe(symbol);
    });
  }

  it('offers the other names a shape can have', () => {
    const names = identifyChords([48, 52, 57, 60, 67]).map((c) => c.symbol);
    expect(names[0]).toBe('C6');
    expect(names).toContain('Am7/C');
  });

  it('spells notes for the chord they are in', () => {
    const spelled = (notes: number[]) => identifyChords(notes)[0].tones.map((t) => t.note);
    expect(spelled([48, 51, 55])).toEqual(['C', 'Eb', 'G']);
    expect(spelled([50, 54, 57])).toEqual(['D', 'F#', 'A']);
    expect(spelled([54, 58, 61])).toEqual(['F#', 'A#', 'C#']);
  });

  it('recognises a 7th chord without its fifth', () => {
    expect(identifyChords([48, 52, 58])[0]).toMatchObject({ symbol: 'C7', missingFifth: true });
  });

  it('has no name for single notes or clusters', () => {
    expect(identifyChords([40, 52])).toEqual([]);
    expect(identifyChords([48, 49, 50, 51])).toEqual([]);
  });
});
