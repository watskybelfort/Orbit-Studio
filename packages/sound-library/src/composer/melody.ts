/**
 * La melodía, escrita como frase y no como sorteo.
 *
 * Ocho compases en cuatro unidades de dos, la forma con la que se escribe un
 * hook que se recuerda:
 *
 *   1. PREGUNTA: el motivo (cabeza + cola), que acaba abierto.
 *   2. RESPUESTA: la misma cabeza ajustada al acorde, con otra cola.
 *   3. SUBIDA: el motivo se desarrolla (secuencia, fragmento o cola alta) y
 *      ahí cae la cima de la frase, una sola vez.
 *   4. CIERRE: vuelve la cabeza y termina en reposo, con aire detrás.
 *
 * Las reglas de altura son las de siempre: nota del acorde en tiempo fuerte o
 * en nota larga, tensiones de paso que se mueven por grado, y un salto se
 * recupera en sentido contrario. Se escriben varias frases candidatas por
 * semilla y se queda una de las que mejor puntúan en `scorePhrase`, que devuelve sus
 * criterios por separado: se puede leer por qué ganó.
 *
 * Todo es determinista: mismas opciones, misma frase.
 */

import { tr } from '@orbit/core';
import { onsets, type MelodyCraft } from './craft';
import { chordAtBeat, scaleUnder, type Harmony, type PlanChord } from './harmony';
import type { Rng } from './rng';

/** Nota de una frase, en semicorcheas desde su inicio. */
export interface PhraseNote {
  at: number;
  len: number;
  key: number;
  velocity: number;
}

export type Contour = 'arco' | 'caida' | 'onda' | 'valle' | 'subida';
export type Lift = 'secuencia' | 'cima' | 'fragmento';

export interface Phrase {
  /** Las 128 semicorcheas de la frase, ordenadas. */
  notes: PhraseNote[];
  contour: Contour;
  lift: Lift;
  score: PhraseScore;
}

export interface PhraseSpec {
  harmony: Harmony;
  scale: readonly number[];
  keyRoot: number;
  range: readonly [number, number];
  craft: MelodyCraft;
  /** 0..1. */
  complexity: number;
  /** Desplazamiento del registro en semitonos (carácter). */
  register: number;
}

const BAR = 16;
const UNIT = 32;
export const PHRASE_STEPS = 128;
/** Cuántas frases se escriben por beat antes de elegir. */
export const CANDIDATES = 24;

const mod12 = (x: number): number => ((x % 12) + 12) % 12;
const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

// ── Qué notas caben ──────────────────────────────────────────────────────────

/** Alturas (MIDI) que caben sobre un acorde: su escala, sin las que quedan un semitono por encima de la tríada. */
export function allowedKeys(spec: Pick<PhraseSpec, 'scale' | 'keyRoot'>, chord: PlanChord, lo: number, hi: number): number[] {
  const pcs = new Set(
    scaleUnder(spec.scale, chord)
      .filter((pc) => !chord.tones.slice(0, 3).some((t) => mod12(pc - t) === 1))
      .map((pc) => mod12(pc + spec.keyRoot)),
  );
  const out: number[] = [];
  for (let k = lo; k <= hi; k++) if (pcs.has(mod12(k))) out.push(k);
  return out;
}

export function isChordTone(keyRoot: number, chord: PlanChord, key: number): boolean {
  return chord.tones.some((t) => mod12(t + keyRoot - key) === 0);
}

interface Placed {
  at: number;
  /** Semicorcheas hasta el siguiente ataque: una nota larga tiene que ser del acorde. */
  hold: number;
}

function placed(unitStart: number, steps: readonly number[], end: number): Placed[] {
  return steps.map((s, i) => ({ at: unitStart + s, hold: (steps[i + 1] ?? end) - s }));
}

/** ¿Pesa esta nota? Tiempos 1 y 3, o más de un tiempo de duración. */
const isStrong = (p: Placed): boolean => p.at % 8 === 0 || p.hold >= 6;

/** Lo que cuesta un intervalo: el grado es gratis, el salto se paga y el tritono más. */
function leapCost(iv: number, repeatOk: boolean): number {
  const d = Math.abs(iv);
  if (d === 0) return repeatOk ? 0.2 : 1.1;
  if (d <= 2) return 0;
  if (d <= 4) return 0.5;
  if (d === 6) return 5;
  if (d <= 7) return 1.4;
  if (d <= 9) return 4;
  return d === 12 && repeatOk ? 2.5 : 12;
}

interface LineState {
  prev: number | null;
  prevIv: number;
}

function advance(state: LineState, key: number): void {
  state.prevIv = state.prev === null ? 0 : key - state.prev;
  state.prev = key;
}

/** Tras un salto de cuarta o más, se vuelve por donde se vino o se queda. */
function recovers(state: LineState, key: number): boolean {
  if (state.prev === null || Math.abs(state.prevIv) < 5) return true;
  const iv = key - state.prev;
  return Math.abs(iv) <= 4 && (iv === 0 || Math.sign(iv) !== Math.sign(state.prevIv));
}

type Ending = 'abierta' | 'reposo' | null;

function options(spec: PhraseSpec, p: Placed, lo: number, hi: number, ending: Ending, pool: ReadonlySet<number> | null): number[] {
  const chord = chordAtBeat(spec.harmony, p.at / 4);
  let keys = allowedKeys(spec, chord, lo, hi);
  const keep = (f: (k: number) => boolean) => {
    const sub = keys.filter(f);
    if (sub.length > 0) keys = sub;
  };
  if (isStrong(p) || ending) {
    const inChord = (k: number) => isChordTone(spec.keyRoot, chord, k);
    // Un riff de ámbito estrecho puede no tener ninguna nota del acorde nuevo: se busca una cuarta más abajo (arriba taparía la cima).
    if (!keys.some(inChord)) keys = [...allowedKeys(spec, chord, lo - 5, lo - 1), ...keys];
    keep(inChord);
  }
  if (pool) keep((k) => pool.has(mod12(k - spec.keyRoot)));
  const tonic = (k: number) => mod12(k - spec.keyRoot) === 0;
  if (ending === 'abierta') keep((k) => !tonic(k));
  if (ending === 'reposo') {
    // En la tónica si el acorde la tiene; si no, en su tercera o su quinta.
    const chordHasTonic = chord.tones.some((t) => mod12(t) === 0);
    keep(chordHasTonic ? tonic : (k) => chord.tones.slice(0, 3).some((t) => mod12(t + spec.keyRoot - k) === 0));
  }
  return keys;
}

interface LineSpec {
  lo: number;
  hi: number;
  /** Altura a la que tira el contorno en cada nota (MIDI). */
  target: (p: Placed, index: number) => number;
  ending: Ending;
  pool: ReadonlySet<number> | null;
  repeatOk: boolean;
}

/** Escribe una línea nueva nota a nota: la más barata de las que caben, con un poco de azar para que cada candidata sea otra. */
function writeLine(spec: PhraseSpec, steps: readonly Placed[], line: LineSpec, state: LineState, rng: Rng): number[] {
  let repeats = 0;
  return steps.map((p, i) => {
    const last = i === steps.length - 1;
    const keys = options(spec, p, line.lo, line.hi, last ? line.ending : null, line.pool);
    const target = line.target(p, i);
    let best = keys[0] ?? spec.keyRoot + 60;
    let bestCost = Infinity;
    for (const k of keys) {
      const iv = state.prev === null ? 0 : k - state.prev;
      let cost = Math.abs(k - target) * 0.45 + rng.next() * 1.7;
      if (state.prev !== null) cost += leapCost(iv, line.repeatOk) + (iv === 0 ? repeats * 1.5 : 0);
      if (!recovers(state, k)) cost += 9;
      if (cost < bestCost) {
        bestCost = cost;
        best = k;
      }
    }
    repeats = state.prev === best ? repeats + 1 : 0;
    advance(state, best);
    return best;
  });
}

/**
 * ¿Vale la cabeza tal cual sobre lo que suena ahora? Repetir las mismas notas
 * mientras la armonía cambia debajo es lo que hace pegadizo a un gancho: basta
 * con que ninguna choque, que el 1 del compás sea del acorde y que, fuera de
 * un riff fijo, no haya más de una tensión en otro tiempo fuerte.
 */
function fitsLiterally(spec: PhraseSpec, model: readonly number[], steps: readonly Placed[], state: LineState): boolean {
  if (!recovers(state, model[0]!)) return false;
  let tension = 0;
  for (const [i, p] of steps.entries()) {
    const chord = chordAtBeat(spec.harmony, p.at / 4);
    const key = model[i]!;
    if (allowedKeys(spec, chord, key, key).length === 0) return false;
    if (isChordTone(spec.keyRoot, chord, key) || !isStrong(p)) continue;
    if (p.at % BAR === 0) return false;
    tension++;
  }
  return spec.craft.kind === 'obstinato' || tension <= 1;
}

/**
 * La misma cabeza sobre otros acordes: cada nota se queda donde estaba si cabe
 * y, si no, va a la más cercana que conserve el dibujo (si subía, sube).
 */
function restate(spec: PhraseSpec, model: readonly number[], steps: readonly Placed[], shift: number, lo: number, hi: number, state: LineState): number[] {
  if (shift === 0 && fitsLiterally(spec, model, steps, state)) {
    return steps.map((_p, i) => {
      advance(state, model[i]!);
      return model[i]!;
    });
  }
  let modelPrev: number | null = null;
  return steps.map((p, i) => {
    const want = model[i]! + shift;
    const dir: number = modelPrev === null ? 0 : Math.sign(model[i]! - modelPrev);
    const first = modelPrev === null;
    modelPrev = model[i]!;
    let best = want;
    let bestCost = Infinity;
    for (const k of options(spec, p, lo, hi, null, null)) {
      const iv = state.prev === null ? 0 : k - state.prev;
      let cost = Math.abs(k - want) * 1.2;
      if (!first && Math.sign(iv) !== dir) cost += 5;
      if (!recovers(state, k)) cost += 3;
      if (cost < bestCost) {
        bestCost = cost;
        best = k;
      }
    }
    advance(state, best);
    return best;
  });
}

// ── El ritmo ─────────────────────────────────────────────────────────────────

/**
 * Una célula del vocabulario; a menudo, el primer medio compás de una con el
 * segundo de otra. Las dos mitades son del género, así que la mezcla también,
 * y dos semillas casi nunca dicen el mismo ritmo.
 */
function pickCell(cells: readonly string[], rng: Rng): string {
  const a = rng.pick(cells);
  if (!rng.chance(0.55)) return a;
  const mixed = a.slice(0, 8) + rng.pick(cells).slice(8);
  return onsets(mixed).length >= 1 ? mixed : a;
}

/** La célula con un retoque de la semilla y de la densidad pedida. */
function shapeCell(cell: string, rng: Rng, complexity: number, min: number): number[] {
  const steps = onsets(cell);
  const add = complexity > 0.5 ? (complexity - 0.5) * 1.4 : 0.12;
  const drop = complexity < 0.5 ? (0.5 - complexity) * 1.6 : 0.12;
  if (steps.length > min && rng.chance(drop)) steps.splice(rng.int(1, steps.length - 1), 1);
  if (rng.chance(add)) {
    const last = steps[steps.length - 1] ?? 0;
    const free = [2, 3, 4, 6, 8, 10, 12, 14].filter((s) => s <= last + 4 && !steps.includes(s));
    if (free.length > 0) steps.push(rng.pick(free));
  }
  return steps.sort((a, b) => a - b);
}

// ── Una candidata ────────────────────────────────────────────────────────────

const CONTOURS: Record<Contour, (t: number) => number> = {
  arco: (t) => Math.sin(Math.PI * t) * 6 - 2,
  caida: (t) => 3.5 - 6 * t,
  onda: (t) => Math.sin(2 * Math.PI * t) * 3.5,
  valle: (t) => 2 - Math.sin(Math.PI * t) * 5,
  subida: (t) => -3 + 6 * t,
};

function writeCandidate(spec: PhraseSpec, rng: Rng): { notes: PhraseNote[]; contour: Contour; lift: Lift } {
  const { craft } = spec;
  const obst = craft.kind === 'obstinato';
  const contour = rng.weighted<Contour>(['arco', 'caida', 'onda', 'valle', 'subida'], obst ? [2, 2, 3, 2, 1] : [4, 3, 2, 1, 1.5]);
  const lift = rng.weighted<Lift>(['secuencia', 'cima', 'fragmento'], [3, 3, 2]);
  const [lo, hi] = [spec.range[0], spec.range[1]];
  const span = hi - lo;
  // La casa del motivo, en la parte baja del registro: la subida necesita sitio.
  const home = Math.round(lo + span * 0.36 + spec.register + rng.range(-1.5, 1.5));
  const ceiling = Math.min(hi - 3, home + (obst ? 5 : 7));
  const floor = Math.max(lo, home - 6);
  // El obstinato vive de dos o tres alturas: la tónica y su sombra.
  const scale = spec.scale;
  const second = scale.includes(1) ? 1 : scale.includes(2) ? 2 : 3;
  const pool = obst ? new Set(rng.pick([[0, second], [0, second, 7], [0, 3, second], [0, 7, 8], [0, 3, 7], [0, 10, 3]]).map(mod12)) : null;

  const head = shapeCell(pickCell(craft.heads, rng), rng, spec.complexity, 3);
  const [tailA, tailB, tailC] = [pickCell(craft.tails, rng), pickCell(craft.tails, rng), pickCell(craft.tails, rng)].map((c) => shapeCell(c, rng, spec.complexity, 1));
  if (obst) tailA!.splice(0, tailA!.length, ...head);
  const close = onsets(rng.pick(craft.closes));

  const state: LineState = { prev: null, prevIv: 0 };
  const curve = CONTOURS[contour];
  const depth = obst ? 0.5 : 1;
  const follow = (unit: number, raise = 0) => (p: Placed) => home + raise + curve((p.at - unit * UNIT) / 26) * depth;
  const events: { p: Placed; key: number }[] = [];
  const push = (steps: Placed[], keys: number[]) => steps.forEach((p, i) => events.push({ p, key: keys[i]! }));
  const headSteps = (unit: number, tail: readonly number[]) => placed(unit * UNIT, head, BAR + tail[0]!);
  const tailSteps = (unit: number, tail: readonly number[]) => placed(unit * UNIT + BAR, tail, BAR);
  const line = (unit: number, over: Partial<LineSpec>): LineSpec => ({ lo: floor, hi: ceiling, target: follow(unit), ending: null, pool, repeatOk: obst, ...over });

  // 1. Pregunta.
  const h1 = writeLine(spec, headSteps(0, tailA!), line(0, {}), state, rng);
  push(headSteps(0, tailA!), h1);
  // El riff fijo se dice dos veces seguidas: la repetición es su gancho.
  push(tailSteps(0, tailA!), obst
    ? restate(spec, h1, tailSteps(0, tailA!), 0, floor, ceiling, state)
    : writeLine(spec, tailSteps(0, tailA!), line(0, { ending: 'abierta' }), state, rng));
  const top = Math.max(...events.map((e) => e.key));

  // 2. Respuesta: misma cabeza, otra cola.
  push(headSteps(1, tailB!), restate(spec, h1, headSteps(1, tailB!), 0, floor, top, state));
  push(tailSteps(1, tailB!), writeLine(spec, tailSteps(1, tailB!), line(1, { hi: top, ending: rng.chance(0.5) ? 'abierta' : 'reposo' }), state, rng));

  // 3. Subida: aquí vive la cima.
  const peakRoom = Math.min(hi, top + 5);
  if (lift === 'fragmento') {
    // El arranque del motivo, tres veces y cada vez más arriba.
    const frag = head.filter((s) => s < 8).slice(0, 3);
    const raises = [0, 2, 4];
    for (const [j, raise] of raises.entries()) {
      const steps = placed(2 * UNIT + j * 8, frag, 8);
      push(steps, restate(spec, h1.slice(0, frag.length), steps, raise, floor, peakRoom, state));
    }
    const fall = placed(2 * UNIT + 24, [0], 8);
    push(fall, writeLine(spec, fall, line(2, { hi: top, target: () => home + 2 }), state, rng));
  } else {
    const steps = headSteps(2, tailC!);
    push(steps, restate(spec, h1, steps, lift === 'secuencia' ? rng.pick([3, 4]) : 0, floor, lift === 'secuencia' ? peakRoom : top, state));
    const t = tailSteps(2, tailC!);
    push(t, writeLine(spec, t, line(2, { hi: peakRoom, target: (p, i) => (lift === 'cima' && i <= t.length / 2 ? top + 3 : follow(2, 1)(p)) }), state, rng));
  }

  // 4. Cierre.
  push(headSteps(3, close), restate(spec, h1, headSteps(3, close), 0, floor, top, state));
  const c = tailSteps(3, close);
  push(c, writeLine(spec, c, line(3, { hi: top, target: (_p, i) => home - (i / Math.max(1, c.length - 1)) * 3, ending: 'reposo' }), state, rng));
  return { notes: voice(events, spec, rng), contour, lift };
}

/** Figuras del arpegio: índices sobre la escalera de notas del acorde. */
const ARP_SHAPES = [
  [0, 1, 2, 3, 2, 1], [0, 2, 1, 3, 2, 1], [3, 2, 1, 0, 1, 2], [0, 1, 2, 1, 3, 1, 2, 1], [0, 1, 2, 3], [2, 1, 0, 1, 3, 2],
  [0, 2, 3, 2, 1, 2], [1, 0, 1, 2, 3, 2, 1, 0], [0, 0, 1, 2, 3, 2],
];

function writeArpeggio(spec: PhraseSpec, rng: Rng): { notes: PhraseNote[]; contour: Contour; lift: Lift } {
  const { craft } = spec;
  const [lo, hi] = spec.range;
  const home = lo + (hi - lo) * 0.22 + spec.register + rng.range(-1.5, 1.5);
  const head = shapeCell(pickCell(craft.heads, rng), rng, spec.complexity, 5);
  const tail = pickCell(craft.tails, rng);
  const shape = rng.pick(ARP_SHAPES);
  const answer = rng.chance(0.5) ? [...shape].reverse() : shape.map((x) => 3 - x);
  const events: { p: Placed; key: number }[] = [];
  let anchor = home;
  let idx = 0;
  const play = (from: number, steps: readonly number[], end: number, figure: readonly number[], raise: number, rest: boolean) => {
    const list = placed(from, steps, end);
    let ladder: number[] = [];
    let base = 0;
    let prevChord: PlanChord | null = null;
    list.forEach((p, i) => {
      const chord = chordAtBeat(spec.harmony, p.at / 4);
      if (chord !== prevChord) {
        // La escalera del acorde nuevo arranca en el peldaño más cercano al anterior.
        ladder = [];
        for (let k = lo - 5; k <= hi; k++) if (chord.tones.slice(0, 4).some((t) => mod12(t + spec.keyRoot - k) === 0) && allowedKeys(spec, chord, k, k).length > 0) ladder.push(k);
        base = 0;
        ladder.forEach((k, j) => {
          if (Math.abs(k - anchor) < Math.abs(ladder[base]! - anchor)) base = j;
        });
        anchor = ladder[base]! * 0.5 + home * 0.5;
        prevChord = chord;
      }
      let key = ladder[clamp(base + raise + figure[idx++ % figure.length]!, 0, ladder.length - 1)]!;
      // Dentro del compás se salta de peldaño en peldaño: más de una quinta se acorta sin cambiar
      // de dirección. El primer golpe no: la figura tiene que volver igual cada vez.
      const prev = events[events.length - 1]?.key;
      if (i > 0 && prev !== undefined && Math.abs(key - prev) > 7) {
        const near = ladder.filter((k) => Math.abs(k - prev) <= 7 && Math.sign(k - prev) === Math.sign(key - prev));
        if (near.length > 0) key = key > prev ? near[near.length - 1]! : near[0]!;
      }
      if (rest && i === list.length - 1) key = nearestEnd(spec, chord, events[events.length - 1]?.key ?? key, lo - 5, hi);
      events.push({ p, key });
    });
  };
  const start = () => {
    idx = 0;
  };
  for (const unit of [0, 1, 2, 3]) {
    const at = unit * UNIT;
    const raise = unit === 2 ? 1 : 0;
    start();
    play(at, head, BAR, shape, raise, false);
    if (unit === 0) {
      start();
      play(at + BAR, head, BAR, shape, 0, false);
    } else if (unit === 1) {
      start();
      play(at + BAR, onsets(tail), BAR, answer, 0, false);
    } else if (unit === 2) {
      start();
      play(at + BAR, head, BAR, shape, 2, false);
    } else {
      start();
      play(at + BAR, onsets(rng.pick(craft.closes)), BAR, answer, 0, true);
    }
  }
  // Un arpegio repite su nota de arriba en cada vuelta: en la subida, una sola
  // de ellas alcanza el peldaño siguiente. Esa es la cima.
  const top = Math.max(...events.map((e) => e.key));
  const peak = events.filter((e) => e.key === top && e.p.at >= 2 * UNIT && e.p.at < 3 * UNIT).at(-1);
  if (peak) {
    const chord = chordAtBeat(spec.harmony, peak.p.at / 4);
    const above = allowedKeys(spec, chord, top + 1, hi).find((k) => isChordTone(spec.keyRoot, chord, k));
    if (above !== undefined) peak.key = above;
    // Sin sitio arriba, las demás bajan al peldaño de debajo: la cima sigue siendo una.
    else {
      for (const e of events) {
        if (e === peak || e.key !== top) continue;
        const c = chordAtBeat(spec.harmony, e.p.at / 4);
        e.key = allowedKeys(spec, c, top - 7, top - 1).filter((k) => isChordTone(spec.keyRoot, c, k)).pop() ?? e.key;
      }
    }
  }
  return { notes: voice(events, spec, rng), contour: shape[0]! > shape[1]! ? 'caida' : 'arco', lift: 'secuencia' };
}

/** La nota de reposo más cercana: la tónica si el acorde la tiene, si no su raíz. */
function nearestEnd(spec: PhraseSpec, chord: PlanChord, from: number, lo: number, hi: number): number {
  const pc = chord.tones.some((t) => mod12(t) === 0) ? 0 : chord.tones[0]!;
  let best = from;
  let d = Infinity;
  for (let k = lo; k <= hi; k++) {
    if (mod12(k - spec.keyRoot - pc) === 0 && Math.abs(k - from) < d) {
      d = Math.abs(k - from);
      best = k;
    }
  }
  return best;
}

/** Duración y fuerza: acento métrico, un punto más arriba de la línea y un respiro que no es de máquina. */
function voice(events: { p: Placed; key: number }[], spec: PhraseSpec, rng: Rng): PhraseNote[] {
  const mean = events.reduce((s, e) => s + e.key, 0) / Math.max(1, events.length);
  return events.map(({ p, key }, i) => {
    const next = events[i + 1]?.p.at ?? PHRASE_STEPS;
    const gap = next - p.at;
    // La nota que cierra una unidad se deja sonar, pero el aire detrás se respeta.
    const closing = gap >= 6;
    const len = closing ? Math.min(gap * 0.8, i === events.length - 1 ? 8 : 5) : Math.max(0.8, gap * spec.craft.legato);
    const metric = p.at % 16 === 0 ? 0.86 : p.at % 8 === 0 ? 0.82 : p.at % 4 === 0 ? 0.77 : p.at % 2 === 0 ? 0.73 : 0.68;
    return { at: p.at, len, key, velocity: clamp(metric + (key - mean) * 0.008 + rng.range(-0.035, 0.035), 0.4, 0.95) };
  });
}

// ── La puntuación ────────────────────────────────────────────────────────────

/** Cada criterio de 0 (mal) a 1 (bien), y su suma ponderada. */
export interface PhraseScore {
  /** Una cima, una o dos veces, en la subida (compases 5-7). */
  climax: number;
  /** La mayoría de los movimientos van por grado, con algún salto. */
  steps: number;
  /** Los saltos se recuperan. */
  leaps: number;
  /** Notas del acorde en los tiempos fuertes. */
  harmony: number;
  /** Ámbito cantable: de una sexta a una décima larga. */
  range: number;
  /** Entre cuatro y seis alturas distintas. */
  variety: number;
  /** Aire: ni un muro de notas ni un desierto. */
  air: number;
  /** Síncopa: parte de los ataques fuera de las corcheas del pulso. */
  groove: number;
  /** Pocas notas repetidas seguidas (salvo en un obstinato). */
  motion: number;
  total: number;
}

const WEIGHTS: Record<Exclude<keyof PhraseScore, 'total'>, number> = {
  climax: 3, steps: 2, leaps: 2.5, harmony: 2, range: 1.5, variety: 1, air: 1.5, groove: 1, motion: 1.5,
};

/** 1 dentro de [a, b] y bajando en línea recta hasta 0 a `slope` de distancia. */
function band(x: number, a: number, b: number, slope: number): number {
  const d = x < a ? a - x : x > b ? x - b : 0;
  return clamp(1 - d / slope, 0, 1);
}

export function scorePhrase(notes: readonly PhraseNote[], spec: Pick<PhraseSpec, 'harmony' | 'keyRoot' | 'craft'>): PhraseScore {
  const keys = notes.map((n) => n.key);
  const top = Math.max(...keys);
  const tops = notes.filter((n) => n.key === top);
  const inLift = tops.every((n) => n.at >= 60 && n.at < 112);
  const iv = keys.slice(1).map((k, i) => k - keys[i]!);
  const moving = iv.filter((d) => d !== 0);
  const leaps = iv.flatMap((d, i) => (Math.abs(d) >= 5 && iv[i + 1] !== undefined ? [Math.abs(iv[i + 1]!) <= 4 && Math.sign(iv[i + 1]!) !== Math.sign(d)] : []));
  const strong = notes.filter((n) => n.at % 8 === 0);
  let silent = 0;
  for (let b = 0; b < PHRASE_STEPS / 4; b++) if (!notes.some((n) => n.at < b * 4 + 4 && n.at + n.len > b * 4 + 0.5)) silent++;
  const kind = spec.craft.kind;
  const s = {
    climax: (tops.length <= 2 ? 0.6 : 0) + (inLift ? 0.4 : 0),
    steps: kind === 'arpegio' ? 1 : band(moving.filter((d) => Math.abs(d) <= 2).length / Math.max(1, moving.length), 0.5, 0.8, 0.35),
    leaps: leaps.length === 0 ? 0.7 : leaps.filter(Boolean).length / leaps.length,
    harmony: strong.length === 0 ? 0.5 : strong.filter((n) => isChordTone(spec.keyRoot, chordAtBeat(spec.harmony, n.at / 4), n.key)).length / strong.length,
    range: band(top - Math.min(...keys), kind === 'obstinato' ? 5 : 9, 15, 6),
    variety: band(new Set(keys.map(mod12)).size, kind === 'obstinato' ? 2 : 4, 6, 2),
    air: band(silent / (PHRASE_STEPS / 4), kind === 'arpegio' ? 0.05 : 0.15, 0.4, 0.15),
    groove: band(notes.filter((n) => n.at % 4 !== 0).length / Math.max(1, notes.length), 0.4, 0.72, 0.3),
    motion: kind === 'obstinato' ? 1 : band(iv.filter((d) => d === 0).length / Math.max(1, iv.length), 0, 0.22, 0.3),
  };
  let total = 0;
  for (const [k, w] of Object.entries(WEIGHTS)) total += s[k as keyof typeof s] * w;
  return { ...s, total };
}

/**
 * Lo mismo para un riff fijo, más ancho: los criterios que miden una frase
 * (cima, grados, síncopa) apenas separan un riff bueno de otro, y con el margen
 * de la frase cien semillas acababan en cincuenta ritmos.
 */
const TIE_RIFF = 1.5;

/** Puntos (de 16) por debajo de la mejor en los que una frase se considera igual de buena. */
const TIE = 0.5;

/**
 * Escribe `CANDIDATES` frases y elige entre las mejores. Quedarse siempre con
 * la primera hacía que semillas distintas acabaran en los mismos ritmos: los
 * que un criterio favorece por décimas.
 */
export function writePhrase(spec: PhraseSpec, rng: Rng): Phrase {
  const all: Phrase[] = [];
  for (let i = 0; i < CANDIDATES; i++) {
    const r = rng.fork(`frase-${i}`);
    const c = spec.craft.kind === 'arpegio' ? writeArpeggio(spec, r) : writeCandidate(spec, r);
    all.push({ ...c, score: scorePhrase(c.notes, spec) });
  }
  const top = Math.max(...all.map((p) => p.score.total));
  return rng.fork('eleccion').pick(all.filter((p) => p.score.total >= top - (spec.craft.kind === 'obstinato' ? TIE_RIFF : TIE)));
}

const CONTOUR_TEXT: Record<Contour, () => string> = {
  arco: () => tr('sube y vuelve', 'rises and returns'),
  caida: () => tr('va cayendo', 'keeps falling'),
  onda: () => tr('va en ola', 'moves in waves'),
  valle: () => tr('baja y remonta', 'dips and climbs back'),
  subida: () => tr('va subiendo', 'keeps rising'),
};

/** La idea de la melodía en una frase para quien no lee partituras. */
export function describePhrase(p: Phrase, kind: MelodyCraft['kind'], keyRoot: number): string {
  const hits = p.notes.filter((n) => n.at < BAR).length;
  const top = p.notes.reduce((a, b) => (b.key > a.key ? b : a));
  const bar = Math.floor(top.at / BAR) + 1;
  const what =
    kind === 'arpegio'
      ? tr(`Arpegio de ${hits} golpes por compás`, `Arpeggio with ${hits} hits per bar`)
      : kind === 'obstinato'
        ? tr(`Riff fijo de ${hits} golpes`, `Fixed ${hits}-hit riff`)
        : tr(`Motivo de ${hits} golpes que ${CONTOUR_TEXT[p.contour]()}`, `${hits}-hit motif that ${CONTOUR_TEXT[p.contour]()}`);
  // El bucle suele acabar en un acorde que pide otra vuelta: decir que «cierra» ahí era mentira.
  const home = mod12((p.notes[p.notes.length - 1]?.key ?? keyRoot) - keyRoot) === 0;
  const end = home ? tr('descansa en la tónica en el 8', 'rests on the tonic in bar 8') : tr('queda abierto en el 8 para volver a empezar', 'stays open in bar 8 to loop again');
  return tr(
    `${what}: responde en el compás 3, llega a lo más alto en el ${bar} y ${end}.`,
    `${what}: answers in bar 3, peaks in bar ${bar} and ${end}.`,
  );
}

// ── Las secciones ────────────────────────────────────────────────────────────

/** Notas de la frase entre dos semicorcheas, llevadas a `at` y ajustadas al acorde que suene allí. */
function quote(p: Phrase, spec: PhraseSpec, from: number, to: number, at: number, over: { gain?: number; shift?: number; stretch?: number } = {}): PhraseNote[] {
  const { gain = 1, shift = 0, stretch = 1 } = over;
  const [lo, hi] = spec.range;
  return p.notes
    .filter((n) => n.at >= from && n.at < to)
    .map((n) => {
      const pos = at + (n.at - from) * stretch;
      const chord = chordAtBeat(spec.harmony, pos / 4);
      let want = n.key + shift;
      while (want > hi) want -= 12;
      while (want < lo - 5) want += 12;
      const keys = allowedKeys(spec, chord, want - 4, want + 4);
      const strong = pos % 8 === 0;
      const fit = strong ? keys.filter((k) => isChordTone(spec.keyRoot, chord, k)) : keys;
      const pick = (fit.length > 0 ? fit : keys).reduce((a, k) => (Math.abs(k - want) < Math.abs(a - want) ? k : a), (fit.length > 0 ? fit : keys)[0] ?? want);
      return { at: pos, len: Math.min(n.len * stretch, (to - n.at) * stretch), key: pick, velocity: clamp(n.velocity * gain, 0.1, 1) };
    });
}

/**
 * La melodía de cada sección, sacada SIEMPRE de la misma frase: el hook la
 * dice entera, la intro la presenta a medias, el verso solo deja ecos donde el
 * que canta respira, el puente la estira y la fragmenta hacia el último hook,
 * y el final la despide.
 */
export function melodyForSection(p: Phrase, spec: PhraseSpec, kind: string, bars: number, rng: Rng): PhraseNote[] {
  const out: PhraseNote[] = [];
  const total = bars * BAR;
  const [lo] = spec.range;
  switch (kind) {
    case 'drop':
    case 'hook': {
      const units = Math.ceil(bars / 2);
      for (let u = 0; u < units; u++) {
        // La última unidad siempre es el cierre; un bucle corto dice pregunta y cierre.
        const src = u === units - 1 && units > 1 ? 3 : units <= 2 ? 0 : u % 4;
        out.push(...quote(p, spec, src * UNIT, (src + 1) * UNIT, u * UNIT));
      }
      break;
    }
    case 'intro': {
      for (let b = 0; b < bars; b += 4) {
        out.push(...quote(p, spec, 0, UNIT, b * BAR, { gain: 0.85 }));
        // La segunda mitad solo asoma la cabeza: el resto se guarda para el hook.
        if (b + 4 < bars) out.push(...quote(p, spec, UNIT, 2 * UNIT, (b + 2) * BAR, { gain: 0.85 }));
        else out.push(...quote(p, spec, 3 * UNIT, 3 * UNIT + BAR, (b + 2) * BAR, { gain: 0.8 }));
      }
      break;
    }
    case 'verse': {
      // Sitio para la voz: ecos en el último compás de cada cuatro (donde se
      // respira), más bajos y más graves; en la segunda mitad, uno más.
      const low = p.notes.reduce((s, n) => s + n.key, 0) / p.notes.length - 12 >= lo - 5 ? -12 : 0;
      const variant = rng.int(0, 1);
      for (let b = 0; b < bars; b += 4) {
        const last = b + 4 >= bars;
        if (!last) out.push(...quote(p, spec, UNIT + (variant === 0 ? BAR : 0), UNIT + BAR + (variant === 0 ? BAR : 0), (b + 3) * BAR, { gain: 0.72, shift: low }));
        if (b >= 8) out.push(...quote(p, spec, 0, 8, (b + 1) * BAR + 8, { gain: 0.66, shift: low }));
      }
      break;
    }
    case 'break': {
      for (let b = 0; b < bars; b += 4) {
        // La cabeza al doble de lento, como recordándola.
        out.push(...quote(p, spec, 2 * UNIT, 2 * UNIT + BAR, b * BAR, { gain: 0.8, stretch: 2 }));
        // Y el arranque del motivo subiendo cada medio compás hacia lo que viene.
        for (const [j, shift] of [0, 3, 7].entries()) out.push(...quote(p, spec, 0, 6, (b + 2) * BAR + j * 8, { gain: 0.78 + j * 0.08, shift }));
      }
      break;
    }
    case 'build': {
      for (let b = 0; b < bars; b++) {
        const late = b >= bars / 2;
        for (let h = 0; h < (late ? 2 : 1); h++) out.push(...quote(p, spec, 0, late ? 6 : 10, b * BAR + h * 8, { gain: 0.8 + (0.2 * b) / bars, shift: Math.min(7, Math.floor(b / 2) * 3) }));
      }
      break;
    }
    case 'outro': {
      // Se despide: la cabeza una vez más y el cierre en los dos últimos compases, en la tónica.
      if (bars >= 4) out.push(...quote(p, spec, 0, BAR, 0, { gain: 0.7 }));
      out.push(...quote(p, spec, 3 * UNIT, 4 * UNIT, Math.max(0, total - UNIT), { gain: 0.75 }));
      const last = out[out.length - 1];
      if (last) {
        last.key = nearestEnd(spec, chordAtBeat(spec.harmony, last.at / 4), last.key, lo - 5, spec.range[1]);
        last.len = Math.min(12, total - last.at);
      }
      break;
    }
  }
  return out.filter((n) => n.at < total - 0.01).map((n) => ({ ...n, len: Math.max(0.5, Math.min(n.len, total - n.at)) }));
}
