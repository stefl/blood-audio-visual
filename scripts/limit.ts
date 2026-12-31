import { createRequire } from "node:module";
import { preview } from "vite";

// Presses "Find the limit" in headless Chromium, three times unless told otherwise.
// Run `npm run build` first. Needs Playwright. No picture is drawn, so all of the machine goes to the sound.
const RUNS = Number(process.argv[2] ?? 3);
const { chromium } = createRequire(import.meta.url)("playwright") as { chromium: any };
const server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4197 }, logLevel: "error" });
const browser = await chromium.launch({ args: ["--disable-gpu"] });
try {
  const page = await browser.newPage();
  await page.goto("http://localhost:4197/");
  await page.click("#play");
  const found: object[] = [];
  for (let run = 0; run < RUNS; run++) {
    await page.click("#find");
    const { blood, js } = await (await page.waitForFunction("window.stress", undefined, { timeout: 120000 })).jsonValue();
    await page.evaluate("delete window.stress");
    found.push({ Blood: blood.voices, JS: js.voices, ratio: Number((blood.voices / js.voices).toFixed(1)) });
  }
  console.log(`Chromium ${browser.version()}. Voices before the sound breaks up:`);
  console.table(found);
} finally {
  await browser.close();
  await server.close();
}
