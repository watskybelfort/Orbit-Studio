/**
 * El banco de renders del golden: un proyecto por familia de sonido.
 *
 * Reglas que cumple TODO lo de este archivo, porque son las que hacen que el
 * golden sirva de algo:
 *
 * 1. **Nada aleatorio.** `newId()` es nanoid — dos ejecuciones dan ids
 *    distintos, y los ids llegan a decidir el orden de las voces cuando dos
 *    notas empiezan en el mismo beat. Aquí todos los ids se escriben a mano
 *    (`id()`), así que el proyecto es byte a byte el mismo en cada corrida.
 * 2. **Ningún parámetro por defecto se da por supuesto.** Cada fixture fija
 *    explícitamente lo que quiere medir. Si mañana cambia un `default` de
 *    `params.ts`, el golden salta —que es exactamente lo que debe pasar: un
 *    default es sonido.
 * 3. **Cortos.** Entre 1 y 3 s de render por fixture: el banco entero tiene
 *    que caber en el `npm test` de la CI sin que nadie lo empiece a saltar.
 * 4. **Cada fixture existe por un cambio de sonido concreto.** El comentario
 *    de cada uno dice cuál. Un fixture que no cubre nada es peso muerto que
 *    alguien acabará borrando.
 */

import {
  applyCommand,
  createChannel,
  createEmptyProject,
  defaultEffectParams,
  type EffectSlot,
  type Lfo,
  type Note,
  type Project,
} from '@orbit/core';
import { compileProject } from '../../src/compile';
import type { CompiledProject } from '../../src/protocol';
import type { SampleData } from '../../src/dsp/voices';

export const GOLDEN_SR = 44100;

/**
 * Ids deterministas: el banco no puede depender de nanoid (ver regla 1).
 *
 * Hay DOS contadores a propósito. `id()` numera lo que se construye al cargar
 * el módulo (las notas y los slots de efecto de las definiciones de abajo):
 * es monótono y el orden de evaluación del módulo lo fija. `buildId()` numera
 * lo que se construye DENTRO de `build()`, y se pone a cero en cada llamada —
 * si no, llamar dos veces a `build()` daría dos proyectos con ids distintos y
 * el propio banco dejaría de ser reproducible dentro de un mismo proceso, que
 * es justo la primera propiedad que el test comprueba. Los prefijos separados
 * (`b-`) garantizan que los dos espacios no se pisen.
 */
let idSeq = 0;
function id(prefix: string): string {
  idSeq += 1;
  return `${prefix}-${idSeq.toString(36).padStart(4, '0')}`;
}

let buildSeq = 0;
function resetBuildIds(): void {
  buildSeq = 0;
}
function buildId(prefix: string): string {
  buildSeq += 1;
  return `b-${prefix}-${buildSeq.toString(36).padStart(4, '0')}`;
}

/** Piezas del kit por altura MIDI (DRUM_MAP en core). */
const KICK = 36;
const RIM = 37;
const SNARE = 38;
const CLAP = 39;
const HAT = 42;
const OPENHAT = 46;
const TOM = 45;
const CONGA = 48;
const CRASH = 49;
const SHAKER = 70;

function note(
  start: number,
  duration: number,
  key: number,
  extra: Partial<Note> = {},
): Note {
  return {
    id: id('n'),
    start,
    duration,
    key,
    velocity: 0.9,
    pan: 0,
    slide: false,
    ...extra,
  };
}

function fx(kind: EffectSlot['kind'], params: Record<string, number> = {}, mix = 1): EffectSlot {
  return {
    id: id('fx'),
    kind,
    enabled: true,
    mix,
    params: { ...defaultEffectParams(kind), ...params },
  };
}

/**
 * Esqueleto común: proyecto vacío, tempo fijo y un canal del kind pedido en la
 * pista de mixer 1. El tempo NO se hereda del default de `createEmptyProject`
 * a propósito (regla 2): que alguien cambie el tempo por defecto no debe
 * mover el golden por sorpresa, tiene que moverlo porque este archivo lo diga.
 */
function base(title: string, tempo = 140): { project: Project; patternId: string } {
  resetBuildIds();
  const project = createEmptyProject(title);
  project.id = buildId('proj');
  project.tempo = tempo;
  project.swing = 0;
  // `createEmptyProject` reparte nanoids por patrones, arreglos y pistas de
  // playlist. Ninguno llega al audio, pero dejarlos sueltos convierte «el
  // proyecto es determinista» en «creemos que esos ids no importan». Se
  // renombran todos y deja de ser una creencia.
  const patternId = buildId('pat');
  const pattern = project.patterns[project.patternOrder[0]!]!;
  delete project.patterns[pattern.id];
  pattern.id = patternId;
  project.patterns[patternId] = pattern;
  project.patternOrder = [patternId];
  return { project, patternId };
}

function addChannel(
  project: Project,
  kind: Parameters<typeof createChannel>[0],
  params: Record<string, number>,
  extra: Partial<ReturnType<typeof createChannel>> = {},
): ReturnType<typeof createChannel> {
  const ch = createChannel(kind, 0, kind);
  ch.id = buildId('ch');
  ch.mixerTrack = 1;
  ch.volume = 0.78;
  Object.assign(ch.params, params);
  Object.assign(ch, extra);
  applyCommand(project, { type: 'addChannel', channel: ch });
  return ch;
}

// ── Samples deterministas ────────────────────────────────────────────────────

/**
 * Un sample sintético reproducible: cuatro trozos de amplitud creciente sobre
 * una fundamental de 220 Hz, con el canal derecho desfasado para que el
 * fixture tenga imagen estéreo real (si L y R fueran idénticos, la
 * correlación estéreo del fingerprint sería siempre 1 y no mediría nada).
 */
export function goldenSample(): Map<string, SampleData> {
  const n = GOLDEN_SR; // 1 s
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const slice = Math.floor((i / n) * 4);
    const amp = 0.15 + slice * 0.2;
    const t = (2 * Math.PI * 220 * i) / GOLDEN_SR;
    left[i] = Math.sin(t) * amp;
    right[i] = Math.sin(t + 0.7) * amp * 0.85;
  }
  return new Map([['golden-sample', { left, right, rate: GOLDEN_SR }]]);
}

/**
 * Un loop de batería con tono debajo: cuatro golpes a 120 BPM (0,5 s entre
 * ellos) en 2 s —bombo de seno con caída, un hat de ruido con PRNG fijo— sobre
 * un 220 Hz sostenido. Es lo que hace falta para oír un time-stretch: los
 * golpes delatan un flam (el ataque repetido por dos grains) y el tono delata
 * la fase entre grains (batido, «chorus» falso). El derecho lleva el hat
 * desplazado para que el fixture tenga imagen estéreo.
 */
export function goldenLoopSample(): Map<string, SampleData> {
  const n = 2 * GOLDEN_SR;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  let seed = 0x1234567;
  const noise = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };
  for (let i = 0; i < n; i++) {
    const tone = 0.12 * Math.sin((2 * Math.PI * 220 * i) / GOLDEN_SR);
    left[i] = tone;
    right[i] = tone * 0.9;
  }
  for (let hit = 0; hit < 4; hit++) {
    const at = hit * Math.round(0.5 * GOLDEN_SR);
    for (let i = 0; i < Math.round(0.18 * GOLDEN_SR) && at + i < n; i++) {
      const t = i / GOLDEN_SR;
      const hz = 50 + 110 * Math.exp(-t * 28);
      const kick = 0.7 * Math.exp(-t * 16) * Math.sin(2 * Math.PI * hz * t);
      left[at + i] = left[at + i]! + kick;
      right[at + i] = right[at + i]! + kick;
    }
    const hatAt = at + Math.round(0.25 * GOLDEN_SR);
    for (let i = 0; i < Math.round(0.04 * GOLDEN_SR) && hatAt + i < n; i++) {
      const hat = 0.25 * Math.exp(-i / (0.008 * GOLDEN_SR)) * noise();
      left[hatAt + i] = left[hatAt + i]! + hat;
      right[hatAt + i] = right[hatAt + i]! + hat * 0.7;
    }
  }
  return new Map([['golden-loop', { left, right, rate: GOLDEN_SR }]]);
}

/**
 * Una «voz» sintética para el Autotune: 8 armónicos con caída 1/k (una vocal
 * abierta) que hace lo que hace una voz de verdad delante de un corrector:
 * una nota 39 cents alta (225 Hz sobre el La), un portamento con vibrato
 * entre notas (240 → 262 Hz), una «s» de ruido y una nota baja y calada
 * (192 Hz sobre el Sol). Fundidos de 10 ms para que nada empiece con un clic
 * que no sea del efecto.
 */
export function goldenVoiceSample(): Map<string, SampleData> {
  const n = 2 * GOLDEN_SR;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  let seed = 0x5eed;
  const noise = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };
  const fade = Math.round(0.01 * GOLDEN_SR);
  const segments: { from: number; to: number; hz: ((t: number) => number) | null }[] = [
    { from: 0, to: 0.6, hz: () => 225 },
    { from: 0.6, to: 1.2, hz: (t) => (240 + 22 * ((t - 0.6) / 0.6)) * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t)) },
    { from: 1.25, to: 1.5, hz: null },
    { from: 1.55, to: 2, hz: () => 192 },
  ];
  for (const seg of segments) {
    const a = Math.round(seg.from * GOLDEN_SR);
    const b = Math.min(n, Math.round(seg.to * GOLDEN_SR));
    let phase = 0;
    for (let i = a; i < b; i++) {
      const env = Math.min(1, (i - a) / fade, (b - 1 - i) / fade);
      let v: number;
      if (seg.hz) {
        phase += (2 * Math.PI * seg.hz(i / GOLDEN_SR)) / GOLDEN_SR;
        v = 0;
        for (let k = 1; k <= 8; k++) v += Math.sin(k * phase) / k;
        v *= 0.16;
      } else {
        v = 0.05 * noise();
      }
      left[i] = v * env;
      right[i] = v * env * 0.92;
    }
  }
  return new Map([['golden-voice', { left, right, rate: GOLDEN_SR }]]);
}

/**
 * Una nota sostenida SIN ataques: 3 s de un tono armónico a 196 Hz (Sol 3),
 * con un vibrato lento y fundidos de 10 ms. Es el material que más sufre un
 * time-stretch por grains —voz larga, pad, cola de 808— y el que el loop de
 * golpes no cubre: con un golpe cada 0,5 s, la cadena WSOLA se reinicia en
 * cada ataque y nunca llega a recorrer un tramo largo sin ellos.
 */
export function goldenToneSample(): Map<string, SampleData> {
  const n = 3 * GOLDEN_SR;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const fade = Math.round(0.01 * GOLDEN_SR);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / GOLDEN_SR;
    phase += (2 * Math.PI * 196 * (1 + 0.004 * Math.sin(2 * Math.PI * 4.5 * t))) / GOLDEN_SR;
    let v = 0;
    for (let k = 1; k <= 8; k++) v += Math.sin(k * phase) / k;
    const env = Math.min(1, i / fade, (n - 1 - i) / fade);
    left[i] = 0.16 * v * env;
    right[i] = 0.16 * v * env * 0.92;
  }
  return new Map([['golden-tone', { left, right, rate: GOLDEN_SR }]]);
}

/**
 * Un clip de audio, en modo canción, con el stretch y el tono que se pidan.
 * Por defecto el loop de golpes: tempo 140 y clip de 4 beats, el loop de 2 s a
 * 120 se oye a 140 (×1,17 con stretch).
 */
function audioClipFixture(
  name: string,
  covers: string,
  clipOpts: { stretch: boolean; pitch?: number; length: number },
  source: { id: string; duration: number; samples: () => Map<string, SampleData> } = {
    id: 'golden-loop',
    duration: 2,
    samples: goldenLoopSample,
  },
): GoldenFixture {
  return {
    name,
    covers,
    tailSeconds: 0.25,
    samples: source.samples,
    build() {
      const { project } = base(name, 140);
      const track = Object.values(project.playlistTracks).find(
        (t) => t.arrangementId === project.activeArrangementId,
      )!;
      applyCommand(project, {
        type: 'registerSample',
        sample: { id: source.id, name: source.id, path: `qa:${source.id}`, hash: source.id, duration: source.duration },
      });
      applyCommand(project, {
        type: 'addClips',
        clips: [
          {
            id: buildId('clip'),
            kind: 'audio',
            playlistTrackId: track.id,
            start: 0,
            length: clipOpts.length,
            muted: false,
            sampleId: source.id,
            audioStretch: clipOpts.stretch,
            ...(clipOpts.pitch !== undefined ? { audioPitch: clipOpts.pitch } : {}),
          },
        ],
      });
      return compileProject(project, { mode: 'song' });
    },
  };
}

// ── El banco ─────────────────────────────────────────────────────────────────

export interface GoldenFixture {
  /** Clave estable en `baseline.json`. Renombrar = perder la línea base. */
  readonly name: string;
  /** Qué cambio de sonido cubre. Sale en el informe cuando el fixture falla. */
  readonly covers: string;
  readonly tailSeconds: number;
  build(): CompiledProject;
  /** Samples que necesita el render (sampler/slicer). */
  samples?(): Map<string, SampleData>;
}

/** Un canal solo, en modo patrón, con la cadena de inserts que se le pida. */
function instrument(
  name: string,
  covers: string,
  kind: Parameters<typeof createChannel>[0],
  params: Record<string, number>,
  notes: Note[],
  opts: { tail?: number; tempo?: number; extra?: Partial<ReturnType<typeof createChannel>> } = {},
): GoldenFixture {
  return {
    name,
    covers,
    tailSeconds: opts.tail ?? 0.5,
    build() {
      const { project, patternId } = base(name, opts.tempo);
      const ch = addChannel(project, kind, params, opts.extra);
      applyCommand(project, { type: 'addNotes', patternId, channelId: ch.id, notes });
      return compileProject(project, { mode: 'pattern', patternId });
    },
  };
}

/**
 * Un efecto (o una cadena) sobre una fuente fija.
 *
 * La fuente es SIEMPRE la misma —un 808 seco con un hat encima— para que la
 * diferencia entre dos fixtures de efecto sea el efecto y nada más. Lleva
 * grave y agudo a propósito: un efecto que solo toca una punta del espectro
 * (el low-end mono del `stereo`, el `tone` del vinilo) tiene que tener algo
 * que morder en su banda.
 */
function effectRig(
  name: string,
  covers: string,
  slots: (EffectSlot | null)[],
  opts: { tail?: number; lfo?: (trackIndex: number) => Lfo } = {},
): GoldenFixture {
  return {
    name,
    covers,
    tailSeconds: opts.tail ?? 1.5,
    build() {
      const { project, patternId } = base(name);
      const sub = addChannel(project, 'sub808', {
        tune: 0, decay: 1.2, drive: 0.45, glide: 0.06, punch: 0.5, tone: 900,
      });
      const drums = addChannel(project, 'drums', { kit: 0, tone: 0.5, decay: 1, punch: 0.5 });
      drums.mixerTrack = 1;
      applyCommand(project, {
        type: 'addNotes',
        patternId,
        channelId: sub.id,
        notes: [note(0, 1.5, 33), note(2, 1.5, 36)],
      });
      applyCommand(project, {
        type: 'addNotes',
        patternId,
        channelId: drums.id,
        notes: [
          note(0, 0.1, KICK), note(1, 0.1, HAT), note(1.5, 0.1, SNARE),
          note(2.5, 0.1, HAT), note(3, 0.1, HAT), note(3.5, 0.1, OPENHAT),
        ],
      });
      slots.forEach((slot, slotIndex) => {
        if (slot) applyCommand(project, { type: 'setEffect', trackIndex: 1, slotIndex, slot });
      });
      if (opts.lfo) {
        const lfo = opts.lfo(1);
        project.lfos[lfo.id] = lfo;
      }
      return compileProject(project, { mode: 'pattern', patternId });
    },
  };
}

export const GOLDEN_FIXTURES: readonly GoldenFixture[] = [
  // ── Instrumentos ───────────────────────────────────────────────────────────

  // El sonido de la casa: 808 con glide. Pasa por Sub808Voice (SVF `tone` +
  // DecayEnv + el glide one-pole) y por el low-end mono del master.
  instrument(
    'inst-sub808-glide',
    'Sub808Voice: glide, pitch env, SVF de tone, saturación',
    'sub808',
    { tune: 0, decay: 1.4, drive: 0.55, glide: 0.09, punch: 0.6, tone: 1100 },
    [
      note(0, 1.75, 33),
      note(2, 1, 40, { slide: true }),
      note(3, 1, 36, { slide: true }),
    ],
    { tail: 1.5 },
  ),

  // SynthVoice con envAmount alto y resonancia: es el camino que recorre la
  // guarda de umbral del 0,2 % de la v3.6 (voices.ts:177) muestra a muestra.
  instrument(
    'inst-synth-sweep',
    'SynthVoice: guarda de 0,2 % en el recálculo de coeficientes + SVF resonante',
    'synth',
    {
      wave: 0, cutoff: 400, resonance: 0.75, envAmount: 0.9,
      attack: 0.005, decay: 0.6, sustain: 0.5, release: 0.4,
      unison: 3, detune: 0.15, octave: 0,
    },
    [note(0, 1.5, 48), note(2, 1.5, 55)],
  ),

  instrument(
    'inst-supersaw-chord',
    'SupersawVoice: 7 osciladores, reparto estéreo y filtro',
    'supersaw',
    { detune: 0.5, blend: 0.7, cutoff: 6000 },
    [note(0, 2.5, 52), note(0, 2.5, 55), note(0, 2.5, 59)],
  ),

  instrument(
    'inst-fm-bell',
    'FmVoice: índice de modulación y envolvente del operador',
    'fm',
    {},
    [note(0, 1.5, 64), note(2, 1.5, 71)],
  ),

  // Los tres kits, por separado: `kit` cambia filtros y envolventes de CADA
  // pieza, así que un solo fixture de drums taparía dos tercios del motor.
  ...[0, 1, 2].map((kit) =>
    instrument(
      `inst-drums-kit${kit}`,
      `DrumVoice kit ${kit}: ruido filtrado (hat/clap/crash), Biquad y SVF por pieza`,
      'drums',
      { kit, tone: 0.5, decay: 1, punch: 0.55 },
      [
        note(0, 0.1, KICK), note(0, 0.1, CRASH),
        note(0.5, 0.1, HAT), note(1, 0.1, SNARE), note(1, 0.1, CLAP),
        note(1.5, 0.1, HAT), note(1.75, 0.1, RIM),
        note(2, 0.1, KICK), note(2.5, 0.1, OPENHAT), note(2.75, 0.1, SHAKER),
        note(3, 0.1, SNARE), note(3.25, 0.1, TOM), note(3.5, 0.1, CONGA),
      ],
      { tail: 1.5 },
    ),
  ),

  instrument(
    'inst-vox-vowels',
    'VoxVoice: formantes por vocal, aire y vibrato',
    'vox',
    { vowel: 0, breath: 0.35, vibrato: 0.4, attack: 0.06, release: 0.5, octave: 0 },
    [note(0, 1, 60), note(1.25, 1, 64), note(2.5, 1, 67)],
  ),

  instrument(
    'inst-nova-default',
    'NovaVoice con el preset por defecto: el motor de presets entero',
    'nova',
    {},
    [note(0, 1.5, 48), note(2, 1.5, 55)],
  ),

  instrument(
    'inst-prisma-default',
    'PrismaVoice con el preset por defecto: capas, ruido por hash y pluck',
    'prisma',
    // Como lo guardó un proyecto de la v3.24: desde la v4 el preajuste se carga más bajo.
    { level: 1 },
    [note(0, 1.5, 48), note(2, 1.5, 55)],
  ),

  {
    name: 'inst-sampler-pitched',
    covers: 'SamplerVoice: interpolación, transposición y envolvente',
    tailSeconds: 0.5,
    samples: goldenSample,
    build() {
      const { project, patternId } = base('inst-sampler-pitched');
      const ch = addChannel(project, 'sampler', {}, { sampleId: 'golden-sample' });
      applyCommand(project, {
        type: 'addNotes',
        patternId,
        channelId: ch.id,
        notes: [note(0, 1, 60), note(1.5, 1, 67), note(3, 1, 55)],
      });
      return compileProject(project, { mode: 'pattern', patternId });
    },
  },

  {
    name: 'inst-slicer-loop',
    covers: 'SlicerVoice: reparto de trozos y ventanas de ataque/release',
    tailSeconds: 0.5,
    samples: goldenSample,
    build() {
      const { project, patternId } = base('inst-slicer-loop');
      const ch = addChannel(
        project,
        'slicer',
        { slices: 8, attack: 0.002 },
        { sampleId: 'golden-sample' },
      );
      applyCommand(project, {
        type: 'addNotes',
        patternId,
        channelId: ch.id,
        notes: [0, 1, 2, 3, 4, 5].map((i) => note(i * 0.5, 0.45, 48 + i)),
      });
      return compileProject(project, { mode: 'pattern', patternId });
    },
  },

  // ── Efectos ────────────────────────────────────────────────────────────────

  // v3.5: el flush de denormales de la reverb. La cola larga es justo el tramo
  // donde el estado recursivo se hunde hacia cero.
  effectRig(
    'fx-reverb',
    'v3.5: anti-denormal de reverb.ts (cola larga)',
    [fx('reverb', { size: 0.75, damp: 0.35, width: 1, predelay: 0.03 }, 0.5)],
    { tail: 3 },
  ),

  effectRig(
    'fx-convolver',
    'Convolver: IR sintética determinista y convolución particionada',
    [fx('convolver', { size: 0.7, decay: 2.2, damp: 0.45, predelay: 0.02, width: 1 }, 0.45)],
    { tail: 3 },
  ),

  // El caso documentado: al meter el flush de denormales, el vinilo dejó de
  // dar silencio exacto bit a bit y un test tuvo que pasar de `toBe(0)` a
  // `toBeLessThan(6e-8)`. Ese cambio no lo destapó ningún golden porque no
  // había ninguno. Ahora lo hay.
  effectRig(
    'fx-vinyl',
    'v3.6: el vinilo dejó de dar silencio exacto (crackle/wow/flutter deterministas)',
    [fx('vinyl', { crackle: 0.45, noise: 0.35, wow: 0.35, flutter: 0.3, tone: 7000 })],
    { tail: 2 },
  ),

  // El sonido del delay: ping-pong, realimentación filtrada, tiempo por
  // división. Ojo con lo que este fixture NO fija: el flush de denormales del
  // lazo de DelayUnit. Se comprobó —perturbando `ANTI_DENORMAL` en effects.ts
  // diez veces— que flanger y phaser saltan y el delay no, y la razón es que
  // su línea de retardo es un Float32Array: mientras quede señal audible en
  // ella, sumarle 1e-20 se pierde entero en el redondeo. Esa DC solo se nota
  // tras un silencio de ~65 s con este feedback, y un golden de 65 s por
  // fixture no lo corre nadie. Lo que sí fija ese flush es
  // `dsp-denormal.test.ts`, que mira el estado del filtro en vez del audio —
  // que es la herramienta correcta para una propiedad de CPU, no de sonido.
  effectRig(
    'fx-delay',
    'El sonido del delay: ping-pong, realimentación filtrada y filtro de repeticiones',
    [fx('delay', { time: 3, feedback: 0.75, pingpong: 1, filter: 4000 }, 0.5)],
    { tail: 3 },
  ),

  effectRig(
    'fx-flanger',
    'v3.6: anti-denormal en FlangerUnit (línea de retardo Float32Array)',
    [fx('flanger', { rate: 0.35, depth: 0.7, feedback: 0.8 }, 0.6)],
    { tail: 2.5 },
  ),

  effectRig(
    'fx-phaser',
    'v3.6: anti-denormal en PhaserUnit + Allpass1',
    [fx('phaser', { rate: 0.45, depth: 0.8, stages: 6, feedback: 0.7 }, 0.6)],
    { tail: 2.5 },
  ),

  // v3.6: la otra mitad de la guarda del 0,2 % vive en AutofilterUnit. Con el
  // LFO al máximo el corte se mueve en CADA muestra, que es el caso en el que
  // la guarda decide si recalcula o no.
  effectRig(
    'fx-autofilter',
    'v3.6: guarda de 0,2 % en AutofilterUnit + SVF barrido por LFO',
    [fx('autofilter', {
      type: 0, cutoff: 800, resonance: 0.7, lfoRate: 3.5, lfoAmount: 0.9, envAmount: 0.5,
    })],
  ),

  // v3.7: el OTRO camino del suavizado, el que el banco no cubría.
  // `fx-autofilter` (arriba) mueve su corte con el LFO interno, o sea muestra a
  // muestra: desde la v3.7 su SVF es 'per-sample' y no suaviza nada. Lo que
  // ningún fixture tocaba es el `cutoff` que llega POR BLOQUE, en escalones —
  // el caso para el que el suavizado existe. Ahora que el filtro ya no lo
  // amortigua, quien lo desliza es la propia AutofilterUnit (`cutoffLive`), y
  // sin esa pieza vuelve el zipper: medido, 18,4 dB de basura por encima de
  // 6 kHz. Este fixture es lo único del banco que la fija.
  effectRig(
    'fx-autofilter-sweep',
    'v3.7: cutoff del autofiltro automatizado POR BLOQUE — el deslizado propio de AutofilterUnit',
    [fx('autofilter', {
      type: 0, cutoff: 700, resonance: 0.75, lfoRate: 0.05, lfoAmount: 0, envAmount: 0,
    })],
    {
      lfo: (trackIndex) => ({
        id: buildId('lfo'),
        target: { kind: 'effect', trackIndex, slotIndex: 0, param: 'cutoff' },
        shape: 'sine',
        rateBeats: 2,
        amount: 0.85,
        phase: 0,
        enabled: true,
      }),
    },
  ),

  // v3.5: el suavizado de coeficientes (COEF_SMOOTH_SECONDS en filters.ts).
  // Sin un parámetro EN MOVIMIENTO el suavizado es un no-op numérico (el
  // objetivo ya es el valor vivo), así que este fixture automatiza el EQ con
  // un LFO: es el único sitio del banco donde la rampa de 5 ms se oye.
  effectRig(
    'fx-eq-smoothing',
    'v3.5: suavizado de coeficientes de Biquad con el EQ en movimiento (LFO)',
    [fx('eq', {
      hpFreq: 45, lowGain: 4, lowFreq: 90, midGain: -6, midFreq: 1200, midQ: 3,
      highGain: 5, highFreq: 7000, lpFreq: 15000,
    })],
    {
      lfo: (trackIndex) => ({
        id: buildId('lfo'),
        target: { kind: 'effect', trackIndex, slotIndex: 0, param: 'midFreq' },
        shape: 'sine',
        rateBeats: 2,
        amount: 0.85,
        phase: 0,
        enabled: true,
      }),
    },
  ),

  // Biquad como StripEq: el EQ de pista que corre en CADA canal del mixer.
  // Aquí se toca desde la pista, no desde un slot de efecto.
  {
    name: 'fx-strip-eq',
    covers: 'v3.6: Biquad como StripEq — el EQ de pista de cada canal del mixer',
    tailSeconds: 1.5,
    build() {
      const { project, patternId } = base('fx-strip-eq');
      const drums = addChannel(project, 'drums', { kit: 0, tone: 0.6, decay: 1.1, punch: 0.5 });
      applyCommand(project, {
        type: 'addNotes',
        patternId,
        channelId: drums.id,
        notes: [
          note(0, 0.1, KICK), note(0.5, 0.1, HAT), note(1, 0.1, SNARE),
          note(1.5, 0.1, HAT), note(2, 0.1, KICK), note(2.5, 0.1, OPENHAT),
          note(3, 0.1, SNARE), note(3.5, 0.1, HAT),
        ],
      });
      const track = project.mixer[1]!;
      track.eqLow = 5;
      track.eqMid = -7;
      track.eqHigh = 6;
      return compileProject(project, { mode: 'pattern', patternId });
    },
  },

  effectRig(
    'fx-distortion-bitcrush',
    'Saturación y bitcrush: la parte no lineal de la cadena',
    [
      fx('distortion', { drive: 0.6, tone: 5000, mode: 0, output: 0.9 }, 0.7),
      fx('bitcrush', { bits: 6, downsample: 6 }, 0.5),
    ],
  ),

  effectRig(
    'fx-drive-4x',
    'Orbit Drive a 4x: la curva con ADAA, el sobremuestreo y «Igualar volumen»',
    [fx('distortion', { drive: 0.6, tone: 9000, mode: 2, output: 1, match: 1, quality: 2 })],
  ),

  effectRig(
    'fx-delay-aparte',
    'Orbit Delay con todo lo nuevo: aparte mientras suena, tresillo y sin graves en el lazo',
    [fx('delay', { time: 3, feedback: 0.55, pingpong: 1, filter: 6000, duck: 14, duckRelease: 0.12, triplet: 1, lowCut: 300 }, 0.5)],
  ),

  effectRig(
    'fx-entrada-estereo',
    'Coro, delay y reverb con la entrada en estéreo: lo de los lados pasa',
    [
      fx('chorus', { rate: 0.9, depth: 0.6, voices: 3, stereoIn: 1 }, 0.5),
      fx('delay', { time: 3, feedback: 0.4, pingpong: 1, filter: 5000, stereoIn: 1 }, 0.3),
      fx('reverb', { size: 0.6, damp: 0.4, width: 1, predelay: 0.02, stereoIn: 1 }, 0.3),
    ],
  ),

  effectRig(
    'fx-chorus-gate',
    'Chorus (balance de voces) y gate (envolvente con umbral)',
    [
      fx('chorus', { rate: 0.9, depth: 0.6, voices: 4 }, 0.5),
      fx('gate', { threshold: -32, attack: 0.002, release: 0.12 }),
    ],
  ),

  effectRig(
    'fx-clip',
    'Orbit Clip a 2x: la curva con ADAA, el sobremuestreo y el limitador del final',
    [fx('clipper', { push: 9, ceiling: -1, knee: 0.35, listen: 0, match: 0, output: -2, quality: 1 })],
  ),

  effectRig(
    'fx-deesser',
    'Orbit De-esser: el detector relativo y la estantería de polos fijos',
    [fx('deesser', { freq: 5500, threshold: -20, cut: 8, attack: 0.001, release: 0.04, band: 0, listen: 0 })],
  ),
  effectRig(
    'fx-limiter-smooth',
    'Orbit Limiter en «Suave» con pico real: anticipación, medias móviles y soltada doble',
    [fx('limiter', { gain: 9, ceiling: -1, release: 0.05, truePeak: 1, mode: 1 })],
  ),

  effectRig(
    'fx-pump',
    'Orbit Bombeo: la curva con el tempo, y los agudos aparte',
    [fx('pump', { amount: 0.8, length: 3, trigger: 0, hold: 0.1, curve: 0.2, highs: 0.4, split: 150 })],
  ),
  effectRig(
    'fx-timefx',
    'Orbit Tiempo: el anillo a media velocidad, sus fundidos y el grave intacto',
    [fx('timefx', { mode: 0, span: 1, when: 0, lowKeep: 90, smooth: 0.012 })],
  ),

  // La cadena de master de verdad: compresor + EQ + estéreo + limiter. Es la
  // que decide el sonido de CUALQUIER export, así que si algo se mueve aquí se
  // mueve en todo lo que salga del programa.
  effectRig(
    'fx-master-chain',
    'Cadena de master: compresor, EQ, ancho estéreo con low-end mono y limiter',
    [
      fx('compressor', {
        threshold: -20, ratio: 4, attack: 0.008, release: 0.14, knee: 6, makeup: 3,
      }),
      fx('eq', {
        hpFreq: 30, lowGain: 2, lowFreq: 100, midGain: -2, midFreq: 900, midQ: 1.2,
        highGain: 3, highFreq: 8000, lpFreq: 18000,
      }),
      fx('stereo', { width: 1.4, gain: 1, monoBelow: 110 }),
      fx('limiter', { gain: 4, ceiling: -0.3, release: 0.06 }),
    ],
  ),

  // Time-stretch de un clip de audio: el motor de grains de los clips. Hasta
  // la v3.19 ningún fixture pasaba por él, y es justo donde «Cuadrar al
  // proyecto» mete casi todo lo que suelta el usuario. Loop a 120 estirado a
  // 140 (×1,17): golpes y tono a la vez.
  audioClipFixture(
    'audio-clip-stretch',
    'Time-stretch de clips de audio (grains): ataques y fase con el loop a otro tempo',
    { stretch: true, length: 4 },
  ),
  // El mismo motor para el pitch-shift (+3 st sin mover la duración): el tono
  // que escribe el cuadre al llevar un loop a la tonalidad del proyecto.
  audioClipFixture(
    'audio-clip-pitch',
    'Pitch-shift de clips de audio (+3 st, duración intacta)',
    { stretch: false, pitch: 3, length: 4.667 },
  ),
  // v3.22: una nota sostenida sin ataques, estirada y transpuesta a la vez. La
  // cadena WSOLA se re-anclaba cada 48 grains (~1 s) sin alinear y dejaba un
  // salto de fase por segundo en voces largas, pads y colas de 808; los dos
  // fixtures de arriba no lo veían porque su loop tiene un golpe cada 0,5 s.
  // 3 s de tono en 8 beats a 140 (3,43 s, ×1,14) cruzan varias de esas anclas.
  audioClipFixture(
    'audio-clip-sustained',
    'v3.22: stretch + pitch (+2 st) de una nota sostenida sin ataques: la cadena WSOLA sin re-anclar cada segundo',
    { stretch: true, pitch: 2, length: 8 },
    { id: 'golden-tone', duration: 3, samples: goldenToneSample },
  ),

  // v3.20: Orbit Autotune, la afinación en tiempo real del insert (detector
  // YIN + desplazador por grains síncrono al tono). Una voz sintética
  // desafinada en un carril de audio que va a la pista 1, con el corrector
  // DURO (velocidad 0, el efecto trap) a La menor: fija la nota corregida, el
  // salto entre notas del portamento, que la «s» pasa limpia y la latencia.
  {
    name: 'fx-autotune-hard',
    covers: 'v3.20: Autotune en tiempo real (v3.19: YIN + grains síncronos; v3.20: detector nuevo y modo Directo de fábrica) duro a La menor sobre una voz desafinada',
    tailSeconds: 0.25,
    samples: goldenVoiceSample,
    build() {
      const { project } = base('fx-autotune-hard', 120);
      const track = Object.values(project.playlistTracks).find(
        (t) => t.arrangementId === project.activeArrangementId,
      )!;
      track.mixerTrack = 1;
      applyCommand(project, {
        type: 'registerSample',
        sample: { id: 'golden-voice', name: 'golden-voice', path: 'qa:golden-voice', hash: 'golden-voice', duration: 2 },
      });
      applyCommand(project, {
        type: 'addClips',
        clips: [
          {
            id: buildId('clip'),
            kind: 'audio',
            playlistTrackId: track.id,
            start: 0,
            length: 4,
            muted: false,
            sampleId: 'golden-voice',
          },
        ],
      });
      applyCommand(project, {
        type: 'setEffect',
        trackIndex: 1,
        slotIndex: 0,
        slot: fx('autotune', { root: 9, scale: 2, speed: 0, amount: 1 }),
      });
      return compileProject(project, { mode: 'song' });
    },
  },

  // v3.20: Autotune v2 (TD-PSOLA) en su otro extremo, el NATURAL: velocidad
  // 50 ms con humanize, y una corrección GRANDE porque solo vale la tónica
  // (`noteMask` = La): 262 Hz baja 3 st al La y 192 Hz sube 2,3 st. Es donde
  // un desplazador sin formantes se oye a ardilla/hueco; aquí fija que la
  // envolvente se queda, el deslizamiento con `speed`/`humanize` y, con
  // `formant` −2, el re-muestreo de los granos. En modo Formantes (TD-PSOLA; su etiqueta era «Calidad»):
  // el Directo, el de fábrica, no conserva formantes; ese lo cubre
  // `fx-autotune-hard`, que no fija `mode`.
  {
    name: 'fx-autotune-formant',
    covers: 'v3.20: Autotune v2 en modo Formantes (TD-PSOLA) natural (50 ms + humanize), corrección grande a la tónica y formante −2 st',
    tailSeconds: 0.25,
    samples: goldenVoiceSample,
    build() {
      const { project } = base('fx-autotune-formant', 120);
      const track = Object.values(project.playlistTracks).find(
        (t) => t.arrangementId === project.activeArrangementId,
      )!;
      track.mixerTrack = 1;
      applyCommand(project, {
        type: 'registerSample',
        sample: { id: 'golden-voice', name: 'golden-voice', path: 'qa:golden-voice', hash: 'golden-voice', duration: 2 },
      });
      applyCommand(project, {
        type: 'addClips',
        clips: [
          {
            id: buildId('clip'),
            kind: 'audio',
            playlistTrackId: track.id,
            start: 0,
            length: 4,
            muted: false,
            sampleId: 'golden-voice',
          },
        ],
      });
      applyCommand(project, {
        type: 'setEffect',
        trackIndex: 1,
        slotIndex: 0,
        slot: fx('autotune', { root: 9, scale: 2, noteMask: 1, speed: 50, humanize: 0.5, formant: -2, preserve: 1, mode: 0 }),
      });
      return compileProject(project, { mode: 'song' });
    },
  },

  // v4 (PRO-01 a PRO-04): el 808 de sample entero, a una voz, en su nota y con slide. Al final para no mover los ids.
  {
    name: 'inst-sampler-808',
    covers: 'v4: SamplerVoice entera, Mono, nota original, caída, slide de su nota y grupo de corte entre canales',
    tailSeconds: 0.5,
    samples: goldenSample,
    build() {
      const { project, patternId } = base('inst-sampler-808');
      const low = addChannel(project, 'sampler', { oneShot: 1, voiceMode: 1, root: 65, decay: 1.5, cutGroup: 2 }, { sampleId: 'golden-sample' });
      const cut = addChannel(project, 'sampler', { oneShot: 1, cutGroup: 2 }, { sampleId: 'golden-sample' });
      applyCommand(project, {
        type: 'addNotes', patternId, channelId: low.id,
        notes: [note(0, 0.25, 65), note(0.5, 0.75, 72, { slide: true }), note(1.5, 0.25, 60), note(2, 0.25, 67)],
      });
      applyCommand(project, { type: 'addNotes', patternId, channelId: cut.id, notes: [note(2.75, 0.25, 72)] });
      return compileProject(project, { mode: 'pattern', patternId });
    },
  },
  instrument(
    'inst-sub808-mono',
    'v4: Sub808Voice a una voz y con el slide del largo de su nota',
    'sub808',
    { voiceMode: 1, slideLen: 1, decay: 2, glide: 0.06 },
    [note(0, 1, 36), note(1, 1, 43, { slide: true }), note(2.5, 0.5, 38)],
  ),

  // v4 (DSP-20 y DSP-21).
  effectRig('fx-eq-siete', 'v4: bandas 6 y 7 del ecualizador y cortes de 24 y 48 dB/oct', [
    fx('eq', { hpFreq: 60, hpSlope: 1, lpFreq: 9000, lpSlope: 3, mid2Gain: -9, mid2Freq: 180, mid2Q: 9, mid3Gain: 6, mid3Freq: 4200, mid3Q: 0.5 }),
  ], { tail: 0.5 }),
  effectRig('fx-comp-detector', 'v4: compresor con el detector sin graves y compensando solo', [
    fx('compressor', { threshold: -30, ratio: 6, attack: 0.002, release: 0.08, scHp: 140, autoGain: 1 }),
  ], { tail: 0.5 }),
];

// ── El encoder Opus ──────────────────────────────────────────────────────────

/**
 * El encoder es la otra mitad de los nueve cambios de sonido sin fijar: los
 * transitorios y el postfiltro de la v3.5, y el pesado del Viterbi por
 * importancia espectral de la v3.6. No cabe en un fixture de render porque su
 * salida no son muestras, son BYTES de un flujo entrópico — y ahí la única
 * comparación que significa algo es la igualdad exacta: en un bitstream
 * codificado con rango no existe «casi igual», un bit distinto es otro
 * archivo. Por eso estos fixtures no llevan métricas con tolerancia; llevan el
 * hash de los bytes y su longitud.
 *
 * La fuente es un render del propio banco a 48 kHz —la frecuencia a la que
 * trabaja CELT, sin remuestrear— para que esto cubra el camino real del
 * export (motor → encoder) y no un tono de laboratorio.
 *
 * ── Por qué son DOS y no tres ───────────────────────────────────────────────
 *
 * Había un tercero, `opus-drums` (percusión, la fuente del detector de
 * transitorios). Se quitó, y las dos mitades de esa decisión están medidas:
 *
 * **No era portable.** Con el MISMO PCM de entrada —idéntico bit a bit en las
 * cinco plataformas probadas— el flujo de la percusión salía distinto:
 * 262 bytes de 38 640 entre V8 12 y V8 13, y 234 entre x64 y arm64. Los
 * tamaños de paquete no cambiaban, o sea que el reparto de bits era el mismo;
 * lo que cambiaba era el CONTENIDO de algunas tramas. Un transitorio deja al
 * detector justo sobre su umbral, y ahí un último bit decide si la trama va en
 * bloques cortos o largos. Un golden sobre esa señal no fija el encoder: fija
 * la versión de V8, y rompería en la próxima subida de Node — con lo que
 * acabaría saltado, que es la única forma de que un golden no sirva de nada.
 *
 * **Y no cubría nada que los otros dos no cubran.** Medido perturbando los
 * tres cambios de sonido reales del encoder, uno a uno (ver `docs/GOLDEN.md`):
 *
 *   cambio                          drums  chord  sub
 *   ------------------------------- -----  -----  ---
 *   umbral de transitorios (v3.5)     no     no   SÍ
 *   ganancia del postfiltro (v3.5)    SÍ     SÍ   SÍ
 *   pesado del Viterbi (v3.6)         SÍ     SÍ   no
 *
 * Las dos veces que `opus-drums` salta, `opus-chord` salta con él. Quitarlo no
 * abre ningún agujero; dejarlo abría uno peor.
 *
 * `opus-chord` y `opus-sub` sí se midieron idénticos byte a byte en las cinco
 * plataformas (win32/linux, x64/arm64, V8 11, 12 y 13): son, de hecho, lo más
 * portable de todo el banco.
 */
export interface OpusFixture {
  readonly name: string;
  readonly covers: string;
  /** Fixture de render que hace de fuente. */
  readonly source: string;
  readonly bitrate: number;
}

export const GOLDEN_OPUS_FIXTURES: readonly OpusFixture[] = [
  // Un acorde sostenido: el caso tonal que el pesado del Viterbi por
  // importancia espectral de la v3.6 vino a recuperar.
  {
    name: 'opus-chord',
    covers: 'v3.6: Viterbi por importancia espectral, y postfiltro, sobre material tonal',
    source: 'inst-supersaw-chord',
    bitrate: 96000,
  },
  // 808 y graves: el postfiltro de la v3.5 actúa sobre la periodicidad, que es
  // lo que un sub sostenido tiene de sobra.
  {
    name: 'opus-sub',
    covers: 'v3.5: umbral de transitorios y postfiltro sobre material grave sostenido',
    source: 'inst-sub808-glide',
    bitrate: 64000,
  },
];
