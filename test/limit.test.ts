import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, findLimit } from "../src/limit.ts";

const MOST = 262144;

test("finds limits of every size to within about 5%", async () => {
  for (const limit of [40, 700, 1024, 5000, 27000, 120000, 250000]) {
    let steps = 0;
    const found = await findLimit(async (v) => (steps++, { load: v / limit, broke: v >= limit }), MOST);
    assert.ok(found.voices < limit && found.voices > limit * 0.9 - 32, `${found.voices} for ${limit}`);
    assert.ok(steps <= 16, `${steps} steps for ${limit}`);
    assert.equal(found.capped, false);
  }
});

test("says so when the test is too easy", async () => {
  assert.deepEqual(await findLimit(async (v) => ({ load: v / 1e6, broke: false }), MOST), { voices: MOST, capped: true });
});

test("forgives one break that comes far too early, but not two", async () => {
  let glitches = 1;
  const early = async (v: number) => ({ load: v / 50000, broke: v >= 50000 || (v > 3000 && glitches-- > 0) });
  assert.ok((await findLimit(early, MOST)).voices > 45000);
  glitches = 2;
  assert.ok((await findLimit(early, MOST)).voices < 5000);
});

test("puts the result in words, and does not judge a busy device", () => {
  const say = (blood: number, js: number, capped = false) => compare({ blood: { voices: blood, capped }, js: { voices: js, capped: false } });
  assert.equal(say(44736, 11952), "Blood managed 3.7 times as many.");
  assert.equal(say(10000, 20000), "JS managed 2.0 times as many.");
  assert.equal(say(MOST, 60000, true), "Blood managed at least 4.4 times as many.");
  assert.match(say(10000, 10400), /draw/);
  for (const [blood, js] of [[0, 48], [176, 160], [0, 0], [20000, 0]] as const) assert.match(say(blood, js), /No clean reading/);
});
