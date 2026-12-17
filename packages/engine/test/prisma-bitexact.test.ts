/**
 * Prisma bit a bit: la salida de `PrismaVoice` no se mueve ni un bit.
 *
 * Por qué existe: Prisma se lleva la mitad del hilo de audio en un beat normal
 * (perfil por CDP: `PrismaVoice.render`, `WtOsc.tick`, `NoiseOsc.tick` y el
 * `SVF` arriba del todo), y optimizarlo es tocar justo el código que suena. El
 * golden solo tiene UN fixture de Prisma (`inst-prisma-default`), que no pasa
 * por la mitad de los motores ni por el glide, la rueda, el LFO sobre wave o
 * los cuatro tipos de filtro. Este test sí.
 *
 * Cómo: cada escenario renderiza una voz en un buffer `Float64Array` (no
 * `Float32Array`: el redondeo a float32 taparía diferencias en el último bit
 * del double, y lo que se fija aquí es el cálculo, no lo que llega al altavoz)
 * y se compara el sha256 de esos bytes con el valor grabado. Las referencias se
 * generaron con el código ANTERIOR a la optimización (v3.21.0), así que un
 * hash distinto aquí es un cambio de sonido, no un test desactualizado: o se
 * arregla el cambio, o se acepta conscientemente como en el golden
 * (`docs/GOLDEN.md`) y se regraban con `PRISMA_BITEXACT_PRINT=1`.
 *
 * Las definiciones son sintéticas a propósito: el catálogo de presets cambia
 * a menudo y no debe romper un test que fija el MOTOR.
 */

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PrismaVoice, pluckLinesFree, type PrismaDef, type PrismaLayerDef } from '../src/dsp/prisma-voice';

const SR = 44100;

const ENGINES = ['wt', 'pulse', 'noise', 'fm', 'pluck', 'organ', 'bell', 'formant', 'sub'] as const;

function layer(engine: string, extra: Partial<PrismaLayerDef> = {}): PrismaLayerDef {
  return {
    engine,
    wave: 0.5,
    level: 1,
    pan: 0,
    semi: 0,
    fine: 0,
    attackMul: 1,
    decayMul: 1,
    releaseMul: 1,
    sustainAdd: 0,
    cutoffOct: 0,
    keyLo: 0,
    keyHi: 127,
    velTrack: 1,
    phase: 0,
    params: {},
    ...extra,
  };
}

/** Perillas base del canal (los defaults de `defaultInstrumentParams('prisma')` no hacen falta: la voz pone los suyos). */
const BASE: Record<string, number> = {
  attack: 0.004,
  decay: 0.3,
  sustain: 0.6,
  release: 0.08,
};

interface Scenario {
  name: string;
  def: PrismaDef;
  params: Record<string, number>;
  key: number;
  seconds: number;
  hold: number;
  block?: number;
  order?: number;
  velocity?: number;
  glideAt?: number;
  glideKey?: number;
  bendAt?: number;
  bend?: number;
}

function scenarios(): Scenario[] {
  const out: Scenario[] = [];
  ENGINES.forEach((engine, i) => {
    const params = { q: 1 + i, ratio: 1.5 + i * 0.5, feedback: 0.3, damp: 0.3, perc: 0.6, partials: 6, inharm: 0.5 };
    // 1) Unísono + LFO de tono (forma distinta por motor) + LP con envolvente.
    out.push({
      name: `${engine}/unison-lfo-pitch-lp`,
      def: { layers: [layer(engine, { wave: 0.3 + i * 0.05, phase: i % 2 ? -1 : 0.1, params })], macros: [] },
      params: {
        ...BASE,
        unison: 3,
        uniDetune: 0.4,
        uniWidth: 0.8,
        lfoShape: i % 5,
        lfoRate: 6,
        lfoAmount: 0.3,
        lfoTarget: 0,
        cutoff: 3000,
        resonance: 0.4,
        filterEnv: 0.5,
        modAttack: 0.01,
        modDecay: 0.2,
      },
      key: 36 + i * 5,
      seconds: 0.4,
      hold: 0.25,
    });
    // 2) `wave` modulado por LFO y por la envolvente de modulación, filtro BP,
    //    glide y rueda a mitad de nota.
    out.push({
      name: `${engine}/wave-mod-glide-bend-bp`,
      def: { layers: [layer(engine, { wave: 0.6, semi: -12 + i, fine: 7, params })], macros: [] },
      params: {
        ...BASE,
        unison: 1 + (i % 4),
        uniDetune: 0.7,
        lfoShape: (i + 2) % 5,
        lfoRate: 9,
        lfoAmount: 0.8,
        lfoTarget: 3,
        lfoDelay: 0.03,
        modAmount: 0.7,
        modTarget: 3,
        filterType: 2,
        cutoff: 1500,
        resonance: 0.7,
        keytrack: 0.5,
        glide: 0.05,
        wave: 0.35,
      },
      key: 60,
      seconds: 0.35,
      hold: 0.25,
      glideAt: 0.1,
      glideKey: 67 - i,
      bendAt: 0.18,
      bend: 1.5,
      order: i * 3,
    });
  });

  // 3) Las nueve capas a la vez (perLayer cae a 1), con rangos de tecla,
  //    cutoffOct, paneos, macros de capa y de canal, HP + drive + tono.
  const all: PrismaDef = {
    layers: ENGINES.map((engine, i) =>
      layer(engine, {
        wave: (i + 1) / 10,
        level: 0.3 + 0.05 * i,
        pan: -0.8 + i * 0.2,
        semi: i % 3 === 0 ? 12 : 0,
        cutoffOct: i % 2 ? -1 + i * 0.1 : 0,
        attackMul: 1 + i * 0.2,
        decayMul: 0.5 + i * 0.1,
        sustainAdd: -0.1,
        keyLo: i === 4 ? 70 : 0,
        velTrack: 0.5,
        phase: i % 3 === 1 ? -1 : 0,
        params: { q: 4, ratio: 3, feedback: 0.6, damp: 0.1, perc: 1, partials: 8, inharm: 0.9 },
      }),
    ),
    macros: [
      { targets: [{ layer: 0, param: 'level', min: 0, max: 1 }, { layer: -1, param: 'cutoff', min: 400, max: 9000 }] },
      { targets: [{ layer: 3, param: 'feedback', min: 0, max: 1 }, { layer: 2, param: 'wave', min: 0, max: 1 }] },
    ],
  };
  out.push({
    name: 'nueve-capas/hp-drive-tono',
    def: all,
    params: { ...BASE, macro1: 0.7, macro2: 0.2, filterType: 1, resonance: 0.3, drive: 0.6, bass: 4, treble: -3, width: 1.5, unison: 4 },
    key: 55,
    seconds: 0.5,
    hold: 0.3,
  });
  // 4) Notch, LFO al nivel, envolvente de mod al pan, bloque irregular.
  out.push({
    name: 'nueve-capas/notch-level-pan-bloque37',
    def: all,
    params: {
      ...BASE,
      filterType: 3,
      cutoff: 2500,
      resonance: 0.9,
      lfoShape: 1,
      lfoRate: 7,
      lfoAmount: 0.6,
      lfoTarget: 2,
      modAmount: -0.8,
      modTarget: 4,
      treble: 5,
    },
    key: 72,
    seconds: 0.4,
    hold: 0.2,
    block: 37,
  });
  // 5) Envolvente de mod al corte + LFO al pan, bloque de 1 muestra.
  out.push({
    name: 'wt+noise+sub/cutoff-mod-pan-lfo-bloque1',
    def: {
      layers: [layer('wt', { wave: 0.8, phase: -1 }), layer('noise', { wave: 0.2, level: 0.3, params: { q: 9 } }), layer('sub', { semi: -12 })],
      macros: [],
    },
    params: {
      ...BASE,
      unison: 4,
      uniDetune: 1,
      modAmount: -0.6,
      modTarget: 1,
      cutoff: 800,
      resonance: 0.95,
      lfoShape: 3,
      lfoRate: 3,
      lfoAmount: 1,
      lfoTarget: 4,
      octave: -1,
      semi: 2,
      fine: -30,
    },
    key: 48,
    seconds: 0.2,
    hold: 0.12,
    block: 1,
  });
  // 6) Ruido con unísono 8 y wave barrido rápido (el caso caro del perfil).
  out.push({
    name: 'noise/unison8-wave-lfo',
    def: { layers: [layer('noise', { wave: 0.4, params: { q: 1.2 } })], macros: [] },
    params: { ...BASE, unison: 8, uniDetune: 0.5, lfoShape: 2, lfoRate: 13, lfoAmount: 0.9, lfoTarget: 3, cutoff: 6000, filterEnv: -0.3 },
    key: 64,
    seconds: 0.4,
    hold: 0.3,
  });
  // 7) Nota que muere sola (sustain 0): fija también la muestra donde muere.
  out.push({
    name: 'organ+bell/muere-sola',
    def: { layers: [layer('organ', { params: { perc: 0.8 } }), layer('bell', { decayMul: 0.3 })], macros: [] },
    params: { ...BASE, sustain: 0, decay: 0.05, release: 0.02, lfoAmount: 0.2, lfoTarget: 1, cutoff: 5000 },
    key: 84,
    seconds: 0.6,
    hold: 0.6,
  });
  // 8) Agudo extremo: los mips altos y el techo del corte.
  out.push({
    name: 'wt+pulse+formant/agudo',
    def: { layers: [layer('wt', { wave: 0.55 }), layer('pulse', { wave: 0.1 }), layer('formant', { wave: 0.9 })], macros: [] },
    params: { ...BASE, unison: 2, keytrack: 1, cutoff: 12000, filterEnv: 1, modAmount: 0.4, modTarget: 0 },
    key: 115,
    seconds: 0.25,
    hold: 0.15,
  });
  return out;
}

function hashOf(s: Scenario): string {
  const n = Math.round(s.seconds * SR);
  const L = new Float64Array(n);
  const R = new Float64Array(n);
  const block = s.block ?? 128;
  const voice = new PrismaVoice(
    0,
    s.key,
    s.order ?? 0,
    s.velocity ?? 0.85,
    s.params,
    { sr: SR, samples: new Map() },
    s.def,
  );
  const hold = Math.round(s.hold * SR);
  let released = false;
  let glided = false;
  let bent = false;
  let diedAt = -1;
  try {
    for (let off = 0; off < n; off += block) {
      if (!released && off >= hold) {
        voice.noteOff();
        released = true;
      }
      if (!glided && s.glideAt !== undefined && off >= s.glideAt * SR) {
        voice.glideTo(s.glideKey!, 0.9);
        glided = true;
      }
      if (!bent && s.bendAt !== undefined && off >= s.bendAt * SR) {
        voice.setBend(s.bend!);
        bent = true;
      }
      // La voz escribe en Float32Array en el kernel; aquí en double a
      // propósito (ver la cabecera). En JS es el mismo `+=` sobre un número.
      const alive = voice.render(
        L as unknown as Float32Array,
        R as unknown as Float32Array,
        off,
        Math.min(n, off + block),
        0.9,
        0.7,
      );
      if (!alive) {
        diedAt = off;
        break;
      }
    }
  } finally {
    voice.dispose();
  }
  const h = createHash('sha256');
  h.update(new Uint8Array(L.buffer));
  h.update(new Uint8Array(R.buffer));
  h.update(String(diedAt));
  return h.digest('hex').slice(0, 24);
}

// Generadas con el código ANTERIOR a la optimización (v3.21.0), salvo las tres
// marcadas con «afinación de la cuerda»: esas se regrabaron A PROPÓSITO cuando
// la cuerda pulsada pasó a afinar bien (allpass de Jaffe–Smith en `PluckOsc`:
// antes sonaba baja, -10 cents en F#4 y hasta -79 en notas agudas a 44,1 kHz;
// después, menos de 1 cent). Es un cambio de sonido aceptado, no una
// actualización de test: el golden no se movió porque ningún fixture lleva
// capa pluck.
//
// v3.22, tres cambios de sonido más, escuchados y aprobados por el usuario,
// cada uno con su etiqueta en las líneas que movió (las que no la llevan
// siguen dando lo mismo que antes):
// - «mips por grupo de 4 semitonos»: tablas de onda con un mip cada 4
//   semitonos y fundido entre vecinos. Mueve lo que lee tablas (wt, pulse,
//   organ, formant) y nada más.
// - «drive sobremuestreado ×2»: la saturación de la voz a doble frecuencia
//   con un media banda IIR polifásico. Mueve solo el escenario con drive.
// - «ruido con 2 unidades abiertas»: una capa de ruido con unísono suena con
//   dos unidades, una a cada lado, en vez de N desafinadas (desafinar ruido no
//   se oye; abrirlo sí). Mueve solo los escenarios con capa de ruido.
const EXPECTED: Record<string, string> = {
  'wt/unison-lfo-pitch-lp': 'bcc2fe6bfcb71695167e2434', // mips por grupo de 4 semitonos (v3.22)
  'wt/wave-mod-glide-bend-bp': '41d03b4da8b1b897693abf3b', // mips por grupo de 4 semitonos (v3.22)
  'pulse/unison-lfo-pitch-lp': '084274912719c2ae71cf3f65', // mips por grupo de 4 semitonos (v3.22)
  'pulse/wave-mod-glide-bend-bp': 'ed2c9baeaceac6d7545bfc41', // mips por grupo de 4 semitonos (v3.22)
  'noise/unison-lfo-pitch-lp': 'd1ee6a3693a760222e2a3caf', // ruido con 2 unidades abiertas (v3.22)
  'noise/wave-mod-glide-bend-bp': '4d9209d8cc8b4166856fab74', // ruido con 2 unidades abiertas (v3.22)
  'fm/unison-lfo-pitch-lp': '82835fdef8ccea6e82cc7ed2',
  'fm/wave-mod-glide-bend-bp': '6dee2034e61d2a01f292c080',
  'pluck/unison-lfo-pitch-lp': '5021f95e6687b5a0e5d73b20', // afinación de la cuerda
  'pluck/wave-mod-glide-bend-bp': '6b262b048f35b809de583f80', // afinación de la cuerda
  'organ/unison-lfo-pitch-lp': '169f5da287a934d432ab9f48', // mips por grupo de 4 semitonos (v3.22)
  'organ/wave-mod-glide-bend-bp': '252ad5264317c76574b2ed6e', // mips por grupo de 4 semitonos (v3.22)
  'bell/unison-lfo-pitch-lp': '732fbd2c0dc6940476990650',
  'bell/wave-mod-glide-bend-bp': 'ab389d3396c77275d9333f3d',
  'formant/unison-lfo-pitch-lp': '436753c5c69609f4f7ef348b', // mips por grupo de 4 semitonos (v3.22)
  'formant/wave-mod-glide-bend-bp': 'b802a6e3ef3bf5c33e5da670', // mips por grupo de 4 semitonos (v3.22)
  'sub/unison-lfo-pitch-lp': 'b61736e2ea5ece4debce1f62',
  'sub/wave-mod-glide-bend-bp': '60b07de9e4c6056a329a03a8',
  'nueve-capas/hp-drive-tono': '366a26f4592cf02b7bb997f5', // mips por grupo de 4 semitonos (v3.22) · drive sobremuestreado ×2 (v3.22)
  'nueve-capas/notch-level-pan-bloque37': 'e4a0481f82f602f2823fb869', // afinación de la cuerda · mips por grupo de 4 semitonos (v3.22)
  'wt+noise+sub/cutoff-mod-pan-lfo-bloque1': '9042d559cefe4f5f9d00cf82', // mips por grupo de 4 semitonos (v3.22) · ruido con 2 unidades abiertas (v3.22)
  'noise/unison8-wave-lfo': 'ecaa416b30541880e10fa0c4', // ruido con 2 unidades abiertas (v3.22)
  'organ+bell/muere-sola': '8af5590fdc959bae008c9778', // mips por grupo de 4 semitonos (v3.22)
  'wt+pulse+formant/agudo': '005995206c78dc26e1ca3510', // mips por grupo de 4 semitonos (v3.22)
};

describe('Prisma bit a bit', () => {
  it('cada escenario da exactamente la misma salida que la referencia', () => {
    const got: Record<string, string> = {};
    for (const s of scenarios()) got[s.name] = hashOf(s);
    if (process.env['PRISMA_BITEXACT_PRINT']) console.log(JSON.stringify(got, null, 2));
    expect(got).toEqual(EXPECTED);
  });

  it('la cuerda pulsada sin línea libre cae al oscilador de tabla, igual que antes', () => {
    // Agota el pool con voces vivas y renderiza una más: la capa pluck tiene
    // que sonar por el respaldo de tabla (y devolver luego todas las líneas).
    const before = pluckLinesFree();
    const ctx = { sr: SR, samples: new Map() };
    const def: PrismaDef = { layers: [layer('pluck')], macros: [] };
    const holders: PrismaVoice[] = [];
    for (let i = 0; i < before; i++) holders.push(new PrismaVoice(0, 60, i, 0.9, BASE, ctx, def));
    expect(pluckLinesFree()).toBe(0);
    try {
      const h = hashOf({ name: 'pluck/respaldo', def, params: { ...BASE, unison: 2, lfoAmount: 0.5, lfoTarget: 0 }, key: 50, seconds: 0.2, hold: 0.1 });
      if (process.env['PRISMA_BITEXACT_PRINT']) console.log('pluck/respaldo', h);
      expect(h).toBe(PLUCK_FALLBACK);
    } finally {
      for (const v of holders) v.dispose();
    }
    expect(pluckLinesFree()).toBe(before);
  });
});

const PLUCK_FALLBACK = 'c17ad5e7f8453a695eb7e435';
