import { BANDS } from "./analyser.ts";
import { cameraMatrix, centre } from "./camera.ts";
import postCode from "./post.wgsl?raw";
import sceneCode from "./scene.wgsl?raw";

export const ROWS = 128;
export const WAVES = 4;
const HDR: GPUTextureFormat = "rgba16float";
const DEPTH: GPUTextureFormat = "depth24plus";
const SAMPLES = 4;
const CELLS = 1500;
/** Extra cells for the largest choir. */
const CROWD = 2500;
const WALL = { rings: 200, sides: 257 };
const CELL = { rings: 15, sides: 25 };
const BLOOM_LEVELS = 5;
/** The picture is soft and moving, so more pixels than this only cost battery. */
const MAX_PIXELS = 2560 * 1440;

/** What the picture needs to know about the sound, already smoothed. */
export interface Frame {
  time: number;
  travel: number;
  flow: number;
  rms: number;
  bass: number;
  treble: number;
  glow: number;
  sway: number;
  newestRow: number;
  metresPerRow: number;
  /** Distance and strength of each wave. */
  waves: Float32Array;
  history: Float32Array<ArrayBuffer>;
}

export class NoWebGpu extends Error {}

interface Targets {
  colour: GPUTextureView;
  resolved: GPUTextureView;
  depth: GPUTextureView;
  bright: GPUBindGroup;
  down: { view: GPUTextureView; group: GPUBindGroup }[];
  up: { view: GPUTextureView; group: GPUBindGroup }[];
  first: GPUTextureView;
  final: GPUBindGroup;
  all: GPUTexture[];
}

export class Renderer {
  readonly lost: Promise<GPUDeviceLostInfo>;
  #device: GPUDevice;
  #canvas: HTMLCanvasElement;
  #context: GPUCanvasContext;
  #sceneData = new Float32Array(16 + 4 * (3 + WAVES));
  #sceneBuffer: GPUBuffer;
  #historyBuffer: GPUBuffer;
  #sceneGroup: GPUBindGroup;
  #postBuffers: GPUBuffer[] = [];
  #sampler: GPUSampler;
  #wall: { pipeline: GPURenderPipeline; index: GPUBuffer; count: number };
  #cell: { pipeline: GPURenderPipeline; index: GPUBuffer; count: number };
  #bright: GPURenderPipeline;
  #down: GPURenderPipeline;
  #up: GPURenderPipeline;
  #final: GPURenderPipeline;
  #postLayout: GPUBindGroupLayout;
  #targets: Targets | undefined;
  #scale = 1;
  #crowd = 0;

  private constructor(canvas: HTMLCanvasElement, device: GPUDevice, context: GPUCanvasContext, format: GPUTextureFormat) {
    this.#canvas = canvas;
    this.#device = device;
    this.#context = context;
    this.lost = device.lost;
    context.configure({ device, format, alphaMode: "opaque" });

    this.#sceneBuffer = device.createBuffer({ size: this.#sceneData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.#historyBuffer = device.createBuffer({ size: ROWS * BANDS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.#sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });

    const sceneModule = device.createShaderModule({ code: sceneCode });
    const sceneLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      ],
    });
    this.#sceneGroup = device.createBindGroup({
      layout: sceneLayout,
      entries: [
        { binding: 0, resource: { buffer: this.#sceneBuffer } },
        { binding: 1, resource: { buffer: this.#historyBuffer } },
      ],
    });
    const mesh = (name: string, rings: number, sides: number) => {
      const data = gridIndex(rings, sides);
      const index = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(index, 0, data);
      const pipeline = device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [sceneLayout] }),
        vertex: { module: sceneModule, entryPoint: `${name}_vs` },
        fragment: { module: sceneModule, entryPoint: `${name}_fs`, targets: [{ format: HDR }] },
        primitive: { topology: "triangle-list" },
        depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: "less" },
        multisample: { count: SAMPLES },
      });
      return { pipeline, index, count: data.length };
    };
    this.#wall = mesh("wall", WALL.rings, WALL.sides);
    this.#cell = mesh("cell", CELL.rings, CELL.sides);

    const postModule = device.createShaderModule({ code: postCode });
    this.#postLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      ],
    });
    const pass = (entryPoint: string, target: GPUTextureFormat, blend?: GPUBlendState) =>
      device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [this.#postLayout] }),
        vertex: { module: postModule, entryPoint: "full_vs" },
        fragment: { module: postModule, entryPoint, targets: [blend ? { format: target, blend } : { format: target }] },
      });
    const add: GPUBlendComponent = { srcFactor: "one", dstFactor: "one", operation: "add" };
    this.#bright = pass("bright_fs", HDR);
    this.#down = pass("down_fs", HDR);
    this.#up = pass("up_fs", HDR, { color: add, alpha: add });
    this.#final = pass("final_fs", format);
  }

  static async create(canvas: HTMLCanvasElement): Promise<Renderer> {
    if (!navigator.gpu) throw new NoWebGpu("This browser has no WebGPU.");
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new NoWebGpu("WebGPU is here, but found no graphics card it can use.");
    const device = await adapter.requestDevice();
    const context = canvas.getContext("webgpu");
    if (!context) throw new NoWebGpu("The canvas could not start WebGPU.");
    return new Renderer(canvas, device, context, navigator.gpu.getPreferredCanvasFormat());
  }

  /** Fewer pixels for slow graphics cards: 1 is full size. */
  setScale(scale: number): void {
    this.#scale = scale;
  }

  /** How full the vessel is: 0 as usual, 1 packed. */
  setCrowd(crowd: number): void {
    this.#crowd = crowd;
  }

  render(frame: Frame): void {
    const { width, height } = this.#resize();
    const targets = this.#targets!;
    const eye = centre(frame.travel);
    const data = this.#sceneData;
    data.set(cameraMatrix(frame.travel, width / height, frame.sway), 0);
    data.set([eye[0], eye[1], 0, frame.time], 16);
    data.set([frame.travel, frame.flow, frame.newestRow, frame.metresPerRow], 20);
    data.set([frame.rms, frame.bass, frame.treble, frame.glow], 24);
    for (let i = 0; i < WAVES; i++) data.set([frame.waves[i * 2]!, frame.waves[i * 2 + 1]!, 0, 0], 28 + i * 4);
    const queue = this.#device.queue;
    queue.writeBuffer(this.#sceneBuffer, 0, data);
    queue.writeBuffer(this.#historyBuffer, 0, frame.history);
    queue.writeBuffer(this.#postBuffers.at(-1)!, 8, new Float32Array([frame.time, frame.glow]));

    const encoder = this.#device.createCommandEncoder();
    const scene = encoder.beginRenderPass({
      colorAttachments: [{ view: targets.colour, resolveTarget: targets.resolved, clearValue: { r: 0.02, g: 0, b: 0.004, a: 1 }, loadOp: "clear", storeOp: "discard" }],
      depthStencilAttachment: { view: targets.depth, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" },
    });
    scene.setBindGroup(0, this.#sceneGroup);
    for (const [part, instances] of [[this.#cell, CELLS + Math.round(CROWD * this.#crowd)], [this.#wall, 1]] as const) {
      scene.setPipeline(part.pipeline);
      scene.setIndexBuffer(part.index, "uint32");
      scene.drawIndexed(part.count, instances);
    }
    scene.end();

    const full = (view: GPUTextureView, pipeline: GPURenderPipeline, group: GPUBindGroup, loadOp: GPULoadOp = "clear") => {
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp, storeOp: "store" }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
    };
    full(targets.first, this.#bright, targets.bright);
    for (const { view, group } of targets.down) full(view, this.#down, group);
    for (const { view, group } of targets.up) full(view, this.#up, group, "load");
    full(this.#context.getCurrentTexture().createView(), this.#final, targets.final);
    queue.submit([encoder.finish()]);
  }

  #resize(): { width: number; height: number } {
    const canvas = this.#canvas;
    const ratio = Math.min(devicePixelRatio, 2);
    const wanted = canvas.clientWidth * canvas.clientHeight * ratio * ratio;
    const fit = ratio * Math.min(1, Math.sqrt(MAX_PIXELS / Math.max(wanted, 1))) * this.#scale;
    const limit = this.#device.limits.maxTextureDimension2D;
    const width = Math.min(limit, Math.max(16, Math.round(canvas.clientWidth * fit)));
    const height = Math.min(limit, Math.max(16, Math.round(canvas.clientHeight * fit)));
    if (!this.#targets || canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      this.#makeTargets(width, height);
    }
    return { width, height };
  }

  #makeTargets(width: number, height: number): void {
    const device = this.#device;
    for (const texture of this.#targets?.all ?? []) texture.destroy();
    for (const buffer of this.#postBuffers) buffer.destroy();
    this.#postBuffers = [];
    const all: GPUTexture[] = [];
    const texture = (w: number, h: number, format: GPUTextureFormat, sampleCount: number, usage: number) => {
      const made = device.createTexture({ size: [w, h], format, sampleCount, usage });
      all.push(made);
      return made.createView();
    };
    const { RENDER_ATTACHMENT, TEXTURE_BINDING } = GPUTextureUsage;
    const colour = texture(width, height, HDR, SAMPLES, RENDER_ATTACHMENT);
    const depth = texture(width, height, DEPTH, SAMPLES, RENDER_ATTACHMENT);
    const resolved = texture(width, height, HDR, 1, RENDER_ATTACHMENT | TEXTURE_BINDING);
    const levels = Array.from({ length: BLOOM_LEVELS }, (_, i) => {
      const w = Math.max(1, width >> (i + 1));
      const h = Math.max(1, height >> (i + 1));
      return { w, h, view: texture(w, h, HDR, 1, RENDER_ATTACHMENT | TEXTURE_BINDING) };
    });
    /** Reads `source`, whose size is `w` by `h`. The last binding only matters to the final pass. */
    const group = (source: GPUTextureView, w: number, h: number, bloom = source) => {
      const buffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(buffer, 0, new Float32Array([1 / w, 1 / h, 0, 0]));
      this.#postBuffers.push(buffer);
      return device.createBindGroup({
        layout: this.#postLayout,
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: this.#sampler },
          { binding: 2, resource: source },
          { binding: 3, resource: bloom },
        ],
      });
    };
    const bright = group(resolved, width, height);
    const down = levels.slice(1).map((level, i) => ({ view: level.view, group: group(levels[i]!.view, levels[i]!.w, levels[i]!.h) }));
    const up = levels.slice(0, -1).map((level, i) => ({ view: level.view, group: group(levels[i + 1]!.view, levels[i + 1]!.w, levels[i + 1]!.h) })).reverse();
    // Made last: `render` writes the time into the newest buffer.
    const final = group(resolved, width, height, levels[0]!.view);
    this.#targets = { colour, depth, resolved, bright, down, up, first: levels[0]!.view, final, all };
  }
}

/** Two triangles for every square of a grid of points. */
function gridIndex(rings: number, sides: number): Uint32Array<ArrayBuffer> {
  const index = new Uint32Array((rings - 1) * (sides - 1) * 6);
  let at = 0;
  for (let r = 0; r < rings - 1; r++) {
    for (let s = 0; s < sides - 1; s++) {
      const a = r * sides + s;
      index.set([a, a + 1, a + sides, a + 1, a + sides + 1, a + sides], at);
      at += 6;
    }
  }
  return index;
}
