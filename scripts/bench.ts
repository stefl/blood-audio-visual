import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { BloodAnalyser } from "../src/blood-analyser.ts";
import { JsAnalyser } from "../src/js-analyser.ts";
import type { Timing } from "../src/protocol.ts";
import { middle, timeBlocks } from "../src/timing.ts";
import { testSignal } from "../test/signal.ts";

// 60 seconds of audio in 128-sample blocks, in Node. The engines take turns; each keeps its middle round.
const RATE = 48000, BLOCK = 128, ROUNDS = 5;
const module = new WebAssembly.Module(readFileSync(new URL("../src/analyser.wasm", import.meta.url)));
const audio = testSignal(RATE, 60);
const run = { Blood: () => timeBlocks(new BloodAnalyser(module, RATE), audio, BLOCK), JS: () => timeBlocks(new JsAnalyser(RATE), audio, BLOCK) };
const runs: Record<keyof typeof run, Timing[]> = { Blood: [], JS: [] };
run.Blood();
run.JS();
for (let r = 0; r < ROUNDS; r++) for (const name of r % 2 ? (["JS", "Blood"] as const) : (["Blood", "JS"] as const)) runs[name].push(run[name]());
console.log(`${process.version}, ${cpus()[0]?.model}. Microseconds per block; the budget is ${((BLOCK / RATE) * 1e6).toFixed(0)}.`);
console.table(Object.fromEntries(Object.entries(runs).map(([name, all]) => [name, Object.fromEntries(Object.entries(middle(all)).map(([k, v]) => [k, Number(v.toFixed(2))]))])));
