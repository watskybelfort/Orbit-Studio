/**
 * Calidad del time-stretch y el pitch-shift de clips (las tres mejoras que
 * mide `bench/stretch-quality.ts`, con los WAV A/B en `out/escucha-stretch/`):
 *
 * - **fundido adaptado a la coherencia**: ruido blanco estirado ya no se
 *   modula a ritmo de grain (antes 27,7 %: el fundido lineal bajaba 3 dB en el
 *   centro de cada cruce entre dos grains sin relación);
 * - **empalme con desfase entero y la continuación natural**: un seno agudo
 *   estirado conserva su nivel coherente (antes −8,7 dB a 12 kHz: los grains
 *   se cruzaban desfasados hasta media muestra);
 * - **lectura con sinc** (`SourceReader`): plano hasta 16 kHz con fuente de
 *   44,1 en un contexto de 48 (antes −3,5 dB), y sin alias al transponer
 *   hacia arriba (14 kHz +12 st: el alias, a 20 kHz, pasa de −2,8 dB a −41 dB).
 *
 * Fuentes de 44,1 kHz renderizadas a 48 kHz, como la librería en la app.
 */

import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '@orbit/core';
import { compileProject } from '../src/compile';
import { renderProject } from '../src/render/offline';

const SR = 48000;
const SRC = 44100;

function render(src: Float32Array, clip: { stretch: boolean; pitch?: number; seconds: number }): Float32Array {
  const c = compileProject(createEmptyProject('Calidad'), { mode: 'song' });
  c.tempo = 120;
  c.lengthBeats = clip.seconds * 2;
  c.audioClips = [
    {
      start: 0,
      length: clip.seconds * 2,
      sampleId: 's',
      offset: 0,
      gain: 1,
      mixerTrack: 1,
      stretch: clip.stretch,
      ...(clip.pitch ? { pitch: clip.pitch } : {}),
    },
  ];
  return renderProject(c, {
    sampleRate: SR,
    tailSeconds: 0,
    samples: new Map([['s', { left: src, right: src.slice(), rate: SRC }]]),
  }).left;
}

function sine(hz: number, seconds: number): Float32Array {
  const o = new Float32Array(Math.round(seconds * SRC));
  for (let i = 0; i < o.length; i++) o[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / SRC);
  return o;
}

/** Amplitud coherente de `f` en [from, to): baja si la fase salta entre grains. */
function coherent(x: Float32Array, f: number, from: number, to: number): number {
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

function rms(x: Float32Array, from: number, to: number): number {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i]! * x[i]!;
  return Math.sqrt(e / (to - from));
}

const dB = (v: number): number => 20 * Math.log10(v + 1e-12);
const FROM = Math.round(0.3 * SR);
const TO = Math.round(1.5 * SR);

describe('calidad del stretch', () => {
  it('ruido blanco estirado ×1,1: sin modulación a ritmo de grain y sin perder nivel', () => {
    const n = new Float32Array(3 * SRC);
    let seed = 7;
    for (let i = 0; i < n.length; i++) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      n[i] = 0.3 * ((seed / 4294967296) * 2 - 1);
    }
    const direct = render(n, { stretch: false, seconds: 3 });
    const st = render(n, { stretch: true, seconds: 3.3 });
    // Energía en ventanas de 2 ms y su componente a 1/(22 ms).
    const w = Math.round(0.002 * SR);
    const env: number[] = [];
    for (let i = FROM; i + w < Math.round(2.5 * SR); i += w) {
      let e = 0;
      for (let j = i; j < i + w; j++) e += st[j]! * st[j]!;
      env.push(e / w);
    }
    const mean = env.reduce((a, b) => a + b, 0) / env.length;
    const fm = SR / Math.round(0.022 * SR);
    let re = 0;
    let im = 0;
    env.forEach((v, k) => {
      re += (v - mean) * Math.cos(2 * Math.PI * fm * k * 0.002);
      im += (v - mean) * Math.sin(2 * Math.PI * fm * k * 0.002);
    });
    const depth = (2 * Math.hypot(re, im)) / env.length / mean;
    expect(depth).toBeLessThan(0.05); // antes 0,277
    expect(Math.abs(dB(rms(st, FROM, TO)) - dB(rms(direct, FROM, TO)))).toBeLessThan(0.5); // antes −1,6 dB
  });

  it('un seno de 12 kHz estirado ×1,1 conserva su nivel coherente', () => {
    const s = sine(12000, 2);
    const st = render(s, { stretch: true, seconds: 2.2 });
    expect(dB(coherent(st, 12000, FROM, TO) / 0.5)).toBeGreaterThan(-1.5); // antes −8,7 dB
  });

  it('respuesta plana hasta 16 kHz con fuente de 44,1 en un contexto de 48', () => {
    for (const f of [8000, 12000, 16000]) {
      const d = render(sine(f, 2), { stretch: false, seconds: 2 });
      expect(dB(rms(d, FROM, TO) / (0.5 / Math.SQRT2)), `${f} Hz directo`).toBeGreaterThan(-0.6); // antes −3,5 a 16 kHz
    }
  });

  it('transponer +12 un seno de 14 kHz no deja alias en la banda audible', () => {
    // 14 kHz +12 → 28 kHz: fuera de banda; todo lo que salga es alias.
    const o = render(sine(14000, 2), { stretch: false, pitch: 12, seconds: 2 });
    // Con la lineal ese alias caía a 20 kHz a −2,8 dB, casi tan fuerte como la señal.
    expect(dB(rms(o, FROM, TO) / (0.5 / Math.SQRT2))).toBeLessThan(-35); // ahora −41 dB
  });
});
