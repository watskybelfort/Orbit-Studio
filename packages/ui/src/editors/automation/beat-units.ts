/**
 * Inicio y longitud de un clip de automatización, dichos de forma legible.
 *
 * El panel enseñaba «Inicio 0.00 B / Longitud 4.00 B» y nadie sabía qué era la
 * «B» (son tiempos, beats). Ahora el número lleva su unidad en palabras y, al
 * lado, lo mismo en compases: «compás 2 · tiempo 3», «1 compás» (crítico
 * ronda 2, N-09).
 *
 * Puro: `test/automation-beat-units.test.ts`.
 */

import { formatNumber, tr } from '@orbit/core';

/** Unidad del número del campo (tiempos = beats, negras en 4/4). */
export function beatUnit(): string {
  return tr('tiempos', 'beats');
}

/** 1.5 → «1,5» (en inglés, «1.5»), 2 → «2», 0.25 → «0,25». */
function num(value: number): string {
  return formatNumber(value, 2, { trim: true });
}

/** Posición en tiempos (desde 0) → «compás 2 · tiempo 3» (contando desde 1). */
export function barBeatPosition(beats: number, beatsPerBar: number): string {
  const per = beatsPerBar > 0 ? beatsPerBar : 4;
  const safe = Math.max(0, beats);
  const bar = Math.floor(safe / per + 1e-9);
  const beat = safe - bar * per;
  return tr(`compás ${bar + 1} · tiempo ${num(beat + 1)}`, `bar ${bar + 1} · beat ${num(beat + 1)}`);
}

/** Duración en tiempos → «1 compás», «2 compases y 1 tiempo», «3 tiempos». */
export function barBeatLength(beats: number, beatsPerBar: number): string {
  const per = beatsPerBar > 0 ? beatsPerBar : 4;
  const safe = Math.max(0, beats);
  const bars = Math.floor(safe / per + 1e-9);
  const rest = Math.round((safe - bars * per) * 100) / 100;
  const barText = bars === 1 ? tr('1 compás', '1 bar') : tr(`${bars} compases`, `${bars} bars`);
  const beatText = rest === 1 ? tr('1 tiempo', '1 beat') : tr(`${num(rest)} tiempos`, `${num(rest)} beats`);
  if (bars === 0) return beatText;
  if (rest === 0) return barText;
  return tr(`${barText} y ${beatText}`, `${barText} and ${beatText}`);
}
