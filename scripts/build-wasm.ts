import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

/** The page is only tested with this compiler. Blood breaks compatibility between releases. */
export const BLOOD_VERSION = "0.0.28";

const blood = process.env.BLOOD ?? "blood";
const root = new URL("..", import.meta.url).pathname;
const version = spawnSync(blood, ["--version"], { encoding: "utf8" }).stdout?.trim() ?? "";
if (!version.startsWith(`blood ${BLOOD_VERSION} `)) {
  console.error(`Need Blood ${BLOOD_VERSION}, found "${version || "none"}". Set BLOOD to its path.`);
  process.exit(1);
}
const out = `${root}src/analyser.wasm`;
const built = spawnSync(blood, ["build", "analyser.root", "--target", "wasm32-unknown-unknown", "--emit", "cdylib", "--lto", "full", "-o", out], { cwd: `${root}dsp`, stdio: "inherit" });
if (built.status !== 0) process.exit(built.status ?? 1);
const bytes = readFileSync(out);
console.log(`${version}\nanalyser.wasm: ${bytes.length} bytes, ${gzipSync(bytes, { level: 9 }).length} gzipped`);
