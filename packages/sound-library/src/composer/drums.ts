/**
 * La batería por frases: cada golpe de más tiene un motivo.
 *
 * - El bombo dice una frase de cuatro compases (base, variación, base, remate)
 *   en vez de un compás copiado.
 * - Los redobles de hats se deciden una vez por beat y vuelven en el mismo
 *   sitio cada cuatro compases. Un redoble LLEVA a algo: a la caja o al
 *   compás siguiente; nunca cae suelto en medio de la nada.
 * - Los remates tienen jerarquía: pequeño a los cuatro compases, mayor a los
 *   ocho y el grande solo donde cambia la sección.
 * - El verso empieza con menos y va abriendo; el hook lo lleva todo.
 */

import { densityOf, type SectionKind } from '../pack-structure';
import type { GenreCraft } from './craft';
import type { GenrePreset, PercLayer } from './genres';
import type { PlanNote } from './compose';
import type { Rng } from './rng';

export type DrumLaneId = 'kick' | 'snare' | 'hats' | 'perc';

export interface DrumGroove {
  /** Compás base y relleno (último compás de cada frase de 4). */
  main: number[];
  fill: number[];
}

const STEP = 0.25;
const round3 = (x: number): number => Math.round(x * 1000) / 1000;
const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

export interface DrumSpec {
  preset: GenrePreset;
  craft: GenreCraft;
  grooves: Record<DrumLaneId, DrumGroove>;
  complexity: number;
  /** Generador del beat: lo que se repite en todo el tema (sitio de los redobles, variación del bombo). */
  beat: Rng;
}

/** Los golpes de una capa de percusión: letra → tecla; en mayúscula, con acento. */
function layerHits(layer: PercLayer, turn: boolean): { step: number; key: number; vel: number }[] {
  return [...(turn ? layer.turn : layer.main)].flatMap((c, step) => {
    const key = layer.keys[c.toLowerCase()];
    return key === undefined ? [] : [{ step, key, vel: c === c.toLowerCase() ? 0.55 : 0.82 }];
  });
}

interface Roll {
  /** Semicorchea del compás donde empieza y cuántas ocupa. */
  from: number;
  len: number;
  hits: number;
  /** Crece hacia el golpe al que lleva, o se apaga. */
  rise: boolean;
}

/** Los redobles de una frase de ocho compases: compás → redoble. Los compases 5-8 repiten los de 1-4, salvo el cierre. */
export function rollPhrase(spec: DrumSpec): Map<number, Roll> {
  const out = new Map<number, Roll>();
  const { preset, craft, complexity } = spec;
  if (preset.drums.hatRolls <= 0 || craft.rollTargets.length === 0) return out;
  const r = spec.beat.fork('redobles');
  const want = Math.round(clamp(8 * preset.drums.hatRolls * (0.5 + complexity), 1, 8));
  const make = (target: number): Roll => {
    const long = r.chance(0.3);
    const len = long ? 4 : 2;
    // Fusas o tresillos: 1/32 (2 por semicorchea) y 1/16 de tresillo (1,5).
    const hits = r.chance(0.4) ? len * 1.5 : len * 2;
    return { from: Math.min(target, 16) - len, len, hits, rise: r.chance(0.75) };
  };
  // Orden de importancia: el cierre de la frase, la pregunta de los cuatro y luego los que llevan a la caja.
  const firstTarget = craft.rollTargets[0]!;
  const sign = make(r.chance(0.6) ? firstTarget : r.pick(craft.rollTargets));
  const slots: [number, Roll][] = [[3, make(16)], [1, sign], [2, make(r.pick(craft.rollTargets))], [0, make(r.pick(craft.rollTargets))]];
  for (const [bar, roll] of slots) {
    if (out.size >= want) break;
    out.set(bar, roll);
    out.set(bar + 4, bar === 3 ? { from: 12, len: 4, hits: r.pick([6, 8]), rise: true } : roll);
  }
  return out;
}

/** El compás del bombo que hace de variación: el mismo con un solo golpe cambiado. */
function kickVariation(main: readonly number[], fill: readonly number[], locked: readonly number[], r: Rng): number[] {
  const alt = [...main];
  const candidates = fill.map((v, i) => i).filter((i) => i > 0 && !locked.includes(i) && fill[i]! > 0 !== main[i]! > 0);
  if (candidates.length > 0) {
    const i = r.pick(candidates);
    alt[i] = fill[i]!;
  }
  return alt;
}

const FILLS_SMALL = [[15], [14, 15], [13, 15]];
const FILLS_MID = [[11, 14, 15], [13, 14, 15], [12, 13, 15]];
const FILLS_BIG = [[10, 12, 13, 14, 15], [9, 11, 12, 13, 14, 15], [10, 11, 13, 14, 15]];

function isFull(kind: SectionKind): boolean {
  return kind === 'drop' || kind === 'hook' || kind === 'verse';
}

export function drumsForSection(spec: DrumSpec, lane: DrumLaneId, kind: SectionKind, bars: number, sectionRng: Rng, intoBeat: boolean): PlanNote[] {
  const { preset, craft, grooves } = spec;
  const density = densityOf(kind);
  const key = preset.drums.keys[lane];
  const open = preset.drums.keys.openhat;
  const { main, fill } = grooves[lane];
  const tim = preset.drums.timbales;
  const notes: PlanNote[] = [];
  const hit = (b: number, step: number, k: number, vel: number, len = STEP * 0.9): void => {
    notes.push({ start: b * 4 + step * STEP, duration: round3(len), key: k, velocity: round3(clamp(vel, 0.08, 1)) });
  };
  const clearFrom = (b: number, from: number, to = 16): void => {
    for (let i = notes.length - 1; i >= 0; i--) {
      const at = notes[i]!.start - b * 4;
      if (at >= from * STEP - 1e-6 && at < to * STEP - 1e-6) notes.splice(i, 1);
    }
  };

  // La intro no lleva batería, pero su último tiempo avisa: la caja (o los timbales) meten la sección.
  if (kind === 'intro' && lane !== 'hats') {
    if (!intoBeat || bars < 4) return [];
    if (lane === (tim ? 'perc' : 'snare') && (tim || preset.drums.snareFills)) {
      const steps = sectionRng.pick([[12, 14, 15], [12, 13, 14, 15], [13, 14, 15]]);
      steps.forEach((s, j) => hit(bars - 1, s, tim ? (j < steps.length / 2 ? tim.hi : tim.lo) : key, 0.45 + (0.4 * j) / (steps.length - 1)));
    }
    return notes;
  }
  if ((lane === 'hats' ? density.hats : density.drums) <= 0) return [];

  const locked = lane === 'kick' ? [0, ...grooves.snare.main.flatMap((v, i) => (v >= 0.8 ? [i] : []))] : [];
  const alt = lane === 'kick' ? kickVariation(main, fill, locked, spec.beat.fork('bombo-variacion')) : main;
  const rolls = lane === 'hats' ? rollPhrase(spec) : new Map<number, Roll>();
  const beatRng = spec.beat.fork(`detalle-${lane}`);
  const openStep = beatRng.pick([14, 14, 6]);
  const openBars = preset.drums.openHats >= 0.25 ? [1, 3, 5, 7] : preset.drums.openHats > 0.1 ? [3, 7] : [5];
  const smallFill = beatRng.pick(FILLS_SMALL);
  const midFill = beatRng.pick(FILLS_MID);
  const layer = lane === 'perc' && preset.drums.percLayers ? spec.beat.fork('capa-percusion').pick([null, ...preset.drums.percLayers]) : null;
  // Fuerza de cada paso, la misma en todos los compases: el groove se reconoce por sus acentos.
  const touch = Array.from({ length: 16 }, () => beatRng.range(0.94, 1.04));

  for (let b = 0; b < bars; b++) {
    const last = b === bars - 1;
    const p = b % 4;
    const phraseEnd = p === 3;
    const full = isFull(kind);
    let steps = [...(full && phraseEnd ? fill : full && p === 1 ? alt : main)];
    // El verso arranca con menos: los cuatro primeros compases sin adornos.
    const opening = kind === 'verse' && b < 4 && bars >= 8;

    if (kind === 'build') {
      if (lane === 'kick' && (last || b >= bars - Math.ceil(bars / 2))) steps = steps.map((v, i) => (i === 0 && !last ? v : 0));
      if (lane === 'perc') steps = steps.map(() => 0);
    } else if (kind === 'break' || kind === 'outro') {
      if (lane === 'kick') steps = steps.map((v, i) => (i === 0 || (i === 8 && b % 2 === 1) ? v : 0));
      if (lane === 'perc') steps = steps.map((v) => (b % 2 === 1 ? v * 0.8 : 0));
      if (lane === 'snare' && kind === 'outro' && last) steps = steps.map(() => 0);
      // El puente se vacía antes de soltar el hook.
      if (kind === 'break' && last && lane !== 'snare') steps = steps.map((v, i) => (i < 8 ? v : 0));
    } else if (kind === 'verse' && last && lane === 'kick') {
      // El corte antes del hook.
      steps = steps.map((v, i) => (i < 8 ? v : 0));
    }
    if (lane === 'perc' && opening) steps = steps.map(() => 0);

    if (lane === 'hats') {
      if (density.doubleHats) steps = steps.map((_, i) => (i % 4 === 0 ? 0.85 : i % 2 === 0 ? 0.62 : 0.45));
      else if (craft.accentHats) steps = steps.map((v, i) => v * (i % 4 === 0 ? 1 : i % 2 === 0 ? 0.88 : 0.72));
      if (kind === 'intro') steps = steps.map((v) => v * 0.7);
      // Los hats también se callan en el último tiempo de la intro: el aire antes del golpe.
      if (kind === 'intro' && last && bars >= 4) steps = steps.map((v, i) => (i < 12 ? v : 0));
    }

    const barRng = sectionRng.fork(`compas-${b}`);
    steps.forEach((v, i) => {
      if (v > 0) hit(b, i, key, v * touch[i]! * barRng.range(0.97, 1.03), lane === 'kick' ? STEP * 1.6 : STEP * 0.9);
    });

    if (layer && full && !opening && !(kind === 'verse' && last)) {
      for (const h of layerHits(layer, phraseEnd)) {
        hit(b, h.step, h.key, h.vel * touch[h.step]! * barRng.range(0.95, 1.05));
      }
    }

    if (lane === 'hats') {
      const roll = full && !opening && !(kind === 'verse' && last) ? rolls.get(b % 8) : undefined;
      // En el verso solo quedan los redobles que cierran frase: el resto estorba a la voz.
      if (roll && (kind !== 'verse' || p === 3 || p === 1)) {
        clearFrom(b, roll.from, roll.from + roll.len);
        for (let i = 0; i < roll.hits; i++) {
          const t = i / (roll.hits - 1);
          const at = roll.from + (roll.len * i) / roll.hits;
          hit(b, at, key, roll.rise ? 0.42 + 0.44 * t : 0.84 - 0.36 * t, (roll.len * STEP * 0.9) / roll.hits);
        }
      }
      if (open !== undefined) {
        // La entrada del hook se marca con el plato abierto en el 1.
        if (kind === 'hook' && b === 0) {
          clearFrom(b, 0, 1);
          hit(b, 0, open, 0.75, 0.9);
        } else if ((full || kind === 'break') && !opening && preset.drums.openHats > 0 && openBars.includes(b % 8) && !(roll && roll.from <= openStep && roll.from + roll.len > openStep) && !(kind === 'verse' && last)) {
          clearFrom(b, openStep, openStep + 1);
          hit(b, openStep, open, 0.6, 0.42);
        }
      }
    }

    if (lane === 'snare') {
      const fills = preset.drums.snareFills && (kind === 'verse' || kind === 'hook' || kind === 'drop' || kind === 'break');
      if (fills && (phraseEnd || last)) {
        const big = last && kind !== 'hook' && kind !== 'drop';
        const pattern = big ? sectionRng.pick(FILLS_BIG) : b % 8 === 7 ? midFill : kind === 'break' ? [] : smallFill;
        const [from, to] = big ? [0.4, 0.92] : b % 8 === 7 ? [0.45, 0.82] : [0.4, 0.6];
        pattern.forEach((s, j) => {
          if (notes.some((n) => n.key === key && Math.abs(n.start - b * 4 - s * STEP) < 1e-6)) return;
          hit(b, s, key, from + ((to - from) * j) / Math.max(1, pattern.length - 1), STEP * 0.8);
        });
      }
      // Palmas doblando la caja en las secciones llenas; el verso empieza sin ellas.
      if (full && preset.drums.clapLayer !== undefined && !opening) {
        steps.forEach((v, i) => {
          if (v >= 0.8) hit(b, i, preset.drums.clapLayer!, v * 0.8);
        });
      }
      if (density.roll && last) {
        clearFrom(b, 0);
        for (let i = 0; i < 16; i++) hit(b, i, key, 0.35 + 0.6 * (i / 15), STEP * 0.8);
      }
    }

    // Timbales del reggaetón de los 2000: cierran la frase de 8, el hook y, más largo, la entrada al hook.
    if (lane === 'perc' && tim && (kind === 'verse' || kind === 'hook')) {
      const preHook = kind === 'verse' && last;
      if (preHook || b % 8 === 7 || (kind === 'hook' && last)) {
        clearFrom(b, preHook ? 8 : 12);
        const roll: [number, 'h' | 'l'][] = preHook
          ? sectionRng.pick<[number, 'h' | 'l'][]>([
              [[8, 'h'], [10, 'h'], [11, 'h'], [12, 'l'], [13, 'l'], [14, 'h'], [15, 'l']],
              [[8, 'h'], [9, 'h'], [10, 'l'], [11, 'l'], [12, 'h'], [13, 'h'], [14, 'l'], [15, 'l']],
            ])
          : sectionRng.pick<[number, 'h' | 'l'][]>([
              [[12, 'h'], [13, 'h'], [14, 'l'], [15, 'l']],
              [[12, 'h'], [14, 'h'], [15, 'l']],
              [[13, 'h'], [14, 'l'], [15, 'l']],
            ]);
        roll.forEach(([s, which], j) => hit(b, s, which === 'h' ? tim.hi : tim.lo, 0.55 + 0.4 * (j / Math.max(1, roll.length - 1))));
      }
    }
  }
  return notes;
}
