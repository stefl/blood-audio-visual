/** Where each result sits in `out`. Both engines use this layout. */
export const BANDS = 32;
export const RMS = 32;
export const FLUX = 33;
export const THRESHOLD = 34;
export const STRENGTH = 35;
export const ONSETS = 36;
export const FRAMES = 37;
export const OUT_LENGTH = 40;

export interface Analyser {
  readonly out: Float32Array;
  /** Takes one block of any length. Returns how many analysis frames it completed. */
  process(left: Float32Array, right: Float32Array): number;
}
