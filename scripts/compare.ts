import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus, loadavg } from "node:os";
import { preview } from "vite";
import { BloodChoir } from "../src/blood-choir.ts";
import type { Choir } from "../src/choir.ts";
import { JsChoir } from "../src/js-choir.ts";

// The stress test in every version: Blood and Rust, each with and without SIMD, and JavaScript.
//   node scripts/compare.ts          how long one voice takes, in Node
//   node scripts/compare.ts 3        also the limit of each in the real page, three rounds, about 2.5 minutes each
// Run `npm run build` first for the second. It needs Playwright. PICTURE=1 draws the picture too, and
// CHROME is the browser to use, if not Playwright's own.
const ROUNDS = Number(process.argv[2] ?? 0);
const root = new URL("..", import.meta.url).pathname;
const files = { "Blood, SIMD": "src/analyser.wasm", "Rust, SIMD": "compare/rust.wasm", "Blood, no SIMD": "compare/blood-no-simd.wasm", "Rust, no SIMD": "compare/rust-no-simd.wasm" };
const wasm = Object.entries(files).map(([name, file]) => [name, readFileSync(root + file)] as const);
const middle = (all: number[]) => [...all].sort((a, b) => a - b)[all.length >> 1]!;
console.log(`${process.version}, ${cpus()[0]?.model}, load average ${loadavg()[0]!.toFixed(1)}`);

// ── In Node: 4,096 voices, the engines taking turns ─────────────────────────────────────────────
const VOICES = 4096, BLOCKS = 75, TURNS = 15;
const engines: (readonly [string, Choir])[] = [...wasm.map(([name, bytes]) => [name, new BloodChoir(new WebAssembly.Module(bytes), 48000)] as const), ["JavaScript", new JsChoir(48000)]];
const times = new Map(engines.map(([name]) => [name, [] as number[]]));
const left = new Float32Array(128), right = new Float32Array(128);
for (let turn = -3; turn < TURNS; turn++) {
  for (const [name, choir] of turn % 2 ? engines : [...engines].reverse()) {
    const started = performance.now();
    for (let i = 0; i < BLOCKS; i++) {
      left.fill(0);
      right.fill(0);
      choir.sing(VOICES, left, right);
    }
    if (turn >= 0) times.get(name)!.push(((performance.now() - started) * 1e6) / BLOCKS / VOICES);
  }
}
const js = middle(times.get("JavaScript")!);
console.log("Nanoseconds for one voice to play one block of 128 samples:");
console.table(Object.fromEntries([...times].map(([name, all]) => [name, { median: Number(middle(all).toFixed(1)), fastest: Number(Math.min(...all).toFixed(1)), slowest: Number(Math.max(...all).toFixed(1)), "times JavaScript": Number((js / middle(all)).toFixed(2)) }])));

// ── In the page: the same page each time, with its Wasm file swapped ────────────────────────────
if (ROUNDS > 0) {
  const { chromium } = createRequire(import.meta.url)("playwright") as { chromium: any };
  const server = await preview({ root, preview: { port: 4197 }, logLevel: "error" });
  const browser = await chromium.launch({ args: ["--mute-audio", ...(process.env.PICTURE ? ["--enable-unsafe-webgpu"] : ["--disable-gpu"])], executablePath: process.env.CHROME });
  console.log(`Chromium ${browser.version()}. Voices before the sound breaks up, every run in order:`);
  try {
    for (let round = 0; round < ROUNDS; round++) {
      for (const [name, body] of round % 2 ? [...wasm].reverse() : wasm) {
        const load = loadavg()[0]!.toFixed(1);
        const page = await browser.newPage();
        await page.route("**/analyser*.wasm", (route: any) => route.fulfill({ body, contentType: "application/wasm" }));
        await page.goto("http://localhost:4197/");
        await page.click("#play");
        await page.click("#find");
        const { blood, js } = await (await page.waitForFunction("window.stress", undefined, { timeout: 150000 })).jsonValue();
        console.log(`round ${round + 1}  ${name.padEnd(15)} ${String(blood?.voices).padStart(7)}   JavaScript ${String(js?.voices).padStart(7)}   ${await page.textContent("#fps")}, load average ${load}`);
        await page.close();
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
}
