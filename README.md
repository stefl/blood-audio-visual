# Bloodstream

**[Play it](https://blood-audio-visual.stef.workers.dev)** (needs a browser with WebGPU)

![Red blood cells in a glowing vessel](docs/bloodstream.jpg)

I wanted to experiment with [Blood](https://github.com/anomalyco/blood), a new programming language, to see what it can do. It compiles to
WebAssembly, and audio in the browser seems like an opportunity for that. So how much audio synthesis can it manage before it falls over?

This is a quick demo, made with Claude. It layers synth voices over a music track, and a WebGPU visual follows the music: a flight
through a blood vessel. The experiment adds more and more voices at once, until the browser hits a limit and the sound starts glitching.

## How many voices can it play?

**About 45,000 at once on an Apple M3 Max.** That is level with Rust, and almost 4 times as many as JavaScript.

| Voices before the sound breaks up | With SIMD | Without SIMD |
|---|---:|---:|
| Blood | 44,571 | 11,627 |
| Rust | 45,168 | 11,925 |
| JavaScript | not available | 11,604 |

*Means of three runs each, and twelve for JavaScript. Every run is [further down](#the-stress-test-in-detail).*

**The lead over JavaScript is SIMD, not Blood itself.** SIMD does the same sum on four numbers in one instruction. WebAssembly has it
and JavaScript doesn't. With it switched off, all three came out level
on this Mac. On an older cloud machine, Blood and Rust kept a small lead, about 1.2 times.

To try it, turn your volume down, close the developer tools (they slow Blood down) and play the track. **Push it** adds voices by hand. **Find the limit** does it
for you, for Blood and then for JavaScript. It takes about 40 seconds and crackles loudly at the end.

## Why does the sound glitch?

The browser asks for sound in small blocks of 128 samples. At 48,000 samples a second, each block lasts 2.7 milliseconds, so
the next one has to be ready within about that time, over and over, hundreds of times a second.

Every voice adds a little work to every block. Here a voice is a sawtooth wave through its own moving filter. The browser keeps a small reserve
of finished sound, which hides the odd slow block. But once the blocks take longer to make than to play, the reserve runs out. The speakers
have nothing to play for a moment, and you hear a crackle.

All of this happens on one thread, the audio thread. So the limit is what one processor core can do in real time, not the whole computer.

### Does garbage collection matter?

It can. JavaScript cleans up unused memory when it chooses to, and if that pause lands on the audio thread, a block can be late. Blood and Rust
have no garbage collector, so the code that makes the sound never pauses for one. A thin layer of JavaScript still passes the blocks in and out.

It is not why JavaScript lost here. The JavaScript version reuses its memory and makes no garbage for each block.

## Why use Blood instead of Rust?

Not for speed: they are level. Both compile through LLVM, so that is what you would hope for.

**What was good about Blood in this demo**

- **SIMD reads like ordinary maths.** It is part of Blood's standard library, and `+` and `*` work on four numbers at once. The Rust version needed a small
  wrapper of our own around the WebAssembly instructions, with some `unsafe` code. A Rust library could have hidden most of that.
- **It can add SIMD by itself.** Blood's compiler turned some of our plain code into SIMD without being asked. It had to be switched off for a fair
  comparison. Rust can do this too, once SIMD is turned on for the build.
- **It ran on the audio thread with no glue code.** The module asks nothing of the browser. The same is true of the Rust one.
- **The file is a bit smaller,** even though it also holds the track analysis, which the Rust file leaves out. Neither was tuned for size, and Rust's could probably shrink further.

| Bytes | Raw | Gzipped |
|---|---:|---:|
| Blood | 22,623 | 10,250 |
| Rust | 32,317 | 13,149 |
| Rust, without debug names and other extras | 27,824 | 11,696 |

**What Blood says about itself,** which this demo did not test:

- [Memory safety](https://github.com/anomalyco/blood#readme) with no garbage collector and no lifetime parameters to write. Its [security page](https://github.com/anomalyco/blood/blob/HEAD/.github/SECURITY.md#what-blood-does-and-doesnt-protect) says the checker has known gaps and still accepts some unsafe programs.
- Very fast checks after a small change.
- WebAssembly 25% to 27% smaller than Rust's after compression, in [its own benchmark](https://github.com/anomalyco/blood/blob/HEAD/bench/wasm/README.md#size).

**When to pick Rust**

- **For anything you need to rely on.** Rust is stable. Blood calls itself early pre-alpha, and promises no backward compatibility before 1.0. Everything here is pinned to **Blood 0.0.28** (`#de7e0ab5`).
- **When you need libraries, tools or people who know the language.** Rust has far more of all three.

**Neither one warns you about memory allocation on the audio thread,** which can also cause glitches. Blood's compiler gives no warning, so
this demo has [its own test](#what-blood-can-and-cant-do-in-an-audioworklet) for it.

Claude wrote both versions, so this says nothing about how either feels to write by hand.

## How it works

The folds in the vessel wall are the spectrum of the music, and every onset sends a wave of light through the cells.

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

## The stress test in detail

**Push it** goes up to 262,144 synth voices in D minor, all computed on the audio thread by the engine you picked.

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

- **It is one job, and it suits SIMD perfectly.** Thousands of identical voices are the best case. The track analysis below has a smaller lead.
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

## The track analysis in detail

The visual follows the music because Blood also analyses it on the audio thread. That was the first version of this demo, and the job is so light that you can't hear any difference between Blood and JavaScript.

**Is Blood faster than JavaScript at it?** Yes, about 3 times. It also does not matter for this page: **neither version missed a block**, and both use a tiny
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

The Wasm module is **22,623 bytes, or 10,250 gzipped**. The analyser alone was 18,164; the rest is the stress test.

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

### Do the two agree?

Yes. Over the bundled track, every band stayed within 0.00001 of the other on a scale of 0 to 1, and both heard the same
255 onsets in the same blocks. `npm test` checks a test signal at two sample rates and four block sizes. It fails above
a difference of 0.001, or if any onset lands in a different block.

MIT licensed. The typeface is Archivo, under the SIL Open Font License.
