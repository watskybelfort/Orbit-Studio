/**
 * Leer un valor escrito a mano: «2k», «-18», «35 %», «40L», «1/8», «Mono».
 *
 * No hay una tabla de unidades por control: el inverso sale del propio `format`.
 * Se mira qué enseña el control a lo largo de su recorrido y se busca el punto
 * donde enseña lo escrito. Así vale para cualquier perilla o fader, también para
 * los que escriba otro, y lo que se teclea es siempre lo que luego se lee.
 */

/** El control en el que se escribe. */
export interface ValueScale {
  min: number;
  max: number;
  /** Lo que hay ahora: si no se escribe la unidad, vale la que se está viendo. */
  value: number;
  /** De cuánto en cuánto va, si no es continuo. */
  step?: number;
  format(value: number): string;
  toPosition(value: number): number;
  fromPosition(position: number): number;
}

interface Reading {
  n: number;
  /** Qué mide («s», «hz», «db»…): entre familias distintas no se convierte. */
  family: string;
  /** Cuánto vale esta unidad en la base de su familia: 0,001 en «ms». */
  scale: number;
}

const FAMILIES: Readonly<Record<string, readonly [family: string, scale: number]>> = {
  ms: ['s', 0.001],
  s: ['s', 1],
  seg: ['s', 1],
  sec: ['s', 1],
  hz: ['hz', 1],
  k: ['hz', 1000],
  khz: ['hz', 1000],
  db: ['db', 1],
  dbfs: ['db', 1],
  '%': ['%', 1],
  st: ['st', 1],
  semi: ['st', 1],
  ct: ['ct', 1],
  cents: ['ct', 1],
  '¢': ['ct', 1],
  '°': ['deg', 1],
  'º': ['deg', 1],
  ':1': ['ratio', 1],
  x: ['times', 1],
  // Los lados del paneo van en `side`: aquí solo dicen que es un paneo.
  l: ['pan', 1],
  i: ['pan', 1],
  r: ['pan', 1],
  d: ['pan', 1],
};

const KNOWN = new Set(Object.values(FAMILIES).map(([family]) => family));

const LEFT = /^[li]$/;
const CENTER = /^(c|centro|center|centre)$/;
const SILENCE = /^(—|-?(inf|infinito|infinity|∞|oo)|silencio|silence)$/;

/** Minúsculas, sin acentos, con un solo menos, espacios normales y el «×» como «x». */
function fold(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2212\u2010-\u2013]/g, '-')
    .replace(/×/g, 'x')
    .replace(/[\s\u00a0]+/g, ' ');
}

/** «1.200,5» y «1,200.5»: el último separador es el decimal; con uno solo, también. */
function toNumber(digits: string): number {
  const at = Math.max(digits.lastIndexOf('.'), digits.lastIndexOf(','));
  return Number(at < 0 ? digits : `${digits.slice(0, at).replace(/[.,]/g, '')}.${digits.slice(at + 1)}`);
}

/** Un número con su unidad, o `null` si es una palabra o una fracción. */
function read(folded: string): Reading | null {
  if (CENTER.test(folded)) return { n: 0, family: 'pan', scale: 1 };
  const m = /^(?:(x)|([lird])) ?(\d*[.,]?\d+)$|^([+-]?)(\d[\d.,]*|[.,]\d+) ?(.*)$/.exec(folded);
  if (!m) return null;
  if (m[3] !== undefined) {
    // El signo delante: «×1,20», «L40».
    const n = toNumber(m[3]);
    return m[1] ? { n, family: 'times', scale: 1 } : { n: LEFT.test(m[2]!) ? -n : n, family: 'pan', scale: 1 };
  }
  const unit = m[6]!;
  if (unit.startsWith('/')) return null;
  const [family, scale] = FAMILIES[unit] ?? [unit, 1];
  const n = toNumber(m[5]!) * (m[4] === '-' ? -1 : 1);
  if (!Number.isFinite(n)) return null;
  return { n: family === 'pan' && LEFT.test(unit) ? -Math.abs(n) : n, family, scale };
}

function readFraction(folded: string): number | null {
  const m = /^([+-]?\d+) ?\/ ?(\d+)$/.exec(folded);
  return m && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : null;
}

/** El número de un texto, sin mirar la unidad: para los campos que no la cambian. */
export function readNumber(text: string): number | null {
  const folded = fold(text);
  return readFraction(folded) ?? read(folded)?.n ?? null;
}

const SAMPLES = 64;
/** Uno que va de paso en paso se mira entero hasta aquí: cada nota de un teclado se lee distinta. */
const MAX_STEPS = 256;
const HALVINGS = 40;

/** Primer punto donde `test` se cumple, sabiendo que en `from` no y en `to` sí. */
function crossing(from: number, to: number, test: (position: number) => boolean): number {
  let no = from;
  let yes = to;
  for (let i = 0; i < HALVINGS; i++) {
    const mid = (no + yes) / 2;
    if (test(mid)) yes = mid;
    else no = mid;
  }
  return yes;
}

/** Lo escrito, en el valor del control; `null` si no se entiende o no es de aquí. */
export function parseValue(text: string, scale: ValueScale): number | null {
  const typed = fold(text);
  if (typed === '') return null;
  const shownAt = (t: number) => fold(scale.format(scale.fromPosition(t)));
  const steps = scale.step ? Math.round((scale.max - scale.min) / scale.step) : 0;
  const count = steps > SAMPLES && steps <= MAX_STEPS ? steps : SAMPLES;
  const samples = Array.from({ length: count + 1 }, (_, i) => ({ t: i / count, text: shownAt(i / count) }));

  const finish = (value: number): number => {
    const v = scale.step ? Math.round(value / scale.step) * scale.step : value;
    return Math.min(scale.max, Math.max(scale.min, v));
  };

  // Una palabra que el control enseña tal cual: «Mono», «Al instante», «1/8».
  const words = samples.filter((s) => read(s.text) === null);
  const run = words.filter((s) => s.text === typed || (SILENCE.test(typed) && SILENCE.test(s.text)));
  if (run.length > 0) {
    if (run[0]!.t === 0) return scale.min;
    if (run[run.length - 1]!.t === 1) return scale.max;
    return finish(scale.fromPosition((run[0]!.t + run[run.length - 1]!.t) / 2));
  }

  const numbers = samples.flatMap((s) => {
    const r = read(s.text);
    return r ? [{ t: s.t, ...r }] : [];
  });
  if (numbers.length === 0) return null;
  const first = numbers[0]!;
  const last = numbers[numbers.length - 1]!;
  const current = read(fold(scale.format(scale.value))) ?? first;
  const low = first.n * first.scale;
  const high = last.n * last.scale;
  // Lo que se lee BAJA al girar («Codo»: de 0 a −∞ dB): lo mismo, recorrido del revés.
  if (low > high) {
    const top = scale.min + scale.max;
    const mirrored = parseValue(text, {
      ...scale,
      value: top - scale.value,
      format: (v) => scale.format(top - v),
      toPosition: (v) => 1 - scale.toPosition(top - v),
      fromPosition: (t) => top - scale.fromPosition(1 - t),
    });
    return mirrored === null ? null : finish(tidy(top - mirrored, 1e-9));
  }

  const fraction = readFraction(typed);
  const reading: Reading | null = fraction === null ? read(typed) : { n: fraction, family: '', scale: 1 };
  if (!reading) return null;

  let target: number;
  if (reading.family === '') {
    // Sin unidad: la que se está viendo y, si se sale del recorrido, la otra de su familia.
    const scales = [...new Set([current.scale, ...numbers.map((n) => n.scale)])];
    target = reading.n * (scales.find((k) => reading.n * k >= low && reading.n * k <= high) ?? current.scale);
  } else {
    // Una unidad propia del control se puede dejar a medias, y cambia con el
    // número: «3 voces» donde ahora pone «1 voz».
    const same = KNOWN.has(reading.family)
      ? reading.family === current.family
      : numbers.some((n) => n.family.startsWith(reading.family));
    if (!same) return null;
    target = reading.n * reading.scale;
  }

  // Fuera de lo que enseña en números: al tope de ese lado, sea número o palabra.
  if (target < low || (target === low && first.t === 0)) return scale.min;
  if (target > high || (target === high && last.t === 1)) return scale.max;

  /** Lo que se lee en un punto; las palabras de los extremos quedan más allá de todo número. */
  const at = (t: number): number => {
    const r = read(shownAt(t));
    return r ? r.n * r.scale : t < first.t ? -Infinity : Infinity;
  };
  // El tramo que enseña lo escrito. Si va entre dos cifras de las que se ven
  // («35,4» donde pone «35 %»), los dos bordes son el mismo punto.
  const from = at(0) >= target ? 0 : crossing(0, 1, (t) => at(t) >= target);
  const to = crossing(0, 1, (t) => at(t) > target);
  // La cifra visible más cercana, y los bordes de SU tramo: en cada borde el
  // número de verdad está a medio camino entre las dos cifras que lo tocan.
  const below = at(from - (to - from < 1e-9 ? 1e-9 : 0));
  const above = at(Math.min(1, to + 1e-9));
  const exact = at((from + to) / 2) === target && to - from >= 1e-9;
  const shown = exact ? target : target - below <= above - target ? below : above;
  const start = shown === low && first.t === 0 ? 0 : crossing(0, 1, (t) => at(t) >= shown);
  const end = at(1) === shown ? 1 : crossing(0, 1, (t) => at(t) > shown);
  const before = start > 0 ? at(start - 1e-9) : shown;
  const after = end < 1 ? at(Math.min(1, end + 1e-9)) : shown;
  const v0 = scale.fromPosition(start);
  const v1 = scale.fromPosition(end);
  const u0 = Number.isFinite(before) ? (before + shown) / 2 : shown;
  const u1 = Number.isFinite(after) ? (shown + after) / 2 : shown;
  const value = u1 > u0 ? v0 + ((target - u0) / (u1 - u0)) * (v1 - v0) : (v0 + v1) / 2;
  return finish(tidy(value, Math.abs(v1 - v0) * 2e-3));
}

/** El número con menos decimales a menos de `slack`: 0,35 y no 0,3499999. */
function tidy(value: number, slack: number): number {
  for (let decimals = 0; decimals < 12; decimals++) {
    const p = 10 ** decimals;
    const r = Math.round(value * p) / p;
    if (Math.abs(r - value) <= slack) return r;
  }
  return value;
}
