import { BANDS, OUT_LENGTH, type Analyser } from "./analyser.ts";

const N = 2048;
/** The real input is packed into a complex FFT of half the size. */
const H = 1024;
const HOP = 512;
const HISTORY = 48;
const REFRACTORY = 9;
/** 10 / ln(10): turns `Math.log` into decibels without a second call. */
const DB = 10 / Math.LN10;

/**
 * The plain JavaScript engine: the algorithm of `dsp/analyser.blood`, with typed arrays made once.
 * Hot loops read the arrays from locals, and nothing is allocated per block.
 */
export class JsAnalyser implements Analyser {
  readonly out = new Float32Array(OUT_LENGTH);
  #ring = new Float32Array(N);
  #window = new Float32Array(N);
  #re = new Float32Array(H);
  #im = new Float32Array(H);
  /** Twiddles of the stage with half-size `h` start at `h`. */
  #twRe = new Float32Array(H);
  #twIm = new Float32Array(H);
  /** Twiddles that split the packed FFT into the real spectrum. */
  #spRe = new Float32Array(H);
  #spIm = new Float32Array(H);
  #power = new Float32Array(H);
  #level = new Float32Array(H);
  #weight = new Float32Array(1200);
  #gainDb = new Float32Array(BANDS);
  #flux = new Float32Array(HISTORY);
  #swapTo = new Uint32Array(H);
  #bandBin = new Uint32Array(BANDS);
  #bandAt = new Uint32Array(BANDS + 1);
  #pos = 0;
  #fill = 0;
  #fluxAt = 0;
  #quiet = 0;
  #sumSq = 0.0;
  #flux1 = 0.0;
  #flux2 = 0.0;

  constructor(rate: number) {
    for (let i = 0; i < N; i++) this.#window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
    let j = 0;
    for (let i = 0; i < H; i++) {
      this.#swapTo[i] = j;
      let bit = H >> 1;
      while ((j & bit) !== 0) {
        j ^= bit;
        bit >>= 1;
      }
      j |= bit;
    }
    for (let half = 1; half < H; half <<= 1) {
      for (let k = 0; k < half; k++) {
        this.#twRe[half + k] = Math.cos((Math.PI * k) / half);
        this.#twIm[half + k] = -Math.sin((Math.PI * k) / half);
      }
    }
    for (let k = 0; k < H; k++) {
      this.#spRe[k] = Math.cos((2 * Math.PI * k) / N);
      this.#spIm[k] = -Math.sin((2 * Math.PI * k) / N);
    }
    this.#setupBands(rate);
  }

  #setupBands(rate: number): void {
    const lo = 40;
    const step = Math.log(Math.min(16000, rate * 0.45) / lo) / BANDS;
    let at = 0;
    for (let b = 0; b < BANDS; b++) {
      const from = (lo * Math.exp(step * b) * N) / rate;
      const to = (lo * Math.exp(step * (b + 1)) * N) / rate;
      let k = Math.floor(from + 0.5);
      this.#bandBin[b] = k;
      this.#bandAt[b] = at;
      for (; k < H && k - 0.5 < to; k++) this.#weight[at++] = Math.min(to, k + 0.5) - Math.max(from, k - 0.5);
      this.#gainDb[b] = 1.5 * Math.log2(to / from) * b;
    }
    this.#bandAt[BANDS] = at;
  }

  process(left: Float32Array, right: Float32Array): number {
    const ring = this.#ring;
    const length = left.length;
    let pos = this.#pos;
    let fill = this.#fill;
    let sumSq = this.#sumSq;
    let frames = 0;
    for (let i = 0; i < length; i++) {
      const x = (left[i]! + right[i]!) * 0.5;
      ring[pos] = x;
      pos = (pos + 1) & (N - 1);
      sumSq += x * x;
      if (++fill === HOP) {
        fill = 0;
        this.#pos = pos;
        this.#frame(sumSq);
        sumSq = 0;
        frames++;
      }
    }
    this.#pos = pos;
    this.#fill = fill;
    this.#sumSq = sumSq;
    return frames;
  }

  #fft(): void {
    const re = this.#re;
    const im = this.#im;
    const twRe = this.#twRe;
    const twIm = this.#twIm;
    for (let i = 0; i < H; i += 4) {
      const ar = re[i]! + re[i + 1]!;
      const ai = im[i]! + im[i + 1]!;
      const br = re[i]! - re[i + 1]!;
      const bi = im[i]! - im[i + 1]!;
      const cr = re[i + 2]! + re[i + 3]!;
      const ci = im[i + 2]! + im[i + 3]!;
      const dr = re[i + 2]! - re[i + 3]!;
      const di = im[i + 2]! - im[i + 3]!;
      re[i] = ar + cr;
      im[i] = ai + ci;
      re[i + 1] = br + di;
      im[i + 1] = bi - dr;
      re[i + 2] = ar - cr;
      im[i + 2] = ai - ci;
      re[i + 3] = br - di;
      im[i + 3] = bi + dr;
    }
    for (let half = 4; half < H; half <<= 1) {
      for (let base = 0; base < H; base += half << 1) {
        for (let k = 0; k < half; k++) {
          const a = base + k;
          const b = a + half;
          const wr = twRe[half + k]!;
          const wi = twIm[half + k]!;
          const br = re[b]!;
          const bi = im[b]!;
          const tr = wr * br - wi * bi;
          const ti = wr * bi + wi * br;
          const ar = re[a]!;
          const ai = im[a]!;
          re[a] = ar + tr;
          im[a] = ai + ti;
          re[b] = ar - tr;
          im[b] = ai - ti;
        }
      }
    }
  }

  #frame(sumSq: number): void {
    const ring = this.#ring;
    const window = this.#window;
    const re = this.#re;
    const im = this.#im;
    const swapTo = this.#swapTo;
    const start = this.#pos;
    for (let i = 0; i < H; i++) {
      const to = swapTo[i]!;
      const a = i * 2;
      re[to] = ring[(start + a) & (N - 1)]! * window[a]!;
      im[to] = ring[(start + a + 1) & (N - 1)]! * window[a + 1]!;
    }
    this.#fft();

    const power = this.#power;
    const level = this.#level;
    const spRe = this.#spRe;
    const spIm = this.#spIm;
    const norm = (2 / N) * (2 / N);
    const dc = re[0]! + im[0]!;
    power[0] = dc * dc * norm;
    for (let k = 1; k < H; k++) {
      const m = H - k;
      const er = re[k]! + re[m]!;
      const ei = im[k]! - im[m]!;
      const or = im[k]! + im[m]!;
      const oi = re[m]! - re[k]!;
      const sr = spRe[k]!;
      const si = spIm[k]!;
      const xr = er + sr * or - si * oi;
      const xi = ei + sr * oi + si * or;
      power[k] = (xr * xr + xi * xi) * norm;
    }

    let flux = 0.0;
    for (let k = 0; k < H; k++) {
      const v = Math.sqrt(Math.sqrt(power[k]!));
      const d = v - level[k]!;
      level[k] = v;
      if (d > 0) flux += d;
    }
    flux /= H;

    const out = this.out;
    const weight = this.#weight;
    const bandAt = this.#bandAt;
    for (let b = 0; b < BANDS; b++) {
      let sum = 0.0;
      let k = this.#bandBin[b]!;
      const end = bandAt[b + 1]!;
      for (let w = bandAt[b]!; w < end; w++) sum += power[k++]! * weight[w]!;
      const db = DB * Math.log(sum + 1e-10) + this.#gainDb[b]!;
      out[b] = Math.min(1, Math.max(0, (db + 66) / 60));
    }

    this.#onset(flux);
    out[32] = Math.sqrt(sumSq / HOP);
    out[37]! += 1;
  }

  /** Reports an onset one hop late, when the flux before this one was a peak above the threshold. */
  #onset(flux: number): void {
    const history = this.#flux;
    const out = this.out;
    let mean = 0.0;
    for (let i = 0; i < HISTORY; i++) mean += history[i]!;
    const threshold = (mean / HISTORY) * 1.6 + 0.004;
    const peak = this.#flux1;
    if (this.#quiet > 0) this.#quiet--;
    if (this.#quiet === 0 && peak > threshold && peak >= this.#flux2 && peak > flux) {
      out[35] = Math.min(1, (peak - threshold) / threshold);
      out[36]! += 1;
      this.#quiet = REFRACTORY;
    }
    this.#flux2 = peak;
    this.#flux1 = flux;
    history[this.#fluxAt] = flux;
    this.#fluxAt = this.#fluxAt + 1 === HISTORY ? 0 : this.#fluxAt + 1;
    out[33] = flux;
    out[34] = threshold;
  }
}
