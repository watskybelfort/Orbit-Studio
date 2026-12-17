/**
 * Banco del time-stretch de clips de audio: cuánto cuesta el motor de grains
 * por segundo de audio con N clips estirados y transpuestos sonando a la vez.
 *
 * Reproduce el caso que se midió en vivo por CDP: loops de la librería
 * cuadrados a 141 BPM y transportados +2 semitonos. El loop es sintético y
 * determinista (bombo, caja de ruido, hat y un acorde sostenido) para que el
 * número no dependa de ningún archivo.
 *
 *   npx tsx packages/engine/bench/stretch-bench.ts [clips] [segundos] [modo]
 *
 * `modo`: `inline` (la búsqueda WSOLA dentro de `process()`, como antes),
 * `plan` (las alineaciones precalculadas fuera, el camino nuevo) o `ambos`
 * (por defecto). No es un test: no está en `package.json` y no falla nunca;
 * imprime ms de CPU por segundo de audio, que es lo que se compara.
 */

import { createEmptyProject } from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import { serveStretchRequests, type StretchSource } from '../src/render/stretch-plan';
import { stretchTransients } from '../src/render/stretch';

const SR = 48000;
const SRC_SR = 44100;
const LOOP_BPM = 128;
const PROJECT_BPM = 141;

/** Un loop de 4 compases a 128 BPM: lo que trae una librería. */
function loop(seed0: number): { left: Float32Array; right: Float32Array } {
  const beats = 16;
  const n = Math.round((beats * 60 * SRC_SR) / LOOP_BPM);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  let seed = seed0 >>> 0;
  const noise = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };
  const per = (60 * SRC_SR) / LOOP_BPM;
  for (let i = 0; i < n; i++) {
    const t = i / SRC_SR;
    const pad =
      0.05 * Math.sin(2 * Math.PI * 220 * t) +
      0.04 * Math.sin(2 * Math.PI * 277.18 * t + 0.3) +
      0.035 * Math.sin(2 * Math.PI * 329.63 * t + 0.9);
    left[i] = pad;
    right[i] = pad * 0.93;
  }
  for (let b = 0; b < beats; b++) {
    const at = Math.round(b * per);
    // Bombo en cada negra.
    for (let i = 0; i < 0.2 * SRC_SR && at + i < n; i++) {
      const t = i / SRC_SR;
      const hz = 48 + 120 * Math.exp(-t * 30);
      const v = 0.6 * Math.exp(-t * 14) * Math.sin(2 * Math.PI * hz * t);
      left[at + i] = left[at + i]! + v;
      right[at + i] = right[at + i]! + v;
    }
    // Caja en 2 y 4.
    if (b % 2 === 1) {
      for (let i = 0; i < 0.12 * SRC_SR && at + i < n; i++) {
        const v = 0.3 * Math.exp(-i / (0.03 * SRC_SR)) * noise();
        left[at + i] = left[at + i]! + v;
        right[at + i] = right[at + i]! + v * 0.8;
      }
    }
    // Hat en las corcheas.
    const hat = at + Math.round(per / 2);
    for (let i = 0; i < 0.03 * SRC_SR && hat + i < n; i++) {
      const v = 0.12 * Math.exp(-i / (0.006 * SRC_SR)) * noise();
      left[hat + i] = left[hat + i]! + v * 0.7;
      right[hat + i] = right[hat + i]! + v;
    }
  }
  return { left, right };
}

/**
 * El proyecto compilado con los clips puestos a mano: el motor no edita
 * proyectos (regla 6), así que en vez de `applyCommand` se rellena
 * `audioClips` directamente, con la forma que da `compileProject`.
 */
function buildProject(clips: number, seconds: number) {
  const p = createEmptyProject('Banco stretch');
  p.tempo = PROJECT_BPM;
  const compiled = compileProject(p, { mode: 'song' });
  const beats = Math.ceil((seconds * PROJECT_BPM) / 60);
  compiled.lengthBeats = Math.max(compiled.lengthBeats, beats);
  const sources = new Map<string, StretchSource>();
  const tracks = Math.max(1, compiled.mixer.length - 1);
  compiled.audioClips = [];
  for (let c = 0; c < clips; c++) {
    const id = `loop-${c}`;
    const { left, right } = loop(0x1234 + c * 7919);
    sources.set(id, { left, right, rate: SRC_SR, transients: stretchTransients(left, right, SRC_SR) });
    for (let at = 0; at < beats; at += 16) {
      compiled.audioClips.push({
        start: at,
        length: 16,
        sampleId: id,
        offset: 0,
        gain: 1,
        mixerTrack: 1 + (c % tracks),
        stretch: true,
        pitch: 2,
      });
    }
  }
  return { compiled, sources };
}

function run(clips: number, seconds: number, mode: 'inline' | 'plan'): { msPerSec: number; hash: number } {
  const { compiled, sources } = buildProject(clips, seconds);
  const core = new KernelCore(SR);
  for (const [id, s] of sources) {
    core.handleMessage({
      type: 'loadSample',
      sampleId: id,
      left: s.left,
      right: s.right,
      sampleRate: s.rate,
      transients: s.transients,
    });
  }
  core.handleMessage({ type: 'snapshot', project: compiled });
  if (mode === 'plan') serveStretchRequests(core, sources);
  else core.takeStretchRequest();
  core.handleMessage({ type: 'play', fromBeat: 0 });
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  const blocks = Math.ceil((seconds * SR) / MAX_BLOCK);
  let hash = 0;
  const t0 = performance.now();
  for (let b = 0; b < blocks; b++) {
    core.process(l, r, MAX_BLOCK);
    hash = (hash + l[7]! * 1e6 + r[100]! * 3e5) % 1e9;
  }
  const ms = performance.now() - t0;
  core.dispose();
  return { msPerSec: ms / seconds, hash };
}

const clips = Number(process.argv[2] ?? 6);
const seconds = Number(process.argv[3] ?? 20);
const mode = process.argv[4] ?? 'ambos';
const modes: ('inline' | 'plan')[] = mode === 'ambos' ? ['inline', 'plan'] : [mode as 'inline' | 'plan'];
// Una vuelta de calentamiento por modo (JIT), y la medida es la mejor de tres.
for (const m of modes) {
  run(clips, 2, m);
  let best = Infinity;
  let hash = 0;
  for (let k = 0; k < 3; k++) {
    const res = run(clips, seconds, m);
    if (res.msPerSec < best) best = res.msPerSec;
    hash = res.hash;
  }
  console.log(
    `${m.padEnd(6)} · ${clips} clips a la vez · ${seconds} s · ${best.toFixed(1)} ms de CPU por s de audio ` +
      `(${((best / 1000) * 100).toFixed(1)} % de un núcleo) · huella ${hash.toFixed(3)}`,
  );
}
