import type { Analyser } from "./analyser.ts";
import type { Timing } from "./protocol.ts";

/** Runs `audio` through an engine block by block and times each block, in microseconds. */
export function timeBlocks(engine: Analyser, audio: Float32Array, blockLength: number): Timing {
  const blocks = Math.floor(audio.length / blockLength);
  const all = new Float64Array(blocks);
  const pieces = Array.from({ length: blocks }, (_, i) => audio.subarray(i * blockLength, (i + 1) * blockLength));
  let analyses = 0;
  const begun = performance.now();
  for (let i = 0; i < blocks; i++) {
    const piece = pieces[i]!;
    const started = performance.now();
    analyses += engine.process(piece, piece);
    all[i] = (performance.now() - started) * 1000;
  }
  const analysis = ((performance.now() - begun) * 1000) / analyses;
  all.sort();
  const at = (q: number) => all[Math.min(blocks - 1, Math.floor(blocks * q))]!;
  return { median: at(0.5), p99: at(0.99), max: at(1), analysis };
}

/** The middle run of several, field by field, so one noisy moment cannot decide the result. */
export function middle(runs: Timing[]): Timing {
  const pick = (key: keyof Timing) => runs.map((r) => r[key]).sort((a, b) => a - b)[runs.length >> 1]!;
  return { median: pick("median"), p99: pick("p99"), max: pick("max"), analysis: pick("analysis") };
}
