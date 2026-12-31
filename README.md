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

- **Part of the gap is SIMD.** Blood's FFT uses 4-wide SIMD, and JavaScript has no way to ask for it. With SIMD
  switched off, an analysis took Blood 21 µs on the same Xeon, so it stayed ahead.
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

**Blood played almost 4 times as many voices as JavaScript, and as many as Rust.** Nearly all of that lead is SIMD, which does four sums in
one instruction and which JavaScript doesn't have. With SIMD switched off, Blood, Rust and JavaScript came out level.

Voices before the sound broke up, on an Apple M3 Max with the picture running at 60 fps in Chromium 159:

| | Round 1 | Round 2 | Round 3 | Mean | Against JavaScript |
|---|---:|---:|---:|---:|---:|
| Blood, SIMD | 47,568 | 45,712 | 40,432 | 44,571 | 3.8 |
| Rust, SIMD | 46,448 | 43,232 | 45,824 | 45,168 | 3.9 |
| Blood, no SIMD | 11,712 | 11,200 | 11,968 | 11,627 | 1.0 |
| Rust, no SIMD | 11,648 | 12,288 | 11,840 | 11,925 | 1.0 |
| JavaScript, mean of 4 a round | 11,724 | 11,560 | 11,528 | 11,604 | 1 |

*`PICTURE=1 npm run compare -- 3`. All 12 runs of the page are here. JavaScript ran in each of them, next to one of the others.*

The same work timed off the audio thread, in Node. Nanoseconds for one voice to play one block, median of 15 turns:

| | Apple M3 Max | Against JavaScript | Xeon, 2.3 GHz | Against JavaScript |
|---|---:|---:|---:|---:|
| Blood, SIMD | 54.3 | 4.0 | 58.5 | 4.8 |
| Rust, SIMD | 54.5 | 4.0 | 60.5 | 4.6 |
| Blood, no SIMD | 213.8 | 1.0 | 231.5 | 1.2 |
| Rust, no SIMD | 214.1 | 1.0 | 237.6 | 1.2 |
| JavaScript | 215.6 | 1 | 277.9 | 1 |

*`npm run compare`, Node 26.12 on the Mac and 22.24 on the Xeon.*

### Method

- **One page, one job.** Each run opens the real page with its Wasm file swapped, and presses "Find the limit". The Rust module has the same
  exports and memory layout. It leaves out the track analysis, which takes about 0.3% of the audio thread's time.
- **"Breaks up" means** the audio thread needed more time than the sound lasts, its clock fell behind, or the browser counted an
  underrun. The answer is the last clean count, found to within about 5%. A break at under 85% load is tried once more, because other
  programs can cause one.
- **It is the same sound.** `npm test` checks that no version differs from the JavaScript by more than 0.001, up to the full 262,144 voices.
- **Every version was tuned by hand.** A filter waits for its own last sample, so working on several voices at once is faster in all of
  them. Each version uses the best of the sizes tried: 16 voices for Blood and Rust with SIMD, four for the rest. In Rust, 32 was up to 2% faster than 16. The obvious
  JavaScript, one voice at a time, was 2.6 times slower than what is here.
- **"No SIMD" is checked.** Blood's compiler turns plain code into SIMD by itself, so it is switched off in the compiler as well. `npm test` confirms
  that those two files contain no SIMD instructions.
- **The code is all here.** `dsp/choir.blood`, `src/js-choir.ts`, `compare/rust`, and `compare/blood-scalar`. `npm run compare:build` builds the last two.

### What this doesn't show

- **It is one job, and it suits SIMD perfectly.** Thousands of identical voices are the best case. The track analysis above has a smaller lead.
- **It is two machines and one browser engine.** Safari and Firefox have not been tried.
- **Rust and Blood both compile through LLVM,** so a tie between them on a small loop is what you would hope for, not a surprise.
- **Relaxed SIMD was not tried.** It could speed up the Rust version a little more on some processors.
- **The machines were not idle.** Other programs were running on the Mac, with a load average of 10 to 15.

### Runs that are not in the tables

- **Three on the Mac were thrown out.** The whole browser was about 6 times slower than usual, with the picture at 2 to 17 fps. Blood reached 0, 176 and 0 voices,
  and JavaScript 48, 160 and 0. macOS may have given the browser low priority: that happened to a later test run, but nobody checked at the time.
  The page now refuses to judge a result this low. For the tables above, a script watched for lowered priority and found none.
- **Three earlier good ones on the Mac** gave Blood 41,376, 44,736 and 45,920 voices, and JavaScript 12,000, 11,952 and 11,840.
- **Eight on the shared Xeon,** with no picture. Blood reached 28,880 to 35,568 voices in five of them. The other three were one each of Rust (37,856), Blood without SIMD (9,008)
  and Rust without SIMD (7,216). JavaScript reached 6,400 to 8,352.

Close the browser's developer tools before you try it, or Blood's number comes out too low.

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
`scripts/build-track.sh` renders the music again. `scripts/bench-browser.ts`, `scripts/limit.ts`, `scripts/compare.ts` and `scripts/stills.ts` need Playwright.

MIT licensed. The typeface is Archivo, under the SIL Open Font License.
