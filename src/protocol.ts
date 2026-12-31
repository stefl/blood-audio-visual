export type EngineName = "blood" | "js";

export interface WorkletOptions {
  module: WebAssembly.Module;
  /** A sequence number, then the results. Only when the page is cross-origin isolated. */
  shared?: SharedArrayBuffer;
}

/** `voices` is the size of the choir, 0 for none. */
export type ToWorklet = { engine: EngineName; voices: number };

export type FromWorklet =
  | { type: "results"; out: Float32Array }
  | ({ type: "stats" } & AudioStats)
  | { type: "failed"; message: string };

/** Counted on the audio thread since the engine was last chosen. */
export interface AudioStats {
  engine: EngineName;
  blocks: number;
  /** Blocks that certainly took longer to process than they last, as far as a clock in whole milliseconds can tell. */
  late: number;
  /** Blocks' worth of time that passed without the audio clock moving. */
  missed: number;
  /** Total processing time. The clock is coarse, but its rounding evens out over thousands of blocks. */
  busyMs: number;
  blockLength: number;
  voices: number;
  /** The last half second alone, all with this engine and this many voices. */
  recent: { load: number; missed: number };
}

/** Microseconds per block, except `analysis`. */
export interface Timing {
  median: number;
  p99: number;
  max: number;
  /** The whole run divided by the number of FFT frames, which stays true when the clock is coarse. */
  analysis: number;
}

export type BenchRequest = { module: WebAssembly.Module; audio: Float32Array; rate: number; blockLength: number };
export type BenchResult = Record<EngineName, Timing> & {
  blocks: number;
  /** The furthest apart any band ever was, and how many onsets each engine heard. */
  match: { worstBand: number; onsets: Record<EngineName, number>; onsetsTogether: boolean };
};
