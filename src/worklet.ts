import { OUT_LENGTH, type Analyser } from "./analyser.ts";
import { BloodAnalyser } from "./blood-analyser.ts";
import { BloodChoir } from "./blood-choir.ts";
import type { Choir } from "./choir.ts";
import { JsAnalyser } from "./js-analyser.ts";
import { JsChoir } from "./js-choir.ts";
import type { EngineName, FromWorklet, ToWorklet, WorkletOptions } from "./protocol.ts";

/** Without shared memory, results go to the page about this often. */
const POST_EVERY_S = 1 / 60;

/** How often the page hears how busy this thread is. */
const WINDOW_MS = 500;

/** Hands a copy of the sound to the chosen analyser, then passes it on, with a choir on top if the page asks for one. */
class AnalyserProcessor extends AudioWorkletProcessor {
  #engines: Record<EngineName, Analyser>;
  #choirs: Record<EngineName, Choir>;
  #name: EngineName = "blood";
  #voices = 0;
  #sequence: Int32Array | undefined;
  #results: Float32Array | undefined;
  #posted = 0;
  #blocks = 0;
  #late = 0;
  #missed = 0;
  #busyMs = 0;
  /** The smallest gap between the wall clock and the audio clock in this window, and the window before. */
  #lag = Infinity;
  #lagBefore = Infinity;
  #window = { started: 0, blocks: 0, busyMs: 0 };

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const { module, shared } = options.processorOptions as WorkletOptions;
    this.#engines = { blood: new BloodAnalyser(module, sampleRate), js: new JsAnalyser(sampleRate) };
    this.#choirs = { blood: new BloodChoir(module, sampleRate), js: new JsChoir(sampleRate) };
    if (shared) {
      this.#sequence = new Int32Array(shared, 0, 1);
      this.#results = new Float32Array(shared, 4, OUT_LENGTH);
    }
    this.port.onmessage = (event: MessageEvent<ToWorklet>) => {
      this.#choose(event.data.engine, event.data.voices);
    };
  }

  #choose(engine: EngineName, voices: number): void {
    if (engine !== this.#name) this.#blocks = this.#late = this.#missed = this.#busyMs = 0;
    this.#name = engine;
    this.#voices = voices;
    this.#window = { started: Date.now(), blocks: 0, busyMs: 0 };
    this.#lag = this.#lagBefore = Infinity;
  }

  override process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0]!;
    const output = outputs[0]!;
    const left = input[0];
    if (!left) return true;
    const right = input[1] ?? left;
    for (let c = 0; c < output.length; c++) output[c]!.set(input[c] ?? left);

    const started = Date.now();
    let frames = 0;
    try {
      frames = this.#engines[this.#name].process(left, right);
      if (this.#voices > 0) this.#choirs[this.#name].sing(this.#voices, output[0]!, output[1] ?? output[0]!);
    } catch (error) {
      // A trap ends that WebAssembly instance for good, so carry on in JavaScript and say so.
      this.#choose("js", this.#voices);
      this.#post({ type: "failed", message: String(error) });
    }
    const now = Date.now();
    this.#watch(started, now, left.length);
    if (frames > 0) this.#publish(this.#engines[this.#name].out);
    return true;
  }

  #publish(out: Float32Array): void {
    if (this.#sequence && this.#results) {
      // Odd while writing, so the page can tell when it read half an update.
      Atomics.add(this.#sequence, 0, 1);
      this.#results.set(out);
      Atomics.add(this.#sequence, 0, 1);
    } else if (currentTime - this.#posted >= POST_EVERY_S) {
      this.#posted = currentTime;
      this.#post({ type: "results", out });
    }
  }

  /**
   * `Date.now()` counts whole milliseconds, too coarse to time a block but enough to catch one that used
   * up its whole budget (late), or a moment when real time passed and the audio clock did not (missed).
   */
  #watch(started: number, now: number, length: number): void {
    const budget = (length / sampleRate) * 1000, window = this.#window;
    this.#blocks++;
    window.blocks++;
    this.#busyMs += now - started;
    window.busyMs += now - started;
    // The clock can add up to a millisecond to a block, so only count what is late for certain.
    if (now - started >= budget + 1) this.#late++;
    this.#lag = Math.min(this.#lag, now - currentTime * 1000);
    if (now - window.started < WINDOW_MS) return;
    // The first window after a change has nothing to compare with, and says 0.
    const jump = this.#lag - this.#lagBefore;
    const missed = jump > budget + 1 ? Math.round(jump / budget) : 0;
    this.#missed += missed;
    this.#lagBefore = this.#lag;
    this.#lag = Infinity;
    const recent = { load: window.busyMs / (window.blocks * budget), missed };
    this.#window = { started: now, blocks: 0, busyMs: 0 };
    this.#post({ type: "stats", engine: this.#name, voices: this.#voices, blocks: this.#blocks, late: this.#late, missed: this.#missed, busyMs: this.#busyMs, blockLength: length, recent });
  }

  #post(message: FromWorklet): void {
    this.port.postMessage(message);
  }
}

registerProcessor("analyser", AnalyserProcessor);
