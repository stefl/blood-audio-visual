import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "vite";

// node scripts/stills.ts <folder> <width> <height> <second>...
// Needs Playwright. Draws on the processor, so no graphics card is needed.
const { chromium } = createRequire(import.meta.url)("playwright") as { chromium: any };
const [folder = "stills", width = "960", height = "540", ...seconds] = process.argv.slice(2);
const server = await createServer({ root: new URL("..", import.meta.url).pathname, server: { port: 4198 }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ args: ["--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--use-angle=vulkan"] });
try {
  const page = await browser.newPage({ viewport: { width: Number(width), height: Number(height) } });
  page.on("console", (m: any) => m.type() === "debug" || console.log(m.text()));
  page.on("pageerror", (e: Error) => console.log(e.message));
  await page.goto("http://localhost:4198/test/still/");
  await page.waitForFunction("window.still");
  const at = seconds.length ? seconds.map(Number) : [9];
  const pictures = (await page.evaluate(`still(${JSON.stringify(at)})`)) as string[];
  mkdirSync(folder, { recursive: true });
  pictures.forEach((p, i) => writeFileSync(`${folder}/${at[i]}.png`, Buffer.from(p.split(",")[1]!, "base64")));
} finally {
  await browser.close();
  await server.close();
}
