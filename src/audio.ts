import { OUT_LENGTH } from "./analyser.ts";
import analyserUrl from "./analyser.wasm?url";
import workletUrl from "./worklet.ts?worker&url";
import type { Strain } from "./limit.ts";
import type { AudioStats, BenchRequest, BenchResult, EngineName, FromWorklet, ToWorklet, WorkletOptions } from "./protocol.ts";

/** Owns the audio graph: a source (the track or the microphone), the worklet, and the speakers. */
export class AudioEngine {
  /** The newest results, in the layout of `analyser.ts`. */
  readonly out = new Float32Array(OUT_LENGTH);
  readonly wasmBytes: number;
  readonly shared: boolean;
  stats: AudioStats = { engine: "blood", blocks: 0, late: 0, missed: 0, busyMs: 0, blockLength: 128, voices: 0, recent: { load: 0, missed: 0 } };
  engine: EngineName = "blood";
  voices = 0;
  onFailure: ((message: string) => void) | undefined;

  readonly context: AudioContext;
  #node: AudioWorkletNode;
  #speakers: GainNode;
  #module: WebAssembly.Module;
  #track: AudioBuffer;
  #source: AudioBufferSourceNode | MediaStreamAudioSourceNode | undefined;
  #stream: MediaStream | undefined;
  #sequence: Int32Array | undefined;
  #results: Float32Array | undefined;
  #heard: ((stats: AudioStats) => void) | undefined;

  private constructor(context: AudioContext, assets: Assets, track: AudioBuffer) {
    this.context = context;
    this.#module = assets.module;
    this.#track = track;
    this.wasmBytes = assets.wasmBytes;
    this.shared = self.crossOriginIsolated && typeof SharedArrayBuffer !== "undefined";
    const options: WorkletOptions = { module: assets.module };
    if (this.shared) {
      options.shared = new SharedArrayBuffer(4 + OUT_LENGTH * 4);
      this.#sequence = new Int32Array(options.shared, 0, 1);
      this.#results = new Float32Array(options.shared, 4, OUT_LENGTH);
    }
    this.#node = new AudioWorkletNode(context, "analyser", { processorOptions: options, outputChannelCount: [2] });
    this.#node.port.onmessage = (event: MessageEvent<FromWorklet>) => this.#receive(event.data);
    this.#node.onprocessorerror = () => this.onFailure?.("The audio worklet stopped.");
    this.#speakers = new GainNode(context);
    this.#node.connect(this.#speakers).connect(context.destination);
  }

  /** Call from a click: browsers only start audio for a person. */
  static async start(assets: Promise<Assets>): Promise<AudioEngine> {
    const context = new AudioContext({ latencyHint: "interactive" });
    const resumed = context.resume();
    const [loaded] = await Promise.all([assets, context.audioWorklet.addModule(workletUrl)]);
    // `decodeAudioData` takes the buffer away, so give it a copy.
    const track = await context.decodeAudioData(loaded.track.slice(0));
    await resumed;
    return new AudioEngine(context, loaded, track);
  }

  playTrack(): void {
    this.#stop();
    const source = new AudioBufferSourceNode(this.context, { buffer: this.#track, loop: true });
    this.#speakers.gain.value = 1;
    source.connect(this.#node);
    source.start();
    this.#source = source;
  }

  async useMicrophone(): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    this.#stop();
    // Heard through the speakers, the microphone would feed back.
    this.#speakers.gain.value = 0;
    this.#stream = stream;
    this.#source = new MediaStreamAudioSourceNode(this.context, { mediaStream: stream });
    this.#source.connect(this.#node);
  }

  setEngine(engine: EngineName): void {
    this.#set(engine, this.voices);
  }

  /** Adds a choir of this many voices to the sound, played by the same engine as the analysis. */
  setVoices(voices: number): void {
    this.#set(this.engine, voices);
  }

  /** Plays this many voices for about a second and a half, and says how the audio thread coped. */
  async strain(engine: EngineName, voices: number): Promise<Strain> {
    this.#set(engine, voices);
    // The first window has no window before it to compare with, so it only warms up.
    if (!(await this.#nextStats())) return { load: Infinity, broke: true };
    const underruns = this.#underruns();
    let load = 0, missed = 0;
    for (let i = 0; i < 2; i++) {
      const stats = await this.#nextStats();
      if (!stats) return { load: Infinity, broke: true };
      load += stats.recent.load / 2;
      missed += stats.recent.missed;
    }
    return { load, broke: load >= 1 || missed > 0 || this.#underruns() > underruns };
  }

  async setPaused(paused: boolean): Promise<void> {
    await (paused ? this.context.suspend() : this.context.resume());
  }

  /** Copies the newest results into `out`. */
  read(): void {
    if (!this.#sequence || !this.#results) return;
    for (let attempt = 0; attempt < 4; attempt++) {
      const before = Atomics.load(this.#sequence, 0);
      if (before & 1) continue;
      this.out.set(this.#results);
      if (Atomics.load(this.#sequence, 0) === before) return;
    }
  }

  /** Times both engines on this device, over 60 seconds of the track, in a worker. */
  async measure(): Promise<BenchResult> {
    const worker = new Worker(new URL("./bench-worker.ts", import.meta.url), { type: "module" });
    const rate = this.#track.sampleRate;
    const request: BenchRequest = { module: this.#module, audio: this.#track.getChannelData(0).slice(0, rate * 60), rate, blockLength: this.stats.blockLength };
    try {
      return await new Promise<BenchResult>((resolve, reject) => {
        worker.onmessage = (event: MessageEvent<BenchResult>) => resolve(event.data);
        worker.onerror = (event) => reject(new Error(event.message));
        worker.postMessage(request, [request.audio.buffer]);
      });
    } finally {
      worker.terminate();
    }
  }

  #set(engine: EngineName, voices: number): void {
    this.engine = engine;
    this.voices = voices;
    this.#node.port.postMessage({ engine, voices } satisfies ToWorklet);
  }

  /** The next report about the current settings, or nothing if the audio thread is too busy to send one. */
  #nextStats(): Promise<AudioStats | undefined> {
    return new Promise((resolve) => {
      const done = (stats?: AudioStats) => {
        clearTimeout(timer);
        this.#heard = undefined;
        resolve(stats);
      };
      const timer = setTimeout(done, 5000);
      this.#heard = (stats) => {
        if (stats.engine === this.engine && stats.voices === this.voices) done(stats);
      };
    });
  }

  /** Gaps in the sound that the browser itself counted. Not every browser does. */
  #underruns(): number {
    return (this.context as { playbackStats?: { underrunEvents?: number } }).playbackStats?.underrunEvents ?? 0;
  }

  #receive(message: FromWorklet): void {
    if (message.type === "results") this.out.set(message.out);
    else if (message.type === "stats") {
      this.stats = message;
      this.#heard?.(message);
    }
    else {
      this.engine = "js";
      this.onFailure?.(message.message);
    }
  }

  #stop(): void {
    if (this.#source instanceof AudioBufferSourceNode) this.#source.stop();
    this.#source?.disconnect();
    for (const track of this.#stream?.getTracks() ?? []) track.stop();
    this.#source = undefined;
    this.#stream = undefined;
  }
}

export interface Assets {
  module: WebAssembly.Module;
  wasmBytes: number;
  track: ArrayBuffer;
}

/** Fetches everything the first click needs, so that click starts the music at once. */
export async function loadAssets(): Promise<Assets> {
  const [wasm, track] = await Promise.all([fetchBytes(analyserUrl), fetchBytes(`${import.meta.env.BASE_URL}lub-dub.mp3`)]);
  return { module: await WebAssembly.compile(wasm), wasmBytes: wasm.byteLength, track };
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.arrayBuffer();
}
