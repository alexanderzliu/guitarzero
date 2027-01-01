/**
 * AudioWorklet wrapper around NoteDetector.
 *
 * Loaded via Vite's `?worker&url`, which bundles the imports, so the code that
 * runs on the audio thread is the same code the tests cover.
 */
import { NoteDetector } from '../lib/audio/noteDetector';
import type { WorkletMessage } from '../types';

// AudioWorkletGlobalScope globals (not part of TypeScript's DOM lib)
declare const sampleRate: number;
declare const currentTime: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

class PitchDetectorProcessor extends AudioWorkletProcessor {
  private readonly detector = new NoteDetector(sampleRate, {
    onOnset: (data) => this.send({ type: 'onset', data }),
    onNote: (data) => this.send({ type: 'note', data }),
    onPitch: (data) => this.send({ type: 'pitch', data }),
    onLevel: (data) => this.send({ type: 'level', data }),
  });

  private send(message: WorkletMessage) {
    this.port.postMessage(message);
  }

  process(inputs: Float32Array[][]): boolean {
    const channels = inputs[0];
    if (channels?.length) this.detector.process(channels, currentTime);
    return true;
  }
}

registerProcessor('pitch-detector', PitchDetectorProcessor);
