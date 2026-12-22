/**
 * Lo que se recuerda del Autotune que se pone solo. Es del EQUIPO y del
 * cantante, no del proyecto: por eso va en `localStorage` y no en el `.orbit`.
 *
 * - la preferencia «Ponerme Autotune al escucharme o grabar» (encendida de fábrica);
 * - el tipo de voz elegido en la vista Simple: una voz grave lo es en todos los
 *   temas, y volver a elegirlo cada vez es justo lo que hacía sonar raro;
 * - en qué pistas ya hubo un Autotune: si ahora no está, lo quitó el usuario, y
 *   no se vuelve a poner solo aunque reabra el proyecto otro día.
 */

import { create } from 'zustand';

const ENABLED_KEY = 'orbit.autotune.auto';
const RANGE_KEY = 'orbit.autotune.voice';
const SEEN_KEY = 'orbit.autotune.seen';
/** Pistas recordadas; las más viejas salen primero. */
export const MAX_SEEN = 400;

function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // Sin almacenamiento, vale para esta sesión.
  }
}

/** 0 Aguda · 1 Media · 2 Grave (perilla `range`); otra cosa = no se recuerda nada. */
export function parseVoiceRange(raw: string | null): number | null {
  return raw === '0' || raw === '1' || raw === '2' ? Number(raw) : null;
}

export function parseSeen(raw: string | null): string[] {
  try {
    const list: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string').slice(-MAX_SEEN) : [];
  } catch {
    return [];
  }
}

export const useAutoTunePrefs = create<{ enabled: boolean; voiceRange: number | null }>(() => ({
  enabled: read(ENABLED_KEY) !== 'off',
  voiceRange: parseVoiceRange(read(RANGE_KEY)),
}));

export function setAutoTuneEnabled(enabled: boolean): void {
  useAutoTunePrefs.setState({ enabled });
  write(ENABLED_KEY, enabled ? 'on' : 'off');
}

export function rememberVoiceRange(range: number): void {
  const voiceRange = parseVoiceRange(String(range));
  if (voiceRange === null) return;
  useAutoTunePrefs.setState({ voiceRange });
  write(RANGE_KEY, String(voiceRange));
}

const seen = new Set<string>(parseSeen(read(SEEN_KEY)));

export function hasSeenAutotune(key: string): boolean {
  return seen.has(key);
}

/** Quitarlo no fue una decisión (se deshizo de paso): puede volver a ponerse solo. */
export function forgetAutotuneSeen(key: string): void {
  if (seen.delete(key)) write(SEEN_KEY, JSON.stringify([...seen]));
}

export function markAutotuneSeen(key: string): void {
  if (seen.has(key)) return;
  seen.add(key);
  while (seen.size > MAX_SEEN) seen.delete(seen.values().next().value!);
  write(SEEN_KEY, JSON.stringify([...seen]));
}
