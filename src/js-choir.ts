import { VOICES, type Choir } from "./choir.ts";

/** Filters move once per piece. A longer block is cut into pieces of this length. */
const PIECE = 128;
const TURN = 2 ** -31;
/** D minor, spread over five octaves, as semitones above D1. */
const NOTES = [0, 12, 12, 19, 24, 24, 27, 31, 36, 36, 39, 43, 48, 48, 51, 55];

/** The same choir as `dsp/choir.blood`, laid out the way JavaScript runs fastest: four voices at a time, in locals. */
export class JsChoir implements Choir {
  #left = new Float32Array(PIECE);
  #right = new Float32Array(PIECE);
  #phase = new Int32Array(VOICES);
  #step = new Int32Array(VOICES);
  #lfo = new Int32Array(VOICES);
  #lfoStep = new Int32Array(VOICES);
  #ic1 = new Float32Array(VOICES);
  #ic2 = new Float32Array(VOICES);
  #cutoff = new Float32Array(VOICES);
  #gainLeft = new Float32Array(VOICES);
  #gainRight = new Float32Array(VOICES);
  #level = 0;
  #glide: number;

  constructor(rate: number) {
    let seed = 1;
    const unit = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 8) / 16777216;
    };
    for (let v = 0; v < VOICES; v++) {
      const cents = (unit() - 0.5) * 24;
      this.#phase[v] = (unit() - 0.5) * 4294967294;
      this.#lfo[v] = (unit() - 0.5) * 4294967294;
      const sweep = 0.05 + unit() * 0.3;
      const pan = unit() * Math.PI * 0.5;
      const pitch = 36.708 * Math.exp(((NOTES[v & 15]! + cents / 100) / 12) * Math.log(2));
      this.#step[v] = (pitch / rate) * 4294967296;
      this.#lfoStep[v] = ((sweep * PIECE) / rate) * 4294967296;
      this.#cutoff[v] = (Math.PI * Math.min(pitch * 4 + 200, 5000)) / rate;
      this.#gainLeft[v] = Math.cos(pan);
      this.#gainRight[v] = Math.sin(pan);
    }
    this.#glide = 1 - Math.exp(-1 / (0.02 * rate));
  }

  sing(voices: number, left: Float32Array, right: Float32Array): void {
    const count = Math.min(voices, VOICES) & ~15;
    if (count === 0) {
      this.#level = 0;
      return;
    }
    const target = 0.5 / Math.sqrt(count + 16);
    // Turn down at once for more voices, and glide up for fewer, so a big step cannot blast.
    if (this.#level > target) this.#level = target;
    const mixLeft = this.#left, mixRight = this.#right, glide = this.#glide;
    for (let from = 0; from < left.length; from += PIECE) {
      const n = Math.min(PIECE, left.length - from);
      mixLeft.fill(0);
      mixRight.fill(0);
      for (let v = 0; v < count; v += 4) this.#four(v, n);
      let level = this.#level;
      for (let i = 0; i < n; i++) {
        level += (target - level) * glide;
        left[from + i]! += mixLeft[i]! * level;
        right[from + i]! += mixRight[i]! * level;
      }
      this.#level = level;
    }
  }

  /**
   * Four voices for `n` samples, added to the mix. Written out by hand because it is faster than any loop:
   * 2.6 times the speed of one voice at a time, and eight at a time is slower again.
   */
  #four(v: number, n: number): void {
    const mixLeft = this.#left, mixRight = this.#right;
    const sweepA = (this.#lfo[v] = (this.#lfo[v]! + this.#lfoStep[v]!) | 0);
    const gA = this.#cutoff[v]! * (Math.abs(sweepA * TURN) * 1.2 + 0.4);
    const a1A = 1 / (1 + gA * (gA + 0.7)), a2A = gA * a1A;
    const stepA = this.#step[v]!, leftA = this.#gainLeft[v]!, rightA = this.#gainRight[v]!;
    let phaseA = this.#phase[v]!, ic1A = this.#ic1[v]!, ic2A = this.#ic2[v]!;
    const sweepB = (this.#lfo[v + 1] = (this.#lfo[v + 1]! + this.#lfoStep[v + 1]!) | 0);
    const gB = this.#cutoff[v + 1]! * (Math.abs(sweepB * TURN) * 1.2 + 0.4);
    const a1B = 1 / (1 + gB * (gB + 0.7)), a2B = gB * a1B;
    const stepB = this.#step[v + 1]!, leftB = this.#gainLeft[v + 1]!, rightB = this.#gainRight[v + 1]!;
    let phaseB = this.#phase[v + 1]!, ic1B = this.#ic1[v + 1]!, ic2B = this.#ic2[v + 1]!;
    const sweepC = (this.#lfo[v + 2] = (this.#lfo[v + 2]! + this.#lfoStep[v + 2]!) | 0);
    const gC = this.#cutoff[v + 2]! * (Math.abs(sweepC * TURN) * 1.2 + 0.4);
    const a1C = 1 / (1 + gC * (gC + 0.7)), a2C = gC * a1C;
    const stepC = this.#step[v + 2]!, leftC = this.#gainLeft[v + 2]!, rightC = this.#gainRight[v + 2]!;
    let phaseC = this.#phase[v + 2]!, ic1C = this.#ic1[v + 2]!, ic2C = this.#ic2[v + 2]!;
    const sweepD = (this.#lfo[v + 3] = (this.#lfo[v + 3]! + this.#lfoStep[v + 3]!) | 0);
    const gD = this.#cutoff[v + 3]! * (Math.abs(sweepD * TURN) * 1.2 + 0.4);
    const a1D = 1 / (1 + gD * (gD + 0.7)), a2D = gD * a1D;
    const stepD = this.#step[v + 3]!, leftD = this.#gainLeft[v + 3]!, rightD = this.#gainRight[v + 3]!;
    let phaseD = this.#phase[v + 3]!, ic1D = this.#ic1[v + 3]!, ic2D = this.#ic2[v + 3]!;
    for (let i = 0; i < n; i++) {
      phaseA = (phaseA + stepA) | 0;
      const v1A = a1A * ic1A + a2A * (phaseA * TURN - ic2A), v2A = ic2A + gA * v1A;
      ic1A = v1A + v1A - ic1A;
      ic2A = v2A + v2A - ic2A;
      phaseB = (phaseB + stepB) | 0;
      const v1B = a1B * ic1B + a2B * (phaseB * TURN - ic2B), v2B = ic2B + gB * v1B;
      ic1B = v1B + v1B - ic1B;
      ic2B = v2B + v2B - ic2B;
      phaseC = (phaseC + stepC) | 0;
      const v1C = a1C * ic1C + a2C * (phaseC * TURN - ic2C), v2C = ic2C + gC * v1C;
      ic1C = v1C + v1C - ic1C;
      ic2C = v2C + v2C - ic2C;
      phaseD = (phaseD + stepD) | 0;
      const v1D = a1D * ic1D + a2D * (phaseD * TURN - ic2D), v2D = ic2D + gD * v1D;
      ic1D = v1D + v1D - ic1D;
      ic2D = v2D + v2D - ic2D;
      mixLeft[i]! += v2A * leftA + v2B * leftB + v2C * leftC + v2D * leftD;
      mixRight[i]! += v2A * rightA + v2B * rightB + v2C * rightC + v2D * rightD;
    }
    this.#phase[v] = phaseA;
    this.#ic1[v] = ic1A;
    this.#ic2[v] = ic2A;
    this.#phase[v + 1] = phaseB;
    this.#ic1[v + 1] = ic1B;
    this.#ic2[v + 1] = ic2B;
    this.#phase[v + 2] = phaseC;
    this.#ic1[v + 2] = ic1C;
    this.#ic2[v + 2] = ic2C;
    this.#phase[v + 3] = phaseD;
    this.#ic1[v + 3] = ic1D;
    this.#ic2[v + 3] = ic2D;
  }
}
