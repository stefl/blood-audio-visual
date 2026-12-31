/** The most voices a choir can have. */
export const VOICES = 262144;

/** The stress test: synth voices whose work grows in step with their number. */
export interface Choir {
  /** Adds the first `voices` voices, rounded down to a multiple of 16, to a block. */
  sing(voices: number, left: Float32Array, right: Float32Array): void;
}
