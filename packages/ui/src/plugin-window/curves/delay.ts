/** Las repeticiones de Orbit Delay, como las hace el motor (`dsp/effects.ts`). */

/** Cuántos pulsos dura cada opción de «Tiempo». */
export const DELAY_BEATS = [0.125, 0.25, 0.375, 0.5, 0.75, 1, 1.5, 2] as const;

/** Lo que tarda en repetir, en pulsos: con milisegundos depende del tempo. */
export function delayStep(p: Readonly<Record<string, number>>, bpm: number): number {
  if ((p['unit'] ?? 0) >= 0.5) return ((p['ms'] ?? 250) / 60000) * bpm;
  return (DELAY_BEATS[Math.round(p['time'] ?? 4)] ?? 0.75) * ((p['triplet'] ?? 0) >= 0.5 ? 2 / 3 : 1);
}

export interface Repeat {
  /** En pulsos desde el golpe. */
  beat: number;
  left: number;
  right: number;
}

/** Por debajo de esto ya no se oye: −40 dB. */
const QUIET = 0.01;

/** Las de un golpe igual por los dos lados, hasta `beats` pulsos después. */
export function delayRepeats(p: Readonly<Record<string, number>>, beats: number, bpm = 120): Repeat[] {
  const step = delayStep(p, bpm);
  const feedback = p['feedback'] ?? 0.4;
  const bounce = (p['pingpong'] ?? 1) >= 0.5;
  const out: Repeat[] = [];
  for (let n = 1, level = 1; n * step <= beats + 1e-6 && level > QUIET; n++, level *= feedback) {
    // De lado a lado, empezando por la izquierda.
    out.push({ beat: n * step, left: bounce && n % 2 === 0 ? 0 : level, right: bounce && n % 2 === 1 ? 0 : level });
  }
  return out;
}

/** La división más cercana a esos pulsos. */
export function nearestDivision(beats: number): number {
  let best = 0;
  DELAY_BEATS.forEach((b, i) => {
    if (Math.abs(b - beats) < Math.abs(DELAY_BEATS[best]! - beats)) best = i;
  });
  return best;
}
