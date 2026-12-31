import { BANDS, FLUX, OUT_LENGTH, THRESHOLD } from "./analyser.ts";
import { AudioEngine, loadAssets } from "./audio.ts";
import { VOICES } from "./choir.ts";
import { findLimit, type Limit } from "./limit.ts";
import { Motion, restingHeart } from "./motion.ts";
import type { EngineName } from "./protocol.ts";
import { NoWebGpu, Renderer } from "./renderer.ts";

const find = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const message = find("message");
const say = (text: string) => { message.textContent = text; };

// The page got this far, so `index.html` may reload again after the next update.
sessionStorage.removeItem("reloaded");

const assets = loadAssets();
assets.catch(() => say("The track or the WebAssembly module did not load. Reload the page to try again."));

const motion = new Motion(matchMedia("(prefers-reduced-motion: reduce)").matches);
const resting = new Float32Array(OUT_LENGTH);
let audio: AudioEngine | undefined;
let source: "track" | "mic" = "track";
let paused = false;
/** The timing in the corner, which would disturb a search for the limit. */
let timing: Promise<void> = Promise.resolve();
let search: AbortController | undefined;

// ── Picture ─────────────────────────────────────────────────────────────────────────────────────

let renderer: Renderer | undefined;
try {
  renderer = await Renderer.create(find<HTMLCanvasElement>("picture"));
  void renderer.lost.then((info) => {
    console.error("WebGPU device lost:", info.message);
    renderer = undefined;
    find("fps").textContent = "stopped";
    say(`The graphics card stopped (${info.reason}). Reload the page to start again.`);
    document.body.dataset.state = "idle";
  });
} catch (error) {
  if (!(error instanceof NoWebGpu)) console.error(error);
  find("fps").textContent = "no WebGPU";
  say(`${error instanceof NoWebGpu ? error.message : "The picture could not start."} The visual needs WebGPU: try an up-to-date Chrome, Edge or Safari. You can still play the track and see the numbers.`);
}

const speed = { frames: 0, since: performance.now(), slow: 0, scale: 1, fpsBefore: 0, settled: false };
let last = performance.now();
let crowd = 0;
const crowdFor = (voices: number) => (voices > 0 ? Math.max(0, Math.log2(voices / 64)) / Math.log2(VOICES / 64) : 0);
function draw(now: number): void {
  const seconds = (now - last) / 1000;
  last = now;
  audio?.read();
  if (!audio) restingHeart(now / 1000, resting);
  const out = audio?.out ?? resting;
  if (!paused) {
    const frame = motion.step(out, seconds);
    crowd += (crowdFor(audio?.voices ?? 0) - crowd) * Math.min(1, seconds * 2);
    renderer?.setCrowd(crowd);
    renderer?.render(frame);
  }
  speed.frames++;
  if (now - speed.since >= 1000) showStats(now);
  if (audio && !document.body.classList.contains("bare")) drawMeter(out);
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

// ── Statistics ──────────────────────────────────────────────────────────────────────────────────

function showStats(now: number): void {
  const fps = (speed.frames * 1000) / (now - speed.since);
  speed.frames = 0;
  speed.since = now;
  if (renderer && !paused) {
    find("fps").textContent = `${Math.round(fps)} fps`;
    adjustScale(fps);
  }
  if (!audio) return;
  find("onsets").textContent = String(motion.onsets);
  const { late, missed, blocks, recent } = audio.stats;
  find("load").textContent = `${Math.round(recent.load * 100)}%`;
  find("late").textContent = `${late + missed} of ${blocks.toLocaleString("en")}`;
}

/**
 * After two slow seconds, draws fewer pixels rather than fewer frames. If that did not help, something else
 * holds the frame rate back, such as power saving or a hidden window, so it returns to where it was and stops.
 */
function adjustScale(fps: number): void {
  if (speed.settled || !renderer) return;
  speed.slow = fps < 45 ? speed.slow + 1 : 0;
  if (speed.slow < 2) return;
  speed.slow = 0;
  if (speed.fpsBefore > 0 && fps < speed.fpsBefore * 1.1) {
    speed.scale /= 0.8;
    speed.settled = true;
  } else if (speed.scale > 0.45) {
    speed.fpsBefore = fps;
    speed.scale *= 0.8;
  }
  renderer.setScale(speed.scale);
}

const meter = find<HTMLCanvasElement>("meter").getContext("2d")!;
let flash = 0;
function drawMeter(out: Float32Array): void {
  const { width, height } = meter.canvas;
  meter.clearRect(0, 0, width, height);
  flash = Math.max(flash * 0.88, motion.frame.glow);
  meter.fillStyle = `rgb(${229 + 22 * flash} ${35 + 180 * flash} ${42 + 150 * flash})`;
  for (let b = 0; b < BANDS; b++) meter.fillRect(b * 8, height - 1 - motion.bands[b]! * (height - 12), 6, height);
  // Flux against its threshold: when the light bar passes the tick, that is an onset.
  meter.fillStyle = "#fbe9e2";
  meter.fillRect(0, 0, Math.min(width, out[FLUX]! * 6000), 3);
  meter.fillRect(Math.min(width - 2, out[THRESHOLD]! * 6000), 0, 2, 7);
}

async function showTiming(engine: AudioEngine): Promise<void> {
  const result = await engine.measure();
  const slowest = Math.max(result.blood.analysis, result.js.analysis);
  for (const row of document.querySelectorAll<HTMLElement>("#timing tr")) {
    const time = result[row.dataset.engine as EngineName].analysis;
    row.querySelector(".value")!.textContent = `${time < 10 ? time.toFixed(1) : Math.round(time)} µs`;
    row.querySelector("i")!.style.width = `${(time / slowest) * 100}%`;
  }
  // For `scripts/bench-browser.ts`.
  Object.assign(window, { bench: { result, engine } });
}

// ── Controls ────────────────────────────────────────────────────────────────────────────────────

const starters = [find<HTMLButtonElement>("play"), find<HTMLButtonElement>("mic")];

async function start(wanted: "track" | "mic"): Promise<void> {
  for (const button of starters) button.disabled = true;
  say(wanted === "mic" ? "Waiting for the microphone…" : "Starting…");
  try {
    if (!audio) {
      audio = await AudioEngine.start(assets);
      audio.onFailure = (why) => {
        console.error(why);
        showEngine("js");
        find("late").textContent = "Blood stopped, using JS";
      };
      find("size").textContent = `${(audio.wasmBytes / 1024).toFixed(1)} KB`;
    }
    await choose(wanted);
    document.body.dataset.state = "playing";
    say("");
    // Give the start a few seconds to settle, then time both engines once.
    const engine = audio;
    timing = new Promise((done) => setTimeout(done, 3000)).then(() => showTiming(engine)).catch(console.error);
  } catch (error) {
    say(explain(error, wanted));
  } finally {
    for (const button of starters) button.disabled = false;
  }
}

async function choose(wanted: "track" | "mic"): Promise<void> {
  if (wanted === "mic") await audio!.useMicrophone();
  else audio!.playTrack();
  source = wanted;
  find("source").textContent = wanted === "mic" ? "Play the track" : "Microphone";
}

function explain(error: unknown, wanted: "track" | "mic"): string {
  if (wanted === "mic" && error instanceof DOMException) {
    if (error.name === "NotAllowedError") return "The microphone is blocked. Allow it in the address bar, or play the track.";
    if (error.name === "NotFoundError") return "No microphone found. You can play the track instead.";
  }
  console.error(error);
  return "The sound could not start. Reload the page to try again.";
}

function showEngine(name: EngineName): void {
  for (const id of ["blood", "js"] as const) find(id).setAttribute("aria-pressed", String(id === name));
  for (const row of document.querySelectorAll<HTMLElement>("#timing tr, #limits tr")) row.classList.toggle("current", row.dataset.engine === name);
}
function setEngine(name: EngineName): void {
  audio?.setEngine(name);
  showEngine(name);
}
async function togglePause(): Promise<void> {
  if (!audio) return;
  stopSearch();
  paused = !paused;
  finder.disabled = paused;
  find("pause").textContent = paused ? "Resume" : "Pause";
  await audio.setPaused(paused);
}
const toggleBare = () => document.body.classList.toggle("bare");

// ── Stress test ─────────────────────────────────────────────────────────────────────────────────

const slider = find<HTMLInputElement>("voices");
const finder = find<HTMLButtonElement>("find");
const count = (voices: number) => voices.toLocaleString("en");

/** Eight steps to the doubling, from 64 voices up. 0 is none. */
const voicesAt = (step: number) => (step === 0 ? 0 : Math.round((64 * 2 ** ((step - 1) / 8)) / 16) * 16);
function showVoices(voices: number): void {
  find("count").textContent = voices === 0 ? "no extra voices" : `${count(voices)} voices`;
  slider.value = String(voices === 0 ? 0 : Math.round(Math.log2(voices / 64) * 8) + 1);
}

/** Takes each engine up until the sound breaks up. Everything else on the page keeps running. */
async function race(engine: AudioEngine): Promise<void> {
  const before = { engine: engine.engine, voices: engine.voices };
  const { signal } = (search = new AbortController());
  finder.textContent = "Stop";
  find("limits").hidden = false;
  const verdict = find("verdict");
  const limits: Partial<Record<EngineName, Limit>> = {};
  showLimits(limits);
  try {
    verdict.textContent = "Getting ready…";
    await timing;
    for (const name of ["blood", "js"] as const) {
      showEngine(name);
      verdict.textContent = "Adding voices. It will crackle at the end.";
      limits[name] = await findLimit(async (voices) => {
        signal.throwIfAborted();
        showVoices(voices);
        const strain = await engine.strain(name, voices);
        signal.throwIfAborted();
        // Let the audio thread catch up before anything else is measured.
        if (strain.broke) await engine.strain(name, 0);
        return strain;
      }, VOICES);
      showLimits(limits);
    }
    verdict.textContent = compare(limits as Record<EngineName, Limit>);
  } catch (error) {
    if (!signal.aborted) {
      verdict.textContent = "The test could not finish.";
      console.error(error);
    }
  } finally {
    if (!signal.aborted) {
      search = undefined;
      finder.textContent = "Find the limit";
      engine.setVoices(before.voices);
      setEngine(before.engine);
      showVoices(before.voices);
    }
    // For `scripts/limit.ts`.
    Object.assign(window, { stress: limits });
  }
}

function showLimits(limits: Partial<Record<EngineName, Limit>>): void {
  const most = Math.max(limits.blood?.voices ?? 0, limits.js?.voices ?? 0, 1);
  for (const row of document.querySelectorAll<HTMLElement>("#limits tr")) {
    const limit = limits[row.dataset.engine as EngineName];
    row.querySelector(".value")!.textContent = limit ? `${count(limit.voices)}${limit.capped ? "+" : ""}` : "–";
    row.querySelector("i")!.style.width = `${((limit?.voices ?? 0) / most) * 100}%`;
  }
}

function compare({ blood, js }: Record<EngineName, Limit>): string {
  if (blood.capped && js.capped) return "Neither broke up. This device is too fast for the test.";
  const ratio = blood.voices / Math.max(js.voices, 1);
  const least = blood.capped || js.capped ? "at least " : "";
  // One step of the search is about 5%, so anything closer than twice that is a draw.
  if (ratio < 1.1 && ratio > 1 / 1.1) return "A draw: both managed about the same.";
  return ratio > 1 ? `Blood managed ${least}${ratio.toFixed(1)} times as many.` : `JS managed ${least}${(1 / ratio).toFixed(1)} times as many.`;
}

/** A person's own choice ends the search and stays. */
function stopSearch(): void {
  if (!search) return;
  search.abort();
  search = undefined;
  finder.textContent = "Find the limit";
  find("verdict").textContent = "Stopped.";
}
slider.oninput = () => {
  stopSearch();
  const voices = voicesAt(Number(slider.value));
  audio?.setVoices(voices);
  showVoices(voices);
};
finder.onclick = () => {
  if (!audio) return;
  if (search) {
    stopSearch();
    audio.setVoices(0);
    showVoices(0);
  } else if (!paused) void race(audio);
};

find("play").onclick = () => void start("track");
find("mic").onclick = () => void start("mic");
find("pause").onclick = () => void togglePause();
find("hide").onclick = toggleBare;
const pickEngine = (name: EngineName) => {
  stopSearch();
  setEngine(name);
};
find("blood").onclick = () => pickEngine("blood");
find("js").onclick = () => pickEngine("js");
find("source").onclick = () =>
  void choose(source === "mic" ? "track" : "mic").catch((error: unknown) => {
    find("source").textContent = explain(error, "mic").split(".")[0]!;
  });
addEventListener("keydown", (event) => {
  if (!audio || event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === "h") toggleBare();
  else if (key === "b") pickEngine(audio.engine === "blood" ? "js" : "blood");
  else if (key === " " && !(event.target instanceof HTMLButtonElement)) void togglePause();
});
document.body.addEventListener("click", (event) => {
  if (document.body.classList.contains("bare") && !(event.target as HTMLElement).closest("button")) toggleBare();
});
showEngine("blood");
