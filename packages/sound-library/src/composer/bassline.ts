/**
 * El bajo como segunda voz: raíz en el 1, y en los demás golpes un papel.
 *
 * - `808` largo: cae con el bombo, contesta con quinta u octava en los
 *   compases pares, avisa el cambio de acorde con una nota de paso y guarda el
 *   glide para cerrar la frase.
 * - `sub` corto: una línea escrita sobre el dembow (`GenreCraft.bassLines`).
 * - `walk` tocado: línea de dos compases que se repite, y cada cambio de
 *   acorde se aborda por semitono o por grado.
 *
 * Los papeles se sortean una vez por beat y se repiten cada frase de cuatro
 * compases: una línea de bajo se reconoce, no se improvisa en cada compás.
 */

import { chordAtBeat, scaleUnder, type Harmony } from './harmony';
import type { GenreCraft } from './craft';
import type { GenrePreset } from './genres';
import type { PlanNote } from './compose';
import type { Rng } from './rng';

const STEP = 0.25;
/**
 * Lo que se solapa una nota con el slide que la sigue. El motor desliza la voz
 * que TODAVÍA suena: si la nota se suelta antes, el slide nace como nota nueva
 * y no hay glide (era lo que pasaba: ninguno de los slides deslizaba).
 */
export const GLIDE_OVERLAP = 0.02;

const mod12 = (x: number): number => ((x % 12) + 12) % 12;
const round3 = (x: number): number => Math.round(x * 1000) / 1000;

export interface BassSpec {
  preset: GenrePreset;
  craft: GenreCraft;
  harmony: Harmony;
  scale: readonly number[];
  keyRoot: number;
  /** Generador propio del beat: decide la línea, la misma en todo el tema. */
  line: Rng;
  complexity: number;
  /** Pasos del bombo en un compás de la sección. */
  kicks: (bar: number) => number[];
}

/** La nota `pc` (semitonos sobre la tónica) en la octava del bajo que empieza en `lo`. */
export function low(keyRoot: number, pc: number, lo: number): number {
  return lo + mod12(keyRoot + pc - lo);
}

/** Nota de paso a un grado (o semitono) de la que viene, dentro del acorde o la escala que suena. */
function approach(target: number, from: number, scalePcs: readonly number[], keyRoot: number, chromatic: boolean, lo: number, hi: number): number {
  const below = from <= target;
  const order = below ? [-1, -2, 1, 2] : [1, 2, -1, -2];
  for (const d of order) {
    const k = target + d;
    if (k < lo || k > hi) continue;
    if (chromatic && Math.abs(d) === 1) return k;
    if (scalePcs.includes(mod12(k - keyRoot))) return k;
  }
  return from;
}

/** Marca como glide las notas pedidas y alarga la anterior para que enlace. */
function linkSlides(notes: PlanNote[]): PlanNote[] {
  notes.sort((a, b) => a.start - b.start);
  for (let i = 1; i < notes.length; i++) {
    const n = notes[i]!;
    const prev = notes[i - 1]!;
    if (n.slide) prev.duration = round3(n.start - prev.start + GLIDE_OVERLAP);
  }
  return notes;
}

export function bassForBars(spec: BassSpec, firstBar: number, count: number): PlanNote[] {
  const { preset, craft, harmony, scale, keyRoot, complexity } = spec;
  const lo = preset.bass.lowKey ?? 27;
  const style = preset.bass.style;
  const notes: PlanNote[] = [];
  const chordAt = (bar: number, step: number) => chordAtBeat(harmony, bar * 4 + step * STEP);
  const rootAt = (bar: number, step: number) => low(keyRoot, chordAt(bar, step).tones[0]!, lo);
  const fifthAt = (bar: number, step: number) => low(keyRoot, chordAt(bar, step).tones[2]!, lo);

  if (style === '808') {
    const r = spec.line.fork('808');
    // Los papeles de la frase de cuatro compases.
    const answer = r.pick(['quinta', 'quinta', 'octava', 'raiz'] as const);
    const choke = r.chance(0.45);
    const passing = r.chance(0.55);
    const glides = r.chance(Math.min(1, preset.bass.glide * (1.2 + complexity)));
    const target = r.pick(['octava', 'quinta', 'quinta'] as const);
    const fixed = preset.bass.hits && spec.line.fork('golpes').pick(preset.bass.hits);
    const extra = !preset.bass.hits && r.chance(preset.bass.glide * 0.5);
    for (let b = firstBar; b < firstBar + count; b++) {
      const p = b % 4;
      const kicks = spec.kicks(b);
      const hits = fixed ?? (kicks.length > 0 ? kicks : [0]);
      hits.forEach((step, i) => {
        const next = hits[i + 1] ?? 16;
        const lastHit = i === hits.length - 1;
        const root = rootAt(b, step);
        const upcoming = rootAt(b + 1, 0);
        let key = root;
        let slide = false;
        if (i > 0) {
          if (p === 3 && glides && step >= 8 && !notes.some((n) => n.slide && n.start >= b * 4)) {
            key = target === 'octava' ? root + 12 : fifthAt(b, step);
            // Un glide que no cambia de altura no se oye: si la quinta coincide, a la octava.
            if (key === notes[notes.length - 1]?.key) key = root + 12;
            slide = true;
          } else if (lastHit && passing && step >= 10 && mod12(upcoming - root) !== 0) {
            key = approach(upcoming, root, scaleUnder(scale, chordAt(b, step)), keyRoot, false, lo, lo + 11);
          } else if (p === 1 && lastHit && answer !== 'raiz') {
            key = answer === 'octava' ? root + 12 : fifthAt(b, step);
            if (key > lo + 11) key -= 12;
          }
        }
        // El silencio también es línea: en los compases impares la primera nota se corta para que respire la caja.
        const len = choke && p % 2 === 1 && i === 0 && next - step > 6 ? 6 : next - step;
        notes.push({
          start: b * 4 + step * STEP,
          duration: round3(Math.max(STEP, len * STEP * 0.96)),
          key,
          velocity: round3(i === 0 ? 0.95 : r.range(0.8, 0.9)),
          ...(slide ? { slide: true } : null),
        });
      });
      // Un segundo glide que vuelve a la raíz del compás que viene, al final de la frase de ocho.
      const lastNote = notes[notes.length - 1];
      if (extra && b % 8 === 7 && lastNote && lastNote.slide && lastNote.start < b * 4 + 3.25) {
        const back = rootAt(b + 1, 0);
        if (back !== lastNote.key) {
          lastNote.duration = round3(b * 4 + 3.5 - lastNote.start);
          notes.push({ start: b * 4 + 3.5, duration: 0.48, key: back, velocity: 0.8, slide: true });
        }
      }
    }
    return linkSlides(notes);
  }

  if (style === 'sub') {
    const r = spec.line.fork('sub');
    const [main, turn] = r.pick(craft.bassLines ?? [['R...R...R...R...', 'R...R...R...R...']]);
    const maxLen = preset.bass.maxLen ?? 0.75;
    for (let b = firstBar; b < firstBar + count; b++) {
      const cell = b % 4 === 3 ? turn : main;
      const steps = [...cell].flatMap((c, i) => (c === '.' ? [] : [{ c, i }]));
      steps.forEach(({ c, i }, j) => {
        const next = steps[j + 1]?.i ?? 16;
        const root = rootAt(b, i);
        const upcoming = rootAt(b + 1, 0);
        const key =
          c === '5' ? fifthAt(b, i)
            : c === '8' ? root + 12
              : c === 'n' && upcoming !== root ? approach(upcoming, root, scaleUnder(scale, chordAt(b, i)), keyRoot, false, lo, lo + 13)
                : c === 'n' ? fifthAt(b, i)
                  : root;
        notes.push({
          start: b * 4 + i * STEP,
          duration: round3(Math.min((next - i) * STEP * 0.85, maxLen)),
          key,
          velocity: round3(i === 0 ? 0.95 : i % 4 === 0 ? r.range(0.84, 0.9) : r.range(0.76, 0.84)),
        });
      });
    }
    return notes;
  }

  // walk: el bajo tocado del boom bap.
  for (let b = firstBar; b < firstBar + count; b++) {
    // La misma línea cada dos compases; la vuelta de cuatro cambia el final.
    const r = spec.line.fork(`walk-${b % 2}`);
    const turn = b % 4 === 3;
    const kicks = spec.kicks(b);
    const pickup = r.pick([14, 14, 15]);
    const hits = [...new Set([0, ...kicks, ...(turn || r.chance(0.6) ? [pickup] : [])])].sort((a, z) => a - z);
    const route = r.pick(['quinta', 'octava', 'septima', 'quinta'] as const);
    const chromatic = r.chance(0.6);
    hits.forEach((step, i) => {
      const next = hits[i + 1] ?? 16;
      const chord = chordAt(b, step);
      const root = rootAt(b, step);
      const upcoming = rootAt(b + 1, 0);
      const lastHit = i === hits.length - 1;
      const prev = notes[notes.length - 1]?.key ?? root;
      let key = root;
      if (lastHit && i > 0 && step >= 13 && (mod12(upcoming - root) !== 0 || turn)) {
        key = approach(upcoming, prev, scaleUnder(scale, chord), keyRoot, chromatic, lo, lo + 13);
      } else if (i > 0) {
        const fifth = fifthAt(b, step) > root ? fifthAt(b, step) : fifthAt(b, step) + 12;
        const seventh = root + 10;
        const color = scaleUnder(scale, chord).includes(mod12(seventh - keyRoot)) ? seventh : fifth;
        key = i % 2 === 1 ? (route === 'octava' ? root + 12 : route === 'septima' ? color : fifth) : r.pick([root, root, root + 12]);
        if (key > lo + 17) key -= 12;
      }
      const ghost = i > 0 && !kicks.includes(step) && !lastHit;
      notes.push({
        start: b * 4 + step * STEP,
        duration: round3(Math.min((next - step) * STEP * (lastHit ? 0.9 : 0.82), i === 0 ? 1.5 : 1)),
        key,
        velocity: round3(i === 0 ? r.range(0.86, 0.92) : ghost ? 0.55 : r.range(0.7, 0.82)),
      });
    });
  }
  return notes;
}
