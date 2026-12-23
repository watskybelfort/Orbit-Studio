/**
 * Los redobles en pantalla (PRO-05), sin React: qué se pinta en cada paso, cómo se
 * dicen, los que ya vienen hechos y lo que pide la rueda. Las notas y sus golpes son
 * de core (`model/note-repeat.ts`).
 */

import { formatNumber, formatPercent, formatUnit, nextRepeatHits, repeatHits, repeatOf, tr, withRepeat, type Note, type NoteRepeat, type RepeatChange } from '@orbit/core';
import { STEP, stepIndexOf } from '../rack/steps';

/** Un golpe dentro de su paso: dónde empieza, cuánto ocupa y cuánto suena, de 0 a 1. */
export interface RollBar {
  left: number;
  width: number;
  level: number;
}

/** Las rayas de cada paso con redoble: un tresillo en dos pasos pinta las suyas en los dos. */
export function rollBars(notes: readonly Note[], steps: number): Map<number, RollBar[]> {
  const out = new Map<number, RollBar[]>();
  for (const n of notes) {
    if (!repeatOf(n)) continue;
    const base = stepIndexOf(n);
    for (const hit of repeatHits(n, notes)) {
      const at = base + (hit.start - n.start) / STEP;
      const cell = Math.floor(at + 1e-6);
      if (cell < 0 || cell >= steps) break;
      const left = Math.max(0, at - cell);
      const bars = out.get(cell) ?? [];
      bars.push({ left, width: Math.min(1 - left, (hit.duration / STEP) * 0.72), level: hit.velocity });
      out.set(cell, bars);
    }
  }
  return out;
}

/** El paso cuyo redoble pasa por `step`, si no hay uno escrito justo ahí. */
export function rollingOver(notes: readonly Note[], step: number): Note | undefined {
  return notes.find((n) => repeatOf(n) !== null && stepIndexOf(n) < step && (stepIndexOf(n) + n.duration / STEP) - step > 1e-6);
}

/** Un paso del rack con ese redoble. Con un solo golpe vuelve a ocupar un paso: más largo sería melodía. */
export function stepWithRoll(note: Note, change: RepeatChange): Note {
  const next = withRepeat(note, change);
  return next.repeat ? next : { ...next, duration: Math.min(next.duration, STEP) };
}

/** Lo que ocupa un redoble, en pasos si cae justo. */
function spanText(beats: number): string {
  const steps = beats / STEP;
  if (Math.abs(steps - 1) < 1e-3) return tr('1 paso', '1 step');
  if (Math.abs(steps - Math.round(steps)) < 1e-3) return tr(`${Math.round(steps)} pasos`, `${Math.round(steps)} steps`);
  return `${formatNumber(beats, 2)} beats`;
}

/** «3 golpes en 2 pasos». */
export function rollText(note: Pick<Note, 'repeat' | 'slide' | 'duration'>): string {
  const r = repeatOf(note);
  if (!r) return tr('Un golpe', 'One hit');
  return tr(`${r.hits} golpes en ${spanText(note.duration)}`, `${r.hits} hits in ${spanText(note.duration)}`);
}

/** «Fuerza +50 %», o que no cambia. */
export function rampText(ramp: number): string {
  if (Math.abs(ramp) < 0.005) return tr('Igual de fuertes', 'Even');
  return ramp > 0 ? tr(`Sube ${formatPercent(ramp)}`, `Rises ${formatPercent(ramp)}`) : tr(`Baja ${formatPercent(-ramp)}`, `Falls ${formatPercent(-ramp)}`);
}

export const pitchText = (semitones: number): string => formatUnit(semitones, 'st', 0, { signed: true });

export interface ReadyRoll extends Required<NoteRepeat> {
  id: string;
  name: string;
  duration: number;
}

/** Los que más salen en un beat de trap. Primero los que se oyen como golpes; el último ya zumba. */
export const READY_ROLLS: readonly ReadyRoll[] = [
  { id: 'triplet', name: tr('Tresillo', 'Triplet'), hits: 3, duration: 0.5, ramp: 0, pitch: 0 },
  { id: 'double', name: tr('Doble', 'Double'), hits: 2, duration: 0.25, ramp: 0, pitch: 0 },
  { id: 'fast-triplet', name: tr('Tresillo rápido', 'Fast triplet'), hits: 3, duration: 0.25, ramp: 0, pitch: 0 },
  { id: 'build', name: tr('Que sube', 'Building'), hits: 8, duration: 1, ramp: 0.7, pitch: 0 },
  { id: 'drop', name: tr('Que cae', 'Falling'), hits: 6, duration: 1, ramp: -0.4, pitch: -12 },
  { id: 'buzz', name: tr('Zumbido', 'Buzz'), hits: 8, duration: 0.5, ramp: 0.5, pitch: 0 },
];

export function isReady(note: Note, ready: ReadyRoll): boolean {
  const r = repeatOf(note);
  return !!r && r.hits === ready.hits && r.ramp === ready.ramp && r.pitch === ready.pitch && Math.abs(note.duration - ready.duration) < 1e-6;
}

/** Cada clic de rueda cambia la rampa esto. */
const RAMP_STEP = 0.25;

/** Lo que pide la rueda sobre un paso: golpes, o con Mayús la fuerza de un redoble que ya hay. */
export function wheelChange(note: Note, dir: 1 | -1, ramp: boolean): RepeatChange | null {
  const r = repeatOf(note);
  if (ramp) return r && { ramp: Math.min(1, Math.max(-1, Math.round((r.ramp + dir * RAMP_STEP) / RAMP_STEP) * RAMP_STEP)) };
  return { hits: nextRepeatHits(r?.hits ?? 1, dir) };
}

/** Un clic de rueda de ratón son 100 px; un trackpad manda decenas de eventos pequeños. */
const NOTCH_PX = 60;

/** Junta el recorrido de la rueda y dice cuándo es un clic: 1 hacia arriba, -1 hacia abajo, 0 aún no. */
export class WheelNotches {
  private sum = 0;
  private at = -Infinity;

  push(e: { deltaX: number; deltaY: number; deltaMode: number; timeStamp: number }): 1 | -1 | 0 {
    // Con Mayús, Chromium manda la rueda en horizontal.
    const px = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1);
    if (e.timeStamp - this.at > 300 || px * this.sum < 0) this.sum = 0;
    this.at = e.timeStamp;
    this.sum += px;
    if (Math.abs(this.sum) < NOTCH_PX) return 0;
    const dir = this.sum < 0 ? 1 : -1;
    this.sum = 0;
    return dir;
  }
}
