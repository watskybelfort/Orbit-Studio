/**
 * De qué parte de un cuadro del motor lee cada medidor. Puro: se prueba en Node.
 */

/** «3» es la pista 3 del Mixer; «L» y «R», los lados del Master; «M», el Master junto. */
export type MeterSource = 'L' | 'R' | 'M' | `${number}`;

/** Lo que se lee de un cuadro de medidores (`MeterFrame`). */
export interface MeterLevels {
  peaks: ArrayLike<number>;
  rms: ArrayLike<number>;
  /** Falta en un motor de antes: los dos lados enseñan entonces el pico junto. */
  masterPeaks?: ArrayLike<number>;
  masterRms: ArrayLike<number>;
}

export function sourcePeak(frame: MeterLevels, source: MeterSource): number {
  if (source === 'M') return frame.peaks[0] ?? 0;
  if (source !== 'L' && source !== 'R') return frame.peaks[Number(source)] ?? 0;
  const sides = frame.masterPeaks;
  if (!sides || sides.length < 2) return frame.peaks[0] ?? 0;
  return sides[source === 'L' ? 0 : 1]!;
}

export function sourceRms(frame: MeterLevels, source: MeterSource): number {
  if (source === 'M') return ((frame.masterRms[0] ?? 0) + (frame.masterRms[1] ?? 0)) / 2;
  if (source === 'L' || source === 'R') return frame.masterRms[source === 'L' ? 0 : 1] ?? 0;
  return frame.rms[Number(source)] ?? 0;
}
