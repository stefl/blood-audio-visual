# Bloodstream

**[Play it](https://blood-audio-visual.stef.workers.dev)** (needs a browser with WebGPU)

A flight through a blood vessel, driven by sound. [Blood](https://github.com/anomalyco/blood), compiled to
WebAssembly, analyses the audio on the audio thread. WebGPU draws the result: the folds in the wall are the
spectrum, and every onset sends a wave of light through the cells.

![Red blood cells in a glowing vessel](docs/bloodstream.jpg)

This is an experiment, not a product. Blood calls itself pre-alpha and breaks compatibility between releases,
so everything here is pinned to **Blood 0.0.28** (`#de7e0ab5`).

## Is Blood faster than JavaScript here?

Yes, about 3 times. It also does not matter for this page: **neither version missed a block**, and both use a tiny
part of the time available. A 128-sample block at 48 kHz lasts 2,667 µs. In the run below, the slowest block of either took about 320 µs.

60 seconds of audio in 128-sample blocks, on an Intel Xeon at 2.3 GHz, in a shared cloud machine:

| Microseconds | Blood | JavaScript |
|---|---:|---:|
| Block, median | 0.42 | 0.46 |
| Block, p99 | 19 | 62 |
| Block, max | 316 | 260 |
| One full analysis (every fourth block) | 15 | 49 |

*Node 22.24, `npm run bench`. The middle of 5 runs, field by field.*

On an Apple M3 Max (Node 26.12) the ratio is the same: 7.3 µs per analysis for Blood and 23 µs for JavaScript, with a p99 of
7.6 and 27 µs. Those are two of three runs, which agreed closely. The first was about 6 times slower for both engines, and its slowest
blocks (7 ms for Blood, 12 ms for JavaScript) went past the budget. Other work was running on that Mac.

While the page played the track in Chromium 159 for 60 seconds per engine:

| On the audio thread | Blood | JavaScript |
|---|---:|---:|
| Blocks played | 20,353 | 20,343 |
| Late blocks | 0 | 0 |
| Missed blocks | 0 | 0 |
| Underruns the browser reported | 0 | 0 |
| Mean time per block, µs | 6 | 44 |

*`npm run bench:browser`. One run, both engines at once, with no picture drawn.*

The Wasm module is **22,623 bytes, or 10,250 gzipped**. The analyser alone was 18,164; the rest is the stress test below.

What to keep in mind:

- **Part of the gap is SIMD.** Blood's FFT uses 4-wide SIMD, and JavaScript has no way to ask for it. With the SIMD
  taken out, an analysis took Blood roughly 18 to 35 µs, so it stayed ahead.
- **The JavaScript was not held back.** It uses typed arrays made once and creates no garbage per block. Rounding every step to
  32 bits, storing everything as 64-bit floats, and stepping the indexes by hand were all tried. None was reliably faster.
- **The JavaScript times jump around.** The same code took 48 to 85 µs per analysis from one start of Node to the next.
- **The last row is an estimate.** The audio thread has no `performance.now()`, only `Date.now()` in whole milliseconds. Its rounding
  evens out over 20,000 blocks, so the mean is usable, but single blocks can't be timed there.
- **Close the browser's developer tools before you trust the panel.** The debugger slows Wasm down and leaves JavaScript alone. With it on,
  Blood went from about 16 to 25 µs per analysis in Chromium 159, and JavaScript stayed at about 40.
- **Your machine will differ.** The page times both engines on yours and shows it in the corner.

## So give it a harder job

Analysing one track is too easy to tell the two apart by ear. **Push it** adds a choir on top of the music: up to 262,144
synth voices in D minor, each a sawtooth through its own moving filter, all computed on the audio thread by the engine you picked.
**Find the limit** adds voices to each engine until the sound breaks up.

**Blood played about 3.5 to 5 times as many voices before the sound broke up.** All in Chromium 159:

| Machine | Blood | JavaScript | Ratio |
|---|---:|---:|---:|
| Apple M3 Max, picture at 60 fps | 41,376 | 12,000 | 3.4 |
| | 44,736 | 11,952 | 3.7 |
| | 45,920 | 11,840 | 3.9 |
| Shared Xeon at 2.3 GHz, no picture | 35,568 | 6,528 | 5.4 |
| | 29,216 | 7,392 | 4.0 |
| | 28,880 | 7,104 | 4.1 |
| | 30,976 | 6,896 | 4.5 |

*`npm run limit` on the Xeon, and the live page in a headless window on the Mac. The last clean count, found to within about 5%.
Three earlier runs on the Mac are left out: the whole browser was about 6 times slower than usual, and neither engine passed 200 voices.*

- **Most of that is probably SIMD.** Thousands of identical voices suit it perfectly, and JavaScript has no SIMD. The same Blood code
  without it was about 1.6 times as fast as the JavaScript, against 4.8 times with it (Node on the Xeon, off the audio thread).
- **Both versions were tuned.** The obvious JavaScript, one voice at a time, was 2.6 times slower than what is here. It computes four
  voices together, written out by hand, because eight was slower again. Blood computes sixteen, which was the fastest of 4, 8 and 16.
- **"Breaks up" means** the audio thread needed more time than the sound lasts, its clock fell behind, or the browser counted an
  underrun. A break at under 85% load is tried once more, because other programs can cause one.
- **It is still the same sound.** `npm test` checks that the two choirs never differ by more than 0.001, up to the full 262,144 voices.
- **Developer tools must be closed here too,** or Blood's number comes out too low.

## Do the two agree?

Yes. Over the bundled track, every band stayed within 0.00001 of the other on a scale of 0 to 1, and both heard the same
255 onsets in the same blocks. `npm test` checks a test signal at two sample rates and four block sizes. It fails above
a difference of 0.001, or if any onset lands in a different block.

## What Blood can and can't do in an AudioWorklet

`step0/` has the small tests behind these answers.

1. **Plain exports work.** `@export` functions are called from JS directly, with no UI runtime. A library only keeps what its
   root function calls, so the root has to call every export.
2. **Shared memory works.** Blood has no mutable globals, so JS allocates one block with `blood_alloc` and passes its
   address to each call. It is typed as a `@repr(C)` struct on the Blood side.
3. **It runs in `AudioWorkletGlobalScope` with no host imports.** The page compiles the module and passes it in `processorOptions`.
4. **Zero allocation is real, but the type checker does not promise it.** A function that allocates looks the same to its caller and
   passes `blood check`. `@budget(max_heap_allocs: 0)` stops the program when an allocation happens, at run time. So
   `test/no-alloc.test.ts` reads the finished module and follows every call the audio thread can make, and none reaches the
   allocator. A second test plays a minute of audio and checks that memory never grew.

## How it works

```
track or microphone ─► AudioWorklet ─► speakers
                          │ copies each block into Wasm memory
                          ▼
                       Blood: ring buffer ► 2048-point FFT every 512 samples ► 32 bands, RMS, onsets
                          │ SharedArrayBuffer, or postMessage at most 60 times a second
                          ▼
                       page: smoothing ► WebGPU
```

- `dsp/analyser.blood` is the Blood engine and `src/js-analyser.ts` is the same algorithm in JavaScript.
- `dsp/choir.blood` and `src/js-choir.ts` are the stress test, and `src/limit.ts` is the search for the limit.
- `src/worklet.ts` hands a copy of the audio to the chosen engine and passes it on, untouched unless you add voices.
- `src/motion.ts` smooths the results. `src/scene.wgsl` and `src/post.wgsl` draw them.
- `track/track.blood` is the music, "Lub Dub", rendered by Blood's own `audio` package. It was written for this page and is free to use (CC0).

`SharedArrayBuffer` needs two response headers, which `public/_headers` sets on Cloudflare. Without them the page
still works and uses `postMessage`.

## Run it

```sh
npm install
npm run dev          # then open the address it prints
npm test
npm run deploy       # Cloudflare; check `npx wrangler whoami` first, and set CLOUDFLARE_ACCOUNT_ID if you have several
```

Keys: **B** switches between Blood and JS, **H** hides everything for a clean recording, **Space** pauses.

The built `analyser.wasm` is in the repository, so you only need Blood to change the DSP: install 0.0.28, then `npm run wasm`.
`scripts/build-track.sh` renders the music again. `scripts/bench-browser.ts`, `scripts/limit.ts` and `scripts/stills.ts` need Playwright.

MIT licensed. The typeface is Archivo, under the SIL Open Font License.
