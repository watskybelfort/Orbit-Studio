/** Dónde lee Orbit Tiempo (`dsp/time-fx.ts`): en cada momento, qué momento se oye. En pulsos, y sin sus fundidos. */

type Params = Readonly<Record<string, number>>;

const SPEED = [1 / 2, 2 / 3, 1 / 4] as const;
const REPEAT = 3;
const BRAKE = 4;
const START = 5;
const REVERSE = 6;
const GATE = 7;
const SLICE = [1 / 16, 1 / 12, 1 / 8, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 1] as const;
const ALWAYS = 0;
const BY_HAND = 6;

const pick = (p: Params, key: string, factory: number): number => Math.round(p[key] ?? factory);

export interface TimeView {
  /** Lo que se enseña, en pulsos desde que empieza su grupo de compases. */
  from: number;
  to: number;
  /** El tramo en el que actúa. */
  start: number;
  span: number;
  /** Lo más atrás que llega a leer. */
  low: number;
}

/** Con «Siempre», un compás; con un final, el tramo y otro tanto de antes. */
export function timeView(p: Params, bar: number): TimeView {
  const when = pick(p, 'when', ALWAYS);
  const wanted = [0.5, 1, 2, bar, 2 * bar, 4 * bar][pick(p, 'span', 3)] ?? bar;
  const group = when === ALWAYS || when === BY_HAND ? 0 : bar * 2 ** (when - 1);
  const span = group > 0 ? Math.min(wanted, group) : wanted;
  const start = group > 0 ? group - span : 0;
  const from = group > 0 ? Math.max(0, start - span) : 0;
  const to = when === ALWAYS ? Math.max(bar, span) : start + span;
  return { from, to, start, span, low: pick(p, 'mode', 0) === REVERSE ? Math.min(from, start - span) : from };
}

export interface Heard {
  /** El momento que se oye. */
  beat: number;
  /** Cuál de los trozos es: al cambiar, la lectura salta. */
  piece: number;
  silent: boolean;
}

export function timeHeard(p: Params, { start, span }: TimeView, beat: number): Heard {
  if (beat < start) return { beat, piece: -1, silent: false };
  const mode = pick(p, 'mode', 0);
  const slice = SLICE[pick(p, 'chunk', 4)] ?? 0.25;
  const turn = Math.floor((beat - start) / span + 1e-9);
  const zero = start + turn * span;
  const t = Math.max(0, beat - zero);
  const bend = (p['brake'] ?? 1) + 1;
  const left = Math.max(0, 1 - t / span);
  const cell = Math.floor(t / slice + 1e-9);
  const heard = {
    [REPEAT]: t - cell * slice,
    [BRAKE]: (span / bend) * (1 - left ** bend),
    [START]: (span / bend) * (t / span) ** bend + 0,
    [REVERSE]: -t,
    [GATE]: t,
  }[mode] ?? t * (SPEED[mode as 0 | 1 | 2] ?? 1);
  return {
    beat: zero + heard,
    piece: mode === REPEAT || mode === GATE ? turn * 1000 + cell : turn,
    silent: mode === GATE && t - cell * slice >= (p['open'] ?? 0.5) * slice,
  };
}
