import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Builds the other versions of the stress test into `compare/`. Needs Blood 0.0.28, and Rust with the
// target wasm32-unknown-unknown.
const root = new URL("..", import.meta.url).pathname;
const work = mkdtempSync(join(tmpdir(), "compare-"));
try {
  // Blood adds SIMD of its own accord to plain code, so it has to be switched off in the compiler as well.
  cpSync(`${root}dsp`, `${work}/blood`, { recursive: true });
  cpSync(`${root}compare/blood-scalar/choir.blood`, `${work}/blood/choir.blood`);
  const blood = ["build", "analyser.root", "--target", "wasm32-unknown-unknown", "--emit", "cdylib", "--lto", "full", "-o"];
  execFileSync(process.env.BLOOD ?? "blood", [...blood, `${root}compare/blood-no-simd.wasm`], { cwd: `${work}/blood`, stdio: "inherit", env: { ...process.env, BLOOD_CPU: "no-simd128" } });
  for (const [name, feature] of [["rust", "+simd128"], ["rust-no-simd", "-simd128"]] as const) {
    execFileSync("cargo", ["build", "--release", "--quiet", "--target", "wasm32-unknown-unknown", "--target-dir", `${work}/${name}`], { cwd: `${root}compare/rust`, stdio: "inherit", env: { ...process.env, RUSTFLAGS: `-C target-feature=${feature}` } });
    cpSync(`${work}/${name}/wasm32-unknown-unknown/release/choir.wasm`, `${root}compare/${name}.wasm`);
  }
} finally {
  rmSync(work, { recursive: true });
}
for (const name of ["blood-no-simd", "rust", "rust-no-simd"]) console.log(`${name}.wasm: ${readFileSync(`${root}compare/${name}.wasm`).length} bytes`);
