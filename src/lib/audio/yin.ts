/**
 * YIN monophonic pitch detection.
 * Reference: http://audition.ens.fr/adc/pdf/2002_JASA_YIN.pdf
 */
export class YinDetector {
  /** Number of samples `detect` reads. */
  readonly frameSize: number;
  private readonly sampleRate: number;
  private readonly threshold: number;
  private readonly integration: number;
  private readonly minTau: number;
  private readonly maxTau: number;
  private readonly diff: Float32Array;

  constructor(frameSize: number, sampleRate: number, minHz: number, maxHz: number, threshold = 0.15) {
    this.frameSize = frameSize;
    this.sampleRate = sampleRate;
    this.threshold = threshold;
    this.minTau = Math.max(2, Math.floor(sampleRate / maxHz));
    this.maxTau = Math.min(frameSize >> 1, Math.ceil(sampleRate / minHz));
    this.integration = frameSize - this.maxTau - 1;
    this.diff = new Float32Array(this.maxTau + 2);
  }

  detect(x: Float32Array): { frequency: number | null; clarity: number } {
    const { diff, integration, minTau, maxTau } = this;

    // Cumulative-mean-normalised difference function
    diff[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= maxTau + 1; tau++) {
      let sum = 0;
      for (let i = 0; i < integration; i++) {
        const d = x[i] - x[i + tau];
        sum += d * d;
      }
      running += sum;
      diff[tau] = running > 0 ? (sum * tau) / running : 1;
    }

    // First dip below the threshold, followed to its minimum
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (diff[tau] >= this.threshold) continue;
      while (tau < maxTau && diff[tau + 1] < diff[tau]) tau++;

      const s0 = diff[tau - 1];
      const s1 = diff[tau];
      const s2 = diff[tau + 1];
      const curvature = s0 + s2 - 2 * s1;
      const shift = curvature > 0 ? (s0 - s2) / (2 * curvature) : 0;
      return { frequency: this.sampleRate / (tau + shift), clarity: 1 - s1 };
    }
    return { frequency: null, clarity: 0 };
  }
}
