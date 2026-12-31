import { OUT_LENGTH, type Analyser } from "./analyser.ts";
import { BloodAnalyser } from "./blood-analyser.ts";
import { JsAnalyser } from "./js-analyser.ts";
import type { EngineName, FromWorklet, ToWorklet, WorkletOptions } from "./protocol.ts";

/** Without shared memory, results go to the page about this often. */
const POST_EVERY_S = 1 / 60;

/** Passes audio through untouched, and hands a copy to the chosen analyser. */
class AnalyserProcessor extends AudioWorkletProcessor {
  #engines: Record<EngineName, Analyser>;
  #name: EngineName = "blood";
  #sequence: Int32Array | undefined;
  #results: Float32Array | undefined;
  #posted = 0;
  #blocks = 0;
  #late = 0;
  #missed = 0;
  #busyMs = 0;
  /** The smallest gap between the wall clock and the audio clock this second, and the second before. */
  #lag = Infinity;
  #lagBefore = Infinity;
  #secondEnds = 0;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const { module, shared } = options.processorOptions as WorkletOptions;
    this.#engines = { blood: new BloodAnalyser(module, sampleRate), js: new JsAnalyser(sampleRate) };
    if (shared) {
      this.#sequence = new Int32Array(shared, 0, 1);
      this.#results = new Float32Array(shared, 4, OUT_LENGTH);
    }
    this.port.onmessage = (event: MessageEvent<ToWorklet>) => {
      this.#choose(event.data.engine);
    };
  }

  #choose(engine: EngineName): void {
    this.#name = engine;
    this.#blocks = this.#late = this.#missed = this.#busyMs = 0;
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
    } catch (error) {
      // A trap ends that WebAssembly instance for good, so carry on in JavaScript and say so.
      this.#choose("js");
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
    const budget = (length / sampleRate) * 1000;
    this.#blocks++;
    this.#busyMs += now - started;
    if (now - started > budget) this.#late++;
    this.#lag = Math.min(this.#lag, now - currentTime * 1000);
    if (currentTime >= this.#secondEnds) {
      const jump = this.#lag - this.#lagBefore;
      if (jump > budget + 1) this.#missed += Math.round(jump / budget);
      this.#lagBefore = this.#lag;
      this.#lag = Infinity;
      this.#secondEnds = currentTime + 1;
      this.#post({ type: "stats", engine: this.#name, blocks: this.#blocks, late: this.#late, missed: this.#missed, busyMs: this.#busyMs, blockLength: length });
    }
  }

  #post(message: FromWorklet): void {
    this.port.postMessage(message);
  }
}

registerProcessor("analyser", AnalyserProcessor);
