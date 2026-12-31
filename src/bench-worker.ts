import { BANDS, ONSETS, type Analyser } from "./analyser.ts";
import { BloodAnalyser } from "./blood-analyser.ts";
import { JsAnalyser } from "./js-analyser.ts";
import type { BenchRequest, BenchResult, Timing } from "./protocol.ts";
import { middle, timeBlocks } from "./timing.ts";

const ROUNDS = 5;

/** Times both engines over the same audio, away from the audio and page threads. They take turns. */
self.onmessage = (event: MessageEvent<BenchRequest>) => {
  const { module, audio, rate, blockLength } = event.data;
  const runs: Record<"blood" | "js", Timing[]> = { blood: [], js: [] };
  const run = {
    blood: () => timeBlocks(new BloodAnalyser(module, rate), audio, blockLength),
    js: () => timeBlocks(new JsAnalyser(rate), audio, blockLength),
  };
  run.blood();
  run.js();
  for (let r = 0; r < ROUNDS; r++) {
    for (const name of r % 2 ? (["js", "blood"] as const) : (["blood", "js"] as const)) runs[name].push(run[name]());
  }
  const result: BenchResult = {
    blood: middle(runs.blood),
    js: middle(runs.js),
    blocks: Math.floor(audio.length / blockLength),
    match: compare(new BloodAnalyser(module, rate), new JsAnalyser(rate), audio, blockLength),
  };
  self.postMessage(result);
};

function compare(blood: Analyser, js: Analyser, audio: Float32Array, blockLength: number): BenchResult["match"] {
  let worstBand = 0;
  let onsetsTogether = true;
  for (let at = 0; at + blockLength <= audio.length; at += blockLength) {
    const piece = audio.subarray(at, at + blockLength);
    blood.process(piece, piece);
    js.process(piece, piece);
    for (let b = 0; b < BANDS; b++) worstBand = Math.max(worstBand, Math.abs(blood.out[b]! - js.out[b]!));
    if (blood.out[ONSETS] !== js.out[ONSETS]) onsetsTogether = false;
  }
  return { worstBand, onsets: { blood: blood.out[ONSETS]!, js: js.out[ONSETS]! }, onsetsTogether };
}
