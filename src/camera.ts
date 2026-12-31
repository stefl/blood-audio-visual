/** Where the middle of the vessel is after `s` metres. `scene.wgsl` has the same curve. */
export function centre(s: number): [number, number] {
  return [Math.sin(s * 0.043) * 3.2 + Math.sin(s * 0.019) * 4, Math.cos(s * 0.037) * 2.4];
}

/** View and projection for a camera at the middle of the vessel, looking along it. Column by column. */
export function cameraMatrix(travel: number, aspect: number, sway: number): Float32Array {
  const [x, y] = centre(travel);
  const [tx, ty] = centre(travel + 11);
  const forward = unit([tx - x, ty - y, 11]);
  const roll = Math.sin(travel * 0.021) * 0.35 * sway;
  const right = unit(cross([Math.sin(roll), Math.cos(roll), 0], forward));
  const up = cross(forward, right);
  // Wide enough on a phone held upright, without a fisheye on a wide screen.
  const f = 1 / Math.tan((aspect > 1 ? 1.15 : 1.45) / 2);
  const near = 0.1;
  const far = 90;
  const depth = far / (far - near);
  const e = [x, y, 0];
  const at = (axis: number[]) => -(axis[0]! * e[0]! + axis[1]! * e[1]! + axis[2]! * e[2]!);
  const m = new Float32Array(16);
  for (let c = 0; c < 3; c++) {
    m[c * 4] = (right[c]! * f) / aspect;
    m[c * 4 + 1] = up[c]! * f;
    m[c * 4 + 2] = forward[c]! * depth;
    m[c * 4 + 3] = forward[c]!;
  }
  m[12] = (at(right) * f) / aspect;
  m[13] = at(up) * f;
  m[14] = at(forward) * depth - near * depth;
  m[15] = at(forward);
  return m;
}

function cross(a: number[], b: number[]): number[] {
  return [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
}
function unit(v: number[]): number[] {
  const l = Math.hypot(v[0]!, v[1]!, v[2]!);
  return [v[0]! / l, v[1]! / l, v[2]! / l];
}
