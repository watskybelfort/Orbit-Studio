/** Las cuentas de la dinámica, las mismas del motor (`dsp/effects.ts`), para dibujarlas. En dB. */

/** Lo que devuelve la compensación automática de lo que baja a 0 dB. */
const AUTO_GAIN = 0.7;

type Params = Readonly<Record<string, number>>;

/** Lo que el compresor baja a ese nivel; 0 o menos. */
export function compReduction(p: Params, level: number): number {
  const over = level - (p['threshold'] ?? -18);
  const knee = p['knee'] ?? 6;
  const slope = 1 / Math.max(1, p['ratio'] ?? 4) - 1;
  if (over > knee / 2) return slope * over;
  if (over > -knee / 2) return (slope * (over + knee / 2) ** 2) / (2 * knee);
  return 0;
}

/** Lo que sube después: la perilla y, puesta, la compensación automática. */
export function compMakeup(p: Params): number {
  const auto = (p['autoGain'] ?? 0) >= 0.5 ? -AUTO_GAIN * (p['threshold'] ?? -18) * (1 - 1 / Math.max(1, p['ratio'] ?? 4)) : 0;
  return (p['makeup'] ?? 0) + auto;
}

/** Con `level` a la entrada, lo que sale. */
export const compOut = (p: Params, level: number): number => level + compReduction(p, level) + compMakeup(p);

/**
 * El ratio con el que lo que entra a 0 dB sale a `out`, con el codo ya pasado. Con el
 * umbral en 0 no hay ninguno: se queda el que estaba.
 */
export function ratioFor(p: Params, out: number): number {
  const threshold = p['threshold'] ?? -18;
  if (threshold > -1) return p['ratio'] ?? 4;
  const auto = (p['autoGain'] ?? 0) >= 0.5 ? AUTO_GAIN : 0;
  const slope = (out - (p['makeup'] ?? 0)) / (threshold * (1 - auto));
  return slope >= 1 ? Infinity : 1 / (1 - slope);
}
