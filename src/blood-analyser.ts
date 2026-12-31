import { OUT_LENGTH, type Analyser } from "./analyser.ts";

interface Exports {
  memory: WebAssembly.Memory;
  blood_alloc(bytes: number, align: number): number;
  an_state_bytes(): number;
  an_init(state: number, rate: number): void;
  an_process(left: number, leftLength: number, right: number, rightLength: number, state: number): number;
}

/** Longest piece handed to Blood in one call. Longer blocks go in several pieces. */
const CAPACITY = 2048;

/** The Blood engine. Everything is allocated here, once, so the memory never grows and the views stay valid. */
export class BloodAnalyser implements Analyser {
  readonly out: Float32Array;
  readonly memory: WebAssembly.Memory;
  #wasm: Exports;
  #state: number;
  #left: number;
  #right: number;
  #leftView: Float32Array;
  #rightView: Float32Array;

  constructor(module: WebAssembly.Module, rate: number) {
    const wasm = new WebAssembly.Instance(module, {}).exports as unknown as Exports;
    const alloc = (bytes: number) => {
      const at = wasm.blood_alloc(bytes, 16) >>> 0;
      if (at === 0) throw new Error("Blood could not allocate its buffers");
      return at;
    };
    const bytes = wasm.an_state_bytes();
    this.#wasm = wasm;
    this.#state = alloc(bytes);
    this.#left = alloc(CAPACITY * 4);
    this.#right = alloc(CAPACITY * 4);
    this.memory = wasm.memory;
    new Uint8Array(wasm.memory.buffer, this.#state, bytes).fill(0);
    this.#leftView = new Float32Array(wasm.memory.buffer, this.#left, CAPACITY);
    this.#rightView = new Float32Array(wasm.memory.buffer, this.#right, CAPACITY);
    this.out = new Float32Array(wasm.memory.buffer, this.#state, OUT_LENGTH);
    wasm.an_init(this.#state, rate);
  }

  process(left: Float32Array, right: Float32Array): number {
    const length = left.length;
    if (length <= CAPACITY) return this.#piece(left, right, length);
    let frames = 0;
    for (let at = 0; at < length; at += CAPACITY) {
      const end = Math.min(length, at + CAPACITY);
      frames += this.#piece(left.subarray(at, end), right.subarray(at, end), end - at);
    }
    return frames;
  }

  #piece(left: Float32Array, right: Float32Array, length: number): number {
    this.#leftView.set(left);
    this.#rightView.set(right);
    return this.#wasm.an_process(this.#left, length, this.#right, length, this.#state);
  }
}
