import { describe, expect, it } from 'vitest';
import type { NoteAttack, OnsetEvent } from '../../types';
import { attackMatches } from '../scoring/noteMatching';
import { MAX_ANALYSIS_DELAY_SEC, NoteDetector } from './noteDetector';
import { pluckSamples } from './pluck';

const BLOCK = 128;

interface Pluck {
  t: number;
  midis: number[];
}

/** Every note rings on to the end, as open strings do: the hard case for onset detection. */
function perform(plucks: Pluck[], { gain = 0.3, noise = 0.0003, sampleRate = 48000 } = {}) {
  const audio = new Float32Array(Math.ceil((plucks.at(-1)!.t + 1) * sampleRate));
  let seed = 1;
  for (let i = 0; i < audio.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    audio[i] = (seed / 2 ** 31 - 1) * noise;
  }
  for (const { t, midis } of plucks) {
    midis.forEach((midi, i) => {
      const start = Math.round((t + i * 0.008) * sampleRate);
      const samples = pluckSamples(midi, sampleRate, 3);
      for (let k = 0; k < samples.length && start + k < audio.length; k++) audio[start + k] += samples[k] * gain;
    });
  }
  return audio;
}

function listen(audio: Float32Array, sampleRate = 48000, toChannels = (b: Float32Array) => [b]) {
  const notes: NoteAttack[] = [];
  const onsets: OnsetEvent[] = [];
  const delays: number[] = [];
  let now = 0;
  const detector = new NoteDetector(sampleRate, {
    onOnset: (o) => onsets.push(o),
    onNote: (n) => {
      notes.push(n);
      delays.push(now - n.timestampSec);
    },
  });
  for (let i = 0; i + BLOCK <= audio.length; i += BLOCK) {
    now = (i + BLOCK) / sampleRate;
    detector.process(toChannels(audio.subarray(i, i + BLOCK)), i / sampleRate);
  }
  return { notes, onsets, delays };
}

const melody = (midis: number[], gap = 0.3): Pluck[] => midis.map((midi, i) => ({ t: 0.6 + i * gap, midis: [midi] }));

function expectAllHeard(notes: NoteAttack[], plucks: Pluck[]) {
  expect(notes).toHaveLength(plucks.length);
  plucks.forEach((p, i) => {
    expect(Math.abs(notes[i].timestampSec - p.t)).toBeLessThan(0.03);
    expect(attackMatches(notes[i], p.midis), `note ${i} (${p.midis})`).toBe(true);
  });
}

describe('NoteDetector', () => {
  const pentatonic = melody([40, 43, 45, 47, 50, 52, 55, 57, 59, 62, 64, 67]);

  it('hears every note of a scale while earlier notes ring on', () => {
    expectAllHeard(listen(perform(pentatonic)).notes, pentatonic);
  });

  it('hears the same note picked repeatedly', () => {
    const plucks = melody(Array(8).fill(45));
    expectAllHeard(listen(perform(plucks)).notes, plucks);
  });

  it.each([
    ['very quiet', 0.015],
    ['loud', 1],
  ])('works with a %s input', (_, gain) => {
    expectAllHeard(listen(perform(pentatonic, { gain, noise: gain * 0.001 })).notes, pentatonic);
  });

  it.each([44100, 96000])('works at %i Hz', (sampleRate) => {
    expectAllHeard(listen(perform(pentatonic, { sampleRate }), sampleRate).notes, pentatonic);
  });

  it('hears a guitar plugged into the second input of a stereo interface', () => {
    const { notes } = listen(perform(pentatonic), 48000, (b) => [new Float32Array(b.length), b]);
    expectAllHeard(notes, pentatonic);
  });

  it('rejects notes one or two frets away from the one played', () => {
    const { notes } = listen(perform(pentatonic));
    const wrong = [-2, -1, 1, 2].flatMap((d) => pentatonic.map((p, i) => attackMatches(notes[i], [p.midis[0] + d])));
    expect(wrong.filter(Boolean)).toHaveLength(0);
  });

  it('tells chords apart', () => {
    const chords = {
      G: [43, 47, 50, 55, 59, 67],
      C: [48, 52, 55, 60, 64],
      D: [50, 57, 62, 66],
      Em: [40, 47, 52, 55, 59, 64],
    };
    for (const midis of Object.values(chords)) {
      const { notes } = listen(perform([{ t: 0.6, midis }]));
      expect(notes).toHaveLength(1);
      expect(attackMatches(notes[0], midis)).toBe(true);
    }
    const [d] = listen(perform([{ t: 0.6, midis: chords.D }])).notes;
    expect(attackMatches(d, chords.C)).toBe(false);
    expect(attackMatches(d, chords.Em)).toBe(false);
  });

  it('stays silent on background noise', () => {
    const noise = perform([{ t: 8, midis: [] }], { noise: 0.005 });
    expect(listen(noise).onsets).toHaveLength(0);
  });

  it('reports within the delay that scoring allows for', () => {
    const { delays } = listen(perform(pentatonic));
    expect(Math.max(...delays)).toBeLessThanOrEqual(MAX_ANALYSIS_DELAY_SEC);
  });
});
