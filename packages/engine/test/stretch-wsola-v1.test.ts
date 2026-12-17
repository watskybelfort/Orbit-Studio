/**
 * Time-stretch de clips: WSOLA con ataques bloqueados (render/stretch.ts y el
 * motor de grains de kernel-core.ts).
 *
 * Lo que oye el usuario al cuadrar un loop de drums de otra canción, medido:
 *
 * - **sin flam**: un tren de clicks a 90 BPM estirado a 140 y a 70 da UN
 *   ataque por golpe, a menos de 2 ms de la rejilla destino, y nada en los
 *   30 ms de alrededor (el OLA de hop fijo de antes repetía cada golpe en dos
 *   grains: un eco a 5-12 ms, que es exactamente un flam);
 * - **sin batido**: un seno de 440 Hz estirado ×1,5 (en los dos sentidos) y
 *   transpuesto +3 st no modula su envolvente más de 1 dB (la suma de grains
 *   desfasados hace «chorus» falso);
 * - **determinista**: el mismo render en bloques de 128 y de 37 muestras da
 *   el mismo audio (el estado del motor es solo una caché). No bit a bit: el
 *   reloj del transporte (`posSeconds`) se acumula por bloque y su redondeo
 *   mueve la lectura ~1e-12 s, lo que deja diferencias de 1e-8 en la
 *   interpolación —igual que antes del WSOLA—. Lo que este test impide es que
 *   el bloque cambie una DECISIÓN (otro grain, otro desfase), que serían
 *   diferencias del orden de la señal;
 * - **sin alocaciones** en `process()` con clips estirados y transpuestos.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyCommand, createEmptyProject, type Project } from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import { renderProject } from '../src/render/offline';
import { stretchTransients, wsolaAlign } from '../src/render/stretch';
import type { SampleData } from '../src/dsp/voices';

const SR = 44100;

/** Clicks cortos (3 ms) a `bpm`: cualquier copia de un golpe se ve. */
function clickTrain(bpm: number, beats: number): Float32Array {
  const per = (60 / bpm) * SR;
  const out = new Float32Array(Math.ceil(beats * per));
  for (let b = 0; b < beats; b++) {
    const at = Math.round(b * per);
    for (let i = 0; i < 0.012 * SR && at + i < out.length; i++) {
      out[at + i] = 0.8 * Math.exp(-i / (0.003 * SR)) * Math.sin((2 * Math.PI * 1500 * i) / SR);
    }
  }
  return out;
}

function sine(hz: number, seconds: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
}

/** Un proyecto con un clip de audio del sample `s` de `lengthBeats` a `tempo`. */
function clipProject(
  tempo: number,
  lengthBeats: number,
  durationSec: number,
  opts: { stretch: boolean; pitch?: number },
): Project {
  const p = createEmptyProject('Stretch');
  p.tempo = tempo;
  const trackId = Object.values(p.playlistTracks).find(
    (t) => t.arrangementId === p.activeArrangementId,
  )!.id;
  applyCommand(p, {
    type: 'registerSample',
    sample: { id: 's', name: 's', path: 'qa:s', hash: 's', duration: durationSec },
  });
  applyCommand(p, {
    type: 'addClips',
    clips: [
      {
        id: 'c',
        kind: 'audio',
        playlistTrackId: trackId,
        start: 0,
        length: lengthBeats,
        muted: false,
        sampleId: 's',
        audioStretch: opts.stretch,
        ...(opts.pitch ? { audioPitch: opts.pitch } : {}),
      },
    ],
  });
  return p;
}

function samples(mono: Float32Array): Map<string, SampleData> {
  return new Map([['s', { left: mono, right: mono.slice(), rate: SR }]]);
}

function peakIn(xs: Float32Array, from: number, to: number): number {
  let m = 0;
  const a = Math.max(0, Math.round(from));
  const b = Math.min(xs.length, Math.round(to));
  for (let i = a; i < b; i++) m = Math.max(m, Math.abs(xs[i]!));
  return m;
}

/** Envolvente RMS por ventanas de 20 ms: (máx - mín) en dB. */
function envelopeSpreadDb(xs: Float32Array, from: number, to: number): number {
  const win = Math.round(0.02 * SR);
  let lo = Infinity;
  let hi = -Infinity;
  for (let s = from; s + win <= to; s += win) {
    let e = 0;
    for (let i = s; i < s + win; i++) e += xs[i]! * xs[i]!;
    const db = 10 * Math.log10(e / win + 1e-12);
    lo = Math.min(lo, db);
    hi = Math.max(hi, db);
  }
  return hi - lo;
}

function zeroCrossHz(xs: Float32Array, from: number, to: number): number {
  let n = 0;
  for (let i = from + 1; i < to; i++) if (xs[i - 1]! <= 0 && xs[i]! > 0) n++;
  return n / ((to - from) / SR);
}

describe('stretch WSOLA con ataques bloqueados', () => {
  for (const target of [140, 70]) {
    it(`clicks a 90 estirados a ${target}: un ataque por golpe, en su sitio y sin flam`, () => {
      const beats = 8;
      const src = clickTrain(90, beats);
      const res = renderProject(
        compileProject(clipProject(target, beats, src.length / SR, { stretch: true }), { mode: 'song' }),
        { samples: samples(src), tailSeconds: 0 },
      );
      const out = res.left;
      const attacks = stretchTransients(out, out, SR);
      expect(attacks.length, `ataques: ${Array.from(attacks).map((a) => (a / SR).toFixed(4)).join(', ')}`).toBe(beats);
      for (let b = 0; b < beats; b++) {
        const expected = (b * 60) / target;
        // `stretchTransients` deja 0,8 ms de margen antes del ataque.
        expect(Math.abs(attacks[b]! / SR + 0.0008 - expected), `golpe ${b}`).toBeLessThan(0.002);
        // Nada que se parezca al golpe en los 30 ms de alrededor: ni un eco
        // detrás (estirar) ni un pre-eco delante (encoger).
        const at = Math.round(expected * SR);
        const main = peakIn(out, at - 0.002 * SR, at + 0.004 * SR);
        const after = peakIn(out, at + 0.02 * SR, at + 0.035 * SR);
        const before = b === 0 ? 0 : peakIn(out, at - 0.03 * SR, at - 0.004 * SR);
        expect(after / main, `eco tras el golpe ${b}`).toBeLessThan(0.05);
        expect(before / main, `pre-eco del golpe ${b}`).toBeLessThan(0.05);
      }
    });
  }

  for (const factor of [1.5, 1 / 1.5]) {
    it(`un seno de 440 Hz estirado ×${factor.toFixed(2)} no bate (< 1 dB) y conserva el tono`, () => {
      const src = sine(440, 1);
      // 120 BPM: 2 beats = 1 s. El clip dura `factor` segundos.
      const res = renderProject(
        compileProject(clipProject(120, 2 * factor, 1, { stretch: true }), { mode: 'song' }),
        { samples: samples(src), tailSeconds: 0 },
      );
      const from = Math.round(0.05 * SR);
      const to = Math.round((factor - 0.05) * SR);
      expect(envelopeSpreadDb(res.left, from, to)).toBeLessThan(1);
      const hz = zeroCrossHz(res.left, from, to);
      expect(Math.abs(hz - 440)).toBeLessThan(4);
    });
  }

  it('+3 st sobre un seno de 440: 523 Hz, sin batido y con la misma duración', () => {
    const src = sine(440, 1);
    const res = renderProject(
      compileProject(clipProject(120, 2, 1, { stretch: false, pitch: 3 }), { mode: 'song' }),
      { samples: samples(src), tailSeconds: 0 },
    );
    const from = Math.round(0.05 * SR);
    const to = Math.round(0.95 * SR);
    expect(envelopeSpreadDb(res.left, from, to)).toBeLessThan(1);
    expect(Math.abs(zeroCrossHz(res.left, from, to) - 440 * Math.pow(2, 3 / 12))).toBeLessThan(5);
  });

  it('determinista: bloques de 128 y de 37 muestras dan el mismo audio (< 1e-6)', () => {
    const src = clickTrain(90, 8);
    const compiled = compileProject(clipProject(140, 8, src.length / SR, { stretch: true, pitch: 2 }), {
      mode: 'song',
    });
    const run = (block: number): Float32Array => {
      const core = new KernelCore(SR);
      core.handleMessage({ type: 'loadSample', sampleId: 's', left: src, right: src.slice(), sampleRate: SR });
      core.handleMessage({ type: 'snapshot', project: compiled });
      core.handleMessage({ type: 'setLoop', start: 0, end: compiled.lengthBeats, enabled: false });
      core.handleMessage({ type: 'play', fromBeat: 0 });
      const total = Math.round(2 * SR);
      const out = new Float32Array(total);
      const l = new Float32Array(MAX_BLOCK);
      const r = new Float32Array(MAX_BLOCK);
      for (let at = 0; at < total; at += block) {
        const n = Math.min(block, total - at);
        l.fill(0);
        r.fill(0);
        core.process(l, r, n);
        out.set(l.subarray(0, n), at);
      }
      return out;
    };
    const a = run(128);
    const b = run(37);
    let maxDiff = 0;
    for (let i = 0; i < a.length; i++) maxDiff = Math.max(maxDiff, Math.abs(a[i]! - b[i]!));
    expect(maxDiff).toBeLessThan(1e-6);
    expect(peakIn(a, 0, a.length)).toBeGreaterThan(0.1);
  });

  it('process() no crea arrays con clips estirados y transpuestos', () => {
    const src = clickTrain(90, 8);
    const core = new KernelCore(SR);
    core.handleMessage({ type: 'loadSample', sampleId: 's', left: src, right: src.slice(), sampleRate: SR });
    core.handleMessage({
      type: 'snapshot',
      project: compileProject(clipProject(140, 8, src.length / SR, { stretch: true, pitch: -2 }), { mode: 'song' }),
    });
    core.handleMessage({ type: 'play', fromBeat: 0 });
    const l = new Float32Array(MAX_BLOCK);
    const r = new Float32Array(MAX_BLOCK);
    core.process(l, r, MAX_BLOCK); // calienta

    // Se sustituyen los constructores de typed arrays por subclases que
    // cuentan (como `input-routing-v1.test.ts`) y los cortes por vistas.
    const g = globalThis as unknown as Record<string, unknown>;
    const originals = {
      Float32Array: g['Float32Array'],
      Float64Array: g['Float64Array'],
      Int32Array: g['Int32Array'],
    };
    let created = 0;
    class F32 extends Float32Array {
      constructor(...args: ConstructorParameters<typeof Float32Array>) {
        super(...(args as unknown as [number]));
        created++;
      }
    }
    class F64 extends Float64Array {
      constructor(...args: ConstructorParameters<typeof Float64Array>) {
        super(...(args as unknown as [number]));
        created++;
      }
    }
    class I32 extends Int32Array {
      constructor(...args: ConstructorParameters<typeof Int32Array>) {
        super(...(args as unknown as [number]));
        created++;
      }
    }
    g['Float32Array'] = F32;
    g['Float64Array'] = F64;
    g['Int32Array'] = I32;
    try {
      for (let b = 0; b < 400; b++) core.process(l, r, MAX_BLOCK);
    } finally {
      g['Float32Array'] = originals.Float32Array;
      g['Float64Array'] = originals.Float64Array;
      g['Int32Array'] = originals.Int32Array;
    }
    expect(created).toBe(0);
  });

  it('wsolaAlign y su correlación no alocan (lectura del código fuente)', () => {
    // La regla de ESLint `no-audio-thread-alloc` vigila kernel-core.ts, no
    // render/: este test cubre lo que ella no ve. El cuerpo de las dos
    // funciones que corren por muestra no puede crear nada.
    // Normalizado a LF: el corte de abajo busca `\n}\n`, y en un checkout de
    // Windows con `core.autocrlf` el archivo llega con CRLF; sin esto el corte
    // no encontraba el final y el «cuerpo» se comía el resto del archivo.
    const source = readFileSync(new URL('../src/render/stretch.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    for (const fn of ['export function wsolaAlign(', 'function corr(']) {
      const start = source.indexOf(fn);
      expect(start, fn).toBeGreaterThan(-1);
      const body = source.slice(source.indexOf('{', source.indexOf(')', start)), source.indexOf('\n}\n', start));
      expect(body, fn).not.toMatch(/\bnew\b|\[\s*\]|\.map\(|\.slice\(|\.from\(|\.subarray\(|\.concat\(|\.\.\./);
    }
    // Y la función es la que usa el kernel.
    expect(typeof wsolaAlign).toBe('function');
  });
});

describe('mapa de ataques del sample', () => {
  it('un click por golpe, al milisegundo, y nada en un seno sostenido', () => {
    const clicks = clickTrain(120, 8);
    const t = stretchTransients(clicks, clicks, SR);
    expect(t.length).toBe(8);
    t.forEach((at, b) => expect(Math.abs(at / SR + 0.0008 - b * 0.5)).toBeLessThan(0.001));
    const tone = sine(220, 2);
    expect(stretchTransients(tone, tone, SR).length).toBeLessThanOrEqual(1);
  });

  it('la cola de un bombo (seno grave que sube y baja) no cuenta como golpes', () => {
    const kick = new Float32Array(SR);
    for (let i = 0; i < 0.3 * SR; i++) {
      const t = i / SR;
      kick[i] = 0.9 * Math.exp(-t * 8) * Math.sin(2 * Math.PI * (45 + 60 * Math.exp(-t * 25)) * t);
    }
    expect(stretchTransients(kick, kick, SR).length).toBe(1);
  });
});
