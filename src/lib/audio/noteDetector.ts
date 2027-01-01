import type { NoteAttack, OnsetEvent, PitchDetectionResult } from '../../types';
import { SpectrumAnalyzer } from './fft';
import { hzToMidi, midiToHz } from './midiUtils';
import { YinDetector } from './yin';

// ============================================================================
// Note Detector - turns a guitar signal into timed, identified note attacks
//
// 1. An attack is found from *spectral flux* (new energy appearing at any
//    frequency), not from overall loudness. A string that is still ringing hides
//    the loudness jump of the next pluck but not the new frequencies.
// 2. The pitch is then measured only on audio recorded *after* the attack, so
//    the previous note can't be mistaken for the new one. The result is reported
//    ~100ms later but carries the time of the attack itself.
//
// Pure DSP with no Web Audio dependency: the AudioWorklet and the tests run the
// same code.
// ============================================================================

export const MIN_MIDI = 36;
export const MAX_MIDI = 88;

/** Longest time between an attack and the message that identifies it. */
export const MAX_ANALYSIS_DELAY_SEC = 0.12;

const SILENCE_DB = -62;
const MIN_ONSET_GAP_SEC = 0.07;
const FLUX_MEDIAN_RATIO = 1.6;
const FLUX_FLOOR = 0.07;
/** Spectra are log-compressed relative to the recent peak, so input gain doesn't matter. */
const LOG_GAIN = 100;
const MIN_REFERENCE = 0.003;
const REFERENCE_HALF_LIFE_SEC = 2;
/** Attack noise to skip before measuring pitch. */
const ATTACK_SKIP_SEC = 0.012;
const STREAM_INTERVAL_SEC = 1 / 30;
/** Many, weighted almost equally: bright pickups give low strings a weak fundamental. */
const HARMONICS = 10;
const HARMONIC_DECAY = 0.9;

export interface NoteDetectorCallbacks {
  /** Fired as soon as an attack is seen (pitch not known yet). */
  onOnset?: (onset: OnsetEvent) => void;
  /** Fired once the attack's pitch content has been analysed. */
  onNote?: (note: NoteAttack) => void;
  /** Continuous tuner-style readout, ~30/sec. */
  onPitch?: (pitch: PitchDetectionResult) => void;
  onLevel?: (level: { rmsDb: number; peakDb: number }) => void;
}

const toDb = (x: number) => (x > 0 ? Math.max(-100, 20 * Math.log10(x)) : -100);

export class NoteDetector {
  private readonly sampleRate: number;
  private readonly callbacks: NoteDetectorCallbacks;

  private readonly ring: Float32Array;
  private readonly mask: number;
  private written = 0;
  private timeOffset = 0;

  // Onset detection
  private readonly hop: number;
  private readonly fluxAnalyzer: SpectrumAnalyzer;
  private readonly fluxFrame: Float32Array;
  private readonly fluxLoBin: number;
  private readonly fluxHiBin: number;
  /** Log spectra of the last two hops; flux compares against the older one. */
  private readonly logSpectra: [Float32Array, Float32Array, Float32Array];
  private readonly fluxHistory: Float32Array;
  private readonly sortBuffer: Float32Array;
  private fluxCount = 0;
  private reference = MIN_REFERENCE;
  private lastOnsetSample = -Infinity;

  // Pitch analysis
  private readonly yin: YinDetector;
  private readonly yinFrame: Float32Array;
  private readonly toneWindow: number;
  private readonly toneAnalyzer: SpectrumAnalyzer;
  private readonly toneFrame: Float32Array;
  private readonly before: Float32Array;
  private pending: { sample: number; rmsDb: number } | null = null;
  private lastStreamSample = 0;

  constructor(sampleRate: number, callbacks: NoteDetectorCallbacks) {
    this.sampleRate = sampleRate;
    this.callbacks = callbacks;

    // Sizes are chosen for 44.1/48kHz and doubled for 96kHz interfaces.
    const scale = 2 ** Math.max(0, Math.round(Math.log2(sampleRate / 48000)));

    this.hop = 256 * scale;
    const fluxWindow = 1024 * scale;
    this.fluxAnalyzer = new SpectrumAnalyzer(fluxWindow);
    this.fluxFrame = new Float32Array(fluxWindow);
    this.fluxLoBin = Math.ceil((70 * fluxWindow) / sampleRate);
    this.fluxHiBin = Math.floor((8000 * fluxWindow) / sampleRate);
    const bins = fluxWindow / 2 + 1;
    this.logSpectra = [new Float32Array(bins), new Float32Array(bins), new Float32Array(bins)];
    this.fluxHistory = new Float32Array(Math.round((0.25 * sampleRate) / this.hop));
    this.sortBuffer = new Float32Array(this.fluxHistory.length);

    // YIN at half rate: a quarter of the work, still far above guitar pitches.
    this.yin = new YinDetector(1024 * scale, sampleRate / 2, 60, 1400);
    this.yinFrame = new Float32Array(this.yin.frameSize);

    this.toneWindow = 4096 * scale;
    this.toneAnalyzer = new SpectrumAnalyzer(this.toneWindow, this.toneWindow * 2);
    this.toneFrame = new Float32Array(this.toneWindow);
    this.before = new Float32Array(this.toneWindow + 1);

    this.ring = new Float32Array(16384 * scale);
    this.mask = this.ring.length - 1;
  }

  /**
   * Feed a block of audio. All channels are summed, so a guitar plugged into
   * the second input of a stereo interface is heard too.
   * @param startTimeSec clock time of the first sample in the block
   */
  process(channels: Float32Array[], startTimeSec: number): void {
    const length = channels[0]?.length ?? 0;
    this.timeOffset = startTimeSec - this.written / this.sampleRate;
    for (let i = 0; i < length; i++) {
      let sample = 0;
      for (let c = 0; c < channels.length; c++) sample += channels[c][i];
      this.ring[this.written & this.mask] = sample;
      this.written++;
      if (this.written % this.hop === 0) this.onHop();
    }
  }

  private toTime(sample: number): number {
    return this.timeOffset + sample / this.sampleRate;
  }

  /** Copy samples [start, start + out.length) from the ring; unwritten history reads as 0. */
  private read(start: number, out: Float32Array): void {
    for (let i = 0; i < out.length; i++) {
      out[i] = start + i < 0 ? 0 : this.ring[(start + i) & this.mask];
    }
  }

  private detectPitch(start: number): { frequency: number | null; clarity: number } {
    for (let i = 0; i < this.yinFrame.length; i++) {
      const at = start + 2 * i;
      this.yinFrame[i] = at < 0 ? 0 : 0.5 * (this.ring[at & this.mask] + this.ring[(at + 1) & this.mask]);
    }
    return this.yin.detect(this.yinFrame);
  }

  private onHop(): void {
    this.detectOnset();

    if (this.pending) {
      const ready = this.pending.sample + ATTACK_SKIP_SEC * this.sampleRate + this.toneWindow;
      if (this.written >= ready) this.resolvePending();
    }

    if (this.written - this.lastStreamSample >= STREAM_INTERVAL_SEC * this.sampleRate) {
      this.lastStreamSample = this.written;
      this.streamPitchAndLevel();
    }
  }

  private detectOnset(): void {
    this.read(this.written - this.fluxFrame.length, this.fluxFrame);
    const magnitudes = this.fluxAnalyzer.analyze(this.fluxFrame);

    let power = 0;
    for (const v of this.fluxFrame) power += v * v;
    const rmsDb = toDb(Math.sqrt(power / this.fluxFrame.length));

    let loudest = 0;
    for (let k = this.fluxLoBin; k <= this.fluxHiBin; k++) loudest = Math.max(loudest, magnitudes[k]);
    const decay = 0.5 ** (this.hop / this.sampleRate / REFERENCE_HALF_LIFE_SEC);
    this.reference = Math.max(MIN_REFERENCE, loudest, this.reference * decay);
    const gain = LOG_GAIN / this.reference;

    const [oldest, previous, current] = this.logSpectra;
    let flux = 0;
    for (let k = this.fluxLoBin; k <= this.fluxHiBin; k++) {
      current[k] = Math.log1p(gain * magnitudes[k]);
      // Compare with the loudest neighbour so vibrato and bends don't read as attacks.
      const reference = Math.max(oldest[k - 1], oldest[k], oldest[k + 1]);
      if (current[k] > reference) flux += current[k] - reference;
    }
    flux /= this.fluxHiBin - this.fluxLoBin + 1;
    this.logSpectra[0] = previous;
    this.logSpectra[1] = current;
    this.logSpectra[2] = oldest;

    const n = this.fluxHistory.length;
    const last = this.fluxCount > 0 ? this.fluxHistory[(this.fluxCount - 1) % n] : 0;
    this.sortBuffer.set(this.fluxHistory);
    this.sortBuffer.sort();
    const threshold = FLUX_FLOOR + FLUX_MEDIAN_RATIO * this.sortBuffer[n >> 1];
    this.fluxHistory[this.fluxCount % n] = flux;
    this.fluxCount++;

    const attackSample = this.written - this.hop;
    if (
      this.fluxCount > this.sortBuffer.length &&
      flux > threshold &&
      flux > last &&
      rmsDb > SILENCE_DB &&
      attackSample - this.lastOnsetSample > MIN_ONSET_GAP_SEC * this.sampleRate
    ) {
      // A faster player got here first: settle the previous note with what we have.
      if (this.pending) this.resolvePending();
      this.lastOnsetSample = attackSample;
      this.pending = { sample: attackSample, rmsDb };
      this.callbacks.onOnset?.({ timestampSec: this.toTime(attackSample), rmsDb });
    }
  }

  private resolvePending(): void {
    const { sample, rmsDb } = this.pending!;
    this.pending = null;

    const start = sample + Math.round(ATTACK_SKIP_SEC * this.sampleRate);
    // When cut short by the next attack, analyse only audio that exists.
    const pitchStart = Math.min(start + this.hop * 2, this.written - 2 * this.yin.frameSize);
    const { frequency, clarity } = this.detectPitch(pitchStart);

    this.read(sample - this.toneWindow, this.toneFrame);
    this.before.set(this.toneAnalyzer.analyze(this.toneFrame));
    this.read(Math.min(start, this.written - this.toneWindow), this.toneFrame);
    const after = this.toneAnalyzer.analyze(this.toneFrame);

    this.callbacks.onNote?.({
      timestampSec: this.toTime(sample),
      rmsDb,
      frequency,
      midi: frequency ? Math.round(hzToMidi(frequency)) : null,
      clarity,
      chroma: this.computeChroma(after),
      newPitches: this.computeNewPitches(this.before, after),
    });
  }

  /** Energy per pitch class (C=0) from spectral peaks, normalised to unit length. */
  private computeChroma(spectrum: Float32Array): number[] {
    const hzPerBin = this.sampleRate / this.toneAnalyzer.fftSize;
    const chroma = new Array<number>(12).fill(0);
    const hi = Math.floor(1400 / hzPerBin);
    for (let k = Math.ceil(75 / hzPerBin); k <= hi; k++) {
      const m = spectrum[k];
      if (m <= spectrum[k - 1] || m < spectrum[k + 1]) continue;
      const shift = (spectrum[k + 1] - spectrum[k - 1]) / (2 * (2 * m - spectrum[k - 1] - spectrum[k + 1]));
      const midi = hzToMidi((k + shift) * hzPerBin);
      const nearest = Math.round(midi);
      const inTune = Math.max(0, 1 - 1.6 * Math.abs(midi - nearest));
      chroma[nearest % 12] += Math.sqrt(m) * inTune;
    }
    const norm = Math.hypot(...chroma);
    return norm > 0 ? chroma.map((v) => v / norm) : chroma;
  }

  /**
   * How strongly each MIDI pitch (MIN_MIDI..MAX_MIDI) *started* at this attack:
   * the harmonic energy gained relative to just before it, scaled so the best is 1.
   * Lets a melody note be recognised while other strings keep ringing.
   */
  private computeNewPitches(before: Float32Array, after: Float32Array): number[] {
    const hzPerBin = this.sampleRate / this.toneAnalyzer.fftSize;
    const strengths: number[] = [];
    let best = 0;
    for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi++) {
      const f0 = midiToHz(midi);
      let strength = 0;
      for (let h = 1; h <= HARMONICS; h++) {
        const lo = Math.round((f0 * h * 0.985) / hzPerBin);
        const hi = Math.round((f0 * h * 1.015) / hzPerBin);
        let gain = 0;
        for (let k = lo; k <= hi; k++) gain = Math.max(gain, after[k] - before[k]);
        strength += Math.sqrt(gain) * HARMONIC_DECAY ** (h - 1);
      }
      strengths.push(strength);
      best = Math.max(best, strength);
    }
    return best > 0 ? strengths.map((s) => s / best) : strengths;
  }

  private streamPitchAndLevel(): void {
    const start = this.written - 2 * this.yin.frameSize;
    let power = 0;
    let peak = 0;
    for (let i = start; i < this.written; i++) {
      const v = i < 0 ? 0 : Math.abs(this.ring[i & this.mask]);
      power += v * v;
      peak = Math.max(peak, v);
    }
    const rmsDb = toDb(Math.sqrt(power / (this.written - start)));
    const { frequency, clarity } = rmsDb > SILENCE_DB ? this.detectPitch(start) : { frequency: null, clarity: 0 };

    this.callbacks.onPitch?.({
      timestampSec: this.toTime(this.written),
      frequency,
      midi: frequency ? Math.round(hzToMidi(frequency)) : null,
      clarity,
      rmsDb,
    });
    this.callbacks.onLevel?.({ rmsDb, peakDb: toDb(peak) });
  }
}
