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
