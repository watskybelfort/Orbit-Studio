/**
 * Armonía del compositor: qué acorde suena en cada momento y cómo se colocan
 * sus voces.
 *
 * Un acorde deja de ser «el grado del compás». Aquí tiene función: el V de una
 * tonalidad menor puede tomar prestada su tercera mayor (la sensible que tira
 * a la tónica), el II se convierte en el napolitano donde el disminuido de la
 * escala sonaría a error, y el bucle puede girar con una dominante de medio
 * compás. Todo queda escrito en el plan (`harmony`), que es lo que leen el
 * bajo, los acordes, la melodía y quien recompone una parte después.
 */

import type { Rng } from './rng';

/**
 * - `mayor`: tríada mayor aunque la escala la dé menor (el V de un tono menor).
 * - `b2`: napolitano, la mayor de un semitono sobre la tónica en vez del ii°.
 */
export type ChordColor = 'mayor' | 'b2';

/** Un acorde del bucle armónico. */
export interface PlanChord {
  /** Compás del bucle (desde 0) y tiempo dentro del compás donde entra. */
  bar: number;
  beat: number;
  /** Grado de la escala (0 = tónica). */
  degree: number;
  color?: ChordColor;
  /** Semitonos sobre la tónica: raíz, tercera, quinta y, si las hay, séptima y novena. */
  tones: number[];
}

/** El bucle armónico entero; se repite cada `bars` compases. */
export interface Harmony {
  bars: number;
  chords: readonly PlanChord[];
}

const mod12 = (x: number): number => ((x % 12) + 12) % 12;

/** Semitono (relativo a la tónica, sin límite de octava) del grado `degree` de la escala. */
export function degreePc(scale: readonly number[], degree: number): number {
  const n = scale.length;
  return scale[((degree % n) + n) % n]! + 12 * Math.floor(degree / n);
}

/** El acorde que suena en ese tiempo (en beats desde que arranca el bucle; compases de 4). */
export function chordAtBeat(h: Harmony, beat: number): PlanChord {
  const pos = beat - Math.floor(beat / (h.bars * 4)) * h.bars * 4 + 1e-6;
  let found = h.chords[0]!;
  for (const c of h.chords) if (c.bar * 4 + c.beat <= pos) found = c;
  return found;
}

/**
 * La armonía de una sección. El Final cambia su último compás por la tónica:
 * el bucle está escrito para no parar nunca (casi siempre acaba en un acorde
 * que pide otra vuelta) y un tema no puede despedirse a medio camino.
 */
export function sectionHarmony(h: Harmony, melodyScale: readonly number[], kind: string, bars: number): Harmony {
  if (kind !== 'outro') return h;
  const home = h.chords.find((c) => c.degree === 0 && !c.color)?.tones ?? spell(harmonyScale(melodyScale), 0, undefined, false, false);
  const chords: PlanChord[] = [];
  for (let b = 0; b < bars - 1; b++) for (const c of h.chords) if (c.bar === b % h.bars) chords.push({ ...c, bar: b });
  chords.push({ bar: bars - 1, beat: 0, degree: 0, tones: home });
  return { bars, chords };
}

/** La escala que rige mientras suena un acorde prestado: su nota ajena sustituye a la de la escala. */
export function scaleUnder(scale: readonly number[], chord: PlanChord): number[] {
  if (chord.color === 'mayor') {
    const third = mod12(chord.tones[1]!);
    return [...new Set(scale.map((s) => (s === mod12(third - 1) ? third : s)))].sort((a, b) => a - b);
  }
  if (chord.color === 'b2') return [...new Set(scale.map((s) => (s === 2 ? 1 : s)))].sort((a, b) => a - b);
  return [...scale];
}

/** ¿Es una tríada estable (quinta justa)? Las aumentadas y disminuidas de una escala menor suenan a error en estos géneros. */
function isStable(tones: readonly number[]): boolean {
  return mod12(tones[2]! - tones[0]!) === 7;
}

const MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10];
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];

/**
 * La escala de la que salen los acordes. Una pentatónica o la de blues son
 * escalas de melodía: apilar terceras sobre sus cinco o seis notas da grupos
 * que no son acordes, y su «cuarto grado» es la b5 (el bucle se iba a un
 * tritono). Los acordes —y el bajo que los toca— salen del modo de siete
 * notas al que pertenecen; la melodía sigue en la suya.
 */
export function harmonyScale(scale: readonly number[]): readonly number[] {
  if (scale.length === 7) return scale;
  return scale.includes(4) && !scale.includes(3) ? MAJOR_SCALE : MINOR_SCALE;
}

export interface HarmonyTaste {
  /** Probabilidad de que un v que resuelve en la tónica se vuelva V mayor. */
  dominant: number;
  /** Probabilidad de girar el bucle con una dominante en su último medio compás. */
  turnaround: number;
  sevenths: number;
  ninths: number;
}

function spell(scale: readonly number[], degree: number, color: ChordColor | undefined, seventh: boolean, ninth: boolean): number[] {
  if (color === 'b2') return seventh ? [1, 5, 8, 12] : [1, 5, 8];
  const root = degreePc(scale, degree);
  const third = color === 'mayor' ? root + 4 : degreePc(scale, degree + 2);
  const tones = [root, third, degreePc(scale, degree + 4)];
  const sev = degreePc(scale, degree + 6);
  // La 7.ª mayor sobre un acorde menor es de película de espías, no de estos géneros.
  if (seventh && (sev - root === 10 || third - root === 4)) tones.push(sev);
  const nin = degreePc(scale, degree + 8);
  // La novena solo si es mayor: la b9 choca con la raíz del bajo.
  if (ninth && nin - root === 14) tones.push(nin);
  return tones;
}

/** ¿Se puede tocar este bucle en esta escala sin tríadas rotas (contando los préstamos)? */
export function loopFits(melodyScale: readonly number[], degrees: readonly number[]): boolean {
  const scale = harmonyScale(melodyScale);
  // El napolitano es un color de paso: si ocupa más de un compás de cada cuatro,
  // el tema ya no está en esta escala (está en frigio) y sus notas la contradicen.
  if (degrees.filter((d) => neapolitan(scale, d)).length > degrees.length / 4) return false;
  return degrees.every((d) => isStable(spell(scale, d, neapolitan(scale, d) ? 'b2' : undefined, false, false)));
}

function neapolitan(scale: readonly number[], degree: number): boolean {
  return scale.length === 7 && degree === 1 && scale[1] === 2 && scale[2] === 3 && scale[5] === 8;
}

/**
 * Viste una progresión de grados. Con `explicit` (la pidió el usuario) se toca
 * tal cual, sin préstamos ni giros: solo las extensiones del género.
 */
export function buildHarmony(melodyScale: readonly number[], degrees: readonly number[], taste: HarmonyTaste, rng: Rng, explicit: boolean): Harmony {
  const scale = harmonyScale(melodyScale);
  const seventh = rng.chance(taste.sevenths);
  const ninth = rng.chance(taste.ninths);
  const borrow = rng.chance(taste.dominant);
  const turn = rng.chance(taste.turnaround);
  const minorFive = scale.length === 7 && scale[2] === 3 && scale[4] === 7 && scale[6] === 10 && scale[1] === 2;
  const chords: PlanChord[] = degrees.map((degree, bar) => {
    const next = degrees[(bar + 1) % degrees.length]!;
    let color: ChordColor | undefined;
    if (!explicit && neapolitan(scale, degree) && next !== 4) color = 'b2';
    if (!explicit && borrow && minorFive && degree === 4 && next === 0) color = 'mayor';
    return { bar, beat: 0, degree, ...(color ? { color } : null), tones: spell(scale, degree, color, seventh, ninth) };
  });
  const last = degrees[degrees.length - 1]!;
  const fiveFits = scale.length === 7 && (minorFive || isStable(spell(scale, 4, undefined, false, false)));
  // El giro: la última mitad del bucle anuncia la vuelta a la tónica. Solo si
  // el bucle vuelve de verdad a ella y no estaba ya en la dominante.
  if (!explicit && turn && fiveFits && degrees[0] === 0 && last !== 4 && last !== 6 && degrees.length >= 4) {
    const color = minorFive ? ('mayor' as const) : undefined;
    chords.push({ bar: degrees.length - 1, beat: 2, degree: 4, ...(color ? { color } : null), tones: spell(scale, 4, color, seventh, false) });
  }
  return { bars: degrees.length, chords };
}

/**
 * Conducción de voces: entre todas las inversiones (cerradas y abiertas) se
 * elige la que menos mueve cada voz respecto al acorde anterior sin alejarse
 * del registro del género ni amontonar segundas en el grave.
 */
export function voiceLead(prev: readonly number[] | null, tones: readonly number[], keyRoot: number, center: number): number[] {
  // Con novena, la raíz la lleva el bajo: cuatro voces bastan y no embarran.
  const pcs = [...new Set((tones.length >= 5 ? tones.slice(1) : tones).map((t) => mod12(t + keyRoot)))];
  let best: number[] = [];
  let bestCost = Infinity;
  for (let inv = 0; inv < pcs.length; inv++) {
    for (const drop of [false, true]) {
      for (let base = center - 18; base <= center + 6; base++) {
        if (mod12(base) !== pcs[inv]) continue;
        let notes = [base];
        for (let i = 1; i < pcs.length; i++) {
          let k = notes[i - 1]! + 1;
          while (mod12(k) !== pcs[(inv + i) % pcs.length]) k++;
          notes.push(k);
        }
        // Drop 2: la segunda voz desde arriba baja una octava (voicing abierto).
        if (drop) {
          if (notes.length < 4) continue;
          notes[notes.length - 2]! -= 12;
          notes = notes.sort((a, b) => a - b);
        }
        const lo = notes[0]!;
        const hi = notes[notes.length - 1]!;
        let cost = Math.abs((lo + hi) / 2 - center) * (prev ? 0.3 : 1) + (hi - lo) * 0.04 + (drop ? 0.4 : 0);
        for (let i = 1; i < notes.length; i++) {
          const gap = notes[i]! - notes[i - 1]!;
          if (gap === 1) cost += 6;
          else if (gap < 4 && notes[i - 1]! < 53) cost += 2;
        }
        if (prev) cost += (notes.reduce((s, n) => s + Math.min(...prev.map((p) => Math.abs(p - n))), 0) / notes.length) * 1.6 + Math.abs(hi - prev[prev.length - 1]!) * 0.25;
        if (cost < bestCost) {
          bestCost = cost;
          best = notes;
        }
      }
    }
  }
  return best;
}
