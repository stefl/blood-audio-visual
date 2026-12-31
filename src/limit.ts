import type { EngineName } from "./protocol.ts";

/** How one engine coped with a number of voices. */
export interface Strain {
  /** Time spent processing, as a share of the time the sound lasts. */
  load: number;
  /** The sound broke up. */
  broke: boolean;
}

export interface Limit {
  /** The most voices that played without a break. */
  voices: number;
  /** Even the largest number played cleanly. */
  capped: boolean;
}

/** The search ends when the answer is known this closely. */
const CLOSE = 1.05;

/**
 * Climbs until the sound breaks up, then closes in from both sides. It takes big steps while the load is
 * low and small ones near the end, because the last few steps are what people hear.
 */
export async function findLimit(strain: (voices: number) => Promise<Strain>, most: number): Promise<Limit> {
  let clean = 0, broken = Infinity, voices = 1024, forgiven = 0;
  while (broken / Math.max(clean, 16) > CLOSE) {
    const { load, broke } = await strain(voices);
    if (broke) {
      // Something else on the machine can cause a break well below the limit, so try that number again.
      if (load < 0.85 && forgiven !== voices) {
        forgiven = voices;
        continue;
      }
      broken = voices;
    } else {
      clean = voices;
      if (voices === most) return { voices, capped: true };
    }
    const next = broken < Infinity ? Math.sqrt(Math.max(clean, 16) * broken) : voices * (load < 0.1 ? 4 : load < 0.35 ? 2 : load < 0.75 ? 0.8 / load : CLOSE);
    voices = Math.min(most, Math.round(next / 16) * 16);
    if (voices <= clean || voices >= broken) break;
  }
  return { voices: clean, capped: false };
}

/** What the result means, in words. */
export function compare({ blood, js }: Record<EngineName, Limit>): string {
  // Any device this page runs on can play far more than this, unless it is busy with something else.
  if (Math.min(blood.voices, js.voices) < 256) return "No clean reading: this device is too busy right now. Try again in a minute.";
  if (blood.capped && js.capped) return "Neither broke up. This device is too fast for the test.";
  const ratio = blood.voices / js.voices;
  const least = blood.capped || js.capped ? "at least " : "";
  // One step of the search is about 5%, so anything closer than twice that is a draw.
  if (ratio < 1.1 && ratio > 1 / 1.1) return "A draw: both managed about the same.";
  return ratio > 1 ? `Blood managed ${least}${ratio.toFixed(1)} times as many.` : `JS managed ${least}${(1 / ratio).toFixed(1)} times as many.`;
}
