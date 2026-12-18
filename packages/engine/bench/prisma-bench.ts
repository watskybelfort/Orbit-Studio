/**
 * Banco de Prisma: cuánto cuesta una voz de cada preset del catálogo, en ms de
 * CPU por segundo de audio. Es el instrumento que manda en la CPU de un beat
 * (~80 % en el trap de la auditoría del 17-12-2026), y la cifra de la v3.22
 * («Prisma ×1,7») no tenía un banco en el repo con el que repetirla.
 *
 *   npx tsx packages/engine/bench/prisma-bench.ts [filtro] [segundos] [rondas]
 *
 * `filtro`: subcadena del id del preset (por defecto, todos). Cada voz se
 * dispara en C4 a velocidad 0,8, se sostiene `segundos` (2 por defecto) y se
 * suelta; se renderiza hasta que muere o 4 s de cola como mucho. Lo mismo que
 * hace el kernel, sin el kernel: `createVoice` + `renderInto` por bloques de
 * 128, para que el número sea de Prisma y no del resto. Cada preset se mide
 * `rondas` veces (5 por defecto) y vale la mediana; antes, una ronda de
 * calentamiento del catálogo entero.
 *
 * No es un test: no está en `package.json` y no falla nunca. Imprime el
 * commit y la carga de la máquina junto a los números, porque los absolutos
 * solo se comparan en la misma máquina y con la misma carga (en la auditoría
 * se vio derivar un ×3 entre dos mediciones de stretch-bench).
 */

import { execSync } from 'node:child_process';
import { cpus, loadavg } from 'node:os';
import { PRISMA_PRESETS, prismaPresetParams, type PrismaPreset } from '@orbit/core';
import { createVoice, type PrismaDef } from '../src/dsp/voices';

const SR = 48000;
const BLOCK = 128;
const KEY = 60;
const VELOCITY = 0.8;
const MAX_TAIL_SEC = 4;

const filter = process.argv[2] ?? '';
const holdSec = Number(process.argv[3] ?? 2);
const rounds = Math.max(1, Number(process.argv[4] ?? 5));

function defOf(p: PrismaPreset): PrismaDef {
  return {
    layers: p.layers.map((l) => ({ ...l, params: { ...l.params } })),
    macros: p.macros.map((m) => ({ targets: m.targets.map((t) => ({ ...t })) })),
  };
}

const outL = new Float32Array(BLOCK);
const outR = new Float32Array(BLOCK);
const gains = Float64Array.of(0.7, 0.7);
const ctx = { sr: SR, samples: new Map(), scratchL: new Float32Array(BLOCK), scratchR: new Float32Array(BLOCK) };

/** Renderiza una nota; devuelve [ms de CPU, segundos de audio]. */
function renderNote(p: PrismaPreset): [number, number] {
  const params = prismaPresetParams(p);
  const def = defOf(p);
  const t0 = performance.now();
  const voice = createVoice('prisma', 0, KEY, 0, VELOCITY, params, ctx, undefined, undefined, def);
  const hold = Math.round((holdSec * SR) / BLOCK);
  const tail = Math.round((MAX_TAIL_SEC * SR) / BLOCK);
  let blocks = 0;
  for (let b = 0; b < hold; b++, blocks++) {
    outL.fill(0);
    outR.fill(0);
    voice.renderInto(outL, outR, 0, BLOCK, gains);
  }
  voice.noteOff();
  for (let b = 0; b < tail; b++) {
    outL.fill(0);
    outR.fill(0);
    blocks++;
    if (!voice.renderInto(outL, outR, 0, BLOCK, gains)) break;
  }
  voice.dispose();
  return [performance.now() - t0, (blocks * BLOCK) / SR];
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

let commit = '?';
try {
  commit = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
} catch {
  // Fuera de un checkout: sin commit.
}
const presets = PRISMA_PRESETS.filter((p) => p.id.includes(filter));
// `loadavg` no existe en Windows (da ceros): ahí se dice que no se sabe.
const load = loadavg();
const loadText = load.every((x) => x === 0) ? 'n/d' : load.map((x) => x.toFixed(2)).join(' ');
console.log(
  `prisma-bench · commit ${commit} · ${cpus()[0]?.model ?? '?'} · carga ${loadText} · ` +
    `${presets.length} presets · nota ${holdSec} s + cola · ${rounds} rondas`,
);

// Calentamiento: el JIT tiene que haber visto todos los motores antes de medir.
for (const p of presets) renderNote(p);

const rows: { id: string; msPerSec: number }[] = [];
let totalMs = 0;
let totalSec = 0;
for (const p of presets) {
  const per: number[] = [];
  let sec = 0;
  for (let r = 0; r < rounds; r++) {
    const [ms, s] = renderNote(p);
    per.push(ms / s);
    sec = s;
  }
  const m = median(per);
  rows.push({ id: p.id, msPerSec: m });
  totalMs += m * sec;
  totalSec += sec;
}
rows.sort((a, b) => b.msPerSec - a.msPerSec);
for (const r of rows) console.log(`  ${r.id.padEnd(40)} ${r.msPerSec.toFixed(2).padStart(7)} ms/s`);
console.log(`catálogo: ${(totalMs / totalSec).toFixed(2)} ms de CPU por segundo de audio y voz (media ponderada)`);
