/** A qué nota está un sample de una sola altura (un 808, un bajo, una campana), para proponerla como nota original. */

import { detectPitchYin } from './pitch-yin';

/** El golpe del principio de un 808 baja de altura: no es su nota. */
const SKIP_SECONDS = 0.06;
const LOOK_SECONDS = 2;

/**
 * La nota MIDI (con decimales) que más suena, o null si no hay una clara. Es una propuesta: quien la aplica es una
 * persona que la está oyendo.
 */
export function detectRootNote(left: Float32Array, right: Float32Array, sampleRate: number): number | null {
  const from = Math.min(Math.round(SKIP_SECONDS * sampleRate), left.length >> 2);
  const mono = new Float32Array(Math.min(left.length - from, Math.round(LOOK_SECONDS * sampleRate)));
  for (let i = 0; i < mono.length; i++) mono[i] = (left[from + i]! + right[from + i]!) / 2;
  const track = detectPitchYin(mono, sampleRate, { minHz: 25, maxHz: 1200 });
  const heard: number[] = [];
  for (let i = 0; i < track.f0.length; i++) {
    if (track.f0[i]! > 0 && track.confidence[i]! > 0.8) heard.push(69 + 12 * Math.log2(track.f0[i]! / 440));
  }
  if (heard.length < Math.max(4, track.f0.length * 0.3)) return null;
  heard.sort((a, b) => a - b);
  const middle = heard[heard.length >> 1]!;
  // Si se mueve (un riser, un acorde), la del medio no es la nota de nada.
  const steady = heard.filter((m) => Math.abs(m - middle) < 0.5).length;
  return steady >= heard.length * 0.6 ? middle : null;
}
