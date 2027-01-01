/**
 * Minimal radix-2 FFT that returns the magnitude spectrum of a Hann-windowed
 * real signal. Buffers are allocated once so it is safe on the audio thread.
 */
export class SpectrumAnalyzer {
  /** Magnitudes for bins 0..fftSize/2 (reused between calls). */
  readonly magnitudes: Float32Array;
  readonly fftSize: number;
  private readonly window: Float32Array;
  private readonly re: Float32Array;
  private readonly im: Float32Array;
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;
  private readonly rev: Uint32Array;

  /** `windowSize` samples are analysed; `fftSize` (power of two) may be larger to zero-pad. */
  constructor(windowSize: number, fftSize: number = windowSize) {
    this.fftSize = fftSize;
    this.magnitudes = new Float32Array(fftSize / 2 + 1);
    this.re = new Float32Array(fftSize);
    this.im = new Float32Array(fftSize);

    this.window = new Float32Array(windowSize);
    for (let i = 0; i < windowSize; i++) {
      // Scaled so that a full-scale sine has a peak magnitude of ~1.
      this.window[i] = (1 - Math.cos((2 * Math.PI * i) / windowSize)) * (2 / windowSize);
    }

    this.cos = new Float32Array(fftSize / 2);
    this.sin = new Float32Array(fftSize / 2);
    for (let i = 0; i < fftSize / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / fftSize);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / fftSize);
    }

    const bits = Math.log2(fftSize);
    this.rev = new Uint32Array(fftSize);
    for (let i = 0; i < fftSize; i++) {
      this.rev[i] = (this.rev[i >> 1] >> 1) | ((i & 1) << (bits - 1));
    }
  }

  /** Analyse the first `windowSize` samples of `input`. */
  analyze(input: Float32Array): Float32Array {
    const { re, im, rev, cos, sin, window, fftSize, magnitudes } = this;
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < window.length; i++) re[rev[i]] = input[i] * window[i];

    for (let size = 2; size <= fftSize; size *= 2) {
      const half = size / 2;
      const step = fftSize / size;
      for (let start = 0; start < fftSize; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * step];
          const wi = sin[k * step];
          const a = start + k;
          const b = a + half;
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }

    for (let i = 0; i < magnitudes.length; i++) {
      magnitudes[i] = Math.hypot(re[i], im[i]);
    }
    return magnitudes;
  }
}
