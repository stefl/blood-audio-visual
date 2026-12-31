/** A repeatable test signal: a beat, a moving chord, hats and a little noise. */
export function testSignal(rate: number, seconds: number): Float32Array {
  const out = new Float32Array(rate * seconds);
  let seed = 1;
  const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x3fffffff) - 1;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const beat = t % 0.5;
    const hat = (t + 0.25) % 0.5;
    const root = 110 * 2 ** ([0, 3, 7, 5][Math.floor(t / 2) % 4]! / 12);
    out[i] =
      0.5 * Math.exp(-beat * 18) * Math.sin(2 * Math.PI * (50 * beat + 4 * (1 - Math.exp(-beat * 40)))) +
      0.15 * Math.exp(-hat * 60) * noise() +
      0.06 * (Math.sin(2 * Math.PI * root * t) + Math.sin(2 * Math.PI * root * 1.5 * t) + Math.sin(2 * Math.PI * root * 2.52 * t)) +
      0.003 * noise();
  }
  return out;
}
