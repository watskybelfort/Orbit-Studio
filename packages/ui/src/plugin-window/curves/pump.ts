/**
 * La curva de Orbit Bombeo (`dsp/pump.ts`): abajo en el golpe y de vuelta. Sin su suavidad ni su
 * adelanto, que son milisegundos.
 */

type Params = Readonly<Record<string, number>>;

/** Lo que dura en pulsos cada opción de «Duración»; la última es un compás. */
export const pumpBeats = (p: Params, bar: number): number => [0.25, 0.5, 0.75, 1, 2, bar][Math.round(p['length'] ?? 3)] ?? 1;

/** Cuánto ha vuelto, 0..1, con esa curva y a esa parte de la vuelta. */
const back = (curve: number, t: number): number => Math.min(1, Math.max(0, t)) ** (4 ** curve);

/** El volumen que deja, lineal, a esa parte de su duración: 0 en el golpe, 1 de vuelta. */
export function pumpGain(p: Params, phase: number): number {
  const hold = p['hold'] ?? 0.05;
  return 1 - (p['amount'] ?? 0.6) * (1 - (phase <= hold ? 0 : back(p['curve'] ?? 0, (phase - hold) / (1 - hold))));
}

/** El de los agudos, si bajan menos. */
export const pumpHighs = (p: Params, gain: number): number => 1 - (p['highs'] ?? 1) * (1 - gain);

/** La «Curva» que a media vuelta deja ese volumen. */
export function curveAt(p: Params, gain: number): number {
  const amount = p['amount'] ?? 0.6;
  const up = Math.min(back(-1, 0.5), Math.max(back(1, 0.5), 1 - (1 - gain) / Math.max(amount, 1e-6)));
  return Math.log(Math.log(up) / Math.log(0.5)) / Math.log(4);
}
