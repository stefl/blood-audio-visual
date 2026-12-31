import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BANDS, FLUX, ONSETS, RMS, STRENGTH } from "../src/analyser.ts";
import { BloodAnalyser } from "../src/blood-analyser.ts";
import { JsAnalyser } from "../src/js-analyser.ts";
import { testSignal } from "./signal.ts";

const module = new WebAssembly.Module(readFileSync(new URL("../src/analyser.wasm", import.meta.url)));

/** How far apart the engines may be. Bands and RMS run from 0 to 1; JS rounds to 32 bits less often. */
export const TOLERANCE = 0.001;

function compare(audio: Float32Array, rate: number, block: number) {
  const blood = new BloodAnalyser(module, rate), js = new JsAnalyser(rate);
  const worst = { band: 0, rms: 0, flux: 0, strength: 0 };
  const onsets: number[] = [];
  for (let at = 0; at + block <= audio.length; at += block) {
    const x = audio.subarray(at, at + block);
    const before = blood.out[ONSETS];
    assert.equal(blood.process(x, x), js.process(x, x));
    for (let b = 0; b < BANDS; b++) worst.band = Math.max(worst.band, Math.abs(blood.out[b]! - js.out[b]!));
    worst.rms = Math.max(worst.rms, Math.abs(blood.out[RMS]! - js.out[RMS]!));
    worst.flux = Math.max(worst.flux, Math.abs(blood.out[FLUX]! - js.out[FLUX]!));
    worst.strength = Math.max(worst.strength, Math.abs(blood.out[STRENGTH]! - js.out[STRENGTH]!));
    assert.equal(blood.out[ONSETS], js.out[ONSETS], `onset at ${at / rate} s`);
    if (blood.out[ONSETS] !== before) onsets.push(at / rate);
  }
  return { worst, onsets, blood };
}

for (const [rate, block] of [[48000, 128], [44100, 128], [48000, 441], [48000, 4096]] as const) {
  test(`Blood and JS agree at ${rate} Hz in blocks of ${block}`, () => {
    const { worst, onsets } = compare(testSignal(rate, 20), rate, block);
    console.log(rate, block, worst, "onsets", onsets.length);
    for (const v of Object.values(worst)) assert.ok(v < TOLERANCE, JSON.stringify(worst));
    assert.ok(onsets.length >= 40, `only ${onsets.length} onsets`);
  });
}

test("a full-scale sine lands in its band and has the right RMS", () => {
  const audio = Float32Array.from({ length: 48000 }, (_, i) => Math.sin((2 * Math.PI * 937.5 * i) / 48000)); // 10 whole cycles per hop
  const { blood } = compare(audio, 48000, 128);
  const bands = [...blood.out.subarray(0, BANDS)];
  const expected = Math.floor(Math.log(937.5 / 40) / (Math.log(16000 / 40) / BANDS));
  assert.equal(bands.indexOf(Math.max(...bands)), expected);
  assert.ok(Math.abs(blood.out[RMS]! - Math.SQRT1_2) < 1e-3);
});

test("silence gives no onsets and no NaN", () => {
  const { blood, onsets } = compare(new Float32Array(48000 * 2), 48000, 128);
  assert.equal(onsets.length, 0);
  assert.ok(blood.out.every(Number.isFinite));
});

test("a minute of audio never grows the memory", () => {
  const blood = new BloodAnalyser(module, 48000), before = blood.memory.buffer;
  const x = testSignal(48000, 1);
  for (let s = 0; s < 60; s++) for (let at = 0; at + 128 <= x.length; at += 128) blood.process(x.subarray(at, at + 128), x.subarray(at, at + 128));
  assert.equal(blood.memory.buffer, before);
});
