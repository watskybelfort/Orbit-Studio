/**
 * La curva de Orbit Clip (`dsp/clip.ts`), en dB: recta, codo y techo.
 * «Igualar volumen» va después, sigue a lo que suena y no cambia la forma: no se dibuja.
 */

type Params = Readonly<Record<string, number>>;

/** Con cuánto a la entrada se toca el techo de lleno. */
export const clipPoint = (p: Params): number => (p['ceiling'] ?? -0.3) - (p['push'] ?? 0);

/** Con `level` a la entrada, lo que sale. */
export function clipOut(p: Params, level: number): number {
  const bend = 1 - Math.min(1, Math.max(0, p['knee'] ?? 0.25));
  // 1 es el techo, como en el motor.
  const x = 10 ** ((level - clipPoint(p)) / 20);
  const y = x <= bend ? x : x >= 2 - bend ? 1 : x - (x - bend) ** 2 / (4 * (1 - bend));
  return 20 * Math.log10(y) + (p['ceiling'] ?? -0.3) + (p['output'] ?? 0);
}
