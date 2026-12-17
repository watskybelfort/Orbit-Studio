/**
 * Medidas de calidad del time-stretch y el pitch-shift de clips de audio, y
 * los WAV para escucharlas.
 *
 *   npx tsx packages/engine/bench/stretch-quality.ts            # medidas
 *   npx tsx packages/engine/bench/stretch-quality.ts --wav antes  # + WAV en out/escucha-stretch/
 *
 * Todo pasa por el render offline de verdad (`renderProject`), a 48 kHz, con
 * fuentes de 44,1 kHz como las de la librería. Lo que se mide:
 *
 * - **modulación**: ruido blanco estirado; la energía en ventanas de 2 ms y
 *   cuánto oscila al ritmo de los grains (22 ms → 45,5 Hz). El fundido lineal
 *   entre dos grains incoherentes baja la potencia a la mitad en el centro del
 *   cruce: «aspereza» en hats, colas y respiraciones;
 * - **respuesta**: un seno de cada frecuencia, en lectura directa, estirado y
 *   transpuesto; el nivel que sale respecto al que entra;
 * - **alias**: un seno que al transponerse cae fuera de banda; lo más fuerte
 *   que aparece por debajo de 20 kHz;
 * - **costura**: un seno con un click cada 0,5 s; el salto de nivel del seno
 *   a un lado y otro de cada ataque;
 * - **loop**: un loop de batería con hats y acorde a 141 y +2 st; LUFS y pico.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createEmptyProject } from '@orbit/core';
import { compileProject } from '../src/compile';
import type { CompiledAudioClip } from '../src/protocol';
import { renderProject } from '../src/render/offline';
import { analyzeMix } from '../src/render/analysis';
import { encodeWav } from '../src/render/wav';

const SR = 48000;
const SRC = 44100;

interface Clip {
  stretch: boolean;
  pitch?: number;
  /** Segundos de salida; con stretch, la fuente se estira hasta llenarlos. */
  seconds: number;
}

function render(left: Float32Array, right: Float32Array, clip: Clip): { left: Float32Array; right: Float32Array } {
  const p = createEmptyProject('Calidad');
  p.tempo = 120;
  const c = compileProject(p, { mode: 'song' });
  const beats = clip.seconds * 2;
  c.lengthBeats = beats;
  const audio: CompiledAudioClip = {
    start: 0,
    length: beats,
    sampleId: 's',
    offset: 0,
    gain: 1,
    mixerTrack: 1,
    stretch: clip.stretch,
    ...(clip.pitch ? { pitch: clip.pitch } : {}),
  };
  c.audioClips = [audio];
  const res = renderProject(c, {
    sampleRate: SR,
    tailSeconds: 0,
    samples: new Map([['s', { left, right, rate: SRC }]]),
  });
  return { left: res.left, right: res.right };
}

const mono = (x: Float32Array): [Float32Array, Float32Array] => [x, x.slice()];

function sine(hz: number, seconds: number, amp = 0.5): Float32Array {
  const o = new Float32Array(Math.round(seconds * SRC));
  for (let i = 0; i < o.length; i++) o[i] = amp * Math.sin((2 * Math.PI * hz * i) / SRC);
  return o;
}

function whiteNoise(seconds: number, amp = 0.3, seed0 = 7): Float32Array {
  const o = new Float32Array(Math.round(seconds * SRC));
  let seed = seed0;
  for (let i = 0; i < o.length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    o[i] = amp * ((seed / 4294967296) * 2 - 1);
  }
  return o;
}

/** Barrido logarítmico 40 Hz → 20 kHz. */
function sweep(seconds: number): Float32Array {
  const o = new Float32Array(Math.round(seconds * SRC));
  const f0 = 40;
  const f1 = 20000;
  const k = Math.log(f1 / f0);
  for (let i = 0; i < o.length; i++) {
    const t = i / SRC;
    const phase = (2 * Math.PI * f0 * seconds * (Math.exp((t / seconds) * k) - 1)) / k;
    const env = Math.min(1, t / 0.02, (seconds - t) / 0.02);
    o[i] = 0.4 * env * Math.sin(phase);
  }
  return o;
}

/** Loop de batería a 128 BPM con hats en semicorcheas y un acorde. */
function drumLoop(beats: number): [Float32Array, Float32Array] {
  const per = (60 * SRC) / 128;
  const n = Math.round(beats * per);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  let seed = 0x2468;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };
  for (let i = 0; i < n; i++) {
    const t = i / SRC;
    const pad =
      0.05 * Math.sin(2 * Math.PI * 220 * t) +
      0.04 * Math.sin(2 * Math.PI * 277.18 * t + 0.3) +
      0.035 * Math.sin(2 * Math.PI * 329.63 * t + 0.9);
    left[i] = pad;
    right[i] = pad * 0.93;
  }
  // Hats: ruido con un paso alto de primer orden (lo grave fuera).
  let prevIn = 0;
  let prevOut = 0;
  for (let s = 0; s < beats * 4; s++) {
    const at = Math.round((s * per) / 4);
    const amp = s % 2 === 0 ? 0.16 : 0.09;
    for (let i = 0; i < 0.05 * SRC && at + i < n; i++) {
      const x = rnd();
      const y = 0.85 * (prevOut + x - prevIn);
      prevIn = x;
      prevOut = y;
      const v = amp * Math.exp(-i / (0.012 * SRC)) * y;
      left[at + i] = left[at + i]! + v * 0.8;
      right[at + i] = right[at + i]! + v;
    }
  }
  for (let b = 0; b < beats; b++) {
    const at = Math.round(b * per);
    for (let i = 0; i < 0.2 * SRC && at + i < n; i++) {
      const t = i / SRC;
      const v = 0.55 * Math.exp(-t * 14) * Math.sin(2 * Math.PI * (48 + 120 * Math.exp(-t * 30)) * t);
      left[at + i] = left[at + i]! + v;
      right[at + i] = right[at + i]! + v;
    }
    if (b % 2 === 1) {
      for (let i = 0; i < 0.12 * SRC && at + i < n; i++) {
        const v = 0.25 * Math.exp(-i / (0.03 * SRC)) * rnd();
        left[at + i] = left[at + i]! + v;
        right[at + i] = right[at + i]! + v * 0.85;
      }
    }
  }
  return [left, right];
}

/** Una «voz»: vocal con 12 armónicos, vibrato, una «s» y respiración. */
function voice(seconds: number): Float32Array {
  const o = new Float32Array(Math.round(seconds * SRC));
  let phase = 0;
  let seed = 99;
  for (let i = 0; i < o.length; i++) {
    const t = i / SRC;
    const note = t < seconds * 0.4 ? 220 : t < seconds * 0.8 ? 247 : 196;
    const hz = note * (1 + 0.01 * Math.sin(2 * Math.PI * 5.3 * t));
    phase += (2 * Math.PI * hz) / SRC;
    let v = 0;
    for (let k = 1; k <= 12; k++) {
      // Formantes de una «a» (~800 y ~1200 Hz).
      const f = k * hz;
      const g = 1 / k + 0.6 * Math.exp(-(((f - 800) / 200) ** 2)) + 0.4 * Math.exp(-(((f - 1200) / 250) ** 2));
      v += g * Math.sin(k * phase);
    }
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    const breath = ((seed / 4294967296) * 2 - 1) * 0.02;
    const sib = t > seconds * 0.8 && t < seconds * 0.8 + 0.2 ? ((seed / 4294967296) * 2 - 1) * 0.15 : 0;
    const env = Math.min(1, t / 0.03, (seconds - t) / 0.05);
    o[i] = env * (0.12 * v + breath + sib);
  }
  return o;
}

/** Amplitud de `f` en [from, to) con ventana de Hann (Goertzel directo). */
function amp(x: Float32Array, f: number, from: number, to: number): number {
  let re = 0;
  let im = 0;
  let w = 0;
  for (let i = from; i < to; i++) {
    const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - from)) / (to - from));
    re += x[i]! * h * Math.cos((2 * Math.PI * f * i) / SR);
    im += x[i]! * h * Math.sin((2 * Math.PI * f * i) / SR);
    w += h;
  }
  return (2 * Math.hypot(re, im)) / w;
}

const db = (v: number): string => (20 * Math.log10(v + 1e-12)).toFixed(1);

/** Nivel RMS de [from, to) respecto a un seno de amplitud `a` (dB). */
function rmsDb(x: Float32Array, a: number, from: number, to: number): string {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i]! * x[i]!;
  return (10 * Math.log10(e / (to - from) / ((a * a) / 2) + 1e-12)).toFixed(1);
}

function modulation(o: Float32Array, srcPower: number): { levelDb: number; depth: number } {
  const w = Math.round(0.002 * SR);
  const env: number[] = [];
  for (let i = Math.round(0.2 * SR); i + w < o.length - Math.round(0.2 * SR); i += w) {
    let e = 0;
    for (let j = i; j < i + w; j++) e += o[j]! * o[j]!;
    env.push(e / w);
  }
  const mean = env.reduce((a, b) => a + b, 0) / env.length;
  const fs = 1 / 0.002;
  const fm = SR / Math.round(0.022 * SR);
  let re = 0;
  let im = 0;
  env.forEach((v, k) => {
    re += (v - mean) * Math.cos((2 * Math.PI * fm * k) / fs);
    im += (v - mean) * Math.sin((2 * Math.PI * fm * k) / fs);
  });
  return { levelDb: 10 * Math.log10(mean / srcPower), depth: (2 * Math.hypot(re, im)) / env.length / mean };
}

const wavTag = process.argv.includes('--wav') ? process.argv[process.argv.indexOf('--wav') + 1] : null;
const outDir = join(process.cwd(), 'out', 'escucha-stretch');
function wav(name: string, l: Float32Array, r: Float32Array, rate = SR): void {
  if (!wavTag) return;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${name}-${wavTag}.wav`), encodeWav(l, r, rate, 24));
}
function wavSource(name: string, l: Float32Array, r: Float32Array): void {
  if (!wavTag) return;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${name}-original.wav`), encodeWav(l, r, SRC, 24));
}

// ── Modulación del ruido ──
console.log('— Ruido blanco: nivel y modulación a ritmo de grain —');
{
  const n = whiteNoise(4);
  const power = 0.09 / 3;
  for (const [label, clip] of [
    ['directo', { stretch: false, seconds: 4 }],
    ['stretch ×1,1', { stretch: true, seconds: 4.4 }],
    ['pitch +2', { stretch: false, pitch: 2, seconds: 4 }],
  ] as const) {
    const o = render(...mono(n), clip);
    const m = modulation(o.left, power);
    console.log(`  ${label.padEnd(13)} nivel ${m.levelDb.toFixed(2)} dB · modulación ${(m.depth * 100).toFixed(1)} %`);
    if (label !== 'directo') wav(`ruido-${label.startsWith('s') ? 'stretch' : 'pitch2'}`, o.left, o.right);
  }
  wavSource('ruido', ...mono(n));
}

// ── Ruido sobre un acorde: los agudos se modulan aunque el grave mande el empalme ──
console.log('— Hiss sobre un acorde: modulación de la banda alta (doble diferencia) —');
{
  const n = whiteNoise(4, 0.05, 11);
  const ch = new Float32Array(n.length);
  for (let i = 0; i < n.length; i++) {
    const t = i / SRC;
    ch[i] = 0.2 * Math.sin(2 * Math.PI * 220 * t) + 0.15 * Math.sin(2 * Math.PI * 277.18 * t) + 0.12 * Math.sin(2 * Math.PI * 329.63 * t) + n[i]!;
  }
  const hp = (x: Float32Array): Float32Array => {
    const y = new Float32Array(x.length);
    for (let i = 2; i < x.length; i++) y[i] = x[i]! - 2 * x[i - 1]! + x[i - 2]!;
    return y;
  };
  const ref = hp(ch);
  let p = 0;
  for (let i = 0; i < ref.length; i++) p += ref[i]! * ref[i]!;
  p /= ref.length;
  for (const [label, clip] of [
    ['directo', { stretch: false, seconds: 4 }],
    ['stretch ×1,1', { stretch: true, seconds: 4.4 }],
    ['pitch +2', { stretch: false, pitch: 2, seconds: 4 }],
  ] as const) {
    const o = render(...mono(ch), clip);
    const m = modulation(hp(o.left), p);
    console.log(`  ${label.padEnd(13)} nivel alto ${m.levelDb.toFixed(2)} dB · modulación ${(m.depth * 100).toFixed(1)} %`);
    if (label !== 'directo') wav(`hiss-acorde-${label.startsWith('s') ? 'stretch' : 'pitch2'}`, o.left, o.right);
  }
  wavSource('hiss-acorde', ...mono(ch));
}

// ── Respuesta en frecuencia ──
console.log('— Respuesta: nivel RMS de un seno de 0,5 (dB) [entre corchetes, el nivel coherente a esa frecuencia: baja también si la fase salta entre grains] —');
for (const f of [100, 1000, 4000, 8000, 12000, 16000, 19000]) {
  const s = sine(f, 2);
  const fr = Math.round(0.3 * SR);
  const to = Math.round(1.5 * SR);
  const d = render(...mono(s), { stretch: false, seconds: 2 });
  const st = render(...mono(s), { stretch: true, seconds: 2.2 });
  const pf = f * Math.pow(2, 2 / 12);
  const pi = render(...mono(s), { stretch: false, pitch: 2, seconds: 2 });
  console.log(
    `  ${String(f).padStart(5)} Hz: directo ${rmsDb(d.left, 0.5, fr, to)} · stretch ×1,1 ${rmsDb(st.left, 0.5, fr, to)} [${db(amp(st.left, f, fr, to) / 0.5)}]` +
      (pf < SR / 2 ? ` · pitch +2 (${pf.toFixed(0)} Hz) ${rmsDb(pi.left, 0.5, fr, to)} [${db(amp(pi.left, pf, fr, to) / 0.5)}]` : ''),
  );
}

// ── Alias ──
console.log('— Alias: lo más fuerte bajo 20 kHz que no es la señal —');
for (const [f, st] of [
  [14000, 12],
  [16000, 5],
  [20000, 2],
] as const) {
  const s = sine(f, 2);
  const o = render(...mono(s), { stretch: false, pitch: st, seconds: 2 });
  const fr = Math.round(0.3 * SR);
  const to = Math.round(1.5 * SR);
  const target = f * Math.pow(2, st / 12);
  let best = 0;
  let bestF = 0;
  for (let g = 100; g < 20000; g += 25) {
    if (Math.abs(g - target) < 150) continue;
    const a = amp(o.left, g, fr, to);
    if (a > best) {
      best = a;
      bestF = g;
    }
  }
  // Y la energía total si el objetivo cae fuera de banda (entonces TODO es alias,
  // incluido lo que se pliega cerca de 20 kHz y la búsqueda de arriba no mira).
  const total = target > SR / 2 ? ` · energía total ${rmsDb(o.left, 0.5, fr, to)} dB` : '';
  console.log(`  ${f} Hz +${st} st (→ ${target.toFixed(0)} Hz): ${bestF} Hz a ${db(best / 0.5)} dB${total}`);
}

// ── Costura ──
console.log('— Costura: seno 220 Hz + click cada 0,5 s, estirado ×1,3 —');
{
  const s = sine(220, 4, 0.3);
  for (let k = 0; k < 8; k++) {
    const at = Math.round(k * 0.5 * SRC);
    for (let i = 0; i < 400; i++) s[at + i] = s[at + i]! + 0.6 * Math.exp(-i / 60) * Math.sin(i * 0.9);
  }
  const o = render(...mono(s), { stretch: true, seconds: 5.2 });
  let worst = 0;
  let mean = 0;
  for (let k = 1; k < 7; k++) {
    const at = Math.round(k * 0.5 * 1.3 * SR) + Math.round(0.008 * SR);
    const win = Math.round(0.016 * SR);
    const after = amp(o.left, 220, at + Math.round(0.1 * SR), at + Math.round(0.1 * SR) + win * 4);
    const before = amp(o.left, 220, at - Math.round(0.03 * SR) - win * 4, at - Math.round(0.03 * SR));
    worst = Math.max(worst, Math.abs(20 * Math.log10(after / before)));
    mean += after;
  }
  console.log(`  peor salto ${worst.toFixed(2)} dB · nivel del seno ${db(mean / 6 / 0.3)} dB`);
}

// ── Loop ──
console.log('— Loop de batería con hats a 141 BPM (+2 st) —');
{
  const [l, r] = drumLoop(16);
  const srcSec = l.length / SRC;
  const src = analyzeMix(l, r, SRC);
  const o = render(l, r, { stretch: true, pitch: 2, seconds: (srcSec * 128) / 141 });
  const a = analyzeMix(o.left, o.right, SR);
  const s2 = render(l, r, { stretch: true, seconds: (srcSec * 128) / 141 });
  const b = analyzeMix(s2.left, s2.right, SR);
  console.log(`  fuente: ${src.lufsIntegrated.toFixed(2)} LUFS, pico ${src.peakDb.toFixed(2)} dB`);
  console.log(`  141 BPM: ${b.lufsIntegrated.toFixed(2)} LUFS, pico ${b.peakDb.toFixed(2)} dB`);
  console.log(`  141 BPM +2 st: ${a.lufsIntegrated.toFixed(2)} LUFS, pico ${a.peakDb.toFixed(2)} dB`);
  wavSource('loop', l, r);
  wav('loop-141', s2.left, s2.right);
  wav('loop-141-mas2', o.left, o.right);
}

// ── Tonos sostenidos: lo que delata un empalme sin alinear (las anclas) ──
console.log('— Tonos sostenidos: nivel coherente en 1,2 s (baja si la fase salta entre grains) —');
{
  const fr = Math.round(0.3 * SR);
  const to = Math.round(1.5 * SR);
  for (const [f, clip, label] of [
    [100, { stretch: true, seconds: 2.2 }, '100 Hz estirado ×1,1'],
    [220, { stretch: true, seconds: 2.6 }, '220 Hz estirado ×1,3'],
    [1000, { stretch: false, pitch: 2, seconds: 2 }, '1 kHz +2 st'],
    [440, { stretch: false, pitch: -5, seconds: 2 }, '440 Hz −5 st'],
  ] as const) {
    const s = sine(f, 2);
    const o = render(...mono(s), clip);
    const out = f * Math.pow(2, ((clip as { pitch?: number }).pitch ?? 0) / 12);
    console.log(`  ${label.padEnd(22)} ${db(amp(o.left, out, fr, to) / 0.5)} dB`);
  }
}

// ── Solo WAV: barrido y voz ──
if (wavTag) {
  const sw = sweep(6);
  wavSource('barrido', ...mono(sw));
  const a = render(...mono(sw), { stretch: true, seconds: 6.6 });
  wav('barrido-stretch', a.left, a.right);
  const b = render(...mono(sw), { stretch: false, pitch: 2, seconds: 6 });
  wav('barrido-pitch2', b.left, b.right);
  // Nota sostenida (diente de sierra suave, 8 s sin un solo ataque) y una voz
  // larga: el material donde se oían las anclas, una vez por segundo.
  const note = new Float32Array(8 * SRC);
  for (let i = 0; i < note.length; i++) {
    const t = i / SRC;
    let v = 0;
    for (let k = 1; k <= 10; k++) v += Math.sin(2 * Math.PI * 146.83 * k * t) / k;
    note[i] = 0.15 * v * Math.min(1, t / 0.05, (8 - t) / 0.1);
  }
  wavSource('nota-sostenida', ...mono(note));
  const n1 = render(...mono(note), { stretch: true, seconds: 8.8 });
  wav('nota-sostenida-stretch', n1.left, n1.right);
  const n2 = render(...mono(note), { stretch: false, pitch: 2, seconds: 8 });
  wav('nota-sostenida-pitch2', n2.left, n2.right);
  const vl = voice(7);
  wavSource('voz-larga', ...mono(vl));
  const v2 = render(...mono(vl), { stretch: false, pitch: 2, seconds: 7 });
  wav('voz-larga-pitch2', v2.left, v2.right);
  const v3 = render(...mono(vl), { stretch: true, seconds: 7.7 });
  wav('voz-larga-stretch', v3.left, v3.right);
  const v = voice(3);
  wavSource('voz', ...mono(v));
  const c = render(...mono(v), { stretch: true, pitch: 3, seconds: 3.3 });
  wav('voz-stretch-mas3', c.left, c.right);
  console.log(`WAV en ${outDir}`);
}
