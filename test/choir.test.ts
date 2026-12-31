import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import wabtInit from "wabt";
import { BloodChoir } from "../src/blood-choir.ts";
import { VOICES } from "../src/choir.ts";
import { JsChoir } from "../src/js-choir.ts";

const module = new WebAssembly.Module(readFileSync(new URL("../src/analyser.wasm", import.meta.url)));

/** Sings through both engines on top of a quiet hum, changing the number of voices along the way. */
function sing(rate: number, block: number, counts: number[], seconds: number, wasm = module) {
  const blood = new BloodChoir(wasm, rate), js = new JsChoir(rate);
  const [a, b, c, d] = [0, 0, 0, 0].map(() => new Float32Array(block)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  let worst = 0, peak = 0, sum = 0, samples = 0;
  for (const voices of counts) {
    for (let at = 0; at < seconds * rate; at += block) {
      for (const x of [a, b, c, d]) x.fill(0.01);
      blood.sing(voices, a, b);
      js.sing(voices, c, d);
      for (let i = 0; i < block; i++) {
        worst = Math.max(worst, Math.abs(a[i]! - c[i]!), Math.abs(b[i]! - d[i]!));
        peak = Math.max(peak, Math.abs(a[i]!), Math.abs(b[i]!));
        sum += (a[i]! - 0.01) ** 2;
        samples++;
      }
    }
  }
  return { worst, peak, rms: Math.sqrt(sum / samples), blood };
}

for (const [rate, block] of [[48000, 128], [44100, 128], [48000, 441], [48000, 4096]] as const) {
  test(`both choirs sound the same at ${rate} Hz in blocks of ${block}`, () => {
    const { worst, peak, rms } = sing(rate, block, [16, 1000, 208], 4);
    console.log(rate, block, { worst, peak, rms });
    assert.ok(worst < 0.001, String(worst));
    assert.ok(rms > 0.05 && peak < 1.5, "too quiet or too loud");
  });
}

test("the largest choir works, stays in tune and never grows the memory", () => {
  const { worst, peak, blood } = sing(48000, 128, [VOICES, VOICES + 999], 0.1);
  assert.ok(worst < 0.001, String(worst));
  assert.ok(peak < 1.5);
  const before = blood.memory.buffer;
  const x = new Float32Array(128);
  for (let i = 0; i < 2000; i++) blood.sing(64, x, x);
  assert.equal(blood.memory.buffer, before);
});

test("no voices leaves the sound alone", () => {
  const { peak, rms } = sing(48000, 128, [0], 0.1);
  assert.ok(Math.abs(peak - 0.01) < 1e-6 && rms < 1e-6);
});

for (const name of ["rust", "rust-no-simd", "blood-no-simd"]) {
  test(`the ${name} choir for comparison sounds the same too`, () => {
    const wasm = new WebAssembly.Module(readFileSync(new URL(`../compare/${name}.wasm`, import.meta.url)));
    const { worst, rms } = sing(48000, 128, [16, 1000, VOICES], 0.5, wasm);
    assert.ok(worst < 0.001 && rms > 0.05, String(worst));
  });
}

test("the versions without SIMD really have none, and the others do", async () => {
  const wabt = await wabtInit();
  const vectors = (file: string) => /\bv128\b/.test(wabt.readWasm(new Uint8Array(readFileSync(new URL(file, import.meta.url))), {}).toText({}));
  assert.deepEqual(["../src/analyser.wasm", "../compare/rust.wasm", "../compare/blood-no-simd.wasm", "../compare/rust-no-simd.wasm"].map(vectors), [true, true, false, false]);
});
