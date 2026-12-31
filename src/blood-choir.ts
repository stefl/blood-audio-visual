import type { Choir } from "./choir.ts";

interface Exports {
  memory: WebAssembly.Memory;
  blood_alloc(bytes: number, align: number): number;
  an_choir_bytes(): number;
  an_choir_init(choir: number, rate: number): void;
  an_choir(choir: number, voices: number, left: number, leftLength: number, right: number, rightLength: number): void;
}

/** Longest piece handed to Blood in one call. Longer blocks go in several pieces. */
const CAPACITY = 2048;

/** The Blood choir, in an instance of its own. Everything is allocated here, once. */
export class BloodChoir implements Choir {
  readonly memory: WebAssembly.Memory;
  #wasm: Exports;
  #choir: number;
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
    const bytes = wasm.an_choir_bytes();
    this.#wasm = wasm;
    this.#choir = alloc(bytes);
    this.#left = alloc(CAPACITY * 4);
    this.#right = alloc(CAPACITY * 4);
    this.memory = wasm.memory;
    new Uint8Array(wasm.memory.buffer, this.#choir, bytes).fill(0);
    this.#leftView = new Float32Array(wasm.memory.buffer, this.#left, CAPACITY);
    this.#rightView = new Float32Array(wasm.memory.buffer, this.#right, CAPACITY);
    wasm.an_choir_init(this.#choir, rate);
  }

  sing(voices: number, left: Float32Array, right: Float32Array): void {
    if (left.length <= CAPACITY) return this.#piece(voices, left, right);
    for (let at = 0; at < left.length; at += CAPACITY) this.#piece(voices, left.subarray(at, at + CAPACITY), right.subarray(at, at + CAPACITY));
  }

  #piece(voices: number, left: Float32Array, right: Float32Array): void {
    const length = left.length;
    this.#leftView.set(left);
    this.#rightView.set(right);
    this.#wasm.an_choir(this.#choir, voices, this.#left, length, this.#right, length);
    // The views are whole buffers, so copy back only this block.
    for (let i = 0; i < length; i++) {
      left[i] = this.#leftView[i]!;
      right[i] = this.#rightView[i]!;
    }
  }
}
