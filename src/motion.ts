import { BANDS, ONSETS, RMS, STRENGTH } from "./analyser.ts";
import { ROWS, WAVES, type Frame } from "./renderer.ts";

const ROWS_PER_SECOND = 60;
const WAVE_SPEED = 46;

/** Turns raw analysis into motion: quick to rise, slow to fall, and the same at any frame rate. */
export class Motion {
  readonly bands = new Float32Array(BANDS);
  /** 0 keeps the camera level and the light steady, for people who ask for less motion. */
  readonly calm: number;
  onsets = 0;
  readonly frame: Frame = {
    time: 0, travel: 0, flow: 0, rms: 0, bass: 0, treble: 0, glow: 0, sway: 1, newestRow: 0,
    metresPerRow: 34 / ROWS_PER_SECOND,
    waves: new Float32Array(WAVES * 2).fill(1000),
    history: new Float32Array(ROWS * BANDS),
  };
  #rows = 0;
  #nextWave = 0;
  #surge = 0;
  #seenOnsets = -1;

  constructor(lessMotion: boolean) {
    this.calm = lessMotion ? 0.35 : 1;
    this.frame.sway = lessMotion ? 0 : 1;
    for (let i = 0; i < WAVES; i++) this.frame.waves[i * 2 + 1] = 0;
  }

  step(out: Float32Array, seconds: number): Frame {
    const f = this.frame;
    const dt = Math.min(seconds, 0.1);
    for (let b = 0; b < BANDS; b++) this.bands[b] = follow(this.bands[b]!, out[b]!, dt, 0.008, 0.085);
    f.rms = follow(f.rms, out[RMS]!, dt, 0.03, 0.3);
    f.bass = follow(f.bass, average(out, 0, 6) * this.calm, dt, 0.012, 0.22);
    f.treble = follow(f.treble, average(out, 20, 32), dt, 0.01, 0.12);

    // The count, not a flag, so an onset between two frames is never lost.
    const onsets = out[ONSETS]!;
    if (this.#seenOnsets >= 0 && onsets > this.#seenOnsets) this.#beat(0.45 + 0.55 * out[STRENGTH]!);
    if (onsets !== this.#seenOnsets) this.onsets = onsets;
    this.#seenOnsets = onsets;

    f.glow *= Math.exp(-dt / 0.16);
    this.#surge *= Math.exp(-dt / 0.28);
    f.time += dt;
    f.travel += dt * (3.2 + f.rms * 7) * (this.calm === 1 ? 1 : 0.5);
    f.flow += dt * (5 + f.bass * 9 + this.#surge * 26);
    for (let i = 0; i < WAVES; i++) {
      f.waves[i * 2]! += dt * WAVE_SPEED;
      f.waves[i * 2 + 1]! *= Math.exp(-dt / 0.9);
    }

    const before = Math.floor(this.#rows);
    this.#rows += dt * ROWS_PER_SECOND;
    // The shader blends towards the row after the newest whole one, so keep that one written too.
    for (let row = before + 1; row <= Math.floor(this.#rows) + 1; row++) f.history.set(this.bands, (row % ROWS) * BANDS);
    f.newestRow = this.#rows % ROWS;
    return f;
  }

  #beat(strength: number): void {
    const f = this.frame;
    const s = strength * this.calm;
    f.glow = Math.max(f.glow, s);
    this.#surge = Math.max(this.#surge, s);
    f.waves[this.#nextWave * 2] = 1;
    f.waves[this.#nextWave * 2 + 1] = s;
    this.#nextWave = (this.#nextWave + 1) % WAVES;
  }
}

/** Before any sound, a slow resting pulse keeps the picture alive. */
export function restingHeart(time: number, out: Float32Array): void {
  const beat = time % 1.15;
  const lub = Math.exp(-((beat - 0.1) ** 2) / 0.002);
  const dub = Math.exp(-((beat - 0.36) ** 2) / 0.003);
  for (let b = 0; b < BANDS; b++) {
    const low = Math.exp(-b / 7);
    out[b] = 0.16 + 0.1 * Math.sin(time * 0.7 + b * 0.55) + low * (0.5 * lub + 0.34 * dub);
  }
  out[RMS] = 0.08;
  out[STRENGTH] = 0.1;
  out[ONSETS] = Math.floor((time + 1.05) / 1.15);
}

function follow(value: number, target: number, dt: number, rise: number, fall: number): number {
  return value + (target - value) * (1 - Math.exp(-dt / (target > value ? rise : fall)));
}
function average(values: Float32Array, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += values[i]!;
  return sum / (to - from);
}
