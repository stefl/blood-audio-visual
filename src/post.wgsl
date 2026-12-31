struct Post {
  texel: vec2f, // of the texture being read
  time: f32,
  punch: f32,
}
@group(0) @binding(0) var<uniform> post: Post;
@group(0) @binding(1) var smooth_: sampler;
@group(0) @binding(2) var source: texture_2d<f32>;
@group(0) @binding(3) var bloom: texture_2d<f32>;

struct Out {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}
@vertex fn full_vs(@builtin(vertex_index) i: u32) -> Out {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Out(vec4f(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0), p);
}

fn tap(uv: vec2f, x: f32, y: f32) -> vec3f { return textureSampleLevel(source, smooth_, uv + vec2f(x, y) * post.texel, 0.0).rgb; }

@fragment fn bright_fs(in: Out) -> @location(0) vec4f {
  let c = (tap(in.uv, -1.0, -1.0) + tap(in.uv, 1.0, -1.0) + tap(in.uv, -1.0, 1.0) + tap(in.uv, 1.0, 1.0)) * 0.25;
  let l = max(c.r, max(c.g, c.b));
  return vec4f(min(c * smoothstep(0.7, 1.8, l), vec3f(6.0)), 1.0);
}
@fragment fn down_fs(in: Out) -> @location(0) vec4f {
  let c = tap(in.uv, 0.0, 0.0) * 4.0 + tap(in.uv, -1.0, -1.0) + tap(in.uv, 1.0, -1.0) + tap(in.uv, -1.0, 1.0) + tap(in.uv, 1.0, 1.0);
  return vec4f(c / 8.0, 1.0);
}
@fragment fn up_fs(in: Out) -> @location(0) vec4f {
  let edge = tap(in.uv, -1.0, 0.0) + tap(in.uv, 1.0, 0.0) + tap(in.uv, 0.0, -1.0) + tap(in.uv, 0.0, 1.0);
  let corner = tap(in.uv, -0.5, -0.5) + tap(in.uv, 0.5, -0.5) + tap(in.uv, -0.5, 0.5) + tap(in.uv, 0.5, 0.5);
  return vec4f((edge + corner * 2.0) / 12.0, 1.0);
}

fn film(x: vec3f) -> vec3f { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0)); }

@fragment fn final_fs(in: Out) -> @location(0) vec4f {
  let out = in.uv - 0.5;
  let split = out * dot(out, out) * (0.006 + 0.02 * post.punch);
  var c = vec3f(
    textureSampleLevel(source, smooth_, in.uv - split, 0.0).r,
    textureSampleLevel(source, smooth_, in.uv, 0.0).g,
    textureSampleLevel(source, smooth_, in.uv + split, 0.0).b,
  );
  c += textureSampleLevel(bloom, smooth_, in.uv, 0.0).rgb * 0.32;
  c *= 1.0 - dot(out, out) * 1.05;
  c = film(c * 1.05);
  let grain = fract(sin(dot(in.position.xy + fract(post.time) * 61.0, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5;
  c = pow(c, vec3f(1.0 / 2.2)) + grain * 0.022;
  return vec4f(c, 1.0);
}
