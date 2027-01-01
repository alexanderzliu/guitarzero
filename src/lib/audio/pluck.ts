import type { MidiNote } from '../../types';
import { midiToHz } from './midiUtils';

/** Karplus-Strong plucked string: the string's initial shape circulating in a damped delay line. */
export function pluckSamples(midi: MidiNote, sampleRate: number, durationSec: number): Float32Array {
  const period = sampleRate / midiToHz(midi);
  // The averaging filter adds half a sample of delay; an all-pass supplies the rest.
  const delay = Math.floor(period - 0.5 - 0.1);
  const fraction = period - 0.5 - delay;
  const allpass = (1 - fraction) / (1 + fraction);

  const line = new Float32Array(delay);
  // A plucked string starts as a triangle peaking where the pick pulls it.
  const pickAt = delay * 0.18;
  for (let i = 0; i < delay; i++) {
    line[i] = i < pickAt ? i / pickAt : (delay - i) / (delay - pickAt);
  }
  const mean = line.reduce((a, b) => a + b, 0) / delay;
  for (let i = 0; i < delay; i++) line[i] -= mean;

  const loss = 0.001 ** (period / sampleRate / 4); // fade to -60dB in about 4s
  const out = new Float32Array(Math.round(durationSec * sampleRate));
  let previous = 0;
  let apIn = 0;
  let apOut = 0;
  for (let i = 0; i < out.length; i++) {
    const current = line[i % delay];
    out[i] = current;
    const averaged = loss * 0.5 * (current + previous);
    previous = current;
    apOut = allpass * averaged + apIn - allpass * apOut;
    apIn = averaged;
    line[i % delay] = apOut;
  }
  return out;
}

let context: AudioContext | null = null;
const buffers = new Map<MidiNote, AudioBuffer>();
/** One voice per string: plucking a string again silences what it was playing. */
const voices = new Map<number, { source: AudioBufferSourceNode; gain: GainNode }>();

function silence(string: number, atSec: number) {
  const voice = voices.get(string);
  if (!voice) return;
  voice.gain.gain.setTargetAtTime(0, atSec, 0.01);
  voice.source.stop(atSec + 0.1);
  voices.delete(string);
}

/** Play notes in the given order, `gapSec` apart (a small gap sounds like a strum). */
export function playStrings(notes: Array<{ string: number; midi: MidiNote }>, gapSec = 0.03): void {
  context ??= new AudioContext();
  void context.resume();
  const start = context.currentTime + 0.01;

  notes.forEach(({ string, midi }, i) => {
    const ctx = context!;
    let buffer = buffers.get(midi);
    if (!buffer) {
      const samples = pluckSamples(midi, ctx.sampleRate, 3);
      buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
      buffer.getChannelData(0).set(samples);
      buffers.set(midi, buffer);
    }
    const at = start + i * gapSec;
    silence(string, at);
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = buffer;
    gain.gain.value = 0.35;
    source.connect(gain).connect(ctx.destination);
    source.start(at);
    voices.set(string, { source, gain });
  });
}
