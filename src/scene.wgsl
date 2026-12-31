// A blood vessel. Its folds are the spectrum: bass along the floor, treble along the roof, and what you
// just heard travels away from you down the tunnel. Onsets send a wave of light through the cells.

const PI = 3.14159265;
const ROWS = 128.0;
const LENGTH = 72.0;

struct Scene {
  view_proj: mat4x4f,
  eye: vec4f,      // xyz, time
  travel: vec4f,   // distance flown, cell flow, newest history row, metres of tunnel per row
  sound: vec4f,    // rms, bass, treble, onset glow
  waves: array<vec4f, 4>, // distance, strength
}
@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var<storage, read> history: array<f32>;

fn hash4(n: f32) -> vec4f {
  var p = fract(vec4f(n) * vec4f(0.1031, 0.1030, 0.0973, 0.1099));
  p += dot(p, p.wzxy + 33.33);
  return fract((p.xxyz + p.yzzw) * p.zywx);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash4(i.x + i.y * 57.0).x;
  let b = hash4(i.x + 1.0 + i.y * 57.0).x;
  let c = hash4(i.x + (i.y + 1.0) * 57.0).x;
  let d = hash4(i.x + 1.0 + (i.y + 1.0) * 57.0).x;
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

/// Where the middle of the vessel is, `d` ahead of the camera. `camera.ts` has the same curve.
fn centre(d: f32) -> vec2f {
  let s = scene.travel.x + d;
  return vec2f(sin(s * 0.043) * 3.2 + sin(s * 0.019) * 4.0, cos(s * 0.037) * 2.4);
}

fn row_band(row: f32, band: f32) -> f32 {
  let r = (u32(row) % 128u) * 32u;
  let b = clamp(band, 0.0, 31.0);
  let i = u32(b);
  let f = fract(b);
  return mix(history[r + i], history[r + min(i + 1u, 31u)], f * f * (3.0 - 2.0 * f));
}
/// Level of the spectrum at angle `a` (0 is the floor), `d` ahead.
fn level(a: f32, d: f32) -> f32 {
  let band = abs(atan2(sin(a), cos(a))) / PI * 31.0;
  let age = clamp(d / scene.travel.w, 0.0, ROWS - 3.0);
  let row = scene.travel.z + ROWS * 2.0 - age;
  let h = mix(row_band(floor(row), band), row_band(floor(row) + 1.0, band), fract(row));
  return smoothstep(0.30, 1.05, h);
}

fn wave_at(d: f32, width: f32) -> f32 {
  var sum = 0.0;
  for (var i = 0; i < 4; i++) {
    let x = (d - scene.waves[i].x) / width;
    sum += exp(-x * x) * scene.waves[i].y;
  }
  return sum;
}

fn haze() -> vec3f {
  return mix(vec3f(0.028, 0.002, 0.006), vec3f(0.30, 0.020, 0.014), pow(scene.sound.y, 3.0));
}
fn fog(colour: vec3f, d: f32) -> vec3f {
  let t = exp(-pow(max(d, 0.0) * 0.027, 1.6));
  return mix(haze(), colour, t);
}

// ── The vessel wall ─────────────────────────────────────────────────────────────────────────────

struct WallOut {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) level: f32,
  @location(3) uv: vec2f,
}
const RINGS = 200.0;
const SIDES = 256.0;

fn wall_point(a: f32, d: f32) -> vec3f {
  let s = scene.travel.x + d;
  let soft = noise(vec2f(cos(a) * 1.5 + 7.0, s * 0.35)) + noise(vec2f(sin(a) * 1.5 + 19.0, s * 0.22));
  let fold = 0.5 + 0.5 * cos(a * 32.0);
  let r = 3.75 - soft * 0.35 - level(a, d) * (0.75 + 0.75 * fold) - wave_at(d, 2.2) * 0.35 - scene.sound.y * 0.18;
  return vec3f(centre(d) + vec2f(sin(a), -cos(a)) * r, d);
}

@vertex fn wall_vs(@builtin(vertex_index) i: u32) -> WallOut {
  let ring = f32(i / 257u) / (RINGS - 1.0);
  let a = f32(i % 257u) / SIDES * 2.0 * PI - PI;
  let d = -1.0 + LENGTH * ring * (0.35 + 0.65 * ring);
  let p = wall_point(a, d);
  let da = wall_point(a + 0.02, d) - p;
  let dd = wall_point(a, d + 0.12) - p;
  var out: WallOut;
  out.position = scene.view_proj * vec4f(p, 1.0);
  out.world = p;
  out.normal = normalize(cross(da, dd));
  out.level = level(a, d);
  out.uv = vec2f(a, scene.travel.x + d);
  return out;
}

@fragment fn wall_fs(in: WallOut) -> @location(0) vec4f {
  let v = normalize(scene.eye.xyz - in.world);
  var n = normalize(in.normal);
  if (dot(n, v) < 0.0) { n = -n; }
  // Fine wet texture.
  let q = vec2f(in.uv.x * 9.0, in.uv.y * 1.7);
  let grain = noise(q) * 0.6 + noise(q * 2.7) * 0.4;
  n = normalize(n + (grain - 0.5) * 0.35 * v.yzx);

  let h = in.level;
  let deep = vec3f(0.060, 0.002, 0.007);
  let flesh = vec3f(0.50, 0.018, 0.022);
  let hot = vec3f(1.0, 0.24, 0.07);
  var base = mix(deep, flesh, smoothstep(0.05, 0.55, h) * 0.85 + grain * 0.15);
  // Only the crest of a loud fold runs hot, so the wall stays dark enough for the cells to read.
  let crest = pow(0.5 + 0.5 * cos(in.uv.x * 32.0), 3.0);
  base = mix(base, hot, smoothstep(0.45, 1.0, h) * crest);

  let ahead = normalize(vec3f(centre(in.world.z + 14.0), in.world.z + 14.0) - in.world);
  let back = max(dot(n, ahead) * 0.6 + 0.4, 0.0);
  let front = max(dot(n, v), 0.0);
  let rim = pow(1.0 - front, 3.0);
  let shine = pow(max(dot(n, normalize(v + ahead)), 0.0), 60.0);
  let wave = wave_at(in.world.z, 1.3);

  var c = base * (0.10 + front * 0.22 + back * (0.16 + scene.sound.y * 0.30));
  c += base * smoothstep(0.4, 1.0, h) * (0.12 + 0.95 * crest);
  c += vec3f(1.0, 0.28, 0.16) * rim * (0.03 + 0.10 * scene.sound.y);
  c += vec3f(1.0, 0.42, 0.32) * shine * (0.08 + 0.25 * h);
  c += vec3f(1.7, 0.42, 0.20) * wave * (0.10 + 0.50 * h + 0.35 * rim);
  return vec4f(fog(c, in.world.z), 1.0);
}

// ── Cells ───────────────────────────────────────────────────────────────────────────────────────

struct CellOut {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) @interpolate(flat) kind: vec4f, // white cell, tint, wave, treble shimmer
  @location(3) dent: f32,
}

/// Half the thickness of a red cell at `p` of its radius: the profile Evans and Fung measured in 1972.
fn cell_profile(phi: f32) -> vec2f {
  let p = sin(phi);
  let q = p * p;
  return vec2f(p, cos(phi) * (0.1035 + 1.0013 * q - 0.5614 * q * q));
}
fn spin(p: vec3f, axis: vec3f, angle: f32) -> vec3f {
  return p * cos(angle) + cross(axis, p) * sin(angle) + axis * dot(axis, p) * (1.0 - cos(angle));
}

@vertex fn cell_vs(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> CellOut {
  let h = hash4(f32(n) + 1.0);
  let g = hash4(f32(n) * 1.37 + 91.0);
  let white = step(0.965, g.x);

  let phi = f32(i / 25u) / 14.0 * PI;
  let theta = f32(i % 25u) / 24.0 * 2.0 * PI;
  let red = cell_profile(phi);
  let step_ = cell_profile(phi + 0.01) - red;
  var p2 = red;
  var n2 = normalize(vec2f(-step_.y, step_.x));
  if (white > 0.5) {
    // Lumpy ball.
    let bump = 1.0 + 0.035 * sin(phi * 5.0 + 1.0) * sin(theta * 4.0);
    p2 = vec2f(sin(phi), cos(phi)) * bump;
    n2 = vec2f(sin(phi), cos(phi));
  }
  let local = vec3f(p2.x * cos(theta), p2.y, p2.x * sin(theta));
  let local_n = vec3f(n2.x * cos(theta), n2.y, n2.x * sin(theta));

  let d = LENGTH * 0.86 * (1.0 - fract(h.x + scene.travel.y * (0.75 + 0.5 * h.y) / LENGTH));
  let wave = wave_at(d, 1.8);
  let a = h.z * 2.0 * PI + scene.eye.w * 0.10 * (h.y - 0.5) + d * 0.02;
  // Leave a clear line of sight down the middle, and push cells outward as a wave goes by.
  let r = 0.55 + sqrt(h.w) * 1.75 + wave * 0.45 + smoothstep(9.0, 2.0, d) * 0.75;
  let axis = normalize(g.yzw - 0.5 + vec3f(0.001));
  let angle = h.y * 40.0 + scene.travel.y * (0.12 + 0.3 * g.y) + scene.eye.w * (0.3 + g.z * 0.6);
  let size = mix(0.20 + 0.10 * g.w, 0.29, white) * (1.0 + 0.35 * wave) * smoothstep(0.6, 3.0, d) * smoothstep(LENGTH * 0.86, LENGTH * 0.7, d);
  let world = vec3f(centre(d) + vec2f(sin(a), -cos(a)) * r, d) + spin(local, axis, angle) * size;

  var out: CellOut;
  out.position = scene.view_proj * vec4f(world, 1.0);
  out.world = world;
  out.normal = spin(local_n, axis, angle);
  out.kind = vec4f(white, g.y, wave, pow(scene.sound.z, 2.0) * step(0.5, fract(g.z * 7.0 + scene.eye.w * 3.0)));
  out.dent = p2.x;
  return out;
}

@fragment fn cell_fs(in: CellOut) -> @location(0) vec4f {
  let v = normalize(scene.eye.xyz - in.world);
  var n = normalize(in.normal);
  if (dot(n, v) < 0.0) { n = -n; }
  if (in.kind.x > 0.5) {
    // White cells are ruffled all over.
    let q = in.normal * 7.0;
    let e = vec3f(noise(q.xy + q.z), noise(q.yz + q.x + 31.0), noise(q.zx + q.y + 67.0)) - 0.5;
    n = normalize(n + e * 1.3);
  }
  let key = normalize(vec3f(0.35, 0.75, -0.55));
  let ahead = normalize(vec3f(centre(in.world.z + 16.0), in.world.z + 16.0) - in.world);
  let lit = max(dot(n, key) * 0.65 + 0.35, 0.0);
  let through = pow(max(dot(-v, ahead), 0.0), 3.0) * (1.0 - max(dot(n, v), 0.0) * 0.6);
  let rim = pow(1.0 - max(dot(n, v), 0.0), 2.6);
  let shine = pow(max(dot(n, normalize(v + key)), 0.0), 48.0);

  let red = mix(vec3f(0.46, 0.012, 0.016), vec3f(0.80, 0.055, 0.030), in.kind.y) * mix(0.55, 1.0, smoothstep(0.15, 0.75, in.dent));
  let pale = vec3f(0.60, 0.36, 0.33);
  let base = mix(red, pale, in.kind.x);

  var c = base * (0.10 + lit * 0.85);
  c += base * through * (0.25 + 0.7 * scene.sound.y);
  c += mix(vec3f(1.0, 0.20, 0.10), vec3f(1.0, 0.8, 0.7), in.kind.x) * rim * (0.14 + 0.22 * scene.sound.y);
  c += vec3f(1.0, 0.85, 0.78) * shine * mix(0.45, 0.12, in.kind.x);
  c += (base * 2.2 + vec3f(1.1, 0.30, 0.12) * rim) * in.kind.z * 1.1;
  c += pale * in.kind.x * in.kind.w * 0.5;
  return vec4f(fog(c, in.world.z), 1.0);
}
