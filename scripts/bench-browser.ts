import { createRequire } from "node:module";
import { preview } from "vite";

// Plays the track through each engine in headless Chromium and reports what the audio thread saw.
// Run `npm run build` first. Needs Playwright. No picture is drawn, so this is about sound alone.
const SECONDS = Number(process.argv[2] ?? 60);
const { chromium } = createRequire(import.meta.url)("playwright") as { chromium: any };
const server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4197 }, logLevel: "error" });
const browser = await chromium.launch({ args: ["--disable-gpu"] });
console.log(`Chromium ${browser.version()}, ${SECONDS} s of playback per engine`);
const live: Record<string, object> = {};
try {
  await Promise.all(["blood", "js"].map(async (name) => {
    const page = await (await browser.newContext()).newPage();
    await page.goto("http://localhost:4197/");
    await page.click("#play");
    await page.waitForFunction("window.bench", undefined, { timeout: 30000 });
    if (name === "blood") {
      const { result } = (await page.evaluate("({ result: bench.result })")) as { result: any };
      console.log(`Off the audio thread, ${result.blocks} blocks, microseconds:`);
      console.table({ blood: result.blood, js: result.js });
      console.log("The same track through both engines:", JSON.stringify(result.match));
    }
    await page.waitForTimeout(3000);
    await page.click(`#${name}`);
    const underruns = "(({ playbackStats: s }) => s ? { events: s.underrunEvents ?? s.fallbackFramesEvents, seconds: s.underrunDuration ?? s.fallbackFramesDuration } : null)(bench.engine.context)";
    const before = (await page.evaluate(underruns)) as any;
    await page.waitForTimeout(SECONDS * 1000);
    const { blocks, late, missed, busyMs } = (await page.evaluate("bench.engine.stats")) as any;
    const after = (await page.evaluate(underruns)) as any;
    live[name] = { blocks, late, missed, "µs per block (mean)": Number(((busyMs * 1000) / blocks).toFixed(2)), "browser's underruns": after ? after.events - before.events : "not reported" };
  }));
  console.log("On the audio thread while playing:");
  console.table(live);
} finally {
  await browser.close();
  await server.close();
}
