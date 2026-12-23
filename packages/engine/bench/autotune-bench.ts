/**
 * Banco del Autotune: cuántos saltos de corrección y cuántos clics deja en una
 * voz. Las cifras de la v3.24 salieron de un guion que no se guardó y no se
 * podían repetir (V24-32). La voz es sintética y determinista —la misma de los
 * tests—, así que dos versiones se comparan con la misma toma.
 *
 *   npx tsx packages/engine/bench/autotune-bench.ts [semillas]
 *
 * - **Salto**: la corrección (salida − entrada) se mueve más de medio semitono
 *   entre dos lecturas seguidas SIN cambiar de nota: es el gorgoteo. Cambiar de
 *   nota es su trabajo, y va en su columna.
 * - **Clic**: un escalón de la salida, medido en su segunda diferencia, que pasa
 *   del cuádruple del mayor que trae la voz de entrada en esos 20 ms.
 * - **Error**: distancia mediana de la nota que sale a la escala, en cents.
 *
 * No es un test: imprime y no falla nunca.
 */

import { AUTOTUNE_PRESETS, AUTOTUNE_SCALES } from '@orbit/core';
import { AutotuneUnit } from '../src/dsp/autotune';
import { melody, rap, voice, type Voice } from '../test/autotune-voz';

const SR = 48000;
const BLOCK = 128;
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const seeds = Math.max(1, Number(process.argv[2]) || 6);

interface Tally {
  jumps: number;
  notes: number;
  clicks: number;
  cents: number[];
  seconds: number;
}

/** El mayor escalón de cada tramo de 20 ms. */
function steps(x: Float32Array): Float32Array {
  const span = Math.round(SR * 0.02);
  const out = new Float32Array(Math.ceil(x.length / span));
  for (let i = 2; i < x.length; i++) {
    const w = Math.floor(i / span);
    out[w] = Math.max(out[w]!, Math.abs(x[i]! - 2 * x[i - 1]! + x[i - 2]!));
  }
  return out;
}

function measure({ x, truth }: Voice, params: Readonly<Record<string, number>>, into: Tally): void {
  const unit = new AutotuneUnit(SR);
  unit.setParams({ root: 9, scale: AUTOTUNE_SCALES.indexOf('Menor natural'), ...params });
  const out = new Float32Array(x.length);
  const l = new Float32Array(BLOCK);
  const r = new Float32Array(BLOCK);
  const points = new Float32Array(256);
  let before = NaN;
  let note = NaN;
  for (let at = 0; at + BLOCK <= x.length; at += BLOCK) {
    l.set(x.subarray(at, at + BLOCK));
    r.set(l);
    unit.process(l, r, BLOCK);
    out.set(l, at);
    const count = unit.readPitch(points);
    for (let j = 0; j < count; j++) {
      const voiced = points[4 * j + 3]! > 0;
      const correction = points[4 * j + 2]! - points[4 * j]!;
      const target = Math.round(points[4 * j + 1]!);
      if (voiced && !Number.isNaN(before)) {
        if (target !== note) into.notes++;
        else if (Math.abs(correction - before) > 0.5) into.jumps++;
      }
      before = voiced ? correction : NaN;
      note = target;
      if (!voiced) continue;
      const degree = (((points[4 * j + 2]! - 69) % 12) + 12) % 12;
      into.cents.push(100 * Math.min(...[...MINOR, 12].map((d) => Math.abs(d - degree))));
    }
  }
  const [clean, wet] = [steps(x), steps(out)];
  const late = Math.round(unit.latency / (SR * 0.02));
  const floor = Math.max(...clean) * 0.05;
  // El último tramo no: ahí la salida se acaba a media vocal porque se acaba la toma.
  for (let w = 0; w < wet.length - 2; w++) {
    let ref = floor;
    for (let d = -2; d <= 2; d++) ref = Math.max(ref, clean[w - late + d] ?? 0);
    if (wet[w]! > 4 * ref) into.clicks++;
  }
  into.seconds += truth.reduce((a, m) => a + (Number.isNaN(m) ? 0 : 1), 0) / SR;
}

console.log(`voz sintética, ${seeds} tomas por caso, La menor\n`);
console.log('toma    estilo          saltos/s    notas/s   clics/toma   error (cents)');
for (const [kind, make] of [['rap', (s: number) => rap(50, 40, s)], ['canto', (s: number) => melody(57, 14, s)]] as const) {
  for (const { id, params } of AUTOTUNE_PRESETS.filter((p) => p.params['transpose'] === 0)) {
    const tally: Tally = { jumps: 0, notes: 0, clicks: 0, cents: [], seconds: 0 };
    for (let seed = 1; seed <= seeds; seed++) measure(voice(SR, make(seed), { seed }), params, tally);
    const median = tally.cents.sort((a, b) => a - b)[tally.cents.length >> 1] ?? NaN;
    console.log(
      `${kind.padEnd(7)} ${id.padEnd(15)} ${(tally.jumps / tally.seconds).toFixed(1).padStart(8)} ${(tally.notes / tally.seconds).toFixed(1).padStart(10)} ${(tally.clicks / seeds).toFixed(2).padStart(12)} ${median.toFixed(1).padStart(15)}`,
    );
  }
}
