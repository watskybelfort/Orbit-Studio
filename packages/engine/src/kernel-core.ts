/**
 * KernelCore: el motor completo, independiente del AudioWorklet.
 * - En vivo: kernel.worklet.ts lo envuelve en un AudioWorkletProcessor.
 * - Offline/tests: se le llama process() en bucle y se recoge el audio.
 * Regla dura: CERO alocaciones dentro de process(); todo se preasigna en
 * setSnapshot()/mensajes (que corren entre bloques).
 */

import {
  DRUM_MAP,
  MAX_INPUT_CHANNELS,
  MAX_INPUT_ROUTES,
  completeEffectParams,
  effectSpecs,
  findParamSpec,
  instrumentSpecs,
  soundParam,
  type ParamSpec,
} from '@orbit/core';
import type {
  CompiledAudioClip,
  CompiledAutomationEvent,
  CompiledChannel,
  CompiledEffect,
  CompiledInputRoute,
  CompiledMixerTrack,
  CompiledParamTarget,
  CompiledProject,
  FromKernel,
  InputCaptureChunk,
  MeterFrame,
  PreviewFit,
  SlotWatch,
  ToKernel,
} from './protocol';
import {
  SLOT_DETAIL,
  SLOT_LIVE,
  SLOT_POINTS,
  SLOT_POINT_STRIDE,
  SLOT_TAP,
  SLOT_WATCH_MAX,
  TUNE_POINT_STRIDE,
  TUNE_WATCH_POINTS,
} from './protocol';
import {
  EVENT_STRIDE,
  EV_CHANNEL,
  EV_DURATION,
  EV_KEY,
  EV_PAN,
  EV_SLIDE,
  EV_START,
  EV_VELOCITY,
  packEvents,
} from './snapshot-pack';
import { FX_TRANSPORT, createEffect, type EffectUnit } from './dsp/effects';
import { FxSlot, chainLatency, copyAudio, fadeOut, fxFade, isAudio, linkChain } from './dsp/fx-slot';
import { PdcDelay } from './dsp/pdc-delay';
import { SlotMeter } from './dsp/slot-meter';
import {
  convolverIrPending,
  drainConvolverIrOutbox,
  type ConvolverIrRequest,
  type OrbitConvolver,
} from './dsp/convolver';
import { Biquad } from './dsp/filters';
import type { TempoSegment } from './tempo';
import { MultiSamplerVoice, Voice, createVoice, type SampleData, type VoiceContext } from './dsp/voices';
import type { LiveChannel } from './dsp/voice-base';
import {
  GRAIN_FALLBACK_SPAN,
  GrainChain,
  SourceReader,
  STRETCH_HOP_SEC,
  STRETCH_TAIL_SEC,
  STRETCH_TOLERANCE_SEC,
  stretchTransients,
} from './render/stretch';
import {
  PLAN_META,
  stretchPlanKey,
  type StretchPlanData,
  type StretchPlanRequest,
  type StretchSource,
} from './render/stretch-plan';
import { STRETCH_SOURCE_CHUNK, type StretchSourceChunk } from './render/stretch-sources';

/**
 * Memoria del motor de grains por clip de audio, en un solo `Float64Array`
 * (`GRAIN_STRIDE` números por clip). Lo reserva `cacheClipSeconds` al cambiar
 * el proyecto; dentro de `process()` solo se lee y se escribe. Es una caché:
 * borrarla no cambia el sonido, solo obliga a recalcular.
 */
const GS_HINT = 0; // último tramo usado: pista para no buscarlo cada muestra
const GS_CUR = 1; // memoria de la cadena del tramo en curso (4 números)
const GS_TAIL = 6; // y la del tramo anterior, para la cola de 2 ms
const GRAIN_STRIDE = 11;
/** Dentro de cada memoria: tramo, grain y los dos arranques. */
const GSL_SEG = 0;
const GSL_G = 1;
const GSL_A = 2;
const GSL_B = 3;
const GSL_C = 4; // coherencia del par (ver `pairCoherence`)
// La cadena de WSOLA en sí (`GrainChain`, `GRAIN_FALLBACK_SPAN`, `clampGrainStart`)
// vive en `render/stretch.ts`: la comparte con el precálculo de
// `render/stretch-plan.ts`, que tiene que dar los mismos números bit a bit.

/**
 * Geometría de grains de un clip, la que sale de `clipGrainGeometry`: índices
 * en un `Float64Array` de trabajo, para no devolver un objeto por clip y bloque.
 */
/** Infinity leído de un Float64Array: un `Infinity` literal en una rama es un
 * HeapNumber constante, y mezclarlo con números leídos de arrays obliga a
 * algunos niveles del JIT a empaquetar el resultado. */
const POS_INF = new Float64Array([Infinity]);

const GG_USE = 0; // 1 = el clip pasa por el motor de grains
const GG_RATIO = 1;
const GG_HOP = 2;
const GG_SRC_BASE = 3;
const GG_STEP = 4;
const GG_READ = 5;
const GG_GRAIN_OFFSET = 6;
const GG_CLIP_SEC = 7; // entrada: segundos del clip
const GG_SRC_SEC = 8; // trabajo
const GG_SPEED = 9; // trabajo
const GG_SIZE = 10;

/**
 * Plan de stretch tal como lo guarda el kernel: los arranques precalculados
 * de un clip (`render/stretch-plan.ts`).
 */
interface BoundPlan {
  key: string;
  sampleId: string;
  outFrom: number;
  outTo: number;
  meta: Float64Array;
  starts: Float64Array;
}

/**
 * Geometría de grains del clip: si pasa por el motor de grains y con qué
 * avance. La usan `process()` (por bloque) y `bindStretchPlans` (al poner el
 * snapshot, para la clave del plan): las mismas expresiones en un solo sitio,
 * porque la clave tiene que coincidir con lo que lee `process()` bit a bit.
 * Escribe en `out` (índices `GG_*`); cero alocaciones.
 */
function clipGrainGeometry(clip: CompiledAudioClip, data: SampleData, sr: number, out: Float64Array): void {
  // La duración del clip entra por `out[GG_CLIP_SEC]` y no como argumento:
  // se llama por clip y bloque, y un double que cruza una llamada que no se
  // inlina se empaqueta en un HeapNumber nuevo.
  const clipSec = out[GG_CLIP_SEC]!;
  // Por ramas y a través de `out`, no con `??` ni ternarias que mezclen un
  // campo opcional o una constante entera con un double: esas mezclas el JIT
  // las resuelve como valor genérico y empaqueta el double (por clip y bloque).
  if (clip.sourceLength !== undefined) out[GG_SRC_SEC] = clip.sourceLength;
  else out[GG_SRC_SEC] = data.left.length / data.rate - clip.offset;
  const srcSec = out[GG_SRC_SEC]!;
  // Una pieza pequeña conserva el modo del original aunque el corte deje
  // menos de 10 ms. Los clips antiguos mantienen su umbral de siempre.
  const minSpan = clip.sourceLength === undefined ? 0.01 : 0;
  const doStretch = clip.stretch && srcSec > minSpan && clipSec > minSpan;
  // Pitch-shift = resample + stretch inverso, con el MISMO motor de
  // grains: `speed` es lo rápido que se lee DENTRO del grain (eso sube o
  // baja el tono y de paso acortaría el clip) y `ratio` lo rápido que
  // avanzan los arranques de grain (eso devuelve la duración a su sitio).
  // Separando las dos velocidades el tono y el tiempo dejan de ir atados.
  const semitones = clip.pitch ?? 0;
  if (semitones === 0) out[GG_SPEED] = 1;
  else out[GG_SPEED] = Math.pow(2, semitones / 12);
  const speed = out[GG_SPEED]!;
  // Avance de la fuente por sample de salida: con stretch, el que haga
  // falta para llenar el clip; sin él, tiempo natural (1).
  if (doStretch) out[GG_RATIO] = srcSec / clipSec;
  else out[GG_RATIO] = 1;
  const ratio = out[GG_RATIO]!;
  const natRate = data.rate / sr;
  const grainOffset = clip.grainOffset ?? 0;
  out[GG_USE] = doStretch || speed !== 1 ? 1 : 0;
  out[GG_HOP] = Math.max(64, Math.round(STRETCH_HOP_SEC * sr)); // medio grain ~22 ms
  out[GG_SRC_BASE] = (clip.offset - grainOffset) * data.rate;
  // Grains, en muestras de la FUENTE: cuánto avanza el arranque por
  // muestra de salida (`step`) y cuánto se lee dentro del grain (`read`).
  out[GG_STEP] = ratio * natRate;
  out[GG_READ] = speed * natRate;
  out[GG_GRAIN_OFFSET] = grainOffset;
}

// Escucha de un loop del Navegador: sitios de `previewClock`.
const PV_RATIO = 0;
const PV_SPEED = 1;
const PV_FROM = 2; // muestras de salida
const PV_PERIOD = 3; // muestras de salida; 0 = una vez
const PV_AT = 4; // por dónde va, desde el principio del archivo
const PV_BEAT = 5; // dónde debería empezar el bloque siguiente si nadie salta
const PV_SPB = 6; // de `process()`: beats por muestra
const PV_START = 7; // de `process()`: beat del arranque del bloque
const PV_WRAP = 8; // de `process()`: beat tras la vuelta del loop
const PV_LAST_L = 9; // lo último que sonó
const PV_LAST_R = 10;
const PV_TAIL_L = 11; // el escalón de un corte, apagándose
const PV_TAIL_R = 12;
const PV_SIZE = 13;
/** Lo que tarda en apagarse el escalón de un corte. */
const PREVIEW_CUT_SEC = 0.0015;

export const MAX_BLOCK = 128;

/**
 * Buffer de la grabación de pista: cuatro veces el intervalo de medidores
 * (16 bloques), margen de sobra para que un frame tardón no pierda audio.
 */
const CAPTURE_BUFFER = MAX_BLOCK * 16 * 4;

/** Los sitios de `frameArray`: qué lleva cada array del cuadro de medidores. */
const FRAME_PEAKS = 0;
const FRAME_RMS = 1;
const FRAME_MASTER_PEAKS = 2;
const FRAME_SCOPE = 3;
const FRAME_TUNE = 4;
const FRAME_INPUT_PEAKS = 5;
const FRAME_CAPTURE = 6; // y el siguiente: L y R
const FRAME_INPUT = 8; // de cuatro en cuatro por ruta: cruda L y R, impresa L y R
const FRAME_SLOTS = FRAME_INPUT + 4 * MAX_INPUT_ROUTES; // y los cuatro siguientes: puntos, vivos, detalle y los dos audios
const FRAME_MASTER = FRAME_SLOTS + 5;
/** Más de lo que mide ninguno (el mayor, una captura entera). */
const FRAME_SIZES = CAPTURE_BUFFER * 2;

/**
 * Puntos del medidor de afinación que se guardan entre dos frames. El Autotune
 * da uno cada ~2,5 ms y un frame son ~46 ms (≈ 19 puntos): 1024 cubren casi
 * un segundo de UI atascada; si se llena, se pierden los más antiguos.
 */
const TUNE_RING_POINTS = 1024;

interface ActiveVoice {
  voice: Voice;
  /** Beat absoluto en que suelta la nota (Infinity = preview sostenido). */
  offBeat: number;
  /** Offset de sample dentro del bloque de arranque (se consume una vez). */
  pendingOffset: number;
  released: boolean;
  previewKey: string | null;
  /** Pan de la NOTA (-1..1, 0 = centro). Se combina con el pan del canal. */
  pan: number;
  /**
   * Sample(s) que esta voz puede estar leyendo: el id suelto (sampler, slicer),
   * la lista del keymap, o null si el instrumento no toca ningún sample.
   *
   * Se copia del canal al nacer la voz —del array que `setSnapshot` dejó ya
   * hecho, así que no se aloca nada aquí— y se guarda TAL COMO ESTABA el canal
   * entonces: una voz nacida con el sample A sigue protegiendo A aunque el
   * canal haya pasado a B mientras su cola termina de sonar.
   */
  sampleRef: string | readonly string[] | null;
  /**
   * Ganancias L/R con las que la voz sumó al bus en el bloque anterior (solo
   * canales sin inserts; NaN = aún ninguna). Si cambian —fader, pan, mute del
   * canal— el bloque va en rampa de una a otra (02-H5).
   */
  gL: number;
  gR: number;
  /**
   * Muestra del bloque en curso en la que cae su note-off (02-H7), o -1. La
   * voz ya cuenta como soltada (`released`), pero la envolvente arranca su
   * release EN esa muestra y no en la 0 del bloque: el render se parte ahí.
   */
  offAt: number;
  /**
   * «Callar ya» (ver `silence`): muestra del bloque desde la que se está yendo,
   * o -1 si no se va. Aparte de `released` a propósito: un golpe que suena entero
   * cuenta como soltado en cuanto acaba su paso, y es justo entonces cuando hay
   * que poder callarlo.
   */
  cutAt: number;
  /** Muestras que ya lleva de ese fundido. */
  cutPos: number;
  /** En qué muestra del transporte nació: dos de la misma son un golpe, y no se cortan entre ellas. */
  born: number;
  /** Su grupo de corte (ver `cutGroupOf`), o 0. */
  group: number;
}

const MAX_VOICES = 64;
/** Los instrumentos cuyo Mono calla lo de antes en vez de soltarlo. Prisma suelta, con su relajación. */
const ONE_VOICE: ReadonlySet<string> = new Set(['sub808', 'sampler', 'slicer']);

/**
 * El grupo de corte con el que nace una voz: el del canal vale para todo el proyecto (1 a 8), el de una zona del keymap
 * solo dentro de su canal, y el de Orbit Drums solo para sus dos hats. 0, ninguno.
 */
function cutGroupOf(ch: CompiledChannel, channelIndex: number, key: number, voice: Voice): number {
  if (voice instanceof MultiSamplerVoice && voice.cutGroup !== undefined) return (channelIndex + 1) * 100 + voice.cutGroup;
  if (ch.instrumentPluginId !== undefined) return 0;
  const piece = ch.kind === 'drums' ? DRUM_MAP[key] : undefined;
  if (piece === 'hat' || piece === 'openhat') return Math.round(ch.params['hatGroup'] ?? 0);
  return ch.kind === 'sampler' || ch.kind === 'slicer' ? Math.round(ch.params['cutGroup'] ?? 0) : 0;
}
/** Lo que tarda en irse una voz a la que se manda callar: corto, y sin chasquido ni en un grave de 33 Hz. */
const CUT_SECONDS = 0.005;

/** El fundido de «callar ya», de 1 a 0 y sin esquinas en las puntas (`1 − m²(3 − 2m)`), muestra a muestra. */
function cutFade(sr: number): Float64Array {
  const len = Math.max(1, Math.round(CUT_SECONDS * sr));
  const out = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    const m = (i + 1) / len;
    out[i] = 1 - m * m * (3 - 2 * m);
  }
  return out;
}

/**
 * Entrada de las rampas de ganancia (02-H5): g0 L/R del bloque anterior y g1
 * L/R de este. Por un array y no como argumentos: un double que cruza una
 * llamada que no se inlina se empaqueta en un HeapNumber.
 */
const RAMP = new Float64Array(4);
/** Ganancias L/R de la voz que se está renderizando por tramos (ver `renderSpan`). */
const VOICE_G = new Float64Array(2);
/** Orígenes del bloque para `markNoteOffs` (ver ahí). */
const NOTE_OFF_BASES = new Float64Array(3);

/** `FX_TRANSPORT` del bloque, sin el retraso de nadie: de aquí sale el de cada hueco. */
const CLOCK = new Float64Array(6);

/** Pide a una línea de compensación su retardo; `settle`, de una (aún no suena nada). */
function setLag(line: PdcDelay | null | undefined, delay: number, settle: boolean): void {
  if (!line || line.delay === delay) return;
  if (settle) line.settle(delay);
  else line.delay = delay;
}

/**
 * Drenaje de colas al mutear (02-H4). Una cadena muteada no deja de procesarse
 * de golpe: sigue corriendo con entrada a cero, sin sonar, hasta que su salida
 * lleva `DRAIN_QUIET_SECONDS` por debajo de `DRAIN_FLOOR` (−100 dBFS), o como
 * mucho `DRAIN_MAX_SECONDS`. Sin esto la cola de un delay o una reverb se
 * quedaba CONGELADA tal cual al mutear y salía entera al desmutear, aunque
 * hubieran pasado minutos (medido: −7,8 dBFS tras 10 s, casi el pico que había
 * al mutear). Quitar un solo desmutea todas las pistas a la vez, así que todas
 * soltaban su cola vieja juntas.
 *
 * Los 4 s de silencio cubren el hueco más largo entre dos repeticiones de un
 * delay (1/2 a 60 BPM = 2 s, más predelay); el tope corta los efectos que no
 * callan nunca (ruido de vinilo, realimentación al máximo). Mientras drena,
 * una cadena cuesta lo mismo que sonando; después, nada.
 */
const DRAIN_FLOOR = 1e-5;
const DRAIN_QUIET_SECONDS = 4;
const DRAIN_MAX_SECONDS = 30;

/**
 * Los samples que una voz de este canal puede acabar leyendo.
 *
 * El keymap devuelve TODAS sus zonas y además el `sampleId` del canal: elegir
 * zona por tecla y velocidad es cosa de la voz, y adivinarlo aquí para afinar
 * la cuenta sería duplicar esa lógica en dos sitios que se desincronizan. De
 * más protege; de menos suelta audio que alguien está leyendo.
 */
/* eslint-disable orbit/no-audio-thread-alloc -- la lista de muestras se arma al nacer la voz (evento, no bloque) */
/**
 * La referencia de muestra de un canal: la del canal, o la lista de zonas del keymap.
 */
function channelSampleRef(ch: CompiledChannel): string | readonly string[] | null {
  const keymap = ch.keymap;
  if (keymap && keymap.length > 0) {
    const ids: string[] = [];
    if (ch.sampleId) ids.push(ch.sampleId);
    for (const zone of keymap) if (!ids.includes(zone.sampleId)) ids.push(zone.sampleId);
    return ids;
  }
  return ch.sampleId ?? null;
}
/* eslint-enable orbit/no-audio-thread-alloc */

/** Instancia creada por la fábrica `createEffect(sampleRate)` de un plugin JS. */
interface PluginInstance {
  setParams?(params: Record<string, number>): void;
  /** Una vez, al crearla: el reloj del tema (`FX_TRANSPORT`), que se pone al día antes de cada `process`. */
  setTransport?(t: Float64Array): void;
  process(l: Float32Array, r: Float32Array, n: number): void;
}

/**
 * Instancia creada por `createInstrument(sampleRate)` de un plugin JS: una por
 * nota, con la misma forma que las voces internas (suma al buffer y devuelve
 * false al terminar), así el kernel no distingue entre unas y otras.
 */
interface InstrumentInstance {
  setParams?(params: Record<string, number>): void;
  noteOn(key: number, velocity: number): void;
  noteOff(): void;
  /**
   * Rueda de tono, en semitonos. Es OPCIONAL a propósito: un instrumento JS
   * que no la declare simplemente no dobla, y eso es mejor que fingirlo
   * re-atacando la nota —que suena a nota nueva, no a tono doblado—.
   */
  setBend?(semitones: number): void;
  render(
    outL: Float32Array,
    outR: Float32Array,
    from: number,
    to: number,
    gainL: number,
    gainR: number,
  ): boolean;
}

/**
 * Tempo utilizable por el transporte. Los comandos validan 20..999 y la
 * automatización usa la misma LUT, pero un `.orbit` manipulado puede traer 0 o
 * NaN: con `spb = 0` el transporte nunca avanza y la app se queda muda sin un
 * solo error. 120 es el tempo por defecto del proyecto.
 */
function safeTempo(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 120;
}

/**
 * Un parámetro que llega suelto (una perilla), como lo dejaría el compilador (`completeEffectParams`): un número, y en un
 * selector una de sus opciones. Los de un plugin de usuario, tal cual: solo él sabe qué son.
 */
function putParam(slot: CompiledEffect, key: string, value: number): void {
  const spec = findParamSpec(effectSpecs(slot.kind), key);
  slot.params[key] = spec ? soundParam(spec, value) : value;
}

export class KernelCore {
  private project: CompiledProject | null = null;
  private samples = new Map<string, SampleData>();
  /** Ataques de cada sample (`stretchTransients`), por id, para el stretch. */
  private sampleTransients = new Map<string, Float64Array>();
  private voiceCtx: VoiceContext;

  // ── Recolección de samples (ver el mensaje `collectSamples`) ──
  /**
   * Sample(s) que puede leer cada canal, resueltos UNA vez por snapshot.
   *
   * Existe para que nacer una voz no cueste una alocación: `spawnVoice` corre
   * dentro de `process()` y lo único que hace es copiar esta referencia.
   */
  private channelSampleIds: (string | readonly string[] | null)[] = [];
  /**
   * Ids que sobran pero que todavía lee alguna voz: se sueltan en cuanto la
   * última muera. Borrar el buffer bajo los pies de una voz viva es, en el
   * mejor caso, un clic.
   */
  private pendingRelease: string[] = [];
  /** Set de trabajo de la recolección; se reutiliza, no se aloca por mensaje. */
  private keepSet = new Set<string>();

  // Buffers por pista de mixer
  private bufL: Float32Array[] = [];
  private bufR: Float32Array[] = [];
  private lastL: Float32Array[] = [];
  private lastR: Float32Array[] = [];
  /**
   * Copia de la señal ANTES del fader, para los envíos pre.
   *
   * Un par y no uno por pista: los envíos de una pista se resuelven dentro de
   * su propia vuelta del bucle, así que cuando le toca a la siguiente ya nadie
   * mira esto. Reservar 26 pares sería malgastar memoria del worklet.
   */
  private preL = new Float32Array(MAX_BLOCK);
  private preR = new Float32Array(MAX_BLOCK);
  private effects = new Map<string, EffectUnit>();
  /** Lo que tarda un efecto en entrar o en irse, en muestras. */
  private readonly fxFade: number;
  /** Lo que queda de una voz mientras calla (ver `silence`). */
  private readonly cutFade: Float64Array;
  /** Por id de slot: su unidad ya puesta en el hueco (ver `FxSlot`). */
  private fxSlots = new Map<string, FxSlot>();
  /** La cadena de cada pista, y la de cada canal de `fxChannels`. */
  private trackFx: FxSlot[][] = [];
  private chFx: FxSlot[][] = [];
  /** Las mismas cadenas por dueño: ahí busca el snapshot siguiente lo que se ha quitado. */
  private chains = new Map<string, FxSlot[]>();
  /** Un plugin JS paró con algo dentro: se cambia por uno nuevo en el próximo mensaje. */
  private pluginsStale = false;
  /** EQ de strip por pista (se crea con los buffers, uno por pista). */
  private trackEq: StripEq[] = [];

  // Buffers de los canales que tienen efectos PROPIOS. Un canal sin cadena
  // sigue sumando directo al bus de su pista (camino rápido de siempre); solo
  // los que tienen inserts pasan por un buffer intermedio, y el pool crece
  // pero no se encoge para no realocar en cada snapshot.
  private chBufL: Float32Array[] = [];
  private chBufR: Float32Array[] = [];
  /** channelIndex → índice de buffer, o -1 si el canal entra seco. */
  private chBufOf = new Int32Array(0);
  /** Canales con cadena propia, en orden de índice. */
  private fxChannels: number[] = [];

  /**
   * Drenaje de colas al mutear (ver `DRAIN_FLOOR`), por pista y por canal:
   * si sonó en el bloque anterior (1/0), muestras que le quedan de drenaje
   * como mucho, y muestras seguidas que lleva su salida en silencio.
   */
  private trackHeard = new Uint8Array(0);
  private trackDrain = new Float64Array(0);
  private trackQuiet = new Float64Array(0);
  private chHeard = new Uint8Array(0);
  /**
   * Ganancias aplicadas en el bloque anterior (02-H5), para que un cambio de
   * fader, pan, ancho, envío o mute vaya en rampa dentro del bloque en
   * vez de en escalón. NaN = aún ninguna (el primer bloque no tiene de dónde
   * venir). Cuando no cambian se usa el bucle de siempre, tal cual: el golden
   * no se mueve.
   */
  private chGL = new Float64Array(0);
  private chGR = new Float64Array(0);
  private trackVol = new Float64Array(0);
  private trackWidth = new Float64Array(0);
  private trackPgL = new Float64Array(0);
  private trackPgR = new Float64Array(0);
  /** Por pista, `gl, gr` de cada envío. */
  private sendPrev: Float64Array[] = [];
  /**
   * Compensación de latencia de inserts (02-H3). Por bloque se suman las
   * `latency` de los slots encendidos (canal y pista) y se propaga por el
   * grafo del mixer en orden topológico: `pdcIn[t]` es la latencia con la que
   * llega TODO a la pista `t` una vez alineado (la de su rama más lenta) y
   * `pdcOut[t]` la que sale de ella (más la de sus inserts). Cada rama más
   * rápida se retrasa lo que le falta. Sin ninguna latencia en el proyecto
   * (`pdcActive` falso) no se toca nada: el camino de siempre, bit a bit. Al
   * irse la última, sigue activa hasta que todas las líneas han vuelto a 0.
   */
  private pdcActive = false;
  /** Hay alguna latencia ahora mismo. */
  private pdcAny = false;
  /** En este bloque alguna línea sigue retrasando. */
  private pdcBusy = false;
  /** Un mensaje pudo cambiar una latencia: se recalcula antes del próximo bloque. */
  private pdcDirty = false;
  private pdcIn = new Int32Array(0);
  private pdcOut = new Int32Array(0);
  /** Latencia de la cadena propia de cada canal (0 = sin inserts o sin latencia). */
  private pdcChLat = new Int32Array(0);
  /** Retardo de lo que entra directo a la pista (voces, clips, entrada, canales sin latencia). */
  private pdcDirect: (PdcDelay | null)[] = [];
  /** Canales con latencia: van a su pista por aquí (ya retrasados lo que les falta). */
  private pdcStageL: Float32Array[] = [];
  private pdcStageR: Float32Array[] = [];
  private pdcStaged = new Uint8Array(0);
  /** 1 = el canal va por ahí: tiene latencia, o la tuvo y su línea aún no ha vuelto a 0. */
  private chStaged = new Uint8Array(0);
  private pdcCh: (PdcDelay | null)[] = [];
  private pdcRoute: (PdcDelay | null)[] = [];
  private pdcSend: (PdcDelay | null)[][] = [];
  private pdcScratchL = new Float32Array(MAX_BLOCK);
  private pdcScratchR = new Float32Array(MAX_BLOCK);
  /** Una voz en rampa se renderiza aquí a ganancia unidad (02-H5). */
  private rampL = new Float32Array(MAX_BLOCK);
  private rampR = new Float32Array(MAX_BLOCK);
  private chDrain = new Float64Array(0);
  private chQuiet = new Float64Array(0);

  private voices: ActiveVoice[] = [];
  /**
   * La última voz que nació de cada tipo de canal, suene o no. Si el recolector pasa cuando no queda ninguna viva, V8 se
   * lleva también la forma de su clase y con ella tira el código optimizado de `process()`: unos segundos sin optimizar,
   * a 55 MB/s de basura (medido con el Slicer, que calla entre trozos), y vuelta a empezar en la siguiente recogida.
   */
  private readonly lastBorn = new Map<string, Voice>();
  /** Muestras rendidas desde que arrancó: la hora de nacimiento de cada voz. */
  private framesDone = 0;
  private voiceOrder = 0;
  /** Notas que lleva cada canal, por id: cambiar el orden del Rack no las mueve. */
  private readonly channelNotes = new Map<string, number>();
  /**
   * Semitonos de rueda de tono que tiene puestos cada canal AHORA MISMO.
   *
   * Es lo que convierte la rueda en una rueda de verdad: sin este estado,
   * doblar movía lo que ya sonaba pero la nota siguiente nacía sin doblar, y
   * al tocar con la rueda sujeta salían unas notas dobladas y otras no. Vive
   * por canal —no global— porque cada canal es un instrumento distinto y la
   * rueda es del que estás tocando.
   */
  private bendByChannel = new Float32Array(0);

  /** Plugins JS de usuario (efectos): fábricas compiladas por pluginId. */
  private plugins = new Map<string, (sr: number) => PluginInstance>();
  /** Plugins JS de usuario (instrumentos): fábricas compiladas por pluginId. */
  private instruments = new Map<string, (sr: number) => InstrumentInstance>();
  /** Snapshot en cola (vista Live): entra al terminar el loop actual. */
  private pendingProject: CompiledProject | null = null;

  // Transport
  playing = false;
  posBeats = 0;
  private tempo = 140;
  private timeSigNum = 4;
  private meterBeatUnit = 1;
  /**
   * Segundos de timeline en `posBeats`, acumulados en TIEMPO REAL mientras el
   * transporte avanza.
   *
   * Es la única fuente para la lectura de los clips: el tempo de runtime puede
   * moverlo la automatización o un LFO, y la integral del mapa estático no los
   * ve. Como avanza al ritmo real (n/sr por bloque), un LFO sobre el tempo
   * también llega a los clips.
   */
  private posSeconds = 0;
  /**
   * Último tempo que se les pasó a los efectos sincronizados. Con esto,
   * `syncEffectTempos()` avisa UNA vez por cambio real, venga de donde venga
   * (mapa, automatización, LFO o mensaje), en vez de solo desde `applyMaps`.
   */
  private effectsTempo = 0;
  /** Segundos del arranque y del fin de cada clip, con la curva de runtime. */
  private clipStartSecs = new Float64Array(0);
  private clipEndSecs = new Float64Array(0);
  /** Estado del motor de grains por clip (ver `GRAIN_STRIDE`). */
  private grainState = new Float64Array(0);
  /** Salida de `readGrainPair` (dos números, sin alocar un objeto). */
  private grainL = 0;
  private grainR = 0;
  /** Tramo cargado (`GrainChain.load`) y arranques de `grainStarts`. */
  private chain = new GrainChain();
  /** Lectura de la fuente con sinc (ver `SourceReader`): grains y clips directos. */
  private reader = new SourceReader();
  private startA = 0;
  private startB = 0;
  /** Coherencia del par de grains cargado (ver `pairCoherence`). */
  private pairC = 0.5;
  /**
   * Geometría del clip que se está leyendo, puesta por `process()` antes de
   * llamar a `readGrainPair`. Va en campos y no en argumentos A PROPÓSITO: un
   * número con decimales que cruza una llamada no inlinada se empaqueta en un
   * HeapNumber nuevo, y `readGrainPair` se llama por muestra y por clip.
   * Medido con el perfilador de heap: 4 argumentos así eran ~13,7 MB/s de
   * basura con seis clips estirados (ver `test/alloc-grains-v1.test.ts`).
   */
  private gTOut = 0.5;
  private gStep = 0.5;
  private gRead = 0.5;
  private gSrcBase = 0.5;
  private gHop = 0;
  private gTolerance = 0;
  private gLastIdx = 0;
  /** Plan precalculado del clip que se está leyendo (null = cálculo en línea). */
  private gPlan: BoundPlan | null = null;
  /** Trabajo de `clipGrainGeometry` (índices `GG_*`). */
  private grainGeom = new Float64Array(GG_SIZE);
  /**
   * Geometría de cada clip del proyecto puesto (`GG_SIZE` números por clip),
   * calculada al poner el snapshot o cargar un sample (`bindStretchPlans`),
   * y el audio con el que se calculó. `process()` la lee en vez de llamar a
   * `clipGrainGeometry` por clip y bloque: según cómo la inline el JIT, esa
   * llamada dejaba hasta ~60 KB/s de HeapNumbers. Si el audio ya no es el
   * mismo, `process()` la recalcula como antes (mismo resultado).
   */
  private clipGeom = new Float64Array(0);
  private clipGeomData: (SampleData | null)[] = [];
  /**
   * Planes de stretch recibidos (`stretchPlan`), por clave, y el de cada clip
   * del proyecto puesto (o null). Los resuelve `bindStretchPlans` entre
   * bloques; `process()` solo lee `clipPlans[ci]`.
   */
  private stretchPlans = new Map<string, BoundPlan>();
  private clipPlans: (BoundPlan | null)[] = [];
  private clipPlanKeys: (string | null)[] = [];
  /** IR de Convolver pedidas al hilo de la UI y aún sin respuesta, por id de petición. */
  private irInflight = new Map<number, OrbitConvolver>();
  private irRequestId = 0;
  /** Lo que falta pedir al hilo de la UI (lo recoge `takeStretchRequest`). */
  private stretchOutbox: StretchPlanRequest[] | null = null;
  /** Firma de la última petición, para no repetirla en cada snapshot. */
  private stretchAsked = '';
  /** Trozos de audio para la UI (`stretchSourceRead`), pendientes de mandar. */
  private stretchChunks: StretchSourceChunk[] = [];
  /** Índices de tramo actuales en los mapas de tempo/compás (avanzan solos). */
  private tempoIdx = 0;
  private meterIdx = 0;
  private loopEnabled = true;
  private loopStart = 0;
  private loopEnd = 4;
  /** true = la región de loop la marcó el usuario (y por tanto manda él). */
  private loopUserSet = false;
  metronome = false;
  private clickPhase = 0;
  private clickEnv = 0;
  private clickFreq = 1760;
  /** Decaimiento del clic (constante para este sample rate). */
  private clickDecay = 1;
  private ciDecay = 1;

  // Cuenta atrás con el transporte PARADO (el metrónomo de arriba solo suena
  // rodando). Va con su propia envolvente: la cuenta puede seguir sonando la
  // cola del último clic cuando el transporte ya entró y el metrónomo empieza.
  /** Clics de cuenta que faltan por disparar. */
  private countInLeft = 0;
  /** Samples hasta el siguiente clic de la cuenta (0 = ya). */
  private countInWait = 0;
  private countInBeatsPerBar = 4;
  private countInBeatUnit = 1;
  /** Beat de la cuenta ya disparado (para acentuar el 1 de cada compás). */
  private countInBeat = 0;
  /** Beat en el que entra el transporte al cerrar la cuenta (null = no entra). */
  private countInPlayFrom: number | null = null;
  private ciEnv = 0;
  private ciPhase = 0;
  private ciFreq = 1760;
  /**
   * El clic de la cuenta NO puede sumarse a la pista master: el master
   * ESCRIBE sobre la salida (`outL[i] = ...`), no suma, y además puede estar
   * muteada o con el fader abajo. Se renderiza aparte y se vuelca al final.
   */
  private countInBuf = new Float32Array(MAX_BLOCK);

  // ── Entrada en vivo (micro / instrumento) ──
  /** Medir lo que entra (para ajustar ganancia sin oírse). */
  private inputListening = false;
  /**
   * Interruptor MAESTRO del monitor. Con enrutado declarado cada ruta trae
   * además el suyo, y suena la que diga que sí Y tenga esto puesto: apagar el
   * monitor tiene que callarlo TODO de un botón (hay altavoces al otro lado).
   */
  private inputMonitor = false;
  /** Pista y ganancia de la ruta IMPLÍCITA (sin enrutado declarado). */
  private inputTrack = 0;
  private inputGain = 1;
  /** Pico del bloque, ANTES de la ganancia: un micro que satura se ve igual. */
  private inputPeak = 0;
  /** Guardar la entrada en crudo (grabación de micro sin códec de por medio). */
  private inputCapture = false;

  /*
   * Enrutado de la entrada por canal FÍSICO. Todo preasignado: las tablas se
   * llenan al recibir `setInputRoutes` —que corre entre bloques— y dentro de
   * `process()` solo se leen. Con `routeCount === 0` manda la ruta implícita
   * (canales 0 y 1 → `inputTrack` con `inputGain`), que es como sonó siempre.
   */
  private routeCount = 0;
  private routeSrcL = new Int32Array(MAX_INPUT_ROUTES);
  /** -1 = ruta MONO: el canal izquierdo va a los dos lados. */
  private routeSrcR = new Int32Array(MAX_INPUT_ROUTES);
  private routeTrack = new Int32Array(MAX_INPUT_ROUTES);
  private routeGain = new Float32Array(MAX_INPUT_ROUTES);
  private routeMonitor = new Uint8Array(MAX_INPUT_ROUTES);
  /** Pico por ruta, antes de su ganancia. */
  private routePeak = new Float32Array(MAX_INPUT_ROUTES);
  /** Rutas que están grabando (1 = sí). */
  private routeCapture = new Uint8Array(MAX_INPUT_ROUTES);
  /**
   * Buffers de grabación POR RUTA, y su posición. Se crean al declarar la
   * captura (mensaje, entre bloques) y JAMÁS dentro de `process()`: grabar dos
   * micros a la vez no puede costar una alocación por bloque.
   */
  private inputCapL: Float32Array[] = [new Float32Array(CAPTURE_BUFFER)];
  private inputCapR: Float32Array[] = [new Float32Array(CAPTURE_BUFFER)];
  private inputCapPos = new Int32Array(MAX_INPUT_ROUTES);
  /**
   * Los canales del bloque por índice físico. Se rellena con REFERENCIAS a los
   * buffers que trae el worklet —no se copia audio— y por eso el array está
   * preasignado al máximo: dentro de `process()` solo se escriben punteros en
   * huecos que ya existen.
   */
  private inChans: (Float32Array | undefined)[] = Array.from(
    { length: MAX_INPUT_CHANNELS },
    () => undefined as Float32Array | undefined,
  );
  /** Cuántos canales trajo el bloque (lo que hay que limpiar en el siguiente). */
  private inChanCount = 0;

  /*
   * Efectos de ENTRADA (v3.20, `docs/AUTOTUNE.md` §3.2). Cada ruta tiene SUS
   * instancias de la cadena de entrada de su pista —clave `${slot.id}@${ruta}`—
   * para que dos micros en la misma pista no compartan detector ni colas. Se
   * crean en `rebuildInputChains` (snapshot y mensajes de entrada, entre
   * bloques), se reutilizan por clave para conservar el estado y se purgan al
   * desaparecer. Dentro de `process()` solo se leen.
   */
  private inputUnits = new Map<string, EffectUnit>();
  /** Con la misma clave: la unidad ya puesta en su hueco. */
  private inputFxSlots = new Map<string, FxSlot>();
  /** Por ruta: la cadena de entrada de su pista, y de qué pista es. */
  private inputFx: FxSlot[][] = Array.from({ length: MAX_INPUT_ROUTES }, () => []);
  private inputFxOwner: string[] = [];
  /** Por ruta: si su cadena pasa por este bloque (2), pasó por el anterior (1) o está parada (0). */
  private routeRan = new Uint8Array(MAX_INPUT_ROUTES);
  /** Señal de una ruta mientras atraviesa su cadena (las rutas van de una en una). */
  private inWorkL = new Float32Array(MAX_BLOCK);
  private inWorkR = new Float32Array(MAX_BLOCK);
  /**
   * Toma IMPRESA por ruta: lo que sale de la cadena de entrada, en las mismas
   * posiciones que la cruda de `inputCapL/R`. Se reserva junto a la cruda
   * (`ensureCaptureBuffer`), nunca en `process()`.
   */
  private inputPrintL: Float32Array[] = [new Float32Array(CAPTURE_BUFFER)];
  private inputPrintR: Float32Array[] = [new Float32Array(CAPTURE_BUFFER)];
  /** Hasta dónde está escrita la impresa (lo que falte se rellena con cruda × ganancia). */
  private inputPrintPos = new Int32Array(MAX_INPUT_ROUTES);
  /** 1 = en este frame la ruta pasó por una cadena de entrada ACTIVA (viaja `printed*`). */
  private routePrinted = new Uint8Array(MAX_INPUT_ROUTES);
  /** Latencia de la cadena de entrada de cada ruta, en muestras (último bloque). */
  private routeLatency = new Int32Array(MAX_INPUT_ROUTES);

  /*
   * Modo MIDI del Autotune: los slots (insert, de canal o de entrada) con
   * `midiSource`, su unidad, su canal y SU tabla de 128 notas. Se arma entre
   * bloques (`rebuildMidiTargets`); por bloque solo se rellenan las tablas.
   */
  private midiCount = 0;
  /** Los huecos que van con el tema, y de esos los que oyen las notas de un canal. */
  private timedFx: FxSlot[] = [];
  private hitFx: FxSlot[] = [];
  private midiSlots: CompiledEffect[] = [];
  private midiUnits: EffectUnit[] = [];
  private midiChannel = new Int32Array(0);
  private midiFlags: Uint8Array[] = [];

  /*
   * Medidor de afinación (`watchTune`): el slot vigilado, su unidad resuelta
   * (insert, o la instancia de la primera ruta si es de entrada) y los puntos
   * acumulados desde el último frame, en un anillo preasignado.
   */
  private watchSlotId: string | null = null;
  private watchUnit: EffectUnit | null = null;
  private tuneScratch = new Float32Array(TUNE_WATCH_POINTS * TUNE_POINT_STRIDE);
  private tuneRing = new Float32Array(TUNE_RING_POINTS * TUNE_POINT_STRIDE);
  /** Índice (en puntos) del más antiguo del anillo, y cuántos hay. */
  private tuneHead = 0;
  private tuneCount = 0;

  /*
   * Efectos vigilados (`watchSlots`): lo pedido, el hueco que es cada uno (null
   * = no está) y las claves de sus parámetros. Se resuelven entre bloques; por
   * bloque solo se cierra el punto de cada medidor.
   */
  private slotWatch: readonly SlotWatch[] = [];
  private slotWatchIds: string[] = [];
  private readonly slotWatched: (FxSlot | null)[] = new Array<FxSlot | null>(SLOT_WATCH_MAX).fill(null);
  private readonly slotKeys: (readonly ParamSpec[])[] = new Array<readonly ParamSpec[]>(SLOT_WATCH_MAX).fill([]);
  private readonly slotMeters = Array.from({ length: SLOT_WATCH_MAX }, () => new SlotMeter());



  // Medición
  private peaks = new Float32Array(1);
  /** Sum-of-squares por pista ((l²+r²)/2 acumulado) para el RMS del frame. */
  private trackSumSq = new Float32Array(1);
  private masterSumSq: [number, number] = [0, 0];
  /**
   * Pico del master POR LADO (L, R), con el mismo decaimiento visual que
   * `peaks`: `peaks[0]` es el mayor de los dos y no deja pintar un medidor
   * estéreo. Lo emite `meterFrame` en `masterPeaks`.
   */
  private masterPeak = new Float64Array(2);
  /** Los arrays que reutiliza `meterFrame(cpu, true)`: ver `frameArray`. */
  private readonly frameArrays = new Map<number, Float32Array>();
  /** Y los de `notes`, por cuántas suenan. */
  private readonly frameNotes = new Map<number, Uint16Array>();
  private meterSamples = 0;
  /** Orbit Scope: anillo con los últimos samples de la pista tapeada (mono). */
  private scopeEnabled = false;
  private scopeTrack = 0;
  private scopeRing = new Float32Array(2048);
  private scopePos = 0;
  /** El master, siempre que el tap esté encendido: el LUFS lo mide aunque se mire otra pista. */
  private masterRing = new Float32Array(2048);
  private masterPos = 0;
  /** Grabación de la salida de una pista (-1 = ninguna). */
  private captureTrack = -1;
  private captureL = new Float32Array(CAPTURE_BUFFER);
  private captureR = new Float32Array(CAPTURE_BUFFER);
  private capturePos = 0;

  constructor(public readonly sr: number) {
    // Los buffers de trabajo se crean UNA vez y los comparten todas las voces
    // (Nova los usa para saturar la suma de sus capas sin alocar por nota).
    this.voiceCtx = {
      sr,
      samples: this.samples,
      scratchL: new Float32Array(MAX_BLOCK),
      scratchR: new Float32Array(MAX_BLOCK),
    };
    // La envolvente del clic decae 20 ms: el coeficiente solo depende de `sr`,
    // no hay razón para recalcularlo con un `Math.exp` por muestra.
    const decay = Math.exp(-1 / (0.02 * sr));
    this.clickDecay = decay;
    this.ciDecay = decay;
    this.fxFade = fxFade(sr);
    this.cutFade = cutFade(sr);
  }

  // ── Mensajes ──────────────────────────────────────────────────────────────

  handleMessage(msg: ToKernel): void {
    if (this.pluginsStale) this.renewPlugins();
    // Lo que puede cambiar la latencia de una unidad (el modo del Autotune) o
    // encender/apagar un slot obliga a recalcular la compensación (02-H3).
    if (
      msg.type === 'effectParam' ||
      msg.type === 'effectState' ||
      msg.type === 'channelEffectParam' ||
      msg.type === 'channelEffectState'
    ) {
      this.pdcDirty = true;
    }
    switch (msg.type) {
      case 'snapshot':
        this.pendingProject = null; // un snapshot directo cancela la cola
        this.setSnapshot(msg.project);
        break;
      case 'queueSnapshot':
        // Sonando: entra al cerrar el loop (cambio cuantizado). Parado: ya.
        if (this.playing) this.pendingProject = msg.project;
        else this.applyQueued(msg.project);
        break;
      case 'registerPlugin':
      case 'registerInstrument':
        // El módulo se compila igual en los dos casos: lo que decide qué es un
        // plugin son las fábricas que exporta, no el mensaje que lo trajo.
        this.registerPlugin(msg.pluginId, msg.code);
        break;
      case 'play':
        // Un play a mano manda sobre la cuenta atrás en marcha: si no, la
        // cuenta seguiría contando y al cerrar saltaría el transporte a SU
        // beat, pisando el que acaba de pedir el usuario.
        this.cancelCountIn();
        // Un play mientras ya sonaba (salto de posición sin stop, p. ej. seguir

        // un transporte remoto) deja huérfanas las notas vivas: su note-off
        // estaba en un punto del timeline que el salto se lleva por delante.
        if (this.playing) this.releaseSequencedVoices();
        // Arranque nuevo (veníamos parados): la cola cuantizada era de la
        // tirada anterior y no puede entrar en el primer cierre de esta.
        if (!this.playing) this.pendingProject = null;
        this.posBeats = msg.fromBeat;
        this.playing = true;
        this.resyncCursor();
        this.applyMaps();
        this.resyncSeconds();
        this.syncEffectTempos();
        break;
      case 'stop':
        this.playing = false;
        // La cola cuantizada era para la reproducción que se acaba de parar:
        // aplicarla al siguiente cierre de loop cambiaría el timeline (longitud,
        // loop, tempo) de una tirada que ya no existe.
        this.pendingProject = null;
        this.cancelCountIn();
        this.silenceAllVoices();
        break;

      case 'seek':
        this.posBeats = msg.beat;
        this.resyncCursor();
        this.applyMaps();
        this.resyncSeconds();
        this.syncEffectTempos();
        // Saltar deja huérfanas las notas que estaban sonando: su note-off
        // vivía en un punto del timeline que ya no vamos a pisar.
        this.releaseSequencedVoices();
        break;
      case 'setLoop':
        // `enabled` = "que el transporte CICLE"; la región es aparte. Tres casos:
        //  - enabled + región (end>start): región marcada a mano; manda el
        //    usuario (loopUserSet) y se cicla dentro de ella.
        //  - enabled sin región (end<=start): quitar la región y volver a ciclar
        //    el timeline entero (el "clear" de la playlist). Antes esto apagaba
        //    el ciclado y el patrón sonaba UNA vez y el transporte se moría.
        //  - !enabled: no ciclar, sonar el rango una vez y parar al final. Es lo
        //    que usa el render offline (setLoop(0, len, false)).
        if (msg.enabled && msg.end > msg.start) {
          this.loopEnabled = true;
          this.loopUserSet = true;
          this.loopStart = msg.start;
          this.loopEnd = Math.max(msg.start + 0.25, msg.end);
        } else if (msg.enabled) {
          this.loopEnabled = true;
          this.loopUserSet = false;
          this.loopStart = 0;
          this.loopEnd = this.project ? this.project.lengthBeats : this.loopEnd;
        } else {
          this.loopEnabled = false;
          this.loopUserSet = false;
          this.loopStart = msg.start;
          this.loopEnd = Math.max(msg.start + 0.25, msg.end);
        }
        break;
      case 'setMetronome':
        this.metronome = msg.enabled;
        break;
      case 'countIn':
        // Solo tiene sentido parado: rodando ya hay metrónomo y arrancar el
        // transporte "otra vez" al cerrar la cuenta sería un salto.
        if (this.playing) break;
        this.countInBeatUnit = msg.beatUnit !== undefined && Number.isFinite(msg.beatUnit) && msg.beatUnit > 0 ? msg.beatUnit : 1;
        this.countInLeft = Math.max(1, Math.round(msg.beats / this.countInBeatUnit));
        this.countInBeatsPerBar = Math.max(1, Math.round(msg.beatsPerBar / this.countInBeatUnit));
        this.countInBeat = 0;
        this.countInWait = 0; // el primer clic entra en el sample siguiente
        this.countInPlayFrom = msg.playFrom ?? null;
        this.ciEnv = 0;
        break;
      case 'cancelCountIn':
        this.cancelCountIn();
        break;
      case 'setLiveInput':
        this.inputListening = msg.listening;
        this.inputMonitor = msg.monitor;
        this.inputTrack = Math.max(0, Math.round(msg.trackIndex));
        this.inputGain = Math.max(0, msg.gain);
        // Al dejar de escuchar, el medidor cae a cero en el acto: si no, el
        // último pico se queda clavado en pantalla como si siguiera entrando.
        if (!msg.listening) {
          this.inputPeak = 0;
          this.routePeak.fill(0);
        }
        // La pista de la ruta implícita (y el escuchar o no) decide qué cadena
        // de entrada hay que tener instanciada.
        this.rebuildInputChains();
        break;
      case 'setInputRoutes':
        this.setInputRoutes(msg.routes);
        break;
      case 'setInputCapture':
        this.setInputCapture(msg.enabled, msg.routes);
        break;



      case 'setScope': {
        // Al activar o cambiar de pista se limpia el anillo: si no, el primer
        // frame del Orbit Scope enseña 2048 muestras de la pista anterior (o de
        // hace minutos, si el scope llevaba rato apagado).
        const nextTrack = msg.trackIndex ?? 0;
        if (msg.enabled && (!this.scopeEnabled || nextTrack !== this.scopeTrack)) {
          this.scopeRing.fill(0);
        }
        if (msg.enabled && !this.scopeEnabled) this.masterRing.fill(0);
        this.scopeEnabled = msg.enabled;
        this.scopeTrack = nextTrack;
        break;
      }
      case 'setTrackCapture':
        this.captureTrack = msg.enabled ? msg.trackIndex : -1;
        this.capturePos = 0;
        break;
      case 'setTempo':
        this.tempo = safeTempo(msg.tempo);
        if (this.project) this.project.tempo = this.tempo;
        this.syncEffectTempos();
        break;
      case 'channelParam': {
        for (const p of this.liveAndQueued()) {
          const ch = p.channels[msg.channelIndex];
          if (!ch) continue;
          const spec = ch.instrumentPluginId === undefined ? findParamSpec(instrumentSpecs(ch.kind), msg.key) : undefined;
          ch.params[msg.key] = spec ? soundParam(spec, msg.value) : msg.value;
        }
        this.pushInstrumentParams(msg.channelIndex, msg.key);
        break;
      }
      // El fader, el pan y el mute llegan por el camino rápido (sin
      // recompilar) y, como las perillas de abajo, se aplican también al
      // proyecto EN COLA de la vista Live: si no, al entrar un cambio de
      // patrón encolado el fader volvía a su valor de antes, y nadie lo
      // corregía porque la UI ya no manda snapshot por un fader.
      case 'channelMix': {
        for (const p of this.liveAndQueued()) {
          const ch = p.channels[msg.channelIndex];
          if (!ch) continue;
          ch.volume = msg.volume;
          ch.pan = msg.pan;
          ch.audible = msg.audible;
        }
        break;
      }
      case 'mixerParam': {
        for (const p of this.liveAndQueued()) {
          const t = p.mixer[msg.trackIndex];
          if (t) t[msg.key] = msg.value;
        }
        break;
      }
      case 'mixerAudible': {
        for (const p of this.liveAndQueued()) {
          for (let i = 0; i < p.mixer.length && i < msg.audible.length; i++) {
            p.mixer[i]!.audible = msg.audible[i]!;
          }
        }
        break;
      }
      // Perillas sueltas (sin recompilar). Se aplican también al proyecto EN
      // COLA (vista Live): si no, al entrar en el cierre del loop devolvería el
      // valor viejo, y como la UI ya no manda snapshot para una perilla, nadie
      // lo corregiría.
      case 'effectParam': {
        const slot = this.project?.mixer[msg.trackIndex]?.slots[msg.slotIndex];
        if (slot) {
          putParam(slot, msg.key, msg.value);
          this.effects.get(slot.id)?.setParams(slot.params);
        }
        const queued = this.pendingProject?.mixer[msg.trackIndex]?.slots[msg.slotIndex];
        if (queued) putParam(queued, msg.key, msg.value);
        break;
      }
      case 'effectState': {
        const slot = this.project?.mixer[msg.trackIndex]?.slots[msg.slotIndex];
        if (slot) {
          slot.enabled = msg.enabled;
          slot.mix = msg.mix;
        }
        const queued = this.pendingProject?.mixer[msg.trackIndex]?.slots[msg.slotIndex];
        if (queued) {
          queued.enabled = msg.enabled;
          queued.mix = msg.mix;
        }
        break;
      }
      case 'inputEffectParam': {
        const slot = this.project?.mixer[msg.trackIndex]?.inputSlots?.[msg.slotIndex];
        if (slot) {
          putParam(slot, msg.key, msg.value);
          this.pushInputParams(slot);
        }
        const queued = this.pendingProject?.mixer[msg.trackIndex]?.inputSlots?.[msg.slotIndex];
        if (queued) putParam(queued, msg.key, msg.value);
        break;
      }
      case 'inputEffectParams': {
        const slot = this.project?.mixer[msg.trackIndex]?.inputSlots?.[msg.slotIndex];
        if (slot) {
          // Un objeto nuevo: en vivo el puerto ya clona, pero quien llame directo
          // (las pruebas, el render) no puede quedarse compartiendo el suyo.
          slot.params = completeEffectParams(slot.kind, msg.params);
          this.pushInputParams(slot);
        }
        const queued = this.pendingProject?.mixer[msg.trackIndex]?.inputSlots?.[msg.slotIndex];
        if (queued) queued.params = completeEffectParams(queued.kind, msg.params);
        break;
      }
      case 'inputEffectState': {
        // `enabled` y `mix` se leen del slot en cada bloque (`FxSlot`):
        // basta con escribirlos, valen para todas las rutas a la vez.
        const slot = this.project?.mixer[msg.trackIndex]?.inputSlots?.[msg.slotIndex];
        if (slot) {
          slot.enabled = msg.enabled;
          slot.mix = msg.mix;
        }
        const queued = this.pendingProject?.mixer[msg.trackIndex]?.inputSlots?.[msg.slotIndex];
        if (queued) {
          queued.enabled = msg.enabled;
          queued.mix = msg.mix;
        }
        break;
      }
      case 'channelEffectParam': {
        const slot = this.project?.channels[msg.channelIndex]?.fx?.[msg.slotIndex];
        if (slot) {
          putParam(slot, msg.key, msg.value);
          this.effects.get(slot.id)?.setParams(slot.params);
        }
        const queued = this.pendingProject?.channels[msg.channelIndex]?.fx?.[msg.slotIndex];
        if (queued) putParam(queued, msg.key, msg.value);
        break;
      }
      case 'channelEffectState': {
        const slot = this.project?.channels[msg.channelIndex]?.fx?.[msg.slotIndex];
        if (slot) {
          slot.enabled = msg.enabled;
          slot.mix = msg.mix;
        }
        const queued = this.pendingProject?.channels[msg.channelIndex]?.fx?.[msg.slotIndex];
        if (queued) {
          queued.enabled = msg.enabled;
          queued.mix = msg.mix;
        }
        break;
      }
      case 'loadSample':
        this.samples.set(msg.sampleId, {
          left: msg.left,
          right: msg.right,
          rate: msg.sampleRate,
        });
        // Mapa de ataques para el stretch. Recorre el sample una vez, aquí y
        // no en `process()`: es un mensaje, no el camino por bloque.
        this.sampleTransients.set(msg.sampleId, msg.transients ?? stretchTransients(msg.left, msg.right, msg.sampleRate));
        // Subir un sample lo saca de la lista de espera de la recolección: si
        // no, el aplazamiento de la versión ANTERIOR (una voz que aún sonaba)
        // borraría la que se acaba de cargar en cuanto esa voz muriese.
        this.unpend(msg.sampleId);
        // Los planes de stretch del audio anterior con este id ya no valen, y
        // los clips que esperaban este sample ya pueden pedir el suyo.
        this.dropStretchPlans(msg.sampleId);
        this.bindStretchPlans();
        break;
      case 'stretchPlan':
        this.acceptStretchPlan(msg.plan);
        break;
      case 'convolverIr': {
        const conv = this.irInflight.get(msg.id);
        this.irInflight.delete(msg.id);
        // Si el convolver pidió otra IR después, esta ya es vieja.
        if (conv && conv.seq === msg.seq) conv.install(msg.spec);
        break;
      }
      case 'stretchSourceRead':
        this.readStretchSource(msg.sampleId, msg.token, msg.from, msg.frames);
        break;
      case 'collectSamples':
        this.collectSamples(msg.keep);
        break;
      case 'previewNote':
        if (msg.on) this.previewOn(msg.channelIndex, msg.key);
        else this.previewOff(msg.channelIndex, msg.key);
        break;
      case 'previewSample':
        this.previewSamplePlay(msg.sampleId, msg.gain, msg.fit ?? null);
        break;
      case 'stopPreviewSample':
        this.previewSampleStop();
        break;
      case 'pitchBend':
        this.setPitchBend(msg.channelIndex, msg.semitones);
        break;
      case 'watchTune':
        this.watchSlotId = msg.slotId;
        this.resolveWatch();
        break;
      case 'watchSlots':
        this.watchSlots(msg.slots);
        break;
    }
  }

  /* eslint-disable orbit/no-audio-thread-alloc -- un CAMBIO DE PROYECTO se aplica aqui (tambien desde process, si estaba en cola): compilar el proyecto aloca por definicion y es un evento raro, no el camino por bloque. */
  private setSnapshot(p: CompiledProject): void {
    if (this.pluginsStale) this.renewPlugins();
    // Con algo en marcha, un efecto que se pone o se quita entra y sale fundiendo.
    // Parado y en silencio, no: un proyecto recién abierto está entero desde la
    // primera nota. No basta con mirar el master: quitar una puerta que lo tenía
    // callado también chasquea.
    const live =
      this.playing ||
      this.voices.length > 0 ||
      this.inputPeak > DRAIN_FLOOR ||
      this.masterPeak[0]! + this.masterPeak[1]! > DRAIN_FLOOR;
    const last = this.project;
    this.project = p;
    // Las perillas que llegan con el proyecto entero también las obedece lo que suena, si su canal es el mismo sonido.
    if (last && this.voices.length > 0) {
      for (let i = 0; i < p.channels.length; i++) {
        const was = last.channels[i];
        const now = p.channels[i]!;
        if (was?.id !== now.id || was.kind !== now.kind || was.prisma?.id !== now.prisma?.id || was.nova?.id !== now.nova?.id) continue;
        this.pushInstrumentParams(i);
      }
    }
    // Lo normal en vivo es que venga empaquetado (`packForKernel`); un render o
    // un test que mande `events` se empaqueta aquí, una vez.
    this.events = p.packedEvents ?? packEvents(p.events);
    // Un tempo 0 o NaN congela el transporte sin ningún error visible: no hay
    // eventos, no hay wrap y la app se queda muda. Los comandos ya validan
    // 20..999, así que esto solo puede venir de un archivo manipulado.
    this.tempo = safeTempo(p.tempo);
    this.timeSigNum = p.timeSigNum ?? 4;
    this.meterBeatUnit = 4 / (p.timeSigDen && Number.isFinite(p.timeSigDen) && p.timeSigDen > 0 ? p.timeSigDen : 4);
    const n = p.mixer.length;
    if (this.bufL.length !== n) {
      this.bufL = Array.from({ length: n }, () => new Float32Array(MAX_BLOCK));
      this.bufR = Array.from({ length: n }, () => new Float32Array(MAX_BLOCK));
      this.lastL = Array.from({ length: n }, () => new Float32Array(MAX_BLOCK));
      this.lastR = Array.from({ length: n }, () => new Float32Array(MAX_BLOCK));
      this.peaks = new Float32Array(n);
      this.trackSumSq = new Float32Array(n);
      this.trackEq = Array.from({ length: n }, () => new StripEq());
      // Lo que suena al cargar es el punto de partida: una pista que llega ya
      // muteada no tiene cola que drenar.
      this.trackHeard = Uint8Array.from(p.mixer, (t) => (t.audible ? 1 : 0));
      this.trackDrain = new Float64Array(n);
      this.trackQuiet = new Float64Array(n);
      this.trackVol = new Float64Array(n).fill(NaN);
      this.trackWidth = new Float64Array(n).fill(NaN);
      this.trackPgL = new Float64Array(n).fill(NaN);
      this.trackPgR = new Float64Array(n).fill(NaN);
    }
    // Envíos: el estado sobrevive a recompilar mientras la pista tenga los
    // mismos envíos (el fader de un envío llega por snapshot).
    this.sendPrev.length = n;
    for (let t = 0; t < n; t++) {
      const len = p.mixer[t]!.sends.length * 2;
      const prev = this.sendPrev[t];
      if (!prev || prev.length !== len) this.sendPrev[t] = new Float64Array(len).fill(NaN);
    }
    // Compensación de latencia (02-H3): arrays por pista y por canal. Las
    // líneas de retardo se conservan por índice (sus colas siguen); las que
    // falten las crea `reservePdc`, más abajo.
    if (this.pdcIn.length !== n) {
      this.pdcIn = new Int32Array(n);
      this.pdcOut = new Int32Array(n);
      this.pdcStaged = new Uint8Array(n);
    }
    this.pdcDirect.length = n;
    this.pdcRoute.length = n;
    this.pdcSend.length = n;
    this.pdcStageL.length = n;
    this.pdcStageR.length = n;
    for (let t = 0; t < n; t++) {
      this.pdcDirect[t] ??= null;
      this.pdcRoute[t] ??= null;
      this.pdcStageL[t] ??= new Float32Array(MAX_BLOCK);
      this.pdcStageR[t] ??= new Float32Array(MAX_BLOCK);
      const sends = (this.pdcSend[t] ??= []);
      while (sends.length < p.mixer[t]!.sends.length) sends.push(null);
    }
    // Canales con inserts propios: un buffer para cada uno. Basta con que el
    // slot EXISTA (aunque esté en bypass) para reservarle sitio, si no
    // reactivar un efecto sin recompilar se quedaría sin buffer donde sonar.
    const nCh = p.channels.length;
    // La rueda sobrevive a recompilar: mover una perilla mientras se dobla no
    // puede soltar la rueda de golpe. Lo que sobra al encoger se pierde, que
    // es lo correcto — ese canal ya no existe.
    if (this.bendByChannel.length !== nCh) {
      const prev = this.bendByChannel;
      this.bendByChannel = new Float32Array(nCh);
      this.bendByChannel.set(prev.subarray(0, Math.min(prev.length, nCh)));
    }
    // Y desde que la rueda es un parámetro del proyecto (v3.4), el canal que
    // DICE algo de ella manda: abrir un .orbit con la rueda guardada deja el
    // canal doblado donde toca sin que nadie mueva nada.
    //
    // El que no dice nada se respeta, y ahí está la diferencia que importa:
    // ausente NO significa "la rueda está en el centro", significa "este canal
    // no tiene opinión". Si significara centro, cualquier recompilación
    // —mover una perilla mientras se dobla— soltaría la rueda de golpe en
    // mitad del gesto, que es justo lo que el gesto en vivo no puede permitir.
    // Recentrar lo hace el mensaje de la rueda al soltarla, que es quien sabe
    // que se ha soltado.
    for (let i = 0; i < nCh; i++) {
      const declarado = p.channels[i]!.bend;
      if (declarado !== undefined) this.setPitchBend(i, declarado);
    }
    // Sample(s) que puede leer cada canal. Se resuelve aquí, una vez por
    // snapshot, para que `spawnVoice` —que corre dentro de process()— solo
    // tenga que copiar la referencia.
    this.channelSampleIds.length = nCh;
    for (let i = 0; i < nCh; i++) this.channelSampleIds[i] = channelSampleRef(p.channels[i]!);
    if (this.pdcChLat.length !== nCh) {
      this.pdcChLat = new Int32Array(nCh);
      const prev = this.chStaged;
      this.chStaged = new Uint8Array(nCh);
      this.chStaged.set(prev.subarray(0, Math.min(prev.length, nCh)));
    }
    this.pdcCh.length = nCh;
    for (let c = 0; c < nCh; c++) this.pdcCh[c] ??= null;
    if (this.chHeard.length !== nCh) {
      const prevHeard = this.chHeard;
      const prevDrain = this.chDrain;
      const prevQuiet = this.chQuiet;
      this.chHeard = Uint8Array.from(p.channels, (c) => (c.audible ? 1 : 0));
      this.chHeard.set(prevHeard.subarray(0, Math.min(prevHeard.length, nCh)));
      this.chDrain = new Float64Array(nCh);
      this.chDrain.set(prevDrain.subarray(0, Math.min(prevDrain.length, nCh)));
      this.chQuiet = new Float64Array(nCh);
      this.chQuiet.set(prevQuiet.subarray(0, Math.min(prevQuiet.length, nCh)));
      const prevGL = this.chGL;
      const prevGR = this.chGR;
      this.chGL = new Float64Array(nCh).fill(NaN);
      this.chGL.set(prevGL.subarray(0, Math.min(prevGL.length, nCh)));
      this.chGR = new Float64Array(nCh).fill(NaN);
      this.chGR.set(prevGR.subarray(0, Math.min(prevGR.length, nCh)));
    }

    // Instancias de efecto: reusar por id (conserva colas), crear nuevas, purgar.
    const alive = new Set<string>();
    const place = (slot: CompiledEffect): void => {
      alive.add(slot.id);
      let unit = this.effects.get(slot.id);
      if (!unit) {
        unit =
          (slot.kind === 'plugin'
            ? this.makePluginUnit(slot.pluginId)
            : createEffect(slot.kind, this.sr)) ?? undefined;
        if (!unit) return;
        unit.bindTransport?.(FX_TRANSPORT);
        this.effects.set(slot.id, unit);
      }
      unit.setParams(slot.params);
      unit.setTempo?.(this.tempo);
      const fx = this.fxSlots.get(slot.id);
      if (fx?.unit === unit) fx.slot = slot;
      else this.fxSlots.set(slot.id, new FxSlot(slot, unit, this.fxFade, live));
    };
    for (const t of p.mixer) for (const slot of t.slots) if (slot) place(slot);
    for (const ch of p.channels) for (const slot of ch.fx ?? []) if (slot) place(slot);
    for (const id of this.effects.keys()) {
      if (alive.has(id)) continue;
      this.effects.delete(id);
      this.fxSlots.delete(id);
    }
    // Las cadenas, con lo que se acaba de quitar todavía en su sitio si sonaba.
    const before = this.chains;
    this.chains = new Map();
    const placed = (slot: CompiledEffect) => this.fxSlots.get(slot.id);
    const chainOf = (owner: string, slots: readonly (CompiledEffect | null)[]): FxSlot[] => {
      const chain = linkChain(slots, placed, live ? before.get(owner) : undefined);
      this.chains.set(owner, chain);
      return chain;
    };
    this.trackFx = p.mixer.map((t) => chainOf(`track:${t.id}`, t.slots));
    if (this.chBufOf.length !== nCh) this.chBufOf = new Int32Array(nCh);
    this.chBufOf.fill(-1);
    this.fxChannels.length = 0;
    this.chFx.length = 0;
    for (let i = 0; i < nCh; i++) {
      const ch = p.channels[i]!;
      const chain = chainOf(`channel:${ch.id}`, ch.fx ?? []);
      // Sin efectos ya, pero con audio dentro de su línea de latencia: sigue por ella.
      const inFlight = live && this.chStaged[i] === 1;
      if (chain.length === 0 && !ch.fx?.some((s) => s !== null) && !inFlight) {
        this.chStaged[i] = 0;
        // Sus voces van directas a la pista: el día que tenga cadena, empieza
        // desde ahí y no desde donde la dejó.
        this.chHeard[i] = ch.audible ? 1 : 0;
        this.chGL[i] = NaN;
        this.chGR[i] = NaN;
        continue;
      }
      this.chBufOf[i] = this.fxChannels.length;
      this.fxChannels.push(i);
      this.chFx.push(chain);
    }
    while (this.chBufL.length < this.fxChannels.length) {
      this.chBufL.push(new Float32Array(MAX_BLOCK));
      this.chBufR.push(new Float32Array(MAX_BLOCK));
    }
    this.reservePdc(p);
    this.updatePdc(p, !live);
    // Cadenas de entrada por ruta, tabla del modo MIDI y slot vigilado: todo
    // depende de las unidades que acaban de quedar vivas.
    this.rebuildInputChains();
    // Sin región marcada por el usuario, el loop cubre TODO el timeline y lo
    // sigue cubriendo cuando crece: antes solo se reajustaba si se quedaba
    // más largo que el proyecto, así que un patrón que pasaba de 4 a 8 beats
    // seguía dando la vuelta en el 4 y solo sonaba su primera mitad.
    if (!this.loopUserSet || this.loopEnd > p.lengthBeats || this.loopEnd <= this.loopStart) {
      this.loopStart = 0;
      this.loopEnd = p.lengthBeats;
      // El reset NO es una región del usuario: si dejáramos loopUserSet en true,
      // una región [8,16] que no cabe en el proyecto nuevo se reescribe a [0,4]
      // y quedaría CONGELADA como si el usuario hubiera pedido ciclar 0-4.
      this.loopUserSet = false;
    }
    this.eventCursor = 0;
    this.resyncCursor();
    this.resetLfoState(p);
    this.applyMaps();
    this.cacheClipSeconds(p);
    this.syncEffectTempos();
    this.resyncSeconds();
  }
  /* eslint-enable orbit/no-audio-thread-alloc */

  /**
   * Segundos de arranque y fin de cada clip del proyecto puesto, con la curva
   * de tempo de runtime. Se resuelven UNA vez por snapshot —entre bloques—
   * para que `process()` solo lea dos números por clip.
   *
   * Un LFO sobre el tempo no entra en esta integral (su valor depende de su
   * estado, no solo del beat): la lectura en sí sí lo sigue, porque
   * `posSeconds` avanza en tiempo real mientras el transporte rueda.
   */
  /* eslint-disable orbit/no-audio-thread-alloc -- lo llama solo `setSnapshot`: es la cache de duraciones de clip, se rehace al cambiar el proyecto. */
  private cacheClipSeconds(p: CompiledProject): void {
    const n = p.audioClips.length;
    if (this.clipStartSecs.length !== n) {
      this.clipStartSecs = new Float64Array(n);
      this.clipEndSecs = new Float64Array(n);
    }
    // El estado de grains se tira con cada proyecto: un clip movido o
    // estirado de otra forma no puede heredar los arranques del anterior.
    if (this.grainState.length !== n * GRAIN_STRIDE) this.grainState = new Float64Array(n * GRAIN_STRIDE);
    for (let i = 0; i < n; i++) {
      const o = i * GRAIN_STRIDE;
      this.grainState[o + GS_HINT] = -1;
      this.grainState[o + GS_CUR + GSL_SEG] = -2;
      this.grainState[o + GS_TAIL + GSL_SEG] = -2;
    }
    for (let i = 0; i < n; i++) {
      const clip = p.audioClips[i]!;
      this.clipStartSecs[i] = this.secondsAtBeatRuntime(clip.start);
      this.clipEndSecs[i] = this.secondsAtBeatRuntime(clip.start + clip.length);
    }
    this.bindStretchPlans();
  }

  // ── Planes de stretch (render/stretch-plan.ts) ───────────────────────────
  //
  // Todo esto corre entre bloques: al poner un snapshot (que puede ser dentro
  // de `process()` cuando entra uno en cola, igual que el resto de
  // `setSnapshot`), al cargar un sample y al llegar un plan. Construye claves
  // de texto y arrays: alocar aquí es lo que permite no hacerlo por muestra.

  /**
   * Resuelve el plan de cada clip del proyecto puesto y apunta en el buzón
   * los que faltan. La clave sale de `clipGrainGeometry` con los mismos
   * segundos de clip que usará `process()`: si el tempo cambia, la clave
   * cambia y el plan viejo deja de aplicarse solo (hasta que llegue el nuevo,
   * el clip se calcula en línea: exacto avanzando desde el ataque, aproximado
   * tras el salto que supone el cambio de tempo; ver `GRAIN_FALLBACK_SPAN`).
   */
  private bindStretchPlans(): void {
    const p = this.project;
    const n = p ? p.audioClips.length : 0;
    this.clipPlans.length = n;
    this.clipPlanKeys.length = n;
    const wanted = new Map<string, StretchPlanRequest>();
    const used = new Set<string>();
    if (this.clipGeom.length !== n * GG_SIZE) this.clipGeom = new Float64Array(n * GG_SIZE);
    this.clipGeomData.length = n;
    const geom = this.grainGeom;
    const tail = Math.max(1, Math.round(STRETCH_TAIL_SEC * this.sr));
    for (let i = 0; i < n; i++) {
      this.clipPlans[i] = null;
      this.clipPlanKeys[i] = null;
      this.clipGeomData[i] = null;
      const clip = p!.audioClips[i]!;
      const data = this.samples.get(clip.sampleId);
      if (!data) continue;
      const clipSec = this.clipEndSecs[i]! - this.clipStartSecs[i]!;
      geom[GG_CLIP_SEC] = clipSec;
      clipGrainGeometry(clip, data, this.sr, geom);
      // La geometría de cada clip queda guardada para `process()`, que así no
      // la recalcula por bloque (ver `clipGeom`).
      this.clipGeom.set(geom, i * GG_SIZE);
      this.clipGeomData[i] = data;
      if (geom[GG_USE] !== 1) continue;
      const transients = this.sampleTransients.get(clip.sampleId) ?? null;
      const frames = Math.min(data.left.length, data.right.length);
      const nT = transients ? transients.length : 0;
      const hop = geom[GG_HOP]!;
      const tolerance = Math.max(8, Math.round(STRETCH_TOLERANCE_SEC * data.rate));
      const key = stretchPlanKey(
        clip.sampleId, frames, nT, geom[GG_SRC_BASE]!, geom[GG_STEP]!, geom[GG_READ]!, hop, tolerance, tail,
      );
      // La ventana de salida del clip: `tOut` va de `grainOffset / ratio`
      // segundos a eso más la duración del clip (ver el bucle de `process`).
      const lead = (geom[GG_GRAIN_OFFSET]! / geom[GG_RATIO]!) * this.sr;
      const outFrom = lead - 2 * hop;
      const outTo = lead + clipSec * this.sr + 2 * hop;
      this.clipPlanKeys[i] = key;
      used.add(key);
      const have = this.stretchPlans.get(key);
      if (have && have.outFrom <= outFrom && have.outTo >= outTo) {
        this.clipPlans[i] = have;
        continue;
      }
      // Sin plan, o con uno que no llega a esta ventana (un corte que alarga
      // el clip): se pide la unión, y mientras tanto lo que haya sirve.
      if (have) this.clipPlans[i] = have;
      const prev = wanted.get(key);
      if (prev) {
        prev.outFrom = Math.min(prev.outFrom, outFrom);
        prev.outTo = Math.max(prev.outTo, outTo);
      } else {
        wanted.set(key, {
          key,
          sampleId: clip.sampleId,
          frames,
          transientCount: nT,
          srcBase: geom[GG_SRC_BASE]!,
          step: geom[GG_STEP]!,
          read: geom[GG_READ]!,
          hop,
          tolerance,
          tail,
          outFrom: have ? Math.min(have.outFrom, outFrom) : outFrom,
          outTo: have ? Math.max(have.outTo, outTo) : outTo,
        });
      }
    }
    this.bindPreviewPlan(wanted, used, tail);
    // Lo que nadie usa se suelta: el hilo de la UI guarda su copia y
    // la reenvía sin recalcular si vuelve a hacer falta.
    for (const key of this.stretchPlans.keys()) if (!used.has(key)) this.stretchPlans.delete(key);
    const items = [...wanted.values()];
    const sig = items.map((r) => `${r.key}@${r.outFrom}:${r.outTo}`).join('\n');
    if (sig === this.stretchAsked) return;
    this.stretchAsked = sig;
    this.stretchOutbox = items.length > 0 ? items : null;
  }

  /** Lo mismo para el loop que se escucha en el Navegador (PRO-06). */
  private bindPreviewPlan(wanted: Map<string, StretchPlanRequest>, used: Set<string>, tail: number): void {
    this.previewPlan = null;
    this.previewPlanKey = null;
    const sampleId = this.previewSampleId;
    const data = sampleId && this.previewFit ? this.samples.get(sampleId) : undefined;
    if (!sampleId || !data) return;
    const ratio = this.previewClock[PV_RATIO]!;
    const speed = this.previewClock[PV_SPEED]!;
    if (ratio === 1 && speed === 1) return;
    const natRate = data.rate / this.sr;
    const frames = Math.min(data.left.length, data.right.length);
    const transientCount = this.sampleTransients.get(sampleId)?.length ?? 0;
    const hop = Math.max(64, Math.round(STRETCH_HOP_SEC * this.sr));
    const tolerance = Math.max(8, Math.round(STRETCH_TOLERANCE_SEC * data.rate));
    const step = ratio * natRate;
    const read = speed * natRate;
    const key = stretchPlanKey(sampleId, frames, transientCount, 0, step, read, hop, tolerance, tail);
    const outFrom = -2 * hop;
    const outTo = frames / step + 2 * hop;
    this.previewPlanKey = key;
    used.add(key);
    const have = this.stretchPlans.get(key);
    if (have) this.previewPlan = have;
    if (have && have.outFrom <= outFrom && have.outTo >= outTo) return;
    const prev = wanted.get(key);
    if (prev) {
      prev.outFrom = Math.min(prev.outFrom, outFrom);
      prev.outTo = Math.max(prev.outTo, outTo);
      return;
    }
    wanted.set(key, {
      key, sampleId, frames, transientCount, srcBase: 0, step, read, hop, tolerance, tail,
      outFrom: have ? Math.min(have.outFrom, outFrom) : outFrom,
      outTo: have ? Math.max(have.outTo, outTo) : outTo,
    });
  }

  /** Un plan llega del hilo de la UI: se guarda si casa con el audio cargado. */
  private acceptStretchPlan(plan: StretchPlanData): void {
    const data = this.samples.get(plan.sampleId);
    const transients = this.sampleTransients.get(plan.sampleId);
    if (!data || Math.min(data.left.length, data.right.length) !== plan.frames) return;
    if ((transients ? transients.length : 0) !== plan.transientCount) return;
    if (plan.key !== this.previewPlanKey && !this.clipPlanKeys.includes(plan.key)) return;
    const bound: BoundPlan = {
      key: plan.key,
      sampleId: plan.sampleId,
      outFrom: plan.outFrom,
      outTo: plan.outTo,
      meta: plan.meta,
      starts: plan.starts,
    };
    this.stretchPlans.set(plan.key, bound);
    for (let i = 0; i < this.clipPlanKeys.length; i++) {
      if (this.clipPlanKeys[i] === plan.key) this.clipPlans[i] = bound;
    }
    if (this.previewPlanKey === plan.key) this.previewPlan = bound;
    // Lo pedido ya llegó: la próxima vez que falte algo hay que volver a pedirlo.
    this.stretchAsked = '';
  }

  /** Olvida los planes calculados con el audio de `sampleId`. */
  private dropStretchPlans(sampleId: string): void {
    for (const [key, plan] of this.stretchPlans) if (plan.sampleId === sampleId) this.stretchPlans.delete(key);
    for (let i = 0; i < this.clipPlans.length; i++) {
      if (this.clipPlans[i]?.sampleId === sampleId) this.clipPlans[i] = null;
    }
    if (this.previewPlan?.sampleId === sampleId) this.previewPlan = null;
    this.stretchAsked = '';
  }

  /**
   * Las peticiones de plan pendientes, o null. Lo llama quien tenga el
   * puerto (el worklet, al acabar cada mensaje y cuando un snapshot en cola
   * entra en `process()`) o quien sirva los planes en el acto
   * (`serveStretchRequests`). Vacía el buzón.
   */
  takeStretchRequest(): StretchPlanRequest[] | null {
    const out = this.stretchOutbox;
    this.stretchOutbox = null;
    return out;
  }

  /**
   * Un trozo del audio de `sampleId` para el hilo de la UI (ver
   * `render/stretch-sources.ts`). Corre en el manejador de mensajes, entre
   * bloques: copia como mucho `STRETCH_SOURCE_CHUNK` muestras por canal
   * (~1 MB, una décima de milisegundo), y el trozo viaja transferido.
   */
  private readStretchSource(sampleId: string, token: number, from: number, frames: number): void {
    const data = this.samples.get(sampleId);
    const total = data ? Math.min(data.left.length, data.right.length) : -1;
    const a = Math.max(0, Math.min(total, Math.floor(from)));
    const b = Math.max(a, Math.min(total, a + Math.min(Math.max(0, Math.floor(frames)), STRETCH_SOURCE_CHUNK)));
    const chunk: StretchSourceChunk = {
      sampleId,
      token,
      total,
      rate: data ? data.rate : 0,
      from: a,
      left: data ? data.left.slice(a, b) : new Float32Array(0),
      right: data ? data.right.slice(a, b) : new Float32Array(0),
    };
    if (data && a === 0) chunk.transients = (this.sampleTransients.get(sampleId) ?? new Float64Array(0)).slice();
    this.stretchChunks.push(chunk);
  }

  /** Los trozos de audio pendientes de mandar (los vacía). */
  takeStretchSourceChunks(): StretchSourceChunk[] | null {
    if (this.stretchChunks.length === 0) return null;
    const out = this.stretchChunks;
    this.stretchChunks = [];
    return out;
  }

  /**
   * Las IR de Convolver que hay que pedir al hilo de la UI (02-H1; ver el
   * buzón en `dsp/convolver.ts`). Un evento —cambiar la perilla, nacer la
   * unidad—, no un bloque: aloca la lista. El kernel guarda a quién va cada
   * respuesta hasta que llegue.
   */
  takeConvolverIrRequests(): ConvolverIrRequest[] | null {
    if (!convolverIrPending()) return null;
    const out: ConvolverIrRequest[] = [];
    for (const conv of drainConvolverIrOutbox()) {
      const id = ++this.irRequestId;
      this.irInflight.set(id, conv);
      out.push(conv.irRequest(id));
    }
    return out;
  }

  /** ¿Algún Convolver espera IR? (sin alocar: el worklet lo mira tras `process()`). */
  get convolverIrPending(): boolean {
    return convolverIrPending();
  }

  /** ¿Hay peticiones de plan en el buzón? (sin alocar: el worklet lo mira tras `process()`). */
  get stretchRequestPending(): boolean {
    return this.stretchOutbox !== null;
  }

  /**
   * El audio y los ataques con los que el kernel estira `sampleId`, para
   * servir planes en el mismo hilo (render offline). En vivo el hilo de la UI
   * tiene su propia copia: esto no cruza el puerto.
   */
  stretchSource(sampleId: string): StretchSource | undefined {
    const data = this.samples.get(sampleId);
    if (!data) return undefined;
    return {
      left: data.left,
      right: data.right,
      rate: data.rate,
      transients: this.sampleTransients.get(sampleId) ?? new Float64Array(0),
    };
  }

  /** ¿Cuántos clips del proyecto puesto leen de un plan? (tests y banco) */
  get stretchPlannedClips(): number {
    let n = 0;
    for (let i = 0; i < this.clipPlans.length; i++) if (this.clipPlans[i]) n++;
    return n;
  }
  /* eslint-enable orbit/no-audio-thread-alloc */

  /**
   * Una muestra estéreo del motor de grains para el clip `ci`, en el instante
   * de salida `gTOut` (muestras desde el origen de grains del clip). Deja el
   * resultado en `grainL`/`grainR`. La geometría del clip (`gStep`, `gRead`,
   * `gSrcBase`, `gHop`, `gTolerance`, `gLastIdx`, `gPlan`) la pone `process()`
   * en campos antes de llamar: ver por qué en su declaración.
   *
   * La salida se parte en TRAMOS, uno por ataque del sample: el tramo k
   * empieza en la salida donde le toca sonar a su ataque (`(T[k] - srcBase) /
   * step`) y su primer grain arranca exactamente en el ataque. Ningún grain de
   * un tramo lee más allá del ataque siguiente (su arranque se recorta), así
   * que cada golpe suena una vez. Dentro del tramo, cada grain sale de WSOLA
   * contra la continuación del anterior. Al entrar un ataque, lo que sonaba
   * se apaga en 2 ms en vez de cortarse.
   *
   * La cadena de arranques es una función PURA del tramo y del índice de grain
   * (desde el ataque, sin anclas: ver `GRAIN_FALLBACK_SPAN`), así que se
   * precalcula fuera del hilo de audio (`render/stretch-plan.ts`) y con plan
   * `grainStarts` la lee: un clip cortado en dos suena igual que entero, y
   * lo mismo tras un seek o en bloques de cualquier tamaño. Sin plan, el
   * respaldo en línea es exacto avanzando grain a grain desde el ataque, y
   * aproximado tras un salto lejos del ataque hasta que el plan llega.
   *
   * Cero alocaciones: la llama `process()` por muestra.
   */
  private readGrainPair(ci: number, data: SampleData, transients: Float64Array | null): void {
    const st = this.grainState;
    const o = ci * GRAIN_STRIDE;
    const left = data.left;
    const right = data.right;
    const nT = transients ? transients.length : 0;
    const tOut = this.gTOut;
    const hop = this.gHop;
    const step = this.gStep;
    const read = this.gRead;
    const srcBase = this.gSrcBase;
    const lastIdx = this.gLastIdx;
    const chain = this.chain;
    const rd = this.reader;
    rd.rate = read;

    // ── Tramo: el último ataque cuya salida ya llegó ──
    let k = -1;
    if (transients && nT > 0) {
      const hint = st[o + GS_HINT]!;
      if (
        hint >= 0 &&
        hint < nT &&
        transients[hint]! > srcBase &&
        (transients[hint]! - srcBase) / step <= tOut &&
        (hint + 1 >= nT || (transients[hint + 1]! - srcBase) / step > tOut)
      ) {
        k = hint;
      } else {
        let lo = 0;
        let hi = nT - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const t = transients[mid]!;
          if (t <= srcBase) lo = mid + 1;
          else if ((t - srcBase) / step <= tOut) {
            k = mid;
            lo = mid + 1;
          } else hi = mid - 1;
        }
      }
      st[o + GS_HINT] = k;
    }

    // ── El tramo en curso ──
    // Al entrar en un tramo, la memoria del tramo que acaba de sonar pasa a la
    // de la cola: la cola de 2 ms lee los últimos grains de ESE tramo, y sin
    // anclas recalcularlos desde su ataque no cabe en un bloque. Con su
    // memoria, la cola sigue la cadena exacta con una búsqueda como mucho.
    if (k >= 0 && st[o + GS_CUR + GSL_SEG] !== k && st[o + GS_TAIL + GSL_SEG] !== st[o + GS_CUR + GSL_SEG]) {
      const prevSeg = k - 1 >= 0 && transients![k - 1]! > srcBase ? k - 1 : -1;
      if (st[o + GS_CUR + GSL_SEG] === prevSeg) {
        for (let q = 0; q < GS_TAIL - GS_CUR; q++) st[o + GS_TAIL + q] = st[o + GS_CUR + q]!;
      }
    }
    chain.srcBase = srcBase;
    chain.step = step;
    chain.hop = hop;
    chain.read = read;
    chain.seek(transients, nT, k);
    const segSrc = chain.src;
    const boundary = chain.boundary;
    const u = tOut - chain.out;
    const g = Math.floor(u / hop);
    const inGrain = u - g * hop;
    this.grainStarts(o + GS_CUR, data, k, g, false);
    const startA = this.startA;
    const startB = this.startB;

    let l = 0;
    let r = 0;
    // Grain g (sube 0→1) + grain g-1 (baja 1→0); en el arranque del tramo solo g.
    const w0 = g <= 0 ? 1 : inGrain / hop;
    // Fundido que se adapta a la coherencia del par (ver `pairCoherence`):
    // con c = 1 es el lineal de siempre (suma de amplitudes constante, lo
    // justo para dos grains en fase); con c = 0, potencia constante (lo justo
    // para dos grains sin relación, que con el lineal bajaban 3 dB en el
    // centro del cruce). En medio, las ganancias que mantienen la potencia
    // esperada: a² + b² + 2c·a·b = 1. Medido con ruido blanco estirado: la
    // modulación a ritmo de grain baja del 27,7 % al 1 %, sin mover el nivel
    // de un tono (que ya iba en fase y sigue con el lineal).
    let w = w0;
    let wb = 1 - w0;
    if (g > 0) {
      const c = this.pairC;
      const den = w0 * w0 + wb * wb + 2 * c * w0 * wb;
      const k1 = 1 / Math.sqrt(den);
      w = w0 * k1;
      wb = wb * k1;
    }
    const posA = startA + inGrain * read;
    const idxA = Math.floor(posA);
    if (posA < boundary && idxA >= 0 && idxA < lastIdx) {
      rd.pos = posA;
      rd.read(left, right);
      l += rd.l * w;
      r += rd.r * w;
    }
    if (g > 0 && w0 < 1) {
      const posB = startB + (inGrain + hop) * read;
      const idxB = Math.floor(posB);
      if (posB < boundary && idxB >= 0 && idxB < lastIdx) {
        rd.pos = posB;
        rd.read(left, right);
        l += rd.l * wb;
        r += rd.r * wb;
      }
    }

    // ── Cola del tramo anterior: se apaga en 2 ms sin pisar el ataque ──
    const tail = Math.max(1, Math.round(STRETCH_TAIL_SEC * this.sr));
    if (k >= 0 && u < tail) {
      const fade = 1 - u / tail;
      const prev = k - 1 >= 0 && transients![k - 1]! > srcBase ? k - 1 : -1;
      chain.seek(transients, nT, prev);
      const pu = tOut - chain.out;
      const pg = Math.floor(pu / hop);
      const pin = pu - pg * hop;
      this.grainStarts(o + GS_TAIL, data, prev, pg, true);
      const pw0 = pg <= 0 ? 1 : pin / hop;
      let pw = pw0;
      let pwb = 1 - pw0;
      if (pg > 0) {
        const c = this.pairC;
        const den = pw0 * pw0 + pwb * pwb + 2 * c * pw0 * pwb;
        const k1 = 1 / Math.sqrt(den);
        pw = pw0 * k1;
        pwb = pwb * k1;
      }
      const pA = this.startA + pin * read;
      const iA = Math.floor(pA);
      if (pA < segSrc && iA >= 0 && iA < lastIdx) {
        rd.pos = pA;
        rd.read(left, right);
        l += rd.l * pw * fade;
        r += rd.r * pw * fade;
      }
      if (pg > 0 && pw0 < 1) {
        const pB = this.startB + (pin + hop) * read;
        const iB = Math.floor(pB);
        if (pB < segSrc && iB >= 0 && iB < lastIdx) {
          rd.pos = pB;
          rd.read(left, right);
          l += rd.l * pwb * fade;
          r += rd.r * pwb * fade;
        }
      }
    }

    this.grainL = l;
    this.grainR = r;
  }

  /**
   * Arranques en la fuente de los grains `g` y `g-1` del tramo cargado en
   * `chain`, en `startA`/`startB`. Definición (pura): el grain 0 del tramo
   * arranca en su ataque y cualquier otro sale de WSOLA contra la
   * continuación del anterior, sin anclas (ver `GRAIN_FALLBACK_SPAN`). `slot` es la memoria (tramo, grain, arranques) que evita
   * recalcular la cadena en el caso normal, que es avanzar un grain cada 22 ms.
   *
   * Orden: la memoria; luego el plan precalculado del clip (`gPlan`), si
   * cubre `g` y `g-1`; y si no, la cadena en línea, que es el respaldo: la
   * misma `GrainChain`, exacta salvo tras un salto a más de
   * `GRAIN_FALLBACK_SPAN` grains del ataque.
   *
   * `pastEnd`: para la cola, un grain pasado el límite se queda en el último
   * arranque posible en vez de callarse.
   */
  private grainStarts(slot: number, data: SampleData, k: number, g: number, pastEnd: boolean): void {
    const st = this.grainState;
    if (st[slot + GSL_SEG] === k && st[slot + GSL_G] === g) {
      this.startA = st[slot + GSL_A]!;
      this.startB = st[slot + GSL_B]!;
      this.pairC = st[slot + GSL_C]!;
      return;
    }
    const chain = this.chain;
    if (g <= 0) {
      // El primer grain del tramo (o antes): los dos arranques son el ataque.
      // Es lo que da la cadena (`anchor(0)`), sin llamar a nada.
      st[slot + GSL_SEG] = k;
      st[slot + GSL_G] = g;
      st[slot + GSL_A] = chain.src;
      st[slot + GSL_B] = chain.src;
      st[slot + GSL_C] = 1;
      this.startA = chain.src;
      this.startB = chain.src;
      this.pairC = 1;
      return;
    }
    const plan = this.gPlan;
    if (plan !== null) {
      const m = (k + 1) * PLAN_META;
      const meta = plan.meta;
      if (m + PLAN_META <= meta.length) {
        const gLo = meta[m + 1]!;
        if (g - 1 >= gLo && g <= meta[m + 2]!) {
          // El plan guarda la cadena de la cola («pastEnd»); la normal es la
          // misma hasta `gSilent` e Infinity (grain callado) desde ahí.
          const at = meta[m]! - gLo;
          let startB = plan.starts[at + g - 1]!;
          let startA = plan.starts[at + g]!;
          if (!pastEnd) {
            const silent = meta[m + 3]!;
            if (g - 1 >= silent) startB = POS_INF[0]!;
            if (g >= silent) startA = POS_INF[0]!;
          }
          st[slot + GSL_SEG] = k;
          st[slot + GSL_G] = g;
          st[slot + GSL_A] = startA;
          st[slot + GSL_B] = startB;
          this.startA = startA;
          this.startB = startB;
          this.pairCoherence(data);
          st[slot + GSL_C] = this.pairC;
          return;
        }
      }
    }
    const left = data.left;
    const right = data.right;
    const hop = this.gHop;
    const step = this.gStep;
    const read = this.gRead;
    const tolerance = this.gTolerance;
    let prev: number;
    let from: number;
    if (st[slot + GSL_SEG] === k && st[slot + GSL_G] === g - 1) {
      prev = st[slot + GSL_A]!;
      from = g;
    } else {
      // Sin memoria útil ni plan (salto, corte, primera muestra). La cadena
      // exacta va desde el ataque del tramo; si g-1 está a más de
      // `GRAIN_FALLBACK_SPAN` grains, recalcularla entera no cabe en un
      // bloque y se arranca APROXIMADO en el nominal de g-1. Como mucho
      // GRAIN_FALLBACK_SPAN búsquedas, una vez; la memoria sigue desde ahí y
      // el plan, al llegar, devuelve la cadena exacta.
      const anchorB = g - 1 > GRAIN_FALLBACK_SPAN ? g - 1 : 0;
      prev = chain.anchor(anchorB, hop, step, pastEnd);
      for (let j = anchorB + 1; j < g; j++) {
        prev = chain.link(left, right, j, prev, hop, step, read, tolerance, pastEnd);
      }
      from = g;
    }
    const startB = g > 0 ? prev : chain.src;
    const startA = g <= 0 ? chain.src : chain.link(left, right, from, prev, hop, step, read, tolerance, pastEnd);
    st[slot + GSL_SEG] = k;
    st[slot + GSL_G] = g;
    st[slot + GSL_A] = startA;
    st[slot + GSL_B] = startB;
    this.startA = startA;
    this.startB = startB;
    this.pairCoherence(data);
    st[slot + GSL_C] = this.pairC;
  }

  /**
   * Coherencia del par de grains cargado (`startB` baja, `startA` sube): la
   * correlación normalizada, en [0, 1], de lo que leen los dos durante el
   * cruce. Deja el resultado en `pairC`.
   */
  private pairCoherence(data: SampleData): void {
    const a0 = this.startA;
    const b0 = this.startB + this.gHop * this.gRead;
    if (!(a0 < Infinity) || !(b0 < Infinity)) {
      this.pairC = 1;
      return;
    }
    const left = data.left;
    const right = data.right;
    const last = Math.min(left.length, right.length) - 1;
    const stepIn = 2 * this.gRead;
    const n = this.gHop >> 1;
    let xy = 0;
    let xx = 0;
    let yy = 0;
    for (let j = 0; j < n; j++) {
      const ia = Math.round(a0 + j * stepIn);
      const ib = Math.round(b0 + j * stepIn);
      if (ia < 0 || ib < 0 || ia > last || ib > last) break;
      const x = left[ia]! + right[ia]!;
      const y = left[ib]! + right[ib]!;
      xy += x * y;
      xx += x * x;
      yy += y * y;
    }
    const den = Math.sqrt(xx * yy);
    const c = den > 1e-12 ? xy / den : 1;
    this.pairC = c < 0 ? 0 : c > 1 ? 1 : c;
  }

  private updateEffectTempos(): void {
    this.tempoTo(this.trackFx);
    this.tempoTo(this.chFx);
    // La cadena de entrada también se oye a tempo (un delay en la entrada).
    this.tempoTo(this.inputFx);
  }

  private tempoTo(chains: readonly (readonly FxSlot[])[]): void {
    for (let c = 0; c < chains.length; c++) {
      const chain = chains[c]!;
      for (let s = 0; s < chain.length; s++) chain[s]!.unit.setTempo?.(this.tempo);
    }
  }

  /**
   * Avisa a los efectos sincronizados del tempo EFECTIVO del bloque. Una sola
   * verdad: da igual si el tempo lo movió el mapa, la automatización, un LFO o
   * el mensaje de la perilla — todos pasan por aquí.
   */
  private syncEffectTempos(): void {
    if (this.effectsTempo === this.tempo) return;
    this.effectsTempo = this.tempo;
    this.updateEffectTempos();
  }

  // ── Plugins JS de usuario ─────────────────────────────────────────────────
  // El archivo del plugin define `createEffect(sampleRate)` y/o
  // `createInstrument(sampleRate)` (y opcionalmente `name`/`params`). Se
  // compila UNA vez por id; cada slot —o cada nota, en los instrumentos—
  // instancia la fábrica. Un plugin que lanza se desactiva solo (bypass),
  // nunca tira el hilo de audio.

  private registerPlugin(pluginId: string, code: string): void {
    try {
      // `typeof` sobre un identificador no declarado no lanza, así que el
      // mismo preámbulo sirve para archivos que solo traen una de las dos.
      const mod = new Function(
        `${code}\n;return {` +
          `effect: typeof createEffect === 'function' ? createEffect : null,` +
          `instrument: typeof createInstrument === 'function' ? createInstrument : null };`,
      )() as {
        effect: ((sr: number) => PluginInstance) | null;
        instrument: ((sr: number) => InstrumentInstance) | null;
      };
      let found = false;
      if (typeof mod.effect === 'function') {
        this.plugins.set(pluginId, mod.effect);
        found = true;
      }
      if (typeof mod.instrument === 'function') {
        this.instruments.set(pluginId, mod.instrument);
        found = true;
      }
      // Si el proyecto ya referencia este plugin, re-instancia sus slots. Hay
      // que BORRAR primero las unidades de ese plugin de `this.effects`: como el
      // id del slot no cambia, `setSnapshot` reutilizaría la unidad vieja y
      // seguiría corriendo el código anterior (o el bypass permanente si aquella
      // versión lanzó). Las voces de instrumento no: la fábrica nueva entra en
      // la siguiente nota.
      if (found && this.project) {
        for (const t of this.project.mixer) {
          for (const slot of t.slots) {
            if (slot && slot.kind === 'plugin' && slot.pluginId === pluginId) {
              this.effects.delete(slot.id);
            }
          }
        }
        for (const ch of this.project.channels) {
          for (const slot of ch.fx ?? []) {
            if (slot && slot.kind === 'plugin' && slot.pluginId === pluginId) {
              this.effects.delete(slot.id);
            }
          }
        }
        // Y las instancias de ENTRADA (una por ruta) del mismo plugin.
        for (const t of this.project.mixer) {
          for (const slot of t.inputSlots ?? []) {
            if (!slot || slot.kind !== 'plugin' || slot.pluginId !== pluginId) continue;
            for (let r = 0; r < MAX_INPUT_ROUTES; r++) this.inputUnits.delete(`${slot.id}@${r}`);
          }
        }
        this.setSnapshot(this.project);
      }
    } catch {
      // Código roto: el plugin no se registra (el slot queda en bypass).
    }
  }

  /* eslint-disable orbit/no-audio-thread-alloc -- las instancias de plugin se crean al cambiar el proyecto o al llegar un mensaje, entre bloques. */
  private makePluginUnit(pluginId: string | undefined): EffectUnit | null {
    const factory = pluginId ? this.plugins.get(pluginId) : undefined;
    if (!factory) return null;
    const make = (): PluginInstance | null => {
      try {
        const made = factory(this.sr);
        if (!made || typeof made.process !== 'function') return null;
        made.setTransport?.(FX_TRANSPORT);
        return made;
      } catch {
        return null;
      }
    };
    const first = make();
    if (!first) return null;
    let inst = first;
    let params: Record<string, number> = {};
    let broken = false;
    let stale = false;
    const setParams = (p: Record<string, number>): void => {
      params = p;
      if (broken) return;
      try {
        inst.setParams?.(p);
      } catch {
        broken = true;
      }
    };
    return {
      setParams,
      // Se lo dio `make`; está aquí para que el hueco sepa que mira el reloj.
      ...(first.setTransport ? { bindTransport: () => {} } : {}),
      // Un plugin no sabe vaciarse, y hacer otro reserva memoria: aquí solo se
      // apunta, y `renew` lo cambia en el próximo mensaje.
      reset: () => {
        stale = true;
        this.pluginsStale = true;
      },
      renew: () => {
        if (!stale) return;
        stale = false;
        inst = make() ?? inst;
        broken = false;
        setParams(params);
      },
      process: (l, r, n) => {
        if (broken) return;
        try {
          inst.process(l, r, n);
        } catch {
          broken = true; // bypass permanente: el audio sigue limpio
          return;
        }
        // Un solo NaN/Inf de un plugin envenena PARA SIEMPRE los estados IIR de
        // los efectos que vengan detrás (biquads, delays, reverb): NaN×feedback =
        // NaN. Si la salida no es finita, se pone el bloque a cero y a bypass.
        for (let i = 0; i < n; i++) {
          if (!Number.isFinite(l[i]!) || !Number.isFinite(r[i]!)) {
            l.fill(0, 0, n);
            r.fill(0, 0, n);
            broken = true;
            break;
          }
        }
      },
    };
  }

  /** Una instancia nueva en el sitio de cada plugin que paró con algo dentro. */
  private renewPlugins(): void {
    this.pluginsStale = false;
    for (const units of [this.effects, this.inputUnits]) for (const unit of units.values()) unit.renew?.();
  }
  /* eslint-enable orbit/no-audio-thread-alloc */

  /** Aplica un snapshot en cola: loop completo del nuevo timeline, desde 0. */
  private applyQueued(p: CompiledProject): void {
    this.setSnapshot(p);
    this.loopStart = 0;
    this.loopEnd = p.lengthBeats;
    this.loopEnabled = true;
    // Estos límites los pone el sistema, no el usuario: si no, una región
    // marcada antes seguiría diciendo "manda el usuario" sobre un loop que ya
    // no marcó él.
    this.loopUserSet = false;
  }

  // ── Scheduler ─────────────────────────────────────────────────────────────

  /** Notas del proyecto puesto, `EVENT_STRIDE` doubles cada una. */
  private events: Float64Array = new Float64Array(0);
  /** Índice de la siguiente nota por disparar (en notas, no en doubles). */
  private eventCursor = 0;

  private resyncCursor(): void {
    const events = this.events;
    let lo = 0;
    let hi = (events.length / EVENT_STRIDE) | 0;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (events[mid * EVENT_STRIDE + EV_START]! < this.posBeats - 1e-9) lo = mid + 1;
      else hi = mid;
    }
    this.eventCursor = lo;
  }

  /**
   * Ventana de `triggerRange`: [trigFrom, trigTo) en beats y segundos por
   * beat. Van en campos y no como argumentos porque `triggerRange` se llama en
   * CADA bloque y no se inlina: tres números con decimales en la llamada eran
   * tres HeapNumber nuevos por bloque (~47 bytes, ~18 KB/s de basura con el
   * transporte parado de eventos; medido con el perfilador de heap, ver
   * `test/alloc-heap-v1.test.ts`).
   */
  private trigFrom = 0.5;
  private trigTo = 0.5;
  private trigSpb = 0.5;

  /** Dispara eventos en [trigFrom, trigTo); offsets relativos a sampleBase. */
  /* eslint-disable orbit/no-audio-thread-alloc -- dispara un RANGO de notas (cruce de loop o fin de arreglo): nace una voz por nota y una voz es un objeto nuevo. Es por evento, no por bloque. */
  private triggerRange(sampleBase: number): void {
    const p = this.project;
    if (!p) return;
    const fromBeat = this.trigFrom;
    const toBeat = this.trigTo;
    const spb = this.trigSpb;
    const events = this.events;
    const count = (events.length / EVENT_STRIDE) | 0;
    while (this.eventCursor < count) {
      const o = this.eventCursor * EVENT_STRIDE;
      const start = events[o + EV_START]!;
      if (start >= toBeat) break;
      this.eventCursor++;
      if (start < fromBeat - 1e-9) continue;
      const channelIndex = events[o + EV_CHANNEL]! | 0;
      const ch = p.channels[channelIndex];
      if (!ch || !ch.audible) continue;
      const offset = Math.min(
        MAX_BLOCK - 1,
        Math.max(0, sampleBase + Math.round((start - fromBeat) / spb)),
      );
      // Tecla entera como entero pequeño (y no como double del buffer): es lo
      // que llegaba antes en el objeto, y `Voice.key` no se empaqueta.
      const rawKey = events[o + EV_KEY]!;
      const intKey = rawKey | 0;
      const key = intKey === rawKey ? intKey : rawKey;
      const velocity = events[o + EV_VELOCITY]!;
      const offBeat = start + events[o + EV_DURATION]!;
      if (events[o + EV_SLIDE] !== 0) {
        // Slide: reusa la voz activa del canal (glide 808). La ÚLTIMA, no la
        // primera: `find` recorría desde el principio y en un sinte poli el
        // slide arrastraba una nota vieja que podía ser otra distinta.
        let existing: ActiveVoice | undefined;
        for (let i = this.voices.length - 1; i >= 0; i--) {
          const v = this.voices[i]!;
          // Un 808 que suena entero se puede agarrar mientras suene, aunque su nota fuera de un paso.
          if (v.voice.channelIndex === channelIndex && (!v.released || (v.voice.whole && v.cutAt < 0)) && v.previewKey === null) {
            existing = v;
            break;
          }
        }
        if (existing) {
          existing.voice.glideTo(key, velocity, Math.round(events[o + EV_DURATION]! / spb));
          existing.offBeat = Math.max(existing.offBeat, offBeat);
          continue;
        }
      }
      this.spawnVoice(channelIndex, key, velocity, offset, offBeat, null, events[o + EV_PAN]!);
    }
  }
  /* eslint-enable orbit/no-audio-thread-alloc */

  /* eslint-disable orbit/no-audio-thread-alloc -- nace una VOZ: sin un pool de voces, crearla aloca. Cuestion de nota, no de bloque (ver `triggerRange`). */
  /**
   * Saca la voz de la posición `index` sin `splice`: `splice` devuelve un array
   * nuevo y esto corre en el hilo de audio. Se compacta a mano (mover cada una
   * una posición a la izquierda) en vez de traer la última: el orden de las
   * voces decide el orden de las sumas y cambiarlo movía el último bit del
   * render — un diff de golden sin ningún cambio audible. No dispone la voz:
   * eso lo decide quien llama.
   */
  private removeVoiceAt(index: number): void {
    for (let i = index; i < this.voices.length - 1; i++) {
      this.voices[i] = this.voices[i + 1]!;
    }
    this.voices.pop();
  }

  private spawnVoice(
    channelIndex: number,
    key: number,
    velocity: number,
    pendingOffset: number,
    offBeat: number,
    previewKey: string | null,
    pan = 0,
  ): void {
    const p = this.project;
    if (!p) return;
    const ch = p.channels[channelIndex];
    if (!ch) return;
    for (let i = 0; i < this.hitFx.length; i++) this.hitFx[i]!.note(channelIndex, pendingOffset);

    // Modo de voces del canal (0 Poly, 1 Mono, 2 Legato). Los instrumentos que
    // no declaran el parámetro son polifónicos, que es como se ha comportado
    // el motor siempre. Solo se aplica entre notas programadas: una audición
    // no debe cortar lo que está sonando.
    const born = this.framesDone + pendingOffset;
    const voiceMode = Math.round(ch.params['voiceMode'] ?? 0);
    if (voiceMode > 0 && ch.instrumentPluginId === undefined && ONE_VOICE.has(ch.kind)) {
      // Un 808 o un sample de una sola voz: lo que sonaba CALLA (soltarlo no basta: uno que suena entero no hace caso,
      // y dos graves a la vez se restan). En Legato, si la nota de antes sigue pulsada, se desliza en vez de atacar.
      if (voiceMode === 2) {
        for (let i = this.voices.length - 1; i >= 0; i--) {
          const v = this.voices[i]!;
          if (v.voice.channelIndex !== channelIndex || v.released || (v.previewKey === null) !== (previewKey === null)) continue;
          if (v.born === born) break;
          v.voice.glideTo(key, velocity);
          v.offBeat = Math.max(v.offBeat, offBeat);
          // Una tecla tocada se suelta por su nombre: la voz pasa a ser de la nueva.
          v.previewKey = previewKey;
          return;
        }
      }
      this.silenceOlder(channelIndex, 0, previewKey === null, born, pendingOffset);
    } else if (voiceMode > 0 && previewKey === null) {
      const existing = this.voices.find(
        (v) => v.voice.channelIndex === channelIndex && !v.released && v.previewKey === null,
      );
      if (existing) {
        if (voiceMode === 2) {
          // Legato: la misma voz se lleva a la altura nueva sin re-atacar, así
          // que la envolvente y el filtro no vuelven a empezar.
          existing.voice.glideTo(key, velocity);
          existing.offBeat = Math.max(existing.offBeat, offBeat);
          return;
        }
        // Mono: la anterior suelta y la nueva ataca desde cero.
        existing.voice.noteOff();
        existing.released = true;
      }
    }

    if (this.voices.length >= MAX_VOICES) this.stealVoice(pendingOffset);
    const order = this.voiceOrder++;
    const nth = this.channelNotes.get(ch.id) ?? 0;
    this.channelNotes.set(ch.id, nth + 1);
    this.voiceCtx.nth = nth;
    const voice =
      this.makeInstrumentVoice(ch, channelIndex, key, order, velocity) ??
      createVoice(
        ch.kind, channelIndex, key, order, velocity, ch.params, this.voiceCtx,
        ch.sampleId, ch.nova, ch.prisma, ch.slicePoints, ch.keymap,

      );
    this.lastBorn.set(ch.kind, voice);
    // Con la rueda sujeta, la nota nace YA doblada (`snap`): dejarla subir sola
    // desde la nota sin doblar durante los primeros milisegundos es un
    // portamento que nadie pidió.
    const bend = this.bendByChannel[channelIndex] ?? 0;
    if (bend !== 0) voice.setBend(bend, true);
    const group = cutGroupOf(ch, channelIndex, key, voice);
    if (group > 0) this.silenceOlder(-1, group, previewKey === null, born, pendingOffset);
    this.voices.push({
      voice,
      offBeat,
      pendingOffset,
      released: false,
      previewKey,
      pan,
      // Copiar, no calcular: la lista la dejó hecha `setSnapshot`.
      sampleRef: this.channelSampleIds[channelIndex] ?? null,
      gL: NaN,
      gR: NaN,
      offAt: -1,
      cutAt: -1,
      cutPos: 0,
      born,
      group,
    });
  }

  /**
   * Calla lo que venía sonando de un canal (Mono) o de un grupo de corte, en la muestra `at` del bloque. Lo que nació en
   * ese mismo instante se queda —un bombo y su capa, dos notas a la vez—, y lo tocado a mano no corta lo programado.
   */
  private silenceOlder(channelIndex: number, group: number, sequenced: boolean, born: number, at: number): void {
    const voices = this.voices;
    for (let i = 0; i < voices.length; i++) {
      const v = voices[i]!;
      if ((group > 0 ? v.group !== group : v.voice.channelIndex !== channelIndex) || v.born === born) continue;
      if ((v.previewKey === null) === sequenced) this.silence(v, at);
    }
  }
  /* eslint-enable orbit/no-audio-thread-alloc */

  /**
   * Hace sitio para una nota nueva, que entra en la muestra `at` del bloque.
   *
   * Roba la más antigua SIN cortarla en seco: `noteOff` la deja caer con su
   * propia envolvente. Si no le hacen caso y se juntan `MAX_VOICES + 16`, calla
   * la soltada más antigua. Las que ya se están callando no cuentan —se van
   * solas en 5 ms—, salvo que en un mismo instante entren tantas notas que no
   * quepan ni ellas: ahí se tira la que más lleva callando.
   */
  private stealVoice(at: number): void {
    const voices = this.voices;
    let sounding = 0;
    let held = -1;
    let released = -1;
    let leaving = -1;
    for (let i = 0; i < voices.length; i++) {
      const v = voices[i]!;
      if (v.cutAt >= 0) {
        if (leaving < 0 || v.cutPos > voices[leaving]!.cutPos) leaving = i;
        continue;
      }
      sounding++;
      const oldest = v.released ? released : held;
      if (oldest >= 0 && voices[oldest]!.voice.startOrder <= v.voice.startOrder) continue;
      if (v.released) released = i;
      else held = i;
    }
    // Si ya hay una soltando, no hace falta soltar otra.
    if (released < 0 && held >= 0 && sounding >= MAX_VOICES) {
      voices[held]!.voice.noteOff();
      voices[held]!.released = true;
      released = held;
    }
    if (released >= 0 && sounding > MAX_VOICES + 16) this.silence(voices[released]!, at);
    if (leaving >= 0 && voices.length > MAX_VOICES + 64) {
      voices[leaving]!.voice.dispose();
      this.removeVoiceAt(leaving);
    }
  }

  /**
   * Voz de plugin JS de instrumento, o null si el canal no usa ninguno, el id
   * no está registrado o la fábrica falla — en esos casos el canal cae a su
   * motor interno, la misma degradación amable que un slot con plugin ausente.
   */
  /* eslint-disable orbit/no-audio-thread-alloc -- construye la voz del instrumento (mismo caso que `spawnVoice`). */
  private makeInstrumentVoice(
    ch: CompiledChannel,
    channelIndex: number,
    key: number,
    order: number,
    velocity: number,
  ): Voice | null {
    const id = ch.instrumentPluginId;
    if (id === undefined) return null;
    const factory = this.instruments.get(id);
    if (!factory) return null;
    try {
      const inst = factory(this.sr);
      if (!inst || typeof inst.render !== 'function' || typeof inst.noteOn !== 'function') {
        return null;
      }
      inst.setParams?.(ch.params);
      inst.noteOn(key, velocity);
      return new PluginVoice(channelIndex, key, order, inst);
    } catch {
      return null; // el plugin revienta al nacer: suena el motor interno
    }
  }
  /* eslint-enable orbit/no-audio-thread-alloc */

  /**
   * Empuja los params del canal a las voces vivas de su plugin (perilla,
   * automatización o LFO sobre un canal con instrumento JS). Sale enseguida
   * para los canales normales, que son la inmensa mayoría.
   */
  private pushInstrumentParams(channelIndex: number, key?: string): void {
    const ch = this.project?.channels[channelIndex];
    if (!ch) return;
    // Por índice: la automatización llama aquí por curva y por bloque, y un
    // `for…of` es un iterador nuevo cada vez.
    const voices = this.voices;
    for (let i = 0; i < voices.length; i++) {
      const v = voices[i]!;
      if (v.voice.channelIndex === channelIndex) v.voice.setLive(ch, key);
    }
  }

  private releaseAllVoices(): void {
    for (const v of this.voices) {
      if (!v.released) {
        v.voice.noteOff();
        v.released = true;
      }
    }
  }

  /**
   * «Callar ya»: la voz se va en `CUT_SECONDS` desde la muestra `at` del bloque,
   * esté como esté. Soltarla no sirve para esto: la batería y un sample que suena
   * entero no hacen caso al final de la nota, y un pad sigue con su cola. Vale
   * para cualquier instrumento porque se funde fuera de la voz, ya hecha audio.
   */
  private silence(v: ActiveVoice, at: number): void {
    if (v.cutAt >= 0) return;
    v.cutAt = at;
    v.released = true;
  }

  /** Stop. Calla las voces; las colas de los efectos (reverb, delay) siguen, como en cualquier DAW. */
  private silenceAllVoices(): void {
    const voices = this.voices;
    for (let i = 0; i < voices.length; i++) this.silence(voices[i]!, 0);
  }

  /**
   * Suelta lo que venía sonando del pase que se acaba de cerrar (el loop dio la
   * vuelta, o el playhead saltó). Las audiciones NO se tocan: esas las suelta
   * quien las está pulsando.
   *
   * Sin esto, una nota que termina JUSTO en el final del patrón —o que lo
   * cruza— no encontraba nunca su note-off: la comparación `posBeats >=
   * offBeat` deja de cumplirse en cuanto el playhead vuelve al principio, así
   * que la voz se quedaba sonando pase tras pase. El resultado eran dos cosas
   * que se notan enseguida: el sonido se solapa consigo mismo, y cuando el pool
   * de 64 voces se llena se roba la MÁS ANTIGUA, que es justo la primera nota
   * del patrón — parecía que se cortaba la primera y las de más adelante no.
   *
   * Soltar no es cortar: arranca la envolvente de release, así que las colas
   * largas siguen sonando como en FL.
   */
  private releaseSequencedVoices(): void {
    for (const v of this.voices) {
      if (!v.released && v.previewKey === null) {
        v.voice.noteOff();
        v.released = true;
      }
    }
  }

  /**
   * Apunta en qué muestra del bloque cae el note-off de cada voz cuyo final
   * ya pasó (02-H7). Orígenes en `NOTE_OFF_BASES`: [inicio del bloque, beat
   * de reanudación tras el loop, beats por muestra].
   */
  private markNoteOffs(wrapAt: number, n: number): void {
    const blockStartBeat = NOTE_OFF_BASES[0]!;
    const wrapBeat = NOTE_OFF_BASES[1]!;
    const spb = NOTE_OFF_BASES[2]!;
    const voices = this.voices;
    for (let vi = 0; vi < voices.length; vi++) {
      const v = voices[vi]!;
      if (!v.released && this.posBeats >= v.offBeat) {
        const k =
          wrapAt >= 0
            ? wrapAt + Math.round((v.offBeat - wrapBeat) / spb)
            : Math.round((v.offBeat - blockStartBeat) / spb);
        v.offAt = k < 0 ? 0 : k > n ? n : k;
        v.released = true;
      }
    }
  }

  /**
   * Lo mismo que `releaseSequencedVoices` en el cierre del loop DENTRO de un
   * bloque (02-H7): cada voz se suelta en su muestra —la de su final si cae
   * antes del cierre, la del cierre (`wrapAt`) si no—, no en la 0 del bloque.
   * La voz cuenta como soltada ya (no la recoge un slide del pase nuevo); el
   * note-off lo da el render en `offAt`.
   */
  private releaseSequencedAt(blockStartBeat: number, spb: number, wrapAt: number, loopEnd: number): void {
    const voices = this.voices;
    for (let i = 0; i < voices.length; i++) {
      const v = voices[i]!;
      if (v.released || v.previewKey !== null) continue;
      let k = wrapAt;
      if (v.offBeat < loopEnd) {
        k = Math.round((v.offBeat - blockStartBeat) / spb);
        if (k < 0) k = 0;
        if (k > wrapAt) k = wrapAt;
      }
      v.offAt = k;
      v.released = true;
    }
  }

  /**
   * La rueda de un canal escrita DESDE EL MODELO (curva de automatización o
   * LFO): deja el valor en el proyecto compilado y reafina lo que suena.
   *
   * Las dos mitades van juntas y no por gusto. Solo el valor, y las voces
   * vivas no se enteran: la curva no se oiría hasta la nota siguiente. Solo
   * las voces, y el valor se pierde en la próxima recompilación —que ahora
   * adopta el del canal— así que el canal volvería al centro solo.
   */
  private setChannelBend(channelIndex: number, semitones: number): void {
    const ch = this.project?.channels[channelIndex];
    if (ch) ch.bend = semitones;
    this.setPitchBend(channelIndex, semitones);
  }

  /**
   * Rueda de tono de un canal: dobla lo que ya suena y se queda puesta para lo
   * que suene después.
   */
  private setPitchBend(channelIndex: number, semitones: number): void {
    if (channelIndex < 0 || channelIndex >= this.bendByChannel.length) return;
    if (this.bendByChannel[channelIndex] === semitones) return;
    this.bendByChannel[channelIndex] = semitones;
    for (const v of this.voices) {
      // Las audiciones también: doblar mientras suena una tecla del piano roll
      // es exactamente el gesto que se hace.
      if (v.voice.channelIndex === channelIndex) v.voice.setBend(semitones);
    }
  }

  private previewOn(channelIndex: number, key: number): void {
    this.spawnVoice(channelIndex, key, 0.9, 0, Infinity, `${channelIndex}:${key}`);
  }

  private previewOff(channelIndex: number, key: number): void {
    const k = `${channelIndex}:${key}`;
    for (const v of this.voices) {
      if (v.previewKey === k && !v.released) {
        v.voice.noteOff();
        v.released = true;
      }
    }
  }

  private previewSampleId: string | null = null;
  private previewSamplePos = 0;
  private previewSampleGain = 1;

  /** Con `fit`, la escucha pasa por el camino de los clips (ver `mixFittedPreview`). */
  private previewFit = false;
  /** Esperando al siguiente compás. */
  private previewWaiting = false;
  private previewAtBar = false;
  /** Lo de `PreviewFit` en muestras de salida, y el sitio por el que va (índices `PV_*`). */
  private previewClock = new Float64Array(PV_SIZE);
  /** Los empalmes del loop, ya buscados (como los de un clip: `clipPlans`). */
  private previewPlan: BoundPlan | null = null;
  private previewPlanKey: string | null = null;
  /** Memoria de grains propia: la de los clips se tira con cada cambio del proyecto. */
  private previewGrains = new Float64Array(GRAIN_STRIDE);

  private previewSamplePlay(sampleId: string, gain: number, fit: PreviewFit | null): void {
    this.previewSampleStop();
    this.previewSampleId = this.samples.has(sampleId) ? sampleId : null;
    this.previewSamplePos = 0;
    this.previewSampleGain = gain;
    this.previewFit = fit !== null;
    if (fit) {
      const c = this.previewClock;
      c[PV_RATIO] = fit.ratio > 0 ? fit.ratio : 1;
      c[PV_SPEED] = fit.pitch === 0 ? 1 : Math.pow(2, fit.pitch / 12);
      c[PV_FROM] = Math.max(0, fit.from) * this.sr;
      c[PV_PERIOD] = Math.max(0, fit.period) * this.sr;
      c[PV_BEAT] = NaN;
      this.previewAtBar = fit.atBar;
      this.previewRestart();
      this.bindStretchPlans();
    }
    // Escuchar algo que estaba en la cola de descarga lo saca de ella: mientras
    // suena es una referencia viva como cualquier otra.
    if (this.previewSampleId) this.unpend(this.previewSampleId);
  }

  private previewSampleStop(): void {
    this.previewCut();
    this.previewSampleId = null;
    this.previewWaiting = false;
  }

  /** Lo último que sonó se apaga en unos ms (`PV_TAIL_*`): cortar en seco es un clic. */
  private previewCut(): void {
    const c = this.previewClock;
    c[PV_TAIL_L] = c[PV_TAIL_L]! + c[PV_LAST_L]!;
    c[PV_TAIL_R] = c[PV_TAIL_R]! + c[PV_LAST_R]!;
    c[PV_LAST_L] = 0;
    c[PV_LAST_R] = 0;
  }

  /** La escucha, a su entrada: al 1 del archivo, y en el compás si toca esperar. */
  private previewRestart(): void {
    const c = this.previewClock;
    c[PV_AT] = c[PV_FROM]!;
    this.previewWaiting = this.previewAtBar;
    this.previewGrains[GS_HINT] = -1;
    this.previewGrains[GS_CUR + GSL_SEG] = -2;
    this.previewGrains[GS_TAIL + GSL_SEG] = -2;
  }

  /**
   * La escucha de un loop a tempo y en tono (PRO-06). Lee con `readGrainPair` y
   * con la geometría de `clipGrainGeometry`, así que suena lo mismo que el clip
   * que quedará al soltarlo. Con el tema sonando entra en el siguiente compás, y
   * vuelve a esperar uno si el cursor salta (Play, clic en la regla).
   *
   * Los números viven en `previewClock` y no en campos sueltos ni argumentos: un
   * double que cruza una llamada se empaqueta en un HeapNumber (ver `gTOut`).
   * `PV_SPB`, `PV_START` y `PV_WRAP` los pone `process()`.
   */
  private mixFittedPreview(n: number, wrapAt: number): void {
    const data = this.samples.get(this.previewSampleId!);
    if (!data) return;
    const c = this.previewClock;
    const spb = c[PV_SPB]!;
    if (this.previewAtBar && this.playing) {
      const jump = Math.abs(c[PV_START]! - c[PV_BEAT]!);
      // NaN (recién pedida) no es un salto: ya está esperando.
      if (jump > spb * 2) {
        this.previewCut();
        this.previewRestart();
      }
      c[PV_BEAT] = wrapAt >= 0 ? c[PV_WRAP]! + (n - wrapAt) * spb : c[PV_START]! + n * spb;
    } else {
      // Sin tema no hay compás que esperar. Si luego se le da a Play, cuenta como salto.
      this.previewWaiting = false;
      c[PV_BEAT] = -1e9;
    }
    const bl = this.bufL[0]!;
    const br = this.bufR[0]!;
    const barBeats = Math.max(1, this.timeSigNum) * this.meterBeatUnit;
    const natRate = data.rate / this.sr;
    const ratio = c[PV_RATIO]!;
    const speed = c[PV_SPEED]!;
    const grains = ratio !== 1 || speed !== 1;
    const lastIdx = data.left.length - 1;
    const transients = grains ? this.sampleTransients.get(this.previewSampleId!) ?? null : null;
    const clipGrains = this.grainState;
    this.grainState = this.previewGrains;
    this.gHop = Math.max(64, Math.round(STRETCH_HOP_SEC * this.sr));
    this.gSrcBase = 0;
    this.gStep = ratio * natRate;
    this.gRead = speed * natRate;
    this.gLastIdx = lastIdx;
    this.gTolerance = Math.max(8, Math.round(STRETCH_TOLERANCE_SEC * data.rate));
    this.gPlan = this.previewPlan;
    const step = this.gStep;
    const period = c[PV_PERIOD]!;
    const gain = this.previewSampleGain;
    const rd = this.reader;
    const decay = Math.exp(-1 / (PREVIEW_CUT_SEC * this.sr));
    for (let i = 0; i < n; i++) {
      bl[i]! += c[PV_TAIL_L]!;
      br[i]! += c[PV_TAIL_R]!;
      c[PV_TAIL_L] = c[PV_TAIL_L]! * decay;
      c[PV_TAIL_R] = c[PV_TAIL_R]! * decay;
      if (this.previewWaiting) {
        const wrapped = wrapAt >= 0 && i >= wrapAt;
        const b = c[wrapped ? PV_WRAP : PV_START]! + (wrapped ? i - wrapAt : i) * spb;
        const bar = Math.ceil(b / barBeats - 1e-9);
        if (bar < 0 || bar >= (b + spb) / barBeats - 1e-9) continue;
        this.previewWaiting = false;
        // El compás cae entre dos muestras: la siguiente ya va esa fracción por
        // delante, como en un clip.
        const late = (b - bar * barBeats) / spb;
        if (late < -1e-6) {
          c[PV_AT] = c[PV_AT]! + 1 + late;
          continue;
        }
      }
      const back = period > 0 && c[PV_AT]! >= period;
      if (back) c[PV_AT] = c[PV_AT]! - period;
      const at = c[PV_AT]!;
      c[PV_AT] = at + 1;
      const src = at * step;
      let l = 0;
      let r = 0;
      if (src < lastIdx) {
        if (grains) {
          this.gTOut = at;
          this.readGrainPair(0, data, transients);
          l = this.grainL;
          r = this.grainR;
        } else if (data.rate === this.sr) {
          const idx = Math.floor(src);
          const frac = src - idx;
          l = data.left[idx]! * (1 - frac) + data.left[idx + 1]! * frac;
          r = data.right[idx]! * (1 - frac) + data.right[idx + 1]! * frac;
        } else {
          rd.pos = src;
          rd.rate = natRate;
          rd.read(data.left, data.right);
          l = rd.l;
          r = rd.r;
        }
      } else if (period === 0) {
        this.previewCut();
        this.previewSampleId = null;
        break;
      }
      l *= gain;
      r *= gain;
      if (back) {
        // La vuelta no se nota: el escalón entre el final y el principio se reparte.
        c[PV_TAIL_L] = c[PV_TAIL_L]! + c[PV_LAST_L]! - l;
        c[PV_TAIL_R] = c[PV_TAIL_R]! + c[PV_LAST_R]! - r;
        bl[i]! += c[PV_LAST_L]! - l;
        br[i]! += c[PV_LAST_R]! - r;
      }
      bl[i]! += l;
      br[i]! += r;
      c[PV_LAST_L] = l;
      c[PV_LAST_R] = r;
    }
    this.grainState = clipGrains;
  }

  /** Apaga lo que quedó de una escucha cortada, sin loop que la siga. */
  private fadePreviewCut(n: number): void {
    const c = this.previewClock;
    if (Math.abs(c[PV_TAIL_L]!) + Math.abs(c[PV_TAIL_R]!) < 1e-6) {
      c[PV_TAIL_L] = 0;
      c[PV_TAIL_R] = 0;
      return;
    }
    const decay = Math.exp(-1 / (PREVIEW_CUT_SEC * this.sr));
    const bl = this.bufL[0]!;
    const br = this.bufR[0]!;
    for (let i = 0; i < n; i++) {
      bl[i]! += c[PV_TAIL_L]!;
      br[i]! += c[PV_TAIL_R]!;
      c[PV_TAIL_L] = c[PV_TAIL_L]! * decay;
      c[PV_TAIL_R] = c[PV_TAIL_R]! * decay;
    }
  }

  // ── Recolección de samples ────────────────────────────────────────────────
  //
  // Quién decide que un sample sobra vive FUERA del hilo de audio: la UI cuenta
  // referencias contra el proyecto editable (`sampleKeepSet`) y manda la lista
  // de los que se quedan. Aquí solo se resta y se comprueban las referencias
  // que la UI no puede ver: el proyecto compilado que está puesto, el que
  // espera en cola, el preview y las voces vivas.

  /** Cuántos samples tiene cargados el worklet ahora mismo. */
  get sampleCount(): number {
    return this.samples.size;
  }

  hasSample(id: string): boolean {
    return this.samples.has(id);
  }

  /** Ids que sobran pero esperan a que muera la voz que los está leyendo. */
  get pendingSampleRelease(): readonly string[] {
    return this.pendingRelease;
  }

  /**
   * Suelta todo lo cargado que no esté en `keep` ni proteja el kernel.
   *
   * Corre en el handler de mensajes —entre bloques, como el snapshot—, nunca
   * dentro de `process()`.
   */
  private collectSamples(keep: readonly string[]): void {
    // La lista de espera se rehace entera en cada recolección: lo que aplazó la
    // anterior puede haber vuelto a hacer falta, y arrastrarlo sería soltar más
    // tarde algo que ahora suena.
    this.pendingRelease.length = 0;
    if (this.samples.size === 0) return;
    // Que una voz ya muda no retenga el audio que se va a soltar.
    this.lastBorn.clear();
    const set = this.keepSet;
    set.clear();
    for (let i = 0; i < keep.length; i++) set.add(keep[i]!);
    this.addKernelRoots(set);
    // Borrar dentro del recorrido del mapa es seguro: un Map salta las entradas
    // que se borran antes de visitarlas.
    for (const id of this.samples.keys()) {
      if (set.has(id)) continue;
      // Lo que suena AHORA no se refuta, se espera: sale de la lista y se
      // suelta en cuanto deje de sonar.
      if (this.busyWithSample(id)) this.pendingRelease.push(id);
      else {
        this.samples.delete(id);
        this.sampleTransients.delete(id);
      }
    }
  }

  /**
   * Lo que el kernel protege por su cuenta, diga lo que diga la UI.
   *
   * No es desconfianza gratuita: el proyecto COMPILADO puede ir por delante o
   * por detrás del editable —un `queueSnapshot` que aún no entró, una vista de
   * patrón que no compila ni un clip de audio—, así que una lista de la UI a
   * la que le falte algo no puede dejar mudo lo que el motor tiene puesto.
   */
  private addKernelRoots(set: Set<string>): void {
    this.addProjectRoots(this.project, set);
    this.addProjectRoots(this.pendingProject, set);
  }

  /** ¿Se está oyendo ahora mismo? (voz viva o preview del Explorador.) */
  private busyWithSample(id: string): boolean {
    return this.previewSampleId === id || this.heldByVoice(id);
  }

  private addProjectRoots(p: CompiledProject | null, set: Set<string>): void {
    if (!p) return;
    for (const ch of p.channels) {
      if (ch.sampleId) set.add(ch.sampleId);
      for (const zone of ch.keymap ?? []) set.add(zone.sampleId);
    }
    for (const clip of p.audioClips) set.add(clip.sampleId);
  }

  /** ¿Alguna voz viva puede estar leyendo este sample? */
  private heldByVoice(id: string): boolean {
    for (let i = 0; i < this.voices.length; i++) {
      const ref = this.voices[i]!.sampleRef;
      if (ref === null) continue;
      if (typeof ref === 'string') {
        if (ref === id) return true;
      } else {
        for (let z = 0; z < ref.length; z++) if (ref[z] === id) return true;
      }
    }
    return false;
  }

  /** Saca un id de la lista de espera (volvió a hacer falta). */
  private unpend(id: string): void {
    for (let i = this.pendingRelease.length - 1; i >= 0; i--) {
      if (this.pendingRelease[i] !== id) continue;
      this.pendingRelease[i] = this.pendingRelease[this.pendingRelease.length - 1]!;
      this.pendingRelease.length--;
    }
  }

  /**
   * Reintenta los aplazados. La llama `process()` cuando hay algo pendiente —
   * una comparación de enteros por bloque en el caso normal, que es que no hay
   * nada— porque las voces solo mueren ahí dentro.
   *
   * No aloca: recorrido por índice, borrado por intercambio y `Map.delete`.
   */
  private flushPendingRelease(): void {
    for (let i = this.pendingRelease.length - 1; i >= 0; i--) {
      const id = this.pendingRelease[i]!;
      const rooted = this.isRooted(id);
      if (!rooted && this.busyWithSample(id)) continue; // todavía suena
      if (!rooted) {
        this.samples.delete(id);
        this.sampleTransients.delete(id);
      }
      this.pendingRelease[i] = this.pendingRelease[this.pendingRelease.length - 1]!;
      this.pendingRelease.length--;
    }
  }

  /** Versión de `addKernelRoots` para UN id, sin construir el set. */
  private isRooted(id: string): boolean {
    return this.projectHasSample(this.project, id) || this.projectHasSample(this.pendingProject, id);
  }

  private projectHasSample(p: CompiledProject | null, id: string): boolean {
    if (!p) return false;
    for (let i = 0; i < p.channels.length; i++) {
      const ch = p.channels[i]!;
      if (ch.sampleId === id) return true;
      const keymap = ch.keymap;
      if (keymap) {
        for (let z = 0; z < keymap.length; z++) if (keymap[z]!.sampleId === id) return true;
      }
    }
    for (let i = 0; i < p.audioClips.length; i++) {
      if (p.audioClips[i]!.sampleId === id) return true;
    }
    return false;
  }

  /**
   * Tempo y compás del punto en el que está el transporte.
   *
   * Los marcadores pueden cambiar los dos a mitad de canción; el kernel lleva
   * un índice por mapa que avanza o retrocede desde donde estaba (buscar de
   * cero en cada bloque sería tirar trabajo, y saltar hacia atrás con un seek
   * también tiene que funcionar). Se llama ANTES de la automatización, así una
   * curva sobre el tempo sigue mandando por encima del mapa.
   */
  private applyMaps(): void {
    const p = this.project;
    if (!p) return;
    const tempoMap = p.tempoMap;
    if (tempoMap && tempoMap.length > 0) {
      let i = Math.min(this.tempoIdx, tempoMap.length - 1);
      while (i > 0 && tempoMap[i]!.beat > this.posBeats + 1e-9) i--;
      while (i + 1 < tempoMap.length && tempoMap[i + 1]!.beat <= this.posBeats + 1e-9) i++;
      this.tempoIdx = i;
      const tempo = tempoMap[i]!.tempo;
      // Solo se fija el tempo BASE del mapa. Avisar a los efectos lo hace
      // `syncEffectTempos()` al cerrar el bloque, cuando la automatización y
      // los LFOs ya han tenido su oportunidad de moverlo.
      if (tempo !== this.tempo) this.tempo = tempo;
    }
    const meterMap = p.meterMap;
    if (meterMap && meterMap.length > 0) {
      let i = Math.min(this.meterIdx, meterMap.length - 1);
      while (i > 0 && meterMap[i]!.beat > this.posBeats + 1e-9) i--;
      while (i + 1 < meterMap.length && meterMap[i + 1]!.beat <= this.posBeats + 1e-9) i++;
      this.meterIdx = i;
      this.timeSigNum = meterMap[i]!.num;
    }
  }

  /**
   * Segundos de timeline hasta `beat` con la curva de tempo de RUNTIME: el mapa
   * de marcadores MÁS la automatización de tempo.
   *
   * Es la integral que ancla los clips (arranque y fin de cada uno, play, seek
   * y cierre de loop) al tempo que de verdad está sonando. Durante la
   * reproducción manda `posSeconds`, que avanza en tiempo real — así un LFO
   * sobre el tempo también llega a la lectura de los clips.
   *
   * Sin allocations: los puntos de corte se recorren con índices, nunca con un
   * array intermedio (esto puede correr dentro de `process()`, al envolver el
   * loop).
   */
  private secondsAtBeatRuntime(beat: number): number {
    const p = this.project;
    if (beat <= 0) {
      const t = p ? tempoAtBeatMap(p.tempoMap, beat, p.tempo) : this.tempo;
      return (beat * 60) / Math.max(1, t);
    }
    if (!p) return (beat * 60) / Math.max(1, this.tempo);
    let sec = 0;
    let b = 0;
    while (b < beat) {
      const next = this.nextTempoBreak(p, b, beat);
      const db = next - b;
      const t0 = this.tempoAtBeat(b);
      // Un marcador cambia el tempo DESPUÉS de este tramo. Integrar con el
      // valor derecho convertía el salto en una rampa y desplazaba los clips.
      const t1 = this.tempoAtBeat(next, true);
      // Trapecio sobre 60/t: dentro del intervalo el tempo es constante (mapa)
      // o lineal entre dos muestras (automatización), así que sale exacto.
      sec += db * 30 * (1 / t0 + 1 / t1);
      b = next;
    }
    return sec;
  }

  /** Siguiente beat en el que puede cambiar el tempo (> `b`, <= `limit`). */
  private nextTempoBreak(p: CompiledProject, b: number, limit: number): number {
    let next = limit;
    const map = p.tempoMap;
    if (map) {
      for (let i = 0; i < map.length; i++) {
        const mb = map[i]!.beat;
        if (mb > b + 1e-9 && mb < next) next = mb;
      }
    }
    for (let i = 0; i < p.automation.length; i++) {
      const a = p.automation[i]!;
      const target = a.target;
      if (target.scope !== 'transport' || target.key !== 'tempo') continue;
      const start = a.activeStartBeat ?? a.startBeat;
      if (start > b + 1e-9 && start < next) next = start;
      const end = a.activeEndBeat ?? (a.startBeat + a.values.length * a.step);
      if (end > b + 1e-9 && end < next) next = end;
      if (b >= start - 1e-9 && b < end) {
        const k = Math.floor((b - a.startBeat) / a.step) + 1;
        const nb = a.startBeat + k * a.step;
        if (nb > b + 1e-9 && nb < next) next = nb;
      }
    }
    return next;
  }

  /** Tempo EFECTIVO en `beat`: el del mapa, con la automatización encima. */
  private tempoAtBeat(beat: number, mapFromLeft = false): number {
    const p = this.project;
    if (!p) return this.tempo;
    let t = tempoAtBeatMap(p.tempoMap, beat, p.tempo, mapFromLeft);
    for (let i = 0; i < p.automation.length; i++) {
      const a = p.automation[i]!;
      const target = a.target;
      if (target.scope !== 'transport' || target.key !== 'tempo') continue;
      AUTO_VALUE[1] = beat;
      if (automationValueAt(a)) t = AUTO_VALUE[0]!;
    }
    return t > 0 ? t : 1;
  }

  /** Reancla `posSeconds` a la curva del proyecto puesto (play, seek, snapshot). */
  private resyncSeconds(): void {
    this.posSeconds = this.secondsAtBeatRuntime(this.posBeats);
  }

  /** Una cadena de inserts (de canal o de pista) sobre `bl`/`br`. */
  private runChain(chain: readonly FxSlot[], bl: Float32Array, br: Float32Array, n: number): void {
    for (let s = 0; s < chain.length; s++) {
      const fx = chain[s]!;
      if (fx.idle) {
        fx.rest(bl, br, n);
        continue;
      }
      const sc = fx.slot.sidechainSource;
      const scL = sc !== undefined ? this.lastL[sc] ?? null : null;
      const scR = sc !== undefined ? this.lastR[sc] ?? null : null;
      if (fx.timed) this.tellTime(fx.lag);
      fx.process(bl, br, n, scL, scR);
    }
  }

  /** El reloj del bloque, en `CLOCK`. Se lee antes de mover el cursor. */
  private setClock(): void {
    CLOCK[0] = this.posBeats;
    CLOCK[1] = this.tempo / 60 / this.sr;
    CLOCK[2] = this.playing ? 1 : 0;
    CLOCK[3] = this.loopStart;
    CLOCK[4] = this.loopEnabled ? this.loopEnd - this.loopStart : 0;
    CLOCK[5] = Math.max(1, this.timeSigNum) * this.meterBeatUnit;
  }

  /** El reloj de un hueco al que el audio le llega `lag` muestras tarde, en `FX_TRANSPORT`. */
  private tellTime(lag: number): void {
    const t = FX_TRANSPORT;
    for (let i = 0; i < 6; i++) t[i] = CLOCK[i]!;
    if (lag === 0 || CLOCK[2] === 0) return;
    const start = CLOCK[3]!;
    const length = CLOCK[4]!;
    let beat = CLOCK[0]! - lag * CLOCK[1]!;
    // Lo que llega ahora sonó antes de que el loop diera la vuelta: es el final del pase anterior.
    if (length > 0 && CLOCK[0]! >= start && beat < start) beat += Math.ceil((start - beat) / length) * length;
    t[0] = beat;
  }

  /** Lo tarde que le llega el audio a cada hueco que mira el reloj o las notas. */
  private placeLags(): void {
    if (this.timedFx.length === 0) return;
    for (let c = 0; c < this.chFx.length; c++) this.lagChain(this.chFx[c]!, 0);
    for (let t = 0; t < this.trackFx.length; t++) this.lagChain(this.trackFx[t]!, this.pdcIn[t]!);
    for (let r = 0; r < this.inputFx.length; r++) this.lagChain(this.inputFx[r]!, 0);
  }

  private lagChain(chain: readonly FxSlot[], lag: number): void {
    for (let s = 0; s < chain.length; s++) {
      const fx = chain[s]!;
      fx.lag = lag;
      lag += fx.latency;
    }
  }

  /**
   * Una cadena que vuelve de estar callada: sus efectos, ya como digan los
   * slots. `rise`: a la primera que procesa le llega la señal desde 0.
   */
  private landChain(chain: readonly FxSlot[], rise: boolean): void {
    for (let s = 0; s < chain.length; s++) {
      const fx = chain[s]!;
      fx.land(rise);
      if (!fx.idle) rise = false;
    }
  }

  /**
   * Un envío cuyo nivel cambió desde el bloque anterior: la misma suma que el
   * `switch` de los envíos, con la ganancia en rampa de `RAMP[0..1]` a
   * `RAMP[2..3]` (02-H5).
   */
  private sendRamped(
    part: CompiledMixerTrack['sends'][number]['part'],
    sl: Float32Array,
    sr: Float32Array,
    dl: Float32Array,
    dr: Float32Array,
    n: number,
  ): void {
    const g0l = RAMP[0]!;
    const g0r = RAMP[1]!;
    const stepL = (RAMP[2]! - g0l) / n;
    const stepR = (RAMP[3]! - g0r) / n;
    for (let i = 0; i < n; i++) {
      const gl = g0l + stepL * (i + 1);
      const gr = g0r + stepR * (i + 1);
      let a: number;
      let b: number;
      switch (part) {
        case 'mid':
          a = (sl[i]! + sr[i]!) * 0.5;
          b = a;
          break;
        case 'side':
          a = (sl[i]! - sr[i]!) * 0.5;
          b = -a;
          break;
        case 'left':
          a = sl[i]!;
          b = a;
          break;
        case 'right':
          a = sr[i]!;
          b = a;
          break;
        default:
          a = sl[i]!;
          b = sr[i]!;
          break;
      }
      dl[i]! += a * gl;
      dr[i]! += b * gr;
    }
  }

  /**
   * El note-off de la voz cae dentro de este bloque (02-H7): hasta su
   * muestra, soltar, y el resto —hasta `to`— ya en release.
   */
  private renderWithNoteOff(
    av: ActiveVoice,
    tl: Float32Array,
    tr: Float32Array,
    from: number,
    to: number,
    n: number,
    ramp: boolean,
  ): boolean {
    const off = av.offAt;
    av.offAt = -1;
    const k = off < from ? from : off;
    let alive = true;
    if (k > from) alive = this.renderSpan(av.voice, tl, tr, from, k, n, ramp);
    av.voice.noteOff();
    if (alive && k < to) alive = this.renderSpan(av.voice, tl, tr, k, to, n, ramp);
    return alive;
  }

  /**
   * La voz tiene que callar ya (ver `silence`): suena normal hasta `cutAt` y
   * desde ahí se va. Devuelve false cuando ya no queda nada de ella. Mismo camino
   * que una rampa de ganancia: a ganancia unidad en `rampL/R`, y de ahí al bus.
   */
  private renderCut(av: ActiveVoice, dl: Float32Array, dr: Float32Array, from: number, n: number, ramp: boolean): boolean {
    const at = av.cutAt < from ? from : av.cutAt;
    av.cutAt = 0;
    let alive = true;
    if (at > from) {
      alive =
        av.offAt >= 0 && av.offAt < at
          ? this.renderWithNoteOff(av, dl, dr, from, at, n, ramp)
          : this.renderSpan(av.voice, dl, dr, from, at, n, ramp);
    }
    av.offAt = -1;
    const fade = this.cutFade;
    const first = av.cutPos - at;
    const to = Math.min(n, fade.length - first);
    if (!alive || to <= at) return alive;
    const rl = this.rampL;
    const rr = this.rampR;
    rl.fill(0, at, to);
    rr.fill(0, at, to);
    const gains = Voice.gains;
    gains[0] = 1;
    gains[1] = 1;
    alive = av.voice.renderInto(rl, rr, at, to, gains);
    const g = ramp ? RAMP : VOICE_G;
    CUT_G[0] = g[0]!;
    CUT_G[1] = g[1]!;
    CUT_G[2] = ramp ? (RAMP[2]! - RAMP[0]!) / n : 0;
    CUT_G[3] = ramp ? (RAMP[3]! - RAMP[1]!) / n : 0;
    addCut(dl, rl, fade, at, to, first, 0);
    addCut(dr, rr, fade, at, to, first, 1);
    av.cutPos += to - at;
    return alive && av.cutPos < fade.length;
  }

  /**
   * Renderiza el tramo `[from, to)` de una voz sobre `dl`/`dr` con las
   * ganancias de `VOICE_G`. Con `ramp`, su ganancia cambió desde el bloque
   * anterior: se renderiza a ganancia unidad en `rampL/R` y se suma con una
   * rampa lineal de `RAMP[0..1]` a `RAMP[2..3]` a lo largo de los `n` del
   * bloque (02-H5). Se llama una vez por voz y bloque, o dos si el note-off
   * cae dentro (02-H7).
   */
  private renderSpan(
    voice: Voice,
    dl: Float32Array,
    dr: Float32Array,
    from: number,
    to: number,
    n: number,
    ramp: boolean,
  ): boolean {
    const gains = Voice.gains;
    if (!ramp) {
      gains[0] = VOICE_G[0]!;
      gains[1] = VOICE_G[1]!;
      return voice.renderInto(dl, dr, from, to, gains);
    }
    const rl = this.rampL;
    const rr = this.rampR;
    rl.fill(0, from, to);
    rr.fill(0, from, to);
    gains[0] = 1;
    gains[1] = 1;
    const alive = voice.renderInto(rl, rr, from, to, gains);
    const g0L = RAMP[0]!;
    const g0R = RAMP[1]!;
    const stepL = (RAMP[2]! - g0L) / n;
    const stepR = (RAMP[3]! - g0R) / n;
    for (let i = from; i < to; i++) {
      dl[i]! += rl[i]! * (g0L + stepL * (i + 1));
      dr[i]! += rr[i]! * (g0R + stepR * (i + 1));
    }
    return alive;
  }

  /**
   * Pasa los buffers (ya a cero) por los slots encendidos de una cadena
   * muteada, para que sus colas sigan decayendo sin sonar (02-H4). Devuelve
   * si la salida quedó por debajo de `DRAIN_FLOOR`.
   */
  private drainChain(chain: readonly FxSlot[], bl: Float32Array, br: Float32Array, n: number): boolean {
    for (let s = 0; s < chain.length; s++) {
      const fx = chain[s]!;
      const sc = fx.slot.sidechainSource;
      const scL = sc !== undefined ? this.lastL[sc] ?? null : null;
      const scR = sc !== undefined ? this.lastR[sc] ?? null : null;
      if (fx.timed) this.tellTime(fx.lag);
      fx.drain(bl, br, n, scL, scR);
    }
    for (let i = 0; i < n; i++) {
      if (bl[i]! > DRAIN_FLOOR || bl[i]! < -DRAIN_FLOOR || br[i]! > DRAIN_FLOOR || br[i]! < -DRAIN_FLOOR) {
        return false;
      }
    }
    return true;
  }

  /**
   * Latencia de cada canal y de cada pista, y lo que tarda la rama más lenta de
   * cada entrada, por el grafo en orden topológico (02-H3). Con `worst`, como si
   * todo estuviera encendido y en su peor caso. Devuelve si hay alguna.
   */
  private propagatePdc(p: CompiledProject, worst: boolean): boolean {
    const nt = p.mixer.length;
    const pin = this.pdcIn;
    const pout = this.pdcOut;
    const chLat = this.pdcChLat;
    let any = false;
    pin.fill(0);
    chLat.fill(0);
    // Entradas de cada pista: sus canales con latencia…
    for (let c = 0; c < this.fxChannels.length; c++) {
      const lat = chainLatency(this.chFx[c]!, worst);
      if (lat === 0) continue;
      any = true;
      const ci = this.fxChannels[c]!;
      const t = Math.min(nt - 1, Math.max(0, p.channels[ci]!.mixerTrack));
      chLat[ci] = lat;
      if (lat > pin[t]!) pin[t] = lat;
    }
    for (let t = 0; t < nt; t++) {
      pout[t] = chainLatency(this.trackFx[t]!, worst);
      if (pout[t]! > 0) any = true;
    }
    if (!any) return false;
    // …y las pistas que desembocan en ella, que en orden topológico ya están.
    const order = p.mixerOrder;
    for (let i = 0; i < order.length; i++) {
      const t = order[i]!;
      const track = p.mixer[t]!;
      pout[t]! += pin[t]!;
      if (t === 0) continue;
      const to = track.routeTo;
      if (to !== null && to >= 0 && to < nt && pout[t]! > pin[to]!) pin[to] = pout[t]!;
      for (let si = 0; si < track.sends.length; si++) {
        const dst = track.sends[si]!.target;
        if (dst >= 0 && dst < nt && pout[t]! > pin[dst]!) pin[dst] = pout[t]!;
      }
    }
    return true;
  }

  /* eslint-disable orbit/no-audio-thread-alloc -- corre al cambiar el proyecto (`setSnapshot`), entre bloques: las líneas que harán falta en `process` se crean aquí. */
  /**
   * Crea las líneas de retardo que este proyecto puede llegar a necesitar, con
   * sitio para el peor caso: encender un efecto en vivo ya no reserva memoria.
   */
  private reservePdc(p: CompiledProject): void {
    if (!this.propagatePdc(p, true)) return;
    const nt = p.mixer.length;
    const pin = this.pdcIn;
    const fit = (line: PdcDelay | null | undefined, max: number): PdcDelay | null => {
      if (max === 0 || (line && line.capacity >= max)) return line ?? null;
      return line ? line.grown(max) : new PdcDelay(max, this.fxFade);
    };
    for (let c = 0; c < p.channels.length; c++) {
      if (this.pdcChLat[c] === 0) continue;
      const t = Math.min(nt - 1, Math.max(0, p.channels[c]!.mixerTrack));
      this.pdcCh[c] = fit(this.pdcCh[c], pin[t]!);
    }
    for (let t = 0; t < nt; t++) {
      this.pdcDirect[t] = fit(this.pdcDirect[t], pin[t]!);
      if (t === 0) continue;
      const track = p.mixer[t]!;
      if (track.routeTo !== null) this.pdcRoute[t] = fit(this.pdcRoute[t], pin[track.routeTo] ?? 0);
      const lines = this.pdcSend[t]!;
      for (let si = 0; si < track.sends.length; si++) {
        lines[si] = fit(lines[si], pin[track.sends[si]!.target] ?? 0);
      }
    }
  }
  /* eslint-enable orbit/no-audio-thread-alloc */

  /**
   * Recalcula la compensación y le pide a cada línea su retardo: lo directo a
   * cada pista, cada canal con latencia, cada ruta y cada envío, lo que les
   * falta hasta la rama más lenta de su destino. Una arista hacia atrás (un
   * ciclo que el orden rompió) no se retrasa. `settle`: no suena nada, así que
   * de una; si no, cada línea funde hasta su sitio (`PdcDelay`).
   */
  private updatePdc(p: CompiledProject, settle: boolean): void {
    this.pdcDirty = false;
    this.pdcAny = this.propagatePdc(p, false);
    this.placeLags();
    if (this.pdcAny) this.pdcActive = true;
    else if (!this.pdcActive) return;
    const nt = p.mixer.length;
    const pin = this.pdcIn;
    const pout = this.pdcOut;
    for (let c = 0; c < p.channels.length; c++) {
      const t = Math.min(nt - 1, Math.max(0, p.channels[c]!.mixerTrack));
      const lat = this.pdcChLat[c]!;
      setLag(this.pdcCh[c], Math.max(0, pin[t]! - lat), settle);
      if (settle && lat > 0) this.chStaged[c] = 1;
    }
    for (let t = 0; t < nt; t++) {
      setLag(this.pdcDirect[t], pin[t]!, settle);
      if (t === 0) continue;
      const track = p.mixer[t]!;
      const to = track.routeTo;
      const routed = to !== null && to >= 0 && to < nt;
      // Una pista que no va a ningún sitio no pasa por su línea: que no guarde nada.
      setLag(this.pdcRoute[t], routed ? Math.max(0, pin[to]! - pout[t]!) : 0, settle || !routed);
      const lines = this.pdcSend[t]!;
      for (let si = 0; si < track.sends.length; si++) {
        const dst = track.sends[si]!.target;
        if (dst < 0 || dst >= nt) continue;
        setLag(lines[si], Math.max(0, pin[dst]! - pout[t]!), settle);
      }
    }
  }

  /** Pasa un bloque por su línea de compensación. False: está quieta en 0 y no hace falta. */
  private lagged(line: PdcDelay | null | undefined, bl: Float32Array, br: Float32Array, n: number): boolean {
    if (!line || line.idle) return false;
    this.pdcBusy = true;
    line.process(bl, br, n);
    return true;
  }

  /**
   * Antes de la mesa (02-H3): lo que entró directo a cada pista se retrasa la
   * latencia de su rama más lenta, y se suma lo de los canales con latencia
   * (que ya viene retrasado lo justo).
   */
  private pdcPreMix(nTracks: number, n: number): void {
    for (let t = 0; t < nTracks; t++) {
      this.lagged(this.pdcDirect[t], this.bufL[t]!, this.bufR[t]!, n);
      if (this.pdcStaged[t] === 1) {
        this.pdcStaged[t] = 0;
        const bl = this.bufL[t]!;
        const br = this.bufR[t]!;
        const sl = this.pdcStageL[t]!;
        const sr = this.pdcStageR[t]!;
        for (let i = 0; i < n; i++) {
          bl[i]! += sl[i]!;
          br[i]! += sr[i]!;
        }
      }
    }
  }

  /**
   * Un canal con latencia propia: retrasa su salida lo que le falta y deja
   * su pista lista para recibirlo por `pdcStage` (true). Sin latencia, false.
   */
  private pdcStageChannel(chIndex: number, track: number, bl: Float32Array, br: Float32Array, n: number): boolean {
    const line = this.pdcCh[chIndex];
    if (!line) return false;
    const direct = this.pdcDirect[track];
    // Se pasa a lo directo de su pista solo cuando ninguna de las dos líneas
    // guarda nada: con el retardo a medio cambiar, ese audio se perdería.
    if (this.pdcChLat[chIndex] === 0 && (this.chStaged[chIndex] === 0 || (line.idle && (!direct || direct.idle)))) {
      this.chStaged[chIndex] = 0;
      return false;
    }
    if (this.chStaged[chIndex] === 0) {
      // Hasta ahora iba con lo directo de su pista, y su línea aún va a sacar lo
      // último que le llegó: la propia empieza vacía y en ese mismo retardo.
      this.chStaged[chIndex] = 1;
      const delay = line.delay;
      line.settle(direct?.current ?? 0);
      line.delay = delay;
    }
    this.lagged(line, bl, br, n);
    if (this.pdcStaged[track] === 0) {
      this.pdcStageL[track]!.fill(0, 0, n);
      this.pdcStageR[track]!.fill(0, 0, n);
      this.pdcStaged[track] = 1;
    }
    return true;
  }

  /**
   * La ruta de la pista `t` a su destino, si lleva retardo de compensación
   * (02-H3): la suma retrasada y devuelve true. Si no lleva, false y la suma
   * la hace el bucle de siempre.
   */
  private routeDelayed(
    t: number,
    bl: Float32Array,
    br: Float32Array,
    dl: Float32Array,
    dr: Float32Array,
    n: number,
  ): boolean {
    const line = this.pdcRoute[t];
    if (!line || line.idle) return false;
    const sl = this.pdcScratchL;
    const sr = this.pdcScratchR;
    this.copiar(sl, bl, n);
    this.copiar(sr, br, n);
    this.lagged(line, sl, sr, n);
    for (let i = 0; i < n; i++) {
      dl[i]! += sl[i]!;
      dr[i]! += sr[i]!;
    }
    return true;
  }

  /**
   * Latencia de la mezcla respecto al timeline, en muestras: la que sale del
   * master con la compensación puesta (02-H3). El render offline la recorta
   * del principio para que el archivo quede alineado con la línea de tiempo.
   */
  get outputLatency(): number {
    return this.pdcActive ? this.pdcOut[0] ?? 0 : 0;
  }

  /** El proyecto que suena y el que espera en cola (vista Live), los que haya. */
  private liveAndQueued(): CompiledProject[] {
    const out: CompiledProject[] = [];
    if (this.project) out.push(this.project);
    if (this.pendingProject && this.pendingProject !== this.project) out.push(this.pendingProject);
    return out;
  }

  // ── Automatización ────────────────────────────────────────────────────────

  private applyAutomation(): void {
    const p = this.project;
    if (!p || !this.playing) return;
    // Recorrido por índice: un `for…of` crea un iterador por bloque que el
    // JIT no siempre elimina (medido: ~32 KB/s de basura sin una sola curva).
    const list = p.automation;
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!;
      AUTO_VALUE[1] = this.posBeats;
      if (!automationValueAt(a)) continue;
      const value = AUTO_VALUE[0]!;
      const t = a.target;
      switch (t.scope) {
        case 'channelParam': {
          const ch = p.channels[t.channelIndex];
          // Mismo valor que ya tiene: nada que escribir ni que reenviar a las
          // voces. En una curva real los tramos planos son la mayoría (02-A1).
          // El `+` es para que comparar un valor sin tipo con un double no
          // obligue al JIT a empaquetarlo (lo mismo que en `StripEq.update`).
          if (ch && +ch.params[t.key]! !== value) {
            // Esta escritura (y las de `effect`/`channelFx`) deja UN HeapNumber
            // por curva y bloque (~4,5 KB/s por curva). No es la escritura en
            // sí: la clave es variable, así que el JIT no la inlina y llama al
            // stub genérico, que solo acepta el número empaquetado. Ni un
            // `Reflect.set` ni un setter por curva lo evitarían (cualquier llamada
            // no inlinada empaqueta igual); solo cambiar `params` de
            // `Record<string, number>` a un array con índices, que es cambiar
            // la forma pública del modelo y lo que leen los `setParams` de dsp.
            // Con la guarda de arriba solo se paga mientras la curva se MUEVE;
            // el techo está escrito en `test/alloc-heap-v1.test.ts`.
            ch.params[t.key] = value;
            this.pushInstrumentParams(t.channelIndex, t.key);
          }
          break;
        }
        case 'channelMix': {
          const ch = p.channels[t.channelIndex];
          if (ch) {
            if (t.key === 'volume') ch.volume = value;
            else if (t.key === 'bend') this.setChannelBend(t.channelIndex, value);
            else ch.pan = value;
          }
          break;
        }
        case 'mixer': {
          const track = p.mixer[t.trackIndex];
          // Por nombre y no `track[t.key] = value`: la escritura con clave variable
          // va por el camino genérico y empaqueta el número en un HeapNumber
          // nuevo por curva y bloque (medido: ~12 KB/s por curva, ver
          // `test/alloc-heap-v1.test.ts`). Por nombre, el campo se actualiza en su sitio.
          if (track) {
            switch (t.key) {
              case 'volume': track.volume = value; break;
              case 'pan': track.pan = value; break;
              case 'stereoWidth': track.stereoWidth = value; break;
              case 'eqLow': track.eqLow = value; break;
              case 'eqMid': track.eqMid = value; break;
              case 'eqHigh': track.eqHigh = value; break;
            }
          }
          break;
        }
        case 'effect': {
          const slot = p.mixer[t.trackIndex]?.slots[t.slotIndex];
          // Mismo valor: ni se escribe ni se rehace el `setParams` del efecto (02-A1).
          if (slot && +slot.params[t.key]! !== value) {
            slot.params[t.key] = value;
            this.effects.get(slot.id)?.setParams(slot.params);
            this.pdcDirty = true;
          }
          break;
        }
        case 'channelFx': {
          const slot = p.channels[t.channelIndex]?.fx?.[t.slotIndex];
          // Mismo valor: ni se escribe ni se rehace el `setParams` del efecto (02-A1).
          if (slot && +slot.params[t.key]! !== value) {
            slot.params[t.key] = value;
            this.effects.get(slot.id)?.setParams(slot.params);
            this.pdcDirty = true;
          }
          break;
        }
        case 'transport':
          if (t.key === 'tempo') this.tempo = value;
          break;
      }
    }
  }

  // ── LFOs ──────────────────────────────────────────────────────────────────
  // Un LFO NO dibuja el valor: lo hace oscilar alrededor de su base. La base
  // se re-lee sola cuando alguien externo toca el parámetro (automatización,
  // perilla, snapshot) comparando el valor actual con lo último que escribió
  // este mismo LFO — así ondula sobre la curva de automatización y sigue a la
  // perilla sin necesidad de avisos.

  /** Base normalizada por LFO (índice paralelo a project.lfos). */
  private lfoBase = new Float64Array(0);
  /** Último valor real escrito por cada LFO (para detectar cambios externos). */
  private lfoLast = new Float64Array(0);
  /** 0 mientras la base aún no se ha tomado del parámetro vivo. */
  private lfoPrimed = new Uint8Array(0);

  /** Identidad de cada LFO, para saber cuáles sobreviven a un snapshot. */
  private lfoSig: string[] = [];

  /**
   * Estado de los LFOs tras un snapshot.
   *
   * Antes esto reiniciaba TODOS en cada snapshot, y como el proyecto se
   * recompila con cada comando (también los que llegan del otro lado en
   * colaboración), bastaba con que alguien moviera una perilla para que los
   * LFOs se quedaran clavados. Ahora un LFO que no ha cambiado conserva su
   * base: solo se reinician los nuevos o los que se han tocado de verdad.
   */
  /* eslint-disable orbit/no-audio-thread-alloc -- lo llama solo `setSnapshot`: el estado de los LFO se reinicia al cambiar el proyecto. */
  private resetLfoState(p: CompiledProject): void {
    const n = p.lfos.length;
    const sig = p.lfos.map((l) => {
      const t = l.target;
      const target =
        t.scope === 'channelParam' || t.scope === 'channelMix'
          ? `${t.scope}:${t.channelIndex}:${t.key}`
          : t.scope === 'mixer'
            ? `mixer:${t.trackIndex}:${t.key}`
            : t.scope === 'effect'
              ? `fx:${t.trackIndex}:${t.slotIndex}:${t.key}`
              : t.scope === 'channelFx'
                ? `chfx:${t.channelIndex}:${t.slotIndex}:${t.key}`
                : `transport:${t.key}`;
      return `${target}|${l.shape}|${l.rateBeats}|${l.amount}|${l.phase}`;
    });
    const oldBase = this.lfoBase;
    const oldLast = this.lfoLast;
    const oldPrimed = this.lfoPrimed;
    const oldSig = this.lfoSig;
    this.lfoBase = new Float64Array(n);
    this.lfoLast = new Float64Array(n);
    this.lfoPrimed = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (i < oldSig.length && oldSig[i] === sig[i] && oldPrimed[i] === 1) {
        this.lfoBase[i] = oldBase[i]!;
        this.lfoLast[i] = oldLast[i]!;
        this.lfoPrimed[i] = 1;
      } else {
        this.lfoBase[i] = p.lfos[i]!.baseNorm;
        this.lfoLast[i] = 0;
        this.lfoPrimed[i] = 0;
      }
    }
    this.lfoSig = sig;
  }
  /* eslint-enable orbit/no-audio-thread-alloc */

  private readParam(t: CompiledParamTarget): number | null {
    const p = this.project;
    if (!p) return null;
    switch (t.scope) {
      case 'channelParam':
        return p.channels[t.channelIndex]?.params[t.key] ?? null;
      case 'channelMix': {
        const ch = p.channels[t.channelIndex];
        if (!ch) return null;
        if (t.key === 'volume') return ch.volume;
        // Sin doblar es 0, no "no hay valor": un LFO sobre la rueda tiene que
        // poder oscilar sobre el centro, que es donde está casi siempre.
        if (t.key === 'bend') return ch.bend ?? 0;
        return ch.pan;
      }
      case 'mixer': {
        const track = p.mixer[t.trackIndex];
        return track ? track[t.key] : null;
      }
      case 'effect':
        return p.mixer[t.trackIndex]?.slots[t.slotIndex]?.params[t.key] ?? null;
      case 'channelFx':
        return p.channels[t.channelIndex]?.fx?.[t.slotIndex]?.params[t.key] ?? null;
      case 'transport':
        return t.key === 'tempo' ? this.tempo : 0;
    }
  }

  private writeParam(t: CompiledParamTarget, value: number): void {
    const p = this.project;
    if (!p) return;
    switch (t.scope) {
      case 'channelParam': {
        const ch = p.channels[t.channelIndex];
        if (ch && +ch.params[t.key]! !== value) {
          ch.params[t.key] = value;
          this.pushInstrumentParams(t.channelIndex, t.key);
        }
        break;
      }
      case 'channelMix': {
        const ch = p.channels[t.channelIndex];
        if (ch) {
          if (t.key === 'volume') ch.volume = value;
          else if (t.key === 'bend') this.setChannelBend(t.channelIndex, value);
          else ch.pan = value;
        }
        break;
      }
      case 'mixer': {
        const track = p.mixer[t.trackIndex];
        // Por nombre y no `track[t.key] = value`: la escritura con clave variable
        // va por el camino genérico y empaqueta el número en un HeapNumber
        // nuevo por curva y bloque (medido: ~12 KB/s por curva, ver
        // `test/alloc-heap-v1.test.ts`). Por nombre, el campo se actualiza en su sitio.
        if (track) {
          switch (t.key) {
            case 'volume': track.volume = value; break;
            case 'pan': track.pan = value; break;
            case 'stereoWidth': track.stereoWidth = value; break;
            case 'eqLow': track.eqLow = value; break;
            case 'eqMid': track.eqMid = value; break;
            case 'eqHigh': track.eqHigh = value; break;
          }
        }
        break;
      }
      case 'effect': {
        const slot = p.mixer[t.trackIndex]?.slots[t.slotIndex];
        // Mismo valor: ni se escribe ni se rehace el `setParams` del efecto (02-A1).
        if (slot && +slot.params[t.key]! !== value) {
          slot.params[t.key] = value;
          this.effects.get(slot.id)?.setParams(slot.params);
          this.pdcDirty = true;
        }
        break;
      }
      case 'channelFx': {
        const slot = p.channels[t.channelIndex]?.fx?.[t.slotIndex];
        // Mismo valor: ni se escribe ni se rehace el `setParams` del efecto (02-A1).
        if (slot && +slot.params[t.key]! !== value) {
          slot.params[t.key] = value;
          this.effects.get(slot.id)?.setParams(slot.params);
          this.pdcDirty = true;
        }
        break;
      }
      case 'transport':
        if (t.key === 'tempo') this.tempo = value;
        break;
    }
  }

  private applyLfos(): void {
    const p = this.project;
    if (!p) return;
    for (let i = 0; i < p.lfos.length; i++) {
      const lfo = p.lfos[i]!;
      const current = this.readParam(lfo.target);
      if (current === null) continue;
      // Cambio venido de fuera (o primer bloque) → nueva base.
      if (this.lfoPrimed[i] === 0 || current !== this.lfoLast[i]) {
        this.lfoBase[i] = invertLut(lfo.lut, current);
        this.lfoPrimed[i] = 1;
      }
      const cycles = this.posBeats / lfo.rateBeats + lfo.phase;
      const norm = clamp01(this.lfoBase[i]! + lfo.amount * lfoWave(lfo.shape, cycles));
      const value = lfo.stepped ? Math.round(evalLut(lfo.lut, norm)) : evalLut(lfo.lut, norm);
      this.writeParam(lfo.target, value);
      this.lfoLast[i] = value;
    }
  }

  // ── Cuenta atrás ──────────────────────────────────────────────────────────

  /** Corta la cuenta atrás y su arranque diferido (deja la cola del clic). */
  private cancelCountIn(): void {
    this.countInLeft = 0;
    this.countInWait = 0;
    this.countInPlayFrom = null;
  }

  /** Beats que faltan para que entre el transporte, contando el que suena. */
  get countInBeatsLeft(): number {
    return this.countInLeft + (this.countInWait > 0 ? 1 : 0);
  }

  /**
   * Renderiza la cuenta atrás en `countInBuf` y, si se cierra dentro de este
   * bloque, ARRANCA el transporte. Devuelve `true` si hay algo que volcar.
   *
   * Se llama al abrir el bloque, antes de que el transporte avance: cuando la
   * cuenta cierra a mitad de bloque el transporte entra con hasta 128 samples
   * (2,7 ms) de adelanto. Es la alternativa a partir el bloque en dos, y a esa
   * escala no se oye — lo que sí se oía era el `setTimeout` de antes.
   */
  private renderCountIn(n: number): boolean {
    if (this.countInLeft <= 0 && this.countInPlayFrom === null && this.ciEnv <= 0.001) {
      return false;
    }
    const buf = this.countInBuf;
    buf.fill(0, 0, n);
    const samplesPerBeat = (60 / Math.max(1, this.tempo)) * this.sr * this.countInBeatUnit;
    const bpb = this.countInBeatsPerBar;
    for (let i = 0; i < n; i++) {
      if (this.countInWait <= 0) {
        if (this.countInLeft > 0) {
          this.ciEnv = 1;
          this.ciPhase = 0;
          this.ciFreq = this.countInBeat % bpb === 0 ? 1760 : 1175;
          this.countInBeat++;
          this.countInLeft--;
          this.countInWait = samplesPerBeat;
        } else if (this.countInPlayFrom !== null) {
          // Un beat DESPUÉS del último clic: la cuenta de "4" entra en el 5.
          this.posBeats = this.countInPlayFrom;
          this.countInPlayFrom = null;
          this.playing = true;
          this.resyncCursor();
          if (this.project) this.applyMaps();
          this.resyncSeconds();
          this.syncEffectTempos();
        }
      }
      if (this.countInWait > 0) this.countInWait--;
      if (this.ciEnv > 0.001) {
        this.ciPhase += this.ciFreq / this.sr;
        if (this.ciPhase >= 1) this.ciPhase -= 1;
        buf[i] = Math.sin(2 * Math.PI * this.ciPhase) * this.ciEnv * 0.5;
        this.ciEnv *= this.ciDecay;
      }
    }
    return true;
  }

  // ── Entrada en vivo: enrutado por canal físico ────────────────────────────

  /**
   * Fija el reparto de la entrada. Aquí —entre bloques— es donde se preasigna
   * TODO lo que `process()` va a necesitar después: la tabla de rutas y, si
   * alguna graba, su buffer de captura.
   *
   * Lista vacía = volver a la ruta implícita (canales 1 y 2 a la pista de
   * `setLiveInput`), que es el camino de siempre.
   */
  private setInputRoutes(routes: readonly CompiledInputRoute[]): void {
    const n = Math.min(routes.length, MAX_INPUT_ROUTES);
    for (let i = 0; i < n; i++) {
      const r = routes[i]!;
      const l = Math.round(r.srcL);
      const right = Math.round(r.srcR);
      // Un canal fuera de la tabla no es un error que reventar: es una ruta
      // que apunta a una entrada que este aparato no tiene. Se queda muda.
      this.routeSrcL[i] = l >= 0 && l < MAX_INPUT_CHANNELS ? l : -1;
      this.routeSrcR[i] = right >= 0 && right < MAX_INPUT_CHANNELS ? right : -1;
      this.routeTrack[i] = Math.max(0, Math.round(r.mixerTrack));
      this.routeGain[i] = Math.max(0, r.gain);
      this.routeMonitor[i] = r.monitor ? 1 : 0;
      this.ensureCaptureBuffer(i);
    }
    // Lo que sobra al encoger: sin esto, una ruta que ya no existe se quedaría
    // con su pico clavado en el medidor y con audio a medias en su buffer.
    for (let i = n; i < MAX_INPUT_ROUTES; i++) {
      this.routePeak[i] = 0;
      this.routeCapture[i] = 0;
      this.inputCapPos[i] = 0;
      this.inputPrintPos[i] = 0;
      this.routePrinted[i] = 0;
    }
    this.routeCount = n;
    // Cada ruta, SUS instancias de la cadena de entrada de su pista.
    this.rebuildInputChains();
  }

  /**
   * Qué rutas graban. Sin lista, la PRIMERA: sin enrutado declarado esa es la
   * implícita, o sea la grabación de un micro de toda la vida.
   */
  private setInputCapture(enabled: boolean, routes?: readonly number[]): void {
    this.inputCapture = enabled;
    this.routeCapture.fill(0);
    this.inputCapPos.fill(0);
    this.inputPrintPos.fill(0);
    this.routePrinted.fill(0);
    if (!enabled) return;
    if (routes && routes.length > 0) {
      for (const r of routes) {
        if (!Number.isInteger(r) || r < 0 || r >= MAX_INPUT_ROUTES) continue;
        this.routeCapture[r] = 1;
        this.ensureCaptureBuffer(r);
      }
    } else {
      this.routeCapture[0] = 1;
      this.ensureCaptureBuffer(0);
    }
  }

  /** Reserva el buffer de grabación de una ruta. Nunca desde `process()`. */
  private ensureCaptureBuffer(route: number): void {
    while (this.inputCapL.length <= route) {
      this.inputCapL.push(new Float32Array(CAPTURE_BUFFER));
      this.inputCapR.push(new Float32Array(CAPTURE_BUFFER));
    }
    // La impresa, a la par: si la pista tiene entrada activa se escribe en las
    // mismas posiciones que la cruda, y no puede ser `process()` quien la cree.
    while (this.inputPrintL.length <= route) {
      this.inputPrintL.push(new Float32Array(CAPTURE_BUFFER));
      this.inputPrintR.push(new Float32Array(CAPTURE_BUFFER));
    }
  }

  /* eslint-disable orbit/no-audio-thread-alloc -- corre entre bloques (snapshot y mensajes de entrada; o en el cambio de proyecto en cola, como setSnapshot): construir la cadena aloca por definición. */
  /**
   * Instancia la cadena de entrada de cada ruta (`${slot.id}@${ruta}`),
   * reutilizando por clave lo que ya existía —conserva el estado del detector
   * y las colas— y purgando lo que ya no está. Sin escuchar la entrada no se
   * instancia nada: el render offline y la reproducción no pagan un Autotune
   * que nunca va a sonar.
   *
   * Después rehace la tabla del modo MIDI y resuelve el slot vigilado, que
   * dependen de las unidades vivas.
   */
  private rebuildInputChains(): void {
    const p = this.project;
    const alive = new Set<string>();
    const implicit = this.routeCount === 0;
    const routes = this.inputListening && p ? (implicit ? 1 : this.routeCount) : 0;
    for (let r = 0; r < MAX_INPUT_ROUTES; r++) {
      const at = r < routes ? (implicit ? this.inputTrack : this.routeTrack[r]!) : -1;
      const track = at >= 0 ? p?.mixer[at] : undefined;
      const slots = track?.inputSlots ?? [];
      for (const slot of slots) {
        if (!slot) continue;
        const key = `${slot.id}@${r}`;
        alive.add(key);
        let unit = this.inputUnits.get(key);
        if (!unit) {
          unit =
            (slot.kind === 'plugin'
              ? this.makePluginUnit(slot.pluginId)
              : createEffect(slot.kind, this.sr)) ?? undefined;
          if (!unit) continue;
          unit.bindTransport?.(FX_TRANSPORT);
          this.inputUnits.set(key, unit);
        }
        unit.setParams(slot.params);
        unit.setTempo?.(this.tempo);
        const fx = this.inputFxSlots.get(key);
        if (fx?.unit === unit) fx.slot = slot;
        else this.inputFxSlots.set(key, new FxSlot(slot, unit, this.fxFade, true));
      }
      // Lo que se acaba de quitar acaba de irse, si la ruta sigue en su pista.
      const owner = track?.id ?? '';
      const before = this.routeRan[r]! > 0 && this.inputFxOwner[r] === owner ? this.inputFx[r] : undefined;
      this.inputFx[r] = linkChain(
        slots,
        (slot) => (alive.has(`${slot.id}@${r}`) ? this.inputFxSlots.get(`${slot.id}@${r}`) : undefined),
        before,
      );
      this.inputFxOwner[r] = owner;
      if (this.inputFx[r]!.length === 0) this.routeLatency[r] = 0;
    }
    for (const key of [...this.inputUnits.keys()]) {
      if (alive.has(key)) continue;
      this.inputUnits.delete(key);
      this.inputFxSlots.delete(key);
    }
    this.rebuildMidiTargets();
    this.rebuildTimed();
    this.resolveWatch();
    this.resolveSlots();
  }

  /** Lo que se mira a partir de ahora: el audio, solo del primero que lo pida. */
  private watchSlots(slots: readonly SlotWatch[]): void {
    let tapped = false;
    const next = slots.slice(0, SLOT_WATCH_MAX).map((w): SlotWatch => {
      const tap = tapped ? 0 : w.tap;
      tapped ||= tap !== 0;
      return { slotId: w.slotId, tap };
    });
    for (let k = 0; k < SLOT_WATCH_MAX; k++) {
      const was = this.slotWatch[k];
      const now = next[k];
      // El que sigue igual no pierde sus puntos porque otra ventana se abra.
      if (was && now && was.slotId === now.slotId && was.tap === now.tap) continue;
      this.slotMeters[k]!.restart(now?.tap ?? 0);
    }
    this.slotWatch = next;
    this.resolveSlots();
  }

  /** Busca el hueco de cada efecto vigilado, como `resolveWatch`. Si es otro, su medidor empieza de cero. */
  private resolveSlots(): void {
    const watched = this.slotWatched;
    const found = watched.map((_, k): FxSlot | null => {
      const id = this.slotWatch[k]?.slotId;
      if (id === undefined) return null;
      let fx = this.fxSlots.get(id);
      for (let r = 0; r < MAX_INPUT_ROUTES && !fx; r++) fx = this.inputFxSlots.get(`${id}@${r}`);
      return fx ?? null;
    });
    for (const fx of watched) if (fx !== null) fx.meter = null;
    for (let k = 0; k < SLOT_WATCH_MAX; k++) {
      const fx = found[k]!;
      if (fx !== watched[k]) this.slotMeters[k]!.restart(this.slotWatch[k]?.tap ?? 0);
      watched[k] = fx;
      // Pedido dos veces, lo mide el primero.
      if (fx !== null && fx.meter === null) fx.meter = this.slotMeters[k]!;
      this.slotKeys[k] = fx === null ? [] : effectSpecs(fx.slot.kind);
    }
    this.slotWatchIds = this.slotWatch.map((w, k) => (found[k] ? w.slotId : ''));
  }

  /**
   * La tabla del modo MIDI: todo Autotune con `midiSource` resuelto —en
   * inserts de pista, inserts de canal o entrada (una fila por instancia de
   * ruta)—. Por bloque, `feedMidiTargets` solo rellena las tablas de notas.
   */
  private rebuildMidiTargets(): void {
    this.midiSlots.length = 0;
    this.midiUnits.length = 0;
    const channels: number[] = [];
    for (const { slot, unit } of [...this.trackFx, ...this.chFx, ...this.inputFx].flat()) {
      if (slot.kind !== 'autotune' || slot.midiSource === undefined || !unit.setTargetNotes) continue;
      this.midiSlots.push(slot);
      this.midiUnits.push(unit);
      channels.push(slot.midiSource);
    }
    this.midiCount = this.midiSlots.length;
    this.midiChannel = Int32Array.from(channels);
    while (this.midiFlags.length < this.midiCount) this.midiFlags.push(new Uint8Array(128));
  }

  /** Los huecos que van con el tema: los que miran su reloj y los que oyen las notas de un canal. */
  private rebuildTimed(): void {
    this.timedFx = [];
    this.hitFx = [];
    for (const fx of [...this.trackFx, ...this.chFx, ...this.inputFx].flat()) {
      const channel = fx.unit.hit ? fx.slot.midiSource ?? -1 : -1;
      fx.listen(channel);
      if (channel >= 0) this.hitFx.push(fx);
      if (channel >= 0 || fx.timed) this.timedFx.push(fx);
    }
    this.placeLags();
  }

  /**
   * Resuelve la unidad del slot vigilado por `watchTune`: un insert (de pista o
   * de canal) por su id, o si es de entrada la instancia de la PRIMERA ruta que
   * lo tenga. Si cambia de unidad, el historial se empieza de cero —los puntos
   * viejos de otra unidad, o de antes de mirar, no son de esta gráfica—.
   */
  private resolveWatch(): void {
    const id = this.watchSlotId;
    let unit: EffectUnit | null = null;
    if (id !== null) {
      unit = this.effects.get(id) ?? null;
      if (!unit) {
        for (let r = 0; r < MAX_INPUT_ROUTES && !unit; r++) unit = this.inputUnits.get(`${id}@${r}`) ?? null;
      }
    }
    if (unit === this.watchUnit) return;
    this.watchUnit = unit;
    this.tuneHead = 0;
    this.tuneCount = 0;
    // Lo que la unidad guardase de antes de mirarla se tira (como mucho su
    // historial entero, unas pocas lecturas del buffer de 64 puntos).
    if (unit?.readPitch) {
      for (let i = 0; i < 64 && unit.readPitch(this.tuneScratch) > 0; i++) {
        /* vaciar */
      }
    }
  }
  /* eslint-enable orbit/no-audio-thread-alloc */

  /**
   * Deja `inChans` apuntando a los canales de ESTE bloque. No copia audio:
   * guarda referencias a los buffers que trae quien llama, así que no aloca.
   *
   * Acepta las dos formas de llamada, y no por comodidad: un Float32Array
   * suelto (más el derecho, opcional) es como se llamó siempre cuando la
   * entrada era un par fijo —el render offline y las pruebas siguen ahí—, y el
   * array de canales entero es lo que da el worklet con una interfaz de
   * verdad enchufada.
   */
  private bindInput(
    inL?: Float32Array | readonly (Float32Array | undefined)[],
    inR?: Float32Array,
  ): void {
    const chans = this.inChans;
    // Solo se limpia lo que se ensució en el bloque anterior.
    for (let i = 0; i < this.inChanCount; i++) chans[i] = undefined;
    let count = 0;
    if (inL === undefined) {
      // Nada conectado: el array viene vacío y no hay entrada que repartir.
    } else if (Array.isArray(inL)) {
      const src = inL as readonly (Float32Array | undefined)[];
      count = Math.min(src.length, MAX_INPUT_CHANNELS);
      for (let i = 0; i < count; i++) chans[i] = src[i];
    } else {
      chans[0] = inL as Float32Array;
      count = 1;
      if (inR !== undefined) {
        chans[1] = inR;
        count = 2;
      }
    }
    this.inChanCount = count;
  }

  /**
   * Entrada en vivo. Va aquí, con los buffers de pista recién puestos a
   * cero y ANTES de que la mesa procese nada: eso es exactamente
   * "pre-inserts" — lo que entra por el micro pasa por los efectos de su
   * pista, su EQ y su fader igual que si fuera audio del proyecto. Es lo
   * único que hace útil el monitor: cantar oyendo el reverb y el compresor
   * que va a llevar la toma, no la voz seca.
   */
  private mixInput(
    inL: Float32Array | readonly (Float32Array | undefined)[] | undefined,
    inR: Float32Array | undefined,
    n: number,
  ): void {
    // Modo MIDI del Autotune: las notas vivas de cada canal fuente, antes de
    // que nada pase por un afinador en este bloque (entrada e inserts).
    if (this.midiCount > 0) this.feedMidiTargets();
    this.bindInput(inL, inR);
    if (this.inputListening && this.inChanCount > 0) {
      /*
       * Una vuelta por ruta. Sin enrutado declarado hay UNA, la implícita, y
       * lo que sale de este bucle es exactamente lo de siempre: canal 1 a la
       * izquierda, canal 2 a la derecha (o el mismo a los dos si el aparato es
       * mono), a la pista de `setLiveInput`.
       */
      const implicit = this.routeCount === 0;
      const routes = implicit ? 1 : this.routeCount;
      let maxPeak = 0;
      for (let r = 0; r < routes; r++) {
        const srcL = implicit ? 0 : this.routeSrcL[r]!;
        const cl = srcL >= 0 ? this.inChans[srcL] : undefined;
        if (!cl) {
          // Este aparato no tiene ese canal. La ruta no suena ni mide, pero
          // NO se salta ni se recoloca: su índice es lo que enlaza la tabla
          // con la UI y con las tomas, y moverlo pondría la grabación de una
          // entrada en la pista de otra.
          this.routePeak[r] = 0;
          continue;
        }
        const srcR = implicit ? 1 : this.routeSrcR[r]!;
        const cr = (srcR >= 0 ? this.inChans[srcR] : undefined) ?? cl;
        const count = Math.min(n, cl.length, cr.length);
        let peak = 0;
        for (let i = 0; i < count; i++) {
          const a = Math.abs(cl[i]!);
          const b = Math.abs(cr[i]!);
          if (a > peak) peak = a;
          if (b > peak) peak = b;
        }
        this.routePeak[r] = peak;
        if (peak > maxPeak) maxPeak = peak;
        // La toma se guarda ANTES de la ganancia de entrada y de la cadena: es
        // la señal del micro tal cual, que es lo que hay que poder volver a
        // mezclar mañana con otra idea.
        const capturing = this.inputCapture && this.routeCapture[r] === 1;
        /** Dónde cayó este bloque en el buffer de la toma (-1 = no se grabó). */
        let capAt = -1;
        if (capturing) {
          const capL = this.inputCapL[r];
          const capR = this.inputCapR[r];
          const at = this.inputCapPos[r]!;
          if (capL && capR && at + count <= capL.length) {
            this.copiar(capL, cl, count, at);
            this.copiar(capR, cr, count, at);
            this.inputCapPos[r] = at + count;
            capAt = at;
          }
        }
        // El maestro manda: apagar el monitor calla todas las rutas de un
        // botón, que es lo que hace falta cuando hay altavoces delante.
        const monitorOn = this.inputMonitor && (implicit || this.routeMonitor[r] === 1);
        // La cadena de entrada solo se procesa si alguien la escucha: el
        // monitor o la grabación (la impresa se graba con el monitor apagado).
        if (!monitorOn && !capturing) continue;
        const track = implicit ? this.inputTrack : this.routeTrack[r]!;
        const dl = this.bufL[track];
        const dr = this.bufR[track];
        const g = implicit ? this.inputGain : this.routeGain[r]!;
        if (!this.inputChainActive(r)) {
          // Sin efectos de entrada encendidos: el camino de siempre.
          this.watchRestingInput(this.inputFx[r]!, cl, cr, count, g);
          if (!monitorOn || !dl || !dr) continue;
          for (let i = 0; i < count; i++) {
            dl[i]! += cl[i]! * g;
            dr[i]! += cr[i]! * g;
          }
          continue;
        }
        // crudo → ganancia → cadena de entrada de SU pista (instancias de
        // esta ruta) → [toma impresa] → monitor, antes de los inserts.
        const wl = this.inWorkL;
        const wr = this.inWorkR;
        for (let i = 0; i < count; i++) {
          wl[i] = cl[i]! * g;
          wr[i] = cr[i]! * g;
        }
        this.routeLatency[r] = this.runInputChain(this.inputFx[r]!, wl, wr, count);
        if (capAt >= 0) this.writePrinted(r, capAt, count, g);
        if (!monitorOn || !dl || !dr) continue;
        for (let i = 0; i < count; i++) {
          dl[i]! += wl[i]!;
          dr[i]! += wr[i]!;
        }
      }
      this.inputPeak = maxPeak;
    } else if (this.inputPeak !== 0) {
      this.inputPeak = 0;
      this.routePeak.fill(0);
    }
    this.restInputChains();
  }

  // ── Proceso principal ─────────────────────────────────────────────────────

  /**
   * `inL`/`inR` son la entrada en vivo del nodo (micro, instrumento). Llegan
   * como parámetros y no como estado porque el worklet las recibe por bloque:
   * el render offline y las pruebas simplemente no las pasan.
   *
   * `inL` admite además el ARRAY DE CANALES entero, que es lo que da el nodo
   * cuando hay una interfaz de varias entradas enchufada: el reparto de cada
   * canal a su pista lo decide `setInputRoutes` (ver `bindInput`).
   */
  process(
    outL: Float32Array,
    outR: Float32Array,
    n: number,
    inL?: Float32Array | readonly (Float32Array | undefined)[],
    inR?: Float32Array,
  ): void {
    // Todo el kernel asume el quantum de 128 (`MAX_BLOCK`). Un host con otro
    // quantum dejaría buffers cortos y las escrituras fuera de rango se
    // descartarían en silencio: mejor recortar y sonar recortado que perder
    // muestras sin avisar.
    n = Math.min(n, MAX_BLOCK, outL.length, outR.length);
    if (n <= 0) return;
    this.framesDone += n;
    const p = this.project;
    // Samples que esperaban a que muriese la voz que los leía. Las voces solo
    // mueren aquí dentro, así que el reintento tiene que vivir aquí; en el caso
    // normal —nada pendiente— es una comparación de enteros por bloque y no se
    // toca el mapa ni se aloca nada.
    if (this.pendingRelease.length > 0) this.flushPendingRelease();
    outL.fill(0, 0, n);
    outR.fill(0, 0, n);
    // Antes que nada: la cuenta puede ENCENDER el transporte en este bloque.
    const countIn = this.renderCountIn(n);
    if (!p) {
      if (countIn) this.mixCountIn(outL, outR, n);
      return;
    }



    const nTracks = p.mixer.length;
    for (let t = 0; t < nTracks; t++) {
      this.bufL[t]!.fill(0, 0, n);
      this.bufR[t]!.fill(0, 0, n);
    }
    for (let c = 0; c < this.fxChannels.length; c++) {
      this.chBufL[c]!.fill(0, 0, n);
      this.chBufR[c]!.fill(0, 0, n);
    }

    // La cadena de entrada va antes que las curvas: con el tempo de hasta ahora.
    this.setClock();
    this.mixInput(inL, inR, n);

    // El playhead puede quedar FUERA de la región de loop sin haberse salido
    // tocando: pasar de SONG (beat 200) a PAT (loop de 16), encoger el
    // proyecto por debajo del cursor o hacer seek más allá del final. Cuando
    // pasa, la condición de envolver de más abajo (`posBeats < loopEnd`) es
    // IMPOSIBLE de cumplir: el cursor sube para siempre, no se dispara ni un
    // evento y la app se queda MUDA hasta reiniciarla. Volver al principio del
    // loop es lo que hace FL y lo único que se oye.
    if (this.playing && this.loopEnabled && this.posBeats >= this.loopEnd) {
      this.posBeats = this.loopStart;
      this.resyncCursor();
      this.resyncSeconds();
      this.releaseSequencedVoices();
    }

    this.applyMaps();
    this.applyAutomation();
    this.applyLfos();
    // UNA verdad del tempo para los efectos sincronizados: después de que la
    // automatización y los LFOs hayan movido `this.tempo`, no antes.
    this.syncEffectTempos();
    this.setClock();
    // Después de automatización y LFOs: un `setParams` puede cambiar la
    // latencia de una unidad (el modo del Autotune). Solo cuando algo pudo
    // cambiarla: sumar `latency` de todas las unidades en cada bloque
    // empaquetaba números (la propiedad es de clases distintas).
    if (this.pdcDirty) this.updatePdc(p, false);

    const spb = this.tempo / 60 / this.sr; // beats por sample
    const blockBeats = n * spb;

    // Dónde ABRIÓ el bloque y, si el loop da la vuelta dentro de él, en qué
    // muestra salta y a qué beat se reanuda. Lo que recorre el bloque muestra a
    // muestra (clips de audio y metrónomo) no puede deducirlo restando
    // `blockBeats` a `this.posBeats`: al envolver, `posBeats` ya es el beat de
    // DESPUÉS del salto y esa resta apunta a un tramo que no se ha tocado.
    const blockStartBeat = this.posBeats;
    /** Segundos de timeline en `blockStartBeat` (tiempo real acumulado). */
    const blockStartSec = this.posSeconds;
    /** Muestra en la que el loop envuelve dentro de este bloque (-1 = no lo hace). */
    let wrapAt = -1;
    /** Beat en el que se reanuda tras el salto (solo válido con `wrapAt >= 0`). */
    let wrapBeat = 0;
    /** Segundos de timeline en `wrapBeat`, de la curva del proyecto que rige. */
    let wrapStartSec = 0;

    if (this.playing) {
      const end = this.posBeats + blockBeats;
      if (this.loopEnabled && end > this.loopEnd && this.posBeats < this.loopEnd) {
        // El loop envuelve dentro de este bloque: dos segmentos.
        const wrapSamples = Math.round((this.loopEnd - this.posBeats) / spb);
        this.trigFrom = this.posBeats;
        this.trigTo = this.loopEnd;
        this.trigSpb = spb;
        this.triggerRange(0);
        // El pase termina aquí: lo que siguiera sonando se suelta EN el cierre
        // —en su muestra, no en la 0 del bloque—, y lo que acababa antes, en
        // la suya. Si no, nada lo suelta ya (el playhead vuelve atrás) y se
        // acumula.
        this.releaseSequencedAt(blockStartBeat, spb, Math.min(n, Math.max(0, wrapSamples)), this.loopEnd);
        const remainBeats = end - this.loopEnd;
        // Cambio cuantizado (vista Live): el snapshot en cola entra EXACTO
        // en el cierre del loop, con precisión de sample.
        if (this.pendingProject) {
          this.applyQueued(this.pendingProject);
          this.pendingProject = null;
          this.releaseAllVoices();
        }
        this.posBeats = this.loopStart;
        this.resyncCursor();
        // Se apunta DESPUÉS del snapshot en cola: `applyQueued` puede haber
        // movido `loopStart`, y lo que vale es de dónde se reanuda de verdad.
        wrapStartSec = this.secondsAtBeatRuntime(this.loopStart);
        this.trigFrom = this.loopStart;
        this.trigTo = this.loopStart + remainBeats;
        this.trigSpb = spb;
        this.triggerRange(wrapSamples);
        this.posBeats = this.loopStart + remainBeats;
        wrapAt = Math.min(n, Math.max(0, wrapSamples));
        wrapBeat = this.loopStart;
        this.posSeconds = wrapStartSec + (n - wrapAt) / this.sr;
      } else {
        this.trigFrom = this.posBeats;
        this.trigTo = end;
        this.trigSpb = spb;
        this.triggerRange(0);
        this.posBeats = end;
        this.posSeconds += n / this.sr;
        if (!this.loopEnabled && this.posBeats >= p.lengthBeats) {
          this.playing = false;
          this.releaseAllVoices();
        }
      }
      // Note-off por duración, EN SU MUESTRA (02-H7): antes se soltaba en la
      // muestra 0 del bloque en que caía el final, así que cada nota se
      // acortaba entre 0 y 127 muestras (hasta un 5 % de un hat de 1/32) y
      // variaba nota a nota. Aquí se apunta dónde cae; el render de la voz se
      // parte en ese punto. Tras envolver el loop, lo que queda sin soltar
      // nació después del salto y cuenta desde `wrapBeat`. Por índice: un
      // `for…of` por bloque es un iterador nuevo cada vez.
      // Los orígenes van por un Float64Array y no como argumentos: un double
      // que cruza una llamada que no se inlina se empaqueta.
      const nb = NOTE_OFF_BASES;
      nb[0] = blockStartBeat;
      nb[1] = wrapBeat;
      nb[2] = spb;
      this.markNoteOffs(wrapAt, n);
    }

    // Voces → buffer del canal (si tiene inserts) o directo al bus de pista.
    // Con cadena propia las voces se renderizan a ganancia unidad y el
    // volumen/pan del canal se aplica DESPUÉS de los efectos: el fader del
    // canal manda sobre su cadena, no dentro de ella.
    for (let i = this.voices.length - 1; i >= 0; i--) {
      const av = this.voices[i]!;
      const chIndex = av.voice.channelIndex;
      const ch = p.channels[chIndex];
      if (!ch) {
        av.voice.dispose();
        this.removeVoiceAt(i);
        continue;
      }
      const slot = this.chBufOf[chIndex] ?? -1;
      const from = av.pendingOffset;
      av.pendingOffset = 0;
      let tl: Float32Array;
      let tr: Float32Array;
      let ramp = false;
      if (slot >= 0) {
        // Con inserts, el pan del CANAL se aplica post-cadena; el de la NOTA se
        // aplica aquí, en la voz. Sin pan de nota (el caso normal) es unidad, y
        // el render sale bit-idéntico al de siempre.
        let ngL = 1;
        let ngR = 1;
        if (av.pan !== 0) {
          ngL = Math.cos(((av.pan + 1) / 4) * Math.PI) * 1.414;
          ngR = Math.sin(((av.pan + 1) / 4) * Math.PI) * 1.414;
        }
        VOICE_G[0] = ngL;
        VOICE_G[1] = ngR;
        // Si un día vuelve a ir directa, que no arranque en rampa desde una
        // ganancia de antes de tener cadena.
        av.gL = NaN;
        tl = this.chBufL[slot]!;
        tr = this.chBufR[slot]!;
      } else {
        const track = Math.min(nTracks - 1, Math.max(0, ch.mixerTrack));
        // Pan de la nota combinado con el del canal (sumados y acotados): una
        // nota a la derecha en un canal a la derecha suena a tope a la derecha.
        // Sin pan de nota queda exactamente el pan del canal de antes.
        const pan = av.pan !== 0 ? Math.max(-1, Math.min(1, ch.pan + av.pan)) : ch.pan;
        // Mute del canal: la voz sigue viva (y su envolvente avanza) pero no
        // llega nada al bus, igual que hace el mixer con una pista muteada.
        // Antes solo se miraba `audible` al lanzar notas nuevas, así que
        // silenciar un canal dejaba sonando lo que ya estaba sonando.
        const vol = ch.audible ? ch.volume : 0;
        const gainL = vol * Math.cos(((pan + 1) / 4) * Math.PI) * 1.414;
        const gainR = vol * Math.sin(((pan + 1) / 4) * Math.PI) * 1.414;
        // Las ganancias van en `Voice.gains` y no como argumentos: la llamada
        // es megamórfica (una clase por instrumento) y dos doubles que la
        // cruzan se empaquetan en dos HeapNumbers por voz y bloque (~46 KB/s
        // con una batería). Ver `Voice.renderInto` en `dsp/voice-base.ts`.
        const g0L = av.gL;
        const g0R = av.gR;
        av.gL = gainL;
        av.gR = gainR;
        VOICE_G[0] = gainL;
        VOICE_G[1] = gainR;
        if (!Number.isNaN(g0L) && (g0L !== gainL || g0R !== gainR)) {
          // La ganancia cambió desde el bloque anterior (fader, pan o mute del
          // canal): rampa por muestra en vez de escalón (02-H5).
          RAMP[0] = g0L;
          RAMP[1] = g0R;
          RAMP[2] = gainL;
          RAMP[3] = gainR;
          ramp = true;
        }
        tl = this.bufL[track]!;
        tr = this.bufR[track]!;
      }
      let alive =
        av.cutAt >= 0
          ? this.renderCut(av, tl, tr, from, n, ramp)
          : av.offAt < 0
            ? this.renderSpan(av.voice, tl, tr, from, n, n, ramp)
            : this.renderWithNoteOff(av, tl, tr, from, n, n, ramp);
      if (!isAudio(tl, tr, n)) {
        // Un sample roto o una cuenta que se fue: esta voz se acaba aquí, y el resto de la mezcla sigue.
        copyAudio(tl, tl, n);
        copyAudio(tr, tr, n);
        alive = false;
      }
      if (!alive) {
        av.voice.dispose();
        this.removeVoiceAt(i);
      }
    }

    // Cadena de inserts de cada canal → bus de su pista.
    for (let c = 0; c < this.fxChannels.length; c++) {
      const chIndex = this.fxChannels[c]!;
      const ch = p.channels[chIndex];
      if (!ch) continue;
      const bl = this.chBufL[c]!;
      const br = this.chBufR[c]!;
      // Canal muteado: no se suma nada. Sin esto, un insert que se inventa
      // señal (vinyl, ruido, un delay con cola) seguía metiendo audio en la
      // pista con el canal silenciado. Su cadena sigue un rato con entrada a
      // cero para que su cola no espere congelada al desmutear (02-H4).
      // El bloque en que se mutea todavía pasa por la cadena y sale en rampa
      // hasta 0 (02-H5); el drenaje empieza en el siguiente.
      const muted = !ch.audible;
      const chain = this.chFx[c]!;
      if (muted && this.chHeard[chIndex] === 0) {
        this.chGL[chIndex] = 0;
        this.chGR[chIndex] = 0;
        if (this.chDrain[chIndex]! > 0) {
          fadeOut(bl, br, n, n + DRAIN_MAX_SECONDS * this.sr - this.chDrain[chIndex]!, this.fxFade);
          const quiet = this.drainChain(chain, bl, br, n);
          this.chQuiet[chIndex] = quiet ? this.chQuiet[chIndex]! + n : 0;
          this.chDrain[chIndex] =
            this.chQuiet[chIndex]! >= DRAIN_QUIET_SECONDS * this.sr ? 0 : this.chDrain[chIndex]! - n;
        }
        // Callado no tiene nada en su línea de latencia: si ya no la necesita,
        // vuelve por la de su pista.
        if (this.pdcChLat[chIndex] === 0) this.chStaged[chIndex] = 0;
        continue;
      }
      if (muted) {
        this.chHeard[chIndex] = 0;
        this.chDrain[chIndex] = DRAIN_MAX_SECONDS * this.sr;
        this.chQuiet[chIndex] = 0;
        fadeOut(bl, br, n, 0, this.fxFade);
      } else if (this.chHeard[chIndex] === 0) {
        this.chHeard[chIndex] = 1;
        this.landChain(chain, true);
        const line = this.pdcCh[chIndex];
        line?.settle(line.delay);
      }
      this.runChain(chain, bl, br, n);
      const track = Math.min(nTracks - 1, Math.max(0, ch.mixerTrack));
      // Canal con latencia propia (02-H3): se retrasa lo que le falta hasta
      // la rama más lenta de su pista y entra por el buffer de la pista que
      // NO se retrasa otra vez (`pdcStage`).
      const staged = this.pdcActive && this.pdcStageChannel(chIndex, track, bl, br, n);
      const dl = staged ? this.pdcStageL[track]! : this.bufL[track]!;
      const dr = staged ? this.pdcStageR[track]! : this.bufR[track]!;
      const pan = ch.pan;
      const gainL = muted ? 0 : ch.volume * Math.cos(((pan + 1) / 4) * Math.PI) * 1.414;
      const gainR = muted ? 0 : ch.volume * Math.sin(((pan + 1) / 4) * Math.PI) * 1.414;
      const g0L = this.chGL[chIndex]!;
      const g0R = this.chGR[chIndex]!;
      this.chGL[chIndex] = gainL;
      this.chGR[chIndex] = gainR;
      if (Number.isNaN(g0L) || (g0L === gainL && g0R === gainR)) {
        for (let i = 0; i < n; i++) {
          dl[i]! += bl[i]! * gainL;
          dr[i]! += br[i]! * gainR;
        }
      } else {
        // Fader, pan o mute del canal cambiaron: rampa por muestra (02-H5).
        const stepL = (gainL - g0L) / n;
        const stepR = (gainR - g0R) / n;
        for (let i = 0; i < n; i++) {
          dl[i]! += bl[i]! * (g0L + stepL * (i + 1));
          dr[i]! += br[i]! * (g0R + stepR * (i + 1));
        }
      }
    }

    // Clips de audio (posición determinista desde el timeline)
    if (this.playing) {
      // Segundos de timeline en el arranque de CADA tramo. `blockStartSec` y
      // `wrapStartSec` salen del acumulador de tiempo real (ver `posSeconds`),
      // así que siguen la curva de tempo que de verdad suena — incluida la
      // automatización y los LFOs — y no la integral del mapa estático.
      const preStartSec = blockStartSec;
      const postStartSec = wrapAt >= 0 ? wrapStartSec : 0;
      // Los cuatro orígenes del bloque (beat y segundos, antes y después del
      // salto del loop) se leen por muestra de un `Float64Array` y no con
      // `wrapped ? wrapBeat : blockStartBeat`: `wrapBeat` arranca en un 0
      // entero, y mezclarlo con un double en cada muestra hacía que el JIT
      // empaquetara el resultado en un HeapNumber nuevo (~780 KB/s con un solo
      // clip sonando; ver `test/alloc-heap-v1.test.ts`). Mismos números.
      const bases = CLIP_BASES;
      bases[0] = blockStartBeat;
      bases[1] = preStartSec;
      bases[2] = wrapBeat;
      bases[3] = postStartSec;
      const preCount = wrapAt >= 0 ? wrapAt : n;
      const postCount = wrapAt >= 0 ? n - wrapAt : 0;
      for (let ci = 0; ci < p.audioClips.length; ci++) {
        const clip = p.audioClips[ci]!;
        // Con el loop envuelto el bloque cubre DOS ventanas de beats disjuntas:
        // el clip entra si toca cualquiera de las dos.
        const clipEnd = clip.start + clip.length;
        const preHits =
          preCount > 0 && blockStartBeat + preCount * spb > clip.start && blockStartBeat < clipEnd;
        const postHits =
          postCount > 0 && wrapBeat + postCount * spb > clip.start && wrapBeat < clipEnd;
        if (!preHits && !postHits) continue;
        const data = this.samples.get(clip.sampleId);
        if (!data) continue;
        const track = Math.min(nTracks - 1, Math.max(0, clip.mixerTrack));
        const bl = this.bufL[track]!;
        const br = this.bufR[track]!;

        // Time-stretch WSOLA con ataques bloqueados: dos grains solapados con
        // crossfade triangular, leídos a velocidad natural (pitch intacto) y
        // re-posicionados para que el sample llene exactamente la longitud del
        // clip. Cada grain se desplaza unos ms hasta donde la fuente sigue en
        // fase con el anterior (WSOLA), y en cada ataque del sample los grains
        // vuelven a empezar EN el ataque —sin eso, un golpe caía en dos grains
        // y sonaba dos veces: un flam—. Ver `render/stretch.ts`. Sin stretch
        // ni pitch, lectura directa como siempre. Cero alocaciones en los dos
        // caminos: escalares y el estado preasignado de `grainState`.
        //
        // Los arranques de grain salen del plan precalculado del clip si lo
        // hay (`render/stretch-plan.ts`, calculado fuera del hilo de audio);
        // si no, de la búsqueda en línea. Dan el mismo número mientras la
        // búsqueda recorra la cadena desde el ataque; tras un salto lejos de
        // él es aproximada hasta que llega el plan (`GRAIN_FALLBACK_SPAN`).
        const clipStartSec = this.clipStartSecs[ci]!;
        const clipSec = this.clipEndSecs[ci]! - clipStartSec;
        let geom = this.clipGeom;
        let gb = ci * GG_SIZE;
        if (this.clipGeomData[ci] !== data) {
          geom = this.grainGeom;
          gb = 0;
          geom[GG_CLIP_SEC] = clipSec;
          clipGrainGeometry(clip, data, this.sr, geom);
        }
        const useGrains = geom[gb + GG_USE] === 1;
        const ratio = geom[gb + GG_RATIO]!;
        const fadeIn = clip.fadeIn ?? 0;
        const fadeOut = clip.fadeOut ?? 0;
        const fadeOutFrom = clip.length - fadeOut;
        const grainOffset = geom[gb + GG_GRAIN_OFFSET]!;
        const lastIdx = data.left.length - 1;
        const transients = useGrains ? this.sampleTransients.get(clip.sampleId) ?? null : null;
        if (useGrains) {
          this.gHop = geom[gb + GG_HOP]!;
          this.gSrcBase = geom[gb + GG_SRC_BASE]!;
          this.gStep = geom[gb + GG_STEP]!;
          this.gRead = geom[gb + GG_READ]!;
          this.gLastIdx = lastIdx;
          this.gTolerance = Math.max(8, Math.round(STRETCH_TOLERANCE_SEC * data.rate));
          this.gPlan = this.clipPlans[ci] ?? null;
        }

        for (let i = 0; i < n; i++) {
          // Tras el salto, el sample `i` NO continúa al anterior en el timeline:
          // se reanuda en `wrapBeat`. Sin este tramo aparte, cada vuelta del
          // loop se comía las muestras que quedaban por delante del salto.
          const wrapped = wrapAt >= 0 && i >= wrapAt;
          const segFrom = wrapped ? i - wrapAt : i;
          const b = wrapped ? 2 : 0;
          const beatAt = bases[b]! + segFrom * spb - clip.start;
          if (beatAt < 0 || beatAt >= clip.length) continue;
          // Segundos reales desde el arranque del clip: lo acumulado hasta el
          // inicio del TRAMO (del mapa de tempo) más el avance dentro del tramo
          // a tiempo real. Sustituye a beatAt × secPerBeat, que saltaba al tempo.
          const elapsedSec = bases[b + 1]! - clipStartSec + segFrom / this.sr;
          let l = 0;
          let r = 0;
          if (useGrains) {
            // El corte conserva la fase del par de grains original. Se expresa
            // en fuente para que un cambio posterior de tempo escale su tiempo.
            this.gTOut = (elapsedSec + grainOffset / ratio) * this.sr;
            this.readGrainPair(ci, data, transients);
            l = this.grainL;
            r = this.grainR;
          } else {
            const srcPos = (clip.offset + elapsedSec) * data.rate;
            const idx = Math.floor(srcPos);
            if (idx < 0 || idx >= lastIdx) continue;
            if (data.rate === this.sr) {
              // Misma frecuencia: la posición cae en una muestra (más un épsilon
              // del reloj), y ahí la lineal es exacta. El sinc solo filtraría
              // lo que hay por encima de su corte (~20 kHz) sin ganar nada.
              const frac = srcPos - idx;
              l = data.left[idx]! * (1 - frac) + data.left[idx + 1]! * frac;
              r = data.right[idx]! * (1 - frac) + data.right[idx + 1]! * frac;
            } else {
              // Otra frecuencia (un sample de 44,1 kHz en un contexto de 48):
              // la posición recorre todas las fases, y la lineal era un paso
              // bajo que se comía los agudos (−2,1 dB a 12 kHz). Ver `SourceReader`.
              const rd = this.reader;
              rd.pos = srcPos;
              rd.rate = data.rate / this.sr;
              rd.read(data.left, data.right);
              l = rd.l;
              r = rd.r;
            }
          }
          // Fundidos del clip: rampa lineal en amplitud, exactamente la recta
          // que dibuja la playlist. El compilador ya los acotó a la longitud,
          // así que aquí solo se evalúan.
          let fade = 1;
          if (fadeIn > 0 && beatAt < fadeIn) fade = beatAt / fadeIn;
          if (fadeOut > 0 && beatAt > fadeOutFrom) {
            const f = (clip.length - beatAt) / fadeOut;
            if (f < fade) fade = f;
          }
          const g = clip.gain * (fade < 0 ? 0 : fade);
          bl[i]! += l * g;
          br[i]! += r * g;
        }
      }
    }

    // Preview de sample del browser (a master)
    if (this.previewSampleId && this.previewFit) {
      const c = this.previewClock;
      c[PV_SPB] = spb;
      c[PV_START] = blockStartBeat;
      c[PV_WRAP] = wrapBeat;
      this.mixFittedPreview(n, wrapAt);
    } else {
      this.fadePreviewCut(n);
    }
    if (this.previewSampleId && !this.previewFit) {
      const data = this.samples.get(this.previewSampleId);
      if (data) {
        const bl = this.bufL[0]!;
        const br = this.bufR[0]!;
        const rate = data.rate / this.sr;
        for (let i = 0; i < n; i++) {
          const idx = Math.floor(this.previewSamplePos);
          if (idx >= data.left.length - 1) {
            this.previewSampleId = null;
            this.previewClock[PV_LAST_L] = 0;
            this.previewClock[PV_LAST_R] = 0;
            break;
          }
          const frac = this.previewSamplePos - idx;
          const l = (data.left[idx]! * (1 - frac) + data.left[idx + 1]! * frac) * this.previewSampleGain;
          const r = (data.right[idx]! * (1 - frac) + data.right[idx + 1]! * frac) * this.previewSampleGain;
          bl[i]! += l;
          br[i]! += r;
          this.previewClock[PV_LAST_L] = l;
          this.previewClock[PV_LAST_R] = r;
          this.previewSamplePos += rate;
        }
      }
    }

    // Metrónomo: dispara cuando un pulso del compás cae dentro de la ventana de un
    // sample [b, b+spb). (La versión anterior exigía nearest > round(startBeat),
    // que con bloques de 128 samples nunca se cumplía: no sonaba jamás.)
    //
    // El `|| clickEnv > 0` deja que el clic que estaba sonando TERMINE de
    // decaer con el transporte ya parado. Antes la envolvente se congelaba a
    // mitad y al reanudar entraba por la mitad de su ciclo: un escalón medido
    // de 0,12 (-18 dBFS) en el primer sample del play, con metrónomo y sin
    // ninguna otra fuente. Dejar que decaiga es lo que hace un mute de mesa.
    if (this.metronome && (this.playing || this.clickEnv > 0.001)) {
      const beatsPerBar = Math.max(1, this.timeSigNum);
      const unit = this.meterBeatUnit;
      for (let i = 0; i < n; i++) {
        // Mismo troceado que los clips: pasada la vuelta del loop, el resto del
        // bloque cuenta beats desde `wrapBeat` y no desde el arranque.
        const wrapped = wrapAt >= 0 && i >= wrapAt;
        const b = (wrapped ? wrapBeat : blockStartBeat) + (wrapped ? i - wrapAt : i) * spb;
        const beatIdx = Math.ceil(b / unit - 1e-9);
        if (beatIdx >= 0 && beatIdx < (b + spb) / unit - 1e-9) {
          // Flanco de beat: click (agudo y más fuerte en el 1 del compás).
          this.clickEnv = 1;
          this.clickPhase = 0;
          this.clickFreq = beatIdx % beatsPerBar === 0 ? 1760 : 1175;
        }
        if (this.clickEnv > 0.001) {
          this.clickPhase += this.clickFreq / this.sr;
          if (this.clickPhase >= 1) this.clickPhase -= 1;
          const s = Math.sin(2 * Math.PI * this.clickPhase) * this.clickEnv * 0.5;
          this.bufL[0]![i]! += s;
          this.bufR[0]![i]! += s;
          this.clickEnv *= this.clickDecay;
        }
      }
    }

    // Compensación de latencia (02-H3): lo que entró directo a cada pista se
    // retrasa la latencia de su rama más lenta, y luego se suma lo de los
    // canales con latencia (que ya viene retrasado lo justo).
    if (this.pdcActive) this.pdcPreMix(nTracks, n);

    // Cadena de mixer en orden topológico (por índice: sin iterador por bloque)
    const mixerOrder = p.mixerOrder;
    for (let mi = 0; mi < mixerOrder.length; mi++) {
      const t = mixerOrder[mi]!;
      const track = p.mixer[t]!;
      const bl = this.bufL[t]!;
      const br = this.bufR[t]!;

      // Pre-fader es antes del FADER, no antes del mute: una pista silenciada
      // no manda nada por ningún sitio, que es lo que uno espera al mutearla.
      // El `some` con flecha se evita a propósito: cada bloque y cada pista
      // creaba un cierre nuevo (regla dura 2).
      let needsPre = false;
      for (let s = 0; s < track.sends.length; s++) {
        const send = track.sends[s]!;
        if (send.tap === 'pre' && (!send.mute || this.pdcActive)) {
          needsPre = true;
          break;
        }
      }

      // El bloque en que se mutea todavía suena y baja en rampa hasta 0
      // (02-H5); a partir del siguiente, la pista calla y su cadena drena.
      const muting = !track.audible && !track.keyOnly;
      if (muting && this.trackHeard[t] === 0) {
        // Muteada: su cadena drena un rato con entrada a cero (02-H4) y se
        // descarta lo que saque; luego la pista calla como siempre.
        this.trackVol[t] = 0;
        if (this.trackDrain[t]! > 0) {
          fadeOut(bl, br, n, n + DRAIN_MAX_SECONDS * this.sr - this.trackDrain[t]!, this.fxFade);
          const quiet = this.drainChain(this.trackFx[t]!, bl, br, n);
          this.trackQuiet[t] = quiet ? this.trackQuiet[t]! + n : 0;
          this.trackDrain[t] =
            this.trackQuiet[t]! >= DRAIN_QUIET_SECONDS * this.sr ? 0 : this.trackDrain[t]! - n;
        }
        bl.fill(0, 0, n);
        br.fill(0, 0, n);
        if (needsPre) {
          this.preL.fill(0, 0, n);
          this.preR.fill(0, 0, n);
        }
      } else {
        if (muting) {
          this.trackHeard[t] = 0;
          this.trackDrain[t] = DRAIN_MAX_SECONDS * this.sr;
          this.trackQuiet[t] = 0;
          fadeOut(bl, br, n, 0, this.fxFade);
        } else if (track.audible && this.trackHeard[t] === 0) {
          this.trackHeard[t] = 1;
          this.landChain(this.trackFx[t]!, true);
        }
        // Slots de efectos
        this.runChain(this.trackFx[t]!, bl, br, n);
        // EQ del strip (post-efectos, pre-fader). Plano = ni se toca el audio:
        // los coeficientes solo se recalculan cuando cambian las ganancias.
        const eq = this.trackEq[t];
        if (eq && (track.eqLow !== 0 || track.eqMid !== 0 || track.eqHigh !== 0)) {
          eq.update(track, this.sr);
          eq.process(bl, br, n);
        }

        /*
         * Toma pre-fader. Se copia justo aquí —después de efectos y EQ, antes
         * de width/pan/volumen— porque eso es lo que significa "pre-fader" en
         * una mesa: la reverb que se queda cuando cierras el fader sigue
         * llevando el sonido procesado de la pista, no el crudo.
         *
         * Solo se copia si alguien la va a usar: es un memcpy por pista y por
         * bloque, y casi ninguna sesión tiene envíos pre.
         */
        if (needsPre) {
          this.copiar(this.preL, bl, n);
          this.copiar(this.preR, br, n);
          // Al mutear, lo pre-fader también se va en rampa: si no, el envío
          // pre se cortaría en seco en el bloque siguiente.
          if (muting) {
            for (let i = 0; i < n; i++) {
              const g = 1 - (i + 1) / n;
              this.preL[i]! *= g;
              this.preR[i]! *= g;
            }
          }
        }

        // Width / pan / volumen
        const width = track.stereoWidth;
        const pan = track.pan;
        const vol = muting ? 0 : track.volume;
        const pgL = Math.cos(((pan + 1) / 4) * Math.PI) * 1.414;
        const pgR = Math.sin(((pan + 1) / 4) * Math.PI) * 1.414;
        const v0 = this.trackVol[t]!;
        const w0 = this.trackWidth[t]!;
        const l0 = this.trackPgL[t]!;
        const r0 = this.trackPgR[t]!;
        this.trackVol[t] = vol;
        this.trackWidth[t] = width;
        this.trackPgL[t] = pgL;
        this.trackPgR[t] = pgR;
        if (Number.isNaN(v0) || (v0 === vol && w0 === width && l0 === pgL && r0 === pgR)) {
          for (let i = 0; i < n; i++) {
            let l = bl[i]!;
            let r = br[i]!;
            if (width !== 1) {
              const mid = (l + r) * 0.5;
              const side = (l - r) * 0.5 * width;
              l = mid + side;
              r = mid - side;
            }
            bl[i] = l * vol * pgL;
            br[i] = r * vol * pgR;
          }
        } else {
          // Fader, pan, ancho o mute cambiaron desde el bloque anterior: cada
          // uno va en rampa lineal dentro del bloque (02-H5). Antes era un
          // escalón por bloque —y por snapshot, cada ≤120 ms, al arrastrar un
          // fader—: un zumbido a ~375 Hz en un duck y un clic en cada salto.
          // Un ancho o un pan que aún no se había aplicado (pista que llega
          // muteada) parten de su valor de ahora.
          const w0s = Number.isNaN(w0) ? width : w0;
          const l0s = Number.isNaN(l0) ? pgL : l0;
          const r0s = Number.isNaN(r0) ? pgR : r0;
          const dv = (vol - v0) / n;
          const dw = (width - w0s) / n;
          const dl = (pgL - l0s) / n;
          const dr = (pgR - r0s) / n;
          for (let i = 0; i < n; i++) {
            const k = i + 1;
            const w = w0s + dw * k;
            const l = bl[i]!;
            const r = br[i]!;
            const mid = (l + r) * 0.5;
            const side = (l - r) * 0.5 * w;
            const v = v0 + dv * k;
            bl[i] = (mid + side) * v * (l0s + dl * k);
            br[i] = (mid - side) * v * (r0s + dr * k);
          }
        }
      }

      // Copia post-fader para detectores sidechain del siguiente bloque
      this.copiar(this.lastL[t]!, bl, n);
      this.copiar(this.lastR[t]!, br, n);
      // Pista que solo alimenta un sidechain (export de stems): ya dejó su
      // señal al detector; a partir de aquí suena como muteada.
      if (!track.audible && track.keyOnly) {
        bl.fill(0, 0, n);
        br.fill(0, 0, n);
        if (needsPre) {
          this.preL.fill(0, 0, n);
          this.preR.fill(0, 0, n);
        }
      }

      // Medidores: peak con decay visual + sum-of-squares para el RMS por pista
      let peak = this.peaks[t]! * 0.85; // decay visual
      let sumSq = this.trackSumSq[t]!;
      for (let i = 0; i < n; i++) {
        const a = Math.abs(bl[i]!);
        const b = Math.abs(br[i]!);
        if (a > peak) peak = a;
        if (b > peak) peak = b;
        sumSq += (bl[i]! * bl[i]! + br[i]! * br[i]!) * 0.5;
      }
      this.peaks[t] = peak;
      this.trackSumSq[t] = sumSq;

      // Tap del Orbit Scope: copia post-fader de la pista elegida (0 = master)
      if (this.scopeEnabled && t === 0) {
        for (let i = 0; i < n; i++) {
          this.masterRing[this.masterPos] = (bl[i]! + br[i]!) * 0.5;
          this.masterPos = (this.masterPos + 1) & 2047;
        }
      } else if (this.scopeEnabled && t === this.scopeTrack) {
        for (let i = 0; i < n; i++) {
          this.scopeRing[this.scopePos] = (bl[i]! + br[i]!) * 0.5;
          this.scopePos = (this.scopePos + 1) & 2047;
        }
      }

      // Grabación de la salida de una pista: se acumula post-fader y viaja
      // entero en el siguiente frame de medidores (nada se pierde si la UI
      // tarda: el buffer cubre justo el intervalo del frame).
      if (t === this.captureTrack && this.capturePos + n <= this.captureL.length) {
        this.copiar(this.captureL, bl, n, this.capturePos);
        this.copiar(this.captureR, br, n, this.capturePos);
        this.capturePos += n;
      }

      if (t === 0) {
        // Master → salida
        const mp = this.masterPeak;
        let pkL = mp[0]! * 0.85; // decay visual, el mismo que `peaks`
        let pkR = mp[1]! * 0.85;
        for (let i = 0; i < n; i++) {
          outL[i] = bl[i]!;
          outR[i] = br[i]!;
          this.masterSumSq[0] += bl[i]! * bl[i]!;
          this.masterSumSq[1] += br[i]! * br[i]!;
          const a = Math.abs(bl[i]!);
          const b = Math.abs(br[i]!);
          if (a > pkL) pkL = a;
          if (b > pkR) pkR = b;
        }
        mp[0] = pkL;
        mp[1] = pkR;
        this.meterSamples += n;
      } else if (track.routeTo !== null) {
        // La pista destino puede no existir (un `routeTo` corrupto, un archivo
        // viejo con menos pistas): sin guarda, `bufL[999]` era `undefined` y
        // `process()` reventaba. Igual que en los envíos, la ruta se queda
        // muda; lo que no puede es llevarse el hilo de audio por delante.
        const dl = this.bufL[track.routeTo];
        const dr = this.bufR[track.routeTo];
        if (dl && dr) {
          if (this.pdcActive && this.routeDelayed(t, bl, br, dl, dr, n)) {
            // Ya sumada con su retardo (02-H3).
          } else {
            for (let i = 0; i < n; i++) {
              dl[i]! += bl[i]!;
              dr[i]! += br[i]!;
            }
          }
        }
      }
      /*
       * Envíos. Ya no son "suma esto con esta ganancia": cada uno decide de
       * dónde toma la señal, qué parte de ella manda y con qué polaridad, que
       * es lo que los convierte en un proceso del enrutado.
       *
       * `mid` y `side` son la descomposición de siempre (m = (L+R)/2,
       * s = (L−R)/2). El side se reconstruye en estéreo como +s / −s: así, un
       * bus de lados suena a lo que se sale del centro, y devolverlo con la
       * polaridad invertida cancela justo esa parte.
       *
       * `left` y `right` salen en MONO a las dos salidas: se extrae un canal
       * para tratarlo, y dejarlo pegado a su lado obligaría a corregir el pan
       * en el destino.
       */
      const sendPrev = this.sendPrev[t]!;
      for (let si = 0; si < track.sends.length; si++) {
        const send = track.sends[si]!;
        const off = send.mute || send.level === 0;
        const gain = off ? 0 : send.invert ? -send.level : send.level;
        // Pan del envío con la misma ley de potencia constante que el strip.
        const p = send.pan;
        const gl = off || p === 0 ? gain : gain * Math.cos(((p + 1) / 4) * Math.PI) * 1.414;
        const gr = off || p === 0 ? gain : gain * Math.sin(((p + 1) / 4) * Math.PI) * 1.414;
        const g0l = sendPrev[si * 2]!;
        const g0r = sendPrev[si * 2 + 1]!;
        sendPrev[si * 2] = gl;
        sendPrev[si * 2 + 1] = gr;
        const ramp = !Number.isNaN(g0l) && (g0l !== gl || g0r !== gr);
        const quiet = off && !ramp;
        const line = this.pdcActive ? this.pdcSend[t]![si] : null;
        const late = !!line && !line.idle;
        if (quiet && !late) continue;
        const dl = this.bufL[send.target];
        const dr = this.bufR[send.target];
        if (!dl || !dr) continue;
        let sl = send.tap === 'pre' ? this.preL : bl;
        let sr = send.tap === 'pre' ? this.preR : br;
        // El envío llega antes que la rama más lenta de su destino (02-H3). Su
        // línea se escribe también con el envío quitado: al volver a ponerlo
        // sacaría lo que sonaba cuando se quitó.
        if (late) {
          this.copiar(this.pdcScratchL, sl, n);
          this.copiar(this.pdcScratchR, sr, n);
          sl = this.pdcScratchL;
          sr = this.pdcScratchR;
          this.lagged(line, sl, sr, n);
        }
        if (quiet) continue;
        if (ramp) {
          // Nivel, pan o mute del envío cambiaron: rampa por muestra (02-H5).
          RAMP[0] = g0l;
          RAMP[1] = g0r;
          RAMP[2] = gl;
          RAMP[3] = gr;
          this.sendRamped(send.part, sl, sr, dl, dr, n);
          continue;
        }

        switch (send.part) {
          case 'mid':
            for (let i = 0; i < n; i++) {
              const m = (sl[i]! + sr[i]!) * 0.5;
              dl[i]! += m * gl;
              dr[i]! += m * gr;
            }
            break;
          case 'side':
            for (let i = 0; i < n; i++) {
              const sd = (sl[i]! - sr[i]!) * 0.5;
              dl[i]! += sd * gl;
              dr[i]! += -sd * gr;
            }
            break;
          case 'left':
            for (let i = 0; i < n; i++) {
              dl[i]! += sl[i]! * gl;
              dr[i]! += sl[i]! * gr;
            }
            break;
          case 'right':
            for (let i = 0; i < n; i++) {
              dl[i]! += sr[i]! * gl;
              dr[i]! += sr[i]! * gr;
            }
            break;
          default:
            for (let i = 0; i < n; i++) {
              dl[i]! += sl[i]! * gl;
              dr[i]! += sr[i]! * gr;
            }
            break;
        }
      }
    }

    // Sin latencias, la compensación se apaga cuando la última línea ha vuelto a 0.
    if (!this.pdcAny && !this.pdcBusy) this.pdcActive = false;
    this.pdcBusy = false;

    // Medidor de afinación: después de la mesa, cuando ya corrió el slot
    // vigilado (insert o entrada).
    if (this.watchUnit !== null) this.readWatchedTune();
    for (let k = 0; k < this.slotWatch.length; k++) this.slotMeters[k]!.commit();

    if (countIn) this.mixCountIn(outL, outR, n);
  }

  /**
   * Lleva los params de un slot de entrada a TODAS sus instancias (una por
   * ruta). Las cadenas guardan el mismo objeto de slot que el proyecto, así que
   * se reconocen por identidad: sin construir la clave `${id}@${ruta}` ni
   * alocar nada.
   */
  private pushInputParams(slot: CompiledEffect): void {
    for (let r = 0; r < MAX_INPUT_ROUTES; r++) {
      const chain = this.inputFx[r]!;
      for (let s = 0; s < chain.length; s++) {
        if (chain[s]!.slot === slot) chain[s]!.unit.setParams(slot.params);
      }
    }
  }

  /**
   * ¿La cadena de entrada de la ruta cambia algo en este bloque? La que vuelve
   * de estar parada empieza como recién puesta: sin la cola de antes y sin
   * entrar fundiendo (una toma está entera desde su primera muestra).
   */
  private inputChainActive(r: number): boolean {
    const chain = this.inputFx[r]!;
    if (this.routeRan[r] === 0) this.landChain(chain, false);
    this.routeRan[r] = 2;
    let active = false;
    for (let s = 0; s < chain.length; s++) {
      if (chain[s]!.idle) chain[s]!.clean();
      else active = true;
    }
    return active;
  }

  /**
   * Una cadena de entrada, en sitio (sin sidechain: la entrada no tiene
   * detector externo). Devuelve la latencia de lo que está encendido.
   */
  private runInputChain(chain: readonly FxSlot[], wl: Float32Array, wr: Float32Array, n: number): number {
    for (let s = 0; s < chain.length; s++) {
      const fx = chain[s]!;
      if (fx.idle) {
        fx.rest(wl, wr, n);
        continue;
      }
      if (fx.timed) this.tellTime(fx.lag);
      fx.process(wl, wr, n, null, null);
    }
    return chainLatency(chain);
  }

  /** Los vigilados de una cadena de entrada apagada entera: les llega lo mismo que sale. */
  private watchRestingInput(chain: readonly FxSlot[], cl: Float32Array, cr: Float32Array, n: number, g: number): void {
    let watched = false;
    for (let s = 0; s < chain.length; s++) if (chain[s]!.meter !== null) watched = true;
    if (!watched) return;
    const wl = this.inWorkL;
    const wr = this.inWorkR;
    for (let i = 0; i < n; i++) {
      wl[i] = cl[i]! * g;
      wr[i] = cr[i]! * g;
    }
    for (let s = 0; s < chain.length; s++) chain[s]!.rest(wl, wr, n);
  }

  /** Las cadenas de entrada que no han pasado por este bloque se quedan vacías. */
  private restInputChains(): void {
    for (let r = 0; r < MAX_INPUT_ROUTES; r++) {
      if (this.routeRan[r] === 0) continue;
      this.routeRan[r]!--;
      if (this.routeRan[r] !== 0) continue;
      const chain = this.inputFx[r]!;
      for (let s = 0; s < chain.length; s++) chain[s]!.clean();
    }
  }

  /**
   * Guarda la salida de la cadena (`inWorkL/R`) como toma IMPRESA de la ruta,
   * en la misma posición que la cruda. Si antes en este frame hubo bloques sin
   * cadena activa, ese hueco se rellena con la cruda × ganancia —que es lo que
   * sonó entonces—, para que las dos tomas midan siempre lo mismo.
   */
  private writePrinted(r: number, at: number, n: number, g: number): void {
    const pl = this.inputPrintL[r];
    const pr = this.inputPrintR[r];
    if (!pl || !pr) return;
    this.backfillPrinted(r, at, g);
    this.copiar(pl, this.inWorkL, n, at);
    this.copiar(pr, this.inWorkR, n, at);
    this.inputPrintPos[r] = at + n;
    this.routePrinted[r] = 1;
  }

  /** Rellena la impresa hasta `upTo` con la cruda × `g` (huecos sin cadena). */
  private backfillPrinted(r: number, upTo: number, g: number): void {
    const pl = this.inputPrintL[r];
    const pr = this.inputPrintR[r];
    const cl = this.inputCapL[r];
    const cr = this.inputCapR[r];
    if (!pl || !pr || !cl || !cr) return;
    for (let i = this.inputPrintPos[r]!; i < upTo; i++) {
      pl[i] = cl[i]! * g;
      pr[i] = cr[i]! * g;
    }
    if (upTo > this.inputPrintPos[r]!) this.inputPrintPos[r] = upTo;
  }

  /**
   * Rellena la tabla de 128 notas de cada Autotune en modo MIDI con las notas
   * vivas (voces sin soltar: secuenciador y teclado en vivo) de su canal, y se
   * la pasa. Sin alocar: las tablas son de `rebuildMidiTargets`.
   */
  private feedMidiTargets(): void {
    const voices = this.voices;
    for (let m = 0; m < this.midiCount; m++) {
      const slot = this.midiSlots[m]!;
      if ((slot.params['midi'] ?? 0) < 0.5) continue;
      const flags = this.midiFlags[m]!;
      flags.fill(0);
      const ch = this.midiChannel[m]!;
      for (let v = 0; v < voices.length; v++) {
        const av = voices[v]!;
        if (av.released || av.voice.channelIndex !== ch) continue;
        const key = Math.round(av.voice.key);
        if (key >= 0 && key < 128) flags[key] = 1;
      }
      this.midiUnits[m]!.setTargetNotes!(flags);
    }
  }

  /** Lee el historial de tono del slot vigilado y lo acumula en el anillo. */
  private readWatchedTune(): void {
    const unit = this.watchUnit;
    if (!unit || !unit.readPitch) return;
    const scratch = this.tuneScratch;
    const ring = this.tuneRing;
    // Normalmente sale un punto por bloque; si la unidad trae más de 64, se
    // vuelve a leer (acotado: el anillo pierde lo más antiguo si se llena).
    for (let pass = 0; pass < 4; pass++) {
      const k = unit.readPitch(scratch);
      for (let i = 0; i < k; i++) {
        if (this.tuneCount === TUNE_RING_POINTS) {
          this.tuneHead = (this.tuneHead + 1) % TUNE_RING_POINTS;
          this.tuneCount--;
        }
        const at = ((this.tuneHead + this.tuneCount) % TUNE_RING_POINTS) * TUNE_POINT_STRIDE;
        const from = i * TUNE_POINT_STRIDE;
        ring[at] = scratch[from]!;
        ring[at + 1] = scratch[from + 1]!;
        ring[at + 2] = scratch[from + 2]!;
        ring[at + 3] = scratch[from + 3]!;
        this.tuneCount++;
      }
      if (k < TUNE_WATCH_POINTS) break;
    }
  }

  /**
   * Copia `n` muestras de `src` a `dst` (desde `at`) SIN crear una vista.
   *
   * `dst.set(src.subarray(0, n))` es la forma corta, pero cada `subarray` es un
   * objeto NUEVO aunque no reserve memoria: en una mesa con inserts y envíos pre
   * salían 52 vistas por bloque (medido en la tarjeta 008), y a 48 kHz son unos
   * 19 500 objetos por segundo de basura en el hilo de audio. Con el bucle no se
   * aloca nada: `dst` y `src` ya existían, y 128 muestras se copian igual de
   * rápido (regla dura 2).
   */
  private copiar(dst: Float32Array, src: Float32Array, n: number, at = 0): void {
    for (let i = 0; i < n; i++) dst[at + i] = src[i]!;
  }

  /** Vuelca el clic de la cuenta atrás sobre la salida ya montada. */
  private mixCountIn(outL: Float32Array, outR: Float32Array, n: number): void {
    const buf = this.countInBuf;
    for (let i = 0; i < n; i++) {
      outL[i]! += buf[i]!;
      outR[i]! += buf[i]!;
    }
  }

  /**
   * Un array de `size` para el cuadro. Con `reuse`, el mismo cada vez para ese
   * sitio (`FRAME_…`) y ese tamaño. Del tamaño justo, y no una vista de otro
   * mayor: el puerto clona entero el buffer que hay detrás de una vista.
   */
  private frameArray(reuse: boolean, place: number, size: number): Float32Array {
    if (!reuse) return new Float32Array(size);
    const key = place * FRAME_SIZES + size;
    let out = this.frameArrays.get(key);
    if (out === undefined) {
      out = new Float32Array(size);
      this.frameArrays.set(key, out);
    }
    return out;
  }

  /** `frameArray` con las primeras `size` muestras de `src`. */
  private frameCopy(reuse: boolean, place: number, src: Float32Array, size: number): Float32Array {
    const out = this.frameArray(reuse, place, size);
    this.copiar(out, src, size);
    return out;
  }

  /**
   * El cuadro de medidores desde el anterior (y resetea los acumuladores).
   *
   * `reuse`: sus arrays son SIEMPRE los mismos, que se sobrescriben. Es lo que
   * hace el worklet, que lo manda por el puerto en el acto: `postMessage` copia
   * (clon estructurado) al llamarlo, así que el siguiente cuadro puede pisarlos.
   * Si no, cada cuadro reservaba los suyos en el hilo de audio: 192 KB/s con el
   * osciloscopio abierto y 770 KB/s grabando con efectos de entrada (PLG-35).
   * Sin `reuse` —tests, quien guarde cuadros— cada cuadro trae sus copias.
   */
  meterFrame(cpu = 0, reuse = false): MeterFrame {
    const ms = Math.max(1, this.meterSamples);
    const nt = this.trackSumSq.length;
    const masterPeaks = this.frameArray(reuse, FRAME_MASTER_PEAKS, 2);
    masterPeaks[0] = this.masterPeak[0]!;
    masterPeaks[1] = this.masterPeak[1]!;
    const peaks = this.frameCopy(reuse, FRAME_PEAKS, this.peaks, this.peaks.length);
    const rms = this.frameArray(reuse, FRAME_RMS, nt);
    for (let i = 0; i < nt; i++) rms[i] = Math.sqrt(this.trackSumSq[i]! / ms);
    const frame: MeterFrame = {
      peaks,
      rms,
      masterRms: [
        Math.sqrt(this.masterSumSq[0] / ms),
        Math.sqrt(this.masterSumSq[1] / ms),
      ],
      masterPeaks,
      mixLatency: this.outputLatency,
      positionBeats: this.posBeats,
      playing: this.playing,
      cpu,
      inputPeak: this.inputPeak,
    };

    const countInLeft = this.countInBeatsLeft;
    if (countInLeft > 0) frame.countInBeatsLeft = countInLeft;

    // Teclas que suenan. Solo las voces SIN soltar: una nota en release sigue
    // sonando un rato, pero su tecla ya no está pulsada y debe apagarse. El
    // dato viaja empaquetado (canal<<8 | key) para no alocar un objeto por voz
    // en cada frame de medidores.
    // Por índice: cada `for…of` es un iterador nuevo por cuadro (~5 KB/s).
    const voices = this.voices;
    let sounding = 0;
    for (let i = 0; i < voices.length; i++) if (!voices[i]!.released) sounding++;
    if (sounding > 0) {
      let notes = reuse ? this.frameNotes.get(sounding) : undefined;
      if (notes === undefined) {
        notes = new Uint16Array(sounding);
        if (reuse) this.frameNotes.set(sounding, notes);
      }
      let n = 0;
      for (let i = 0; i < voices.length; i++) {
        const v = voices[i]!;
        if (v.released) continue;
        const ch = v.voice.channelIndex;
        const key = Math.round(v.voice.key);
        // Empaquetado de 8+8 bits: lo que no cabe se descarta en vez de
        // encender la tecla de otro canal.
        if (ch < 0 || ch > 255 || key < 0 || key > 255) continue;
        notes[n++] = (ch << 8) | key;
      }
      if (n > 0) frame.notes = n === sounding ? notes : notes.slice(0, n);
    }
    if (this.scopeEnabled) {
      // Copia ordenada del anillo (lo más antiguo primero).
      const master = this.frameArray(reuse, FRAME_MASTER, 2048);
      for (let i = 0; i < 2048; i++) master[i] = this.masterRing[(this.masterPos + i) & 2047]!;
      if (this.scopeTrack === 0) frame.scope = master;
      else {
        const scope = this.frameArray(reuse, FRAME_SCOPE, 2048);
        for (let i = 0; i < 2048; i++) scope[i] = this.scopeRing[(this.scopePos + i) & 2047]!;
        frame.scope = scope;
        frame.master = master;
      }
    }
    // Pico por ruta: solo con enrutado declarado. Sin él, el número de
    // siempre (`inputPeak`) ya lo dice todo y mandar un array de uno sería
    // alocar por frame para nada.
    if (this.inputListening && this.routeCount > 0) {
      frame.inputPeaks = this.frameCopy(reuse, FRAME_INPUT_PEAKS, this.routePeak, this.routeCount);
    }
    if (this.inputCapture) {
      const limit = this.routeCount > 0 ? this.routeCount : 1;
      for (let r = 0; r < limit; r++) {
        if (this.routeCapture[r] !== 1) continue;
        const pos = this.inputCapPos[r]!;
        if (pos <= 0) continue;
        const place = FRAME_INPUT + r * 4;
        const left = this.frameCopy(reuse, place, this.inputCapL[r]!, pos);
        const right = this.frameCopy(reuse, place + 1, this.inputCapR[r]!, pos);
        this.inputCapPos[r] = 0;
        // La primera que grabe viaja ADEMÁS en el sitio de siempre (el mismo
        // Float32Array, sin copiar): quien graba un micro —y la calibración de
        // latencia— no tiene por qué saber que existen las rutas. Ese sitio es
        // SIEMPRE la cruda, también con efectos de entrada.
        if (frame.inputCaptureL === undefined) {
          frame.inputCaptureL = left;
          frame.inputCaptureR = right;
        }
        const chunk: InputCaptureChunk = { routeIndex: r, left, right, inputLatency: 0 };
        // La impresa, solo si en este frame hubo cadena de entrada activa: sin
        // ella la impresa sería la cruda y mandarla sería duplicar la toma.
        if (this.routePrinted[r] === 1) {
          const g = this.routeCount === 0 ? this.inputGain : this.routeGain[r]!;
          this.backfillPrinted(r, pos, g);
          chunk.printedL = this.frameCopy(reuse, place + 2, this.inputPrintL[r]!, pos);
          chunk.printedR = this.frameCopy(reuse, place + 3, this.inputPrintR[r]!, pos);
          chunk.inputLatency = this.routeLatency[r]!;
        }
        this.routePrinted[r] = 0;
        this.inputPrintPos[r] = 0;
        (frame.inputCaptures ??= []).push(chunk);
      }
    }
    // Medidor de afinación: los puntos nuevos desde el frame anterior, el más
    // antiguo primero.
    if (this.watchUnit !== null) {
      frame.tuneLatency = this.watchUnit.latency ?? 0;
      if (this.tuneCount > 0) {
        const tune = this.frameArray(reuse, FRAME_TUNE, this.tuneCount * TUNE_POINT_STRIDE);
        for (let k = 0; k < this.tuneCount; k++) {
          const from = ((this.tuneHead + k) % TUNE_RING_POINTS) * TUNE_POINT_STRIDE;
          for (let j = 0; j < TUNE_POINT_STRIDE; j++) tune[k * TUNE_POINT_STRIDE + j] = this.tuneRing[from + j]!;
        }
        frame.tune = tune;
        this.tuneHead = 0;
        this.tuneCount = 0;
      }
    }
    if (this.slotWatch.length > 0) this.slotFrame(frame, reuse);
    if (this.captureTrack >= 0 && this.capturePos > 0) {
      // Lo grabado desde el frame anterior, en bruto (la UI lo concatena).
      frame.captureL = this.frameCopy(reuse, FRAME_CAPTURE, this.captureL, this.capturePos);
      frame.captureR = this.frameCopy(reuse, FRAME_CAPTURE + 1, this.captureR, this.capturePos);
      this.capturePos = 0;
    }
    this.masterSumSq[0] = 0;
    this.masterSumSq[1] = 0;
    this.trackSumSq.fill(0);
    this.meterSamples = 0;
    return frame;
  }

  /** Lo de los efectos vigilados, en el cuadro. */
  private slotFrame(frame: MeterFrame, reuse: boolean): void {
    const points = this.frameArray(reuse, FRAME_SLOTS, SLOT_WATCH_MAX * SLOT_POINTS * SLOT_POINT_STRIDE);
    const live = this.frameArray(reuse, FRAME_SLOTS + 1, SLOT_WATCH_MAX * SLOT_LIVE);
    points.fill(0);
    live.fill(NaN);
    frame.slotIds = this.slotWatchIds;
    frame.slotPoints = points;
    frame.slotPointCount = 0;
    frame.slotLive = live;
    for (let k = 0; k < this.slotWatch.length; k++) {
      const meter = this.slotMeters[k]!;
      frame.slotPointCount = meter.drainPoints(points, k * SLOT_POINTS * SLOT_POINT_STRIDE);
      const fx = this.slotWatched[k]!;
      if (fx === null) continue;
      const keys = this.slotKeys[k]!;
      const params = fx.slot.params;
      for (let j = 0; j < keys.length && j < SLOT_LIVE; j++) live[k * SLOT_LIVE + j] = params[keys[j]!.key] ?? keys[j]!.default;
      if (fx.unit.readDetail !== undefined) {
        if (frame.slotDetail === undefined) {
          frame.slotDetail = this.frameArray(reuse, FRAME_SLOTS + 2, SLOT_WATCH_MAX * SLOT_DETAIL);
          frame.slotDetail.fill(NaN);
        }
        fx.unit.readDetail(frame.slotDetail, k * SLOT_DETAIL);
      }
      if (this.slotWatch[k]!.tap !== 0) {
        frame.slotTapA = this.frameArray(reuse, FRAME_SLOTS + 3, SLOT_TAP);
        frame.slotTapB = this.frameArray(reuse, FRAME_SLOTS + 4, SLOT_TAP);
        meter.readTaps(frame.slotTapA, frame.slotTapB);
      }
    }
  }

  /**
   * Suelta lo que las voces tengan prestado y las descarta.
   *
   * En vivo el kernel no muere nunca, pero el render offline crea uno por
   * export y lo tira al acabar — con voces todavía sonando la cola. Como el
   * pool de líneas de cuerda pulsada de Prisma es de módulo (compartido por
   * todos los kernels del proceso), un solo export lo dejaba a cero PARA
   * SIEMPRE: a partir de ahí las capas `pluck` caían al oscilador de tabla y
   * el proyecto sonaba distinto según cuántas veces hubieras exportado.
   */
  dispose(): void {
    for (const v of this.voices) v.voice.dispose();
    this.voices.length = 0;
    this.lastBorn.clear();
    this.effects.clear();
    this.inputUnits.clear();
    this.irInflight.clear();
  }
}

export type { FromKernel };

// ── Voz de plugin JS de instrumento ──────────────────────────────────────────

/**
 * Envuelve una instancia de `createInstrument(sampleRate)` como una voz más.
 * Cualquier excepción del código de usuario la deja muda PARA SIEMPRE y la da
 * por terminada (el kernel la recicla en el acto): el bloque se sigue
 * renderizando y el resto de la mezcla ni se entera, igual que el bypass de
 * los efectos.
 */
class PluginVoice extends Voice {
  private broken = false;
  // Scratch propio: el instrumento renderiza aquí y solo se suma al bus si la
  // salida es finita (ver render). Se reserva en el CONSTRUCTOR, no en el
  // primer render: el camino caliente no puede alocar (regla dura 2).
  private readonly scratchL = new Float32Array(MAX_BLOCK);
  private readonly scratchR = new Float32Array(MAX_BLOCK);

  constructor(
    channelIndex: number,
    key: number,
    order: number,
    private readonly inst: InstrumentInstance,
  ) {
    super(channelIndex, key, order);
  }

  override setLive({ params }: LiveChannel): void {
    if (this.broken) return;
    try {
      this.inst.setParams?.(params);
    } catch {
      this.broken = true;
    }
  }

  noteOff(): void {
    this.releasing = true;
    if (this.broken) return;
    try {
      this.inst.noteOff();
    } catch {
      this.broken = true;
    }
  }

  /**
   * Rueda de tono: se la pasa al instrumento si la sabe llevar. Si no, la voz
   * no se mueve — y no se disimula.
   */
  protected override retune(): void {
    if (this.broken) return;
    try {
      this.inst.setBend?.(this.bend);
    } catch {
      this.broken = true;
    }
  }

  /** Slide: sin API de glide en el contrato, lo más cercano es re-atacar. */
  override glideTo(key: number, velocity: number): void {
    super.glideTo(key, velocity);
    if (this.broken) return;
    try {
      this.inst.noteOn(key, velocity);
    } catch {
      this.broken = true;
    }
  }

  render(
    outL: Float32Array,
    outR: Float32Array,
    from: number,
    to: number,
    gainL: number,
    gainR: number,
  ): boolean {
    if (this.broken) return false;
    const sl = this.scratchL;
    const sr = this.scratchR;
    sl.fill(0, from, to);
    sr.fill(0, from, to);
    let ret: boolean;
    try {
      // El instrumento escribe en el scratch a ganancia 1; el gain se aplica al
      // sumar. Solo un `false` explícito mata la voz; si el plugin se olvida de
      // devolver nada se queda viva hasta que el robo de voces la recicle.
      ret = this.inst.render(sl, sr, from, to, 1, 1) !== false;
    } catch {
      this.broken = true;
      return false;
    }
    // Un solo NaN/Inf del instrumento envenenaría PARA SIEMPRE los estados IIR
    // de la cadena del canal y del master (igual que el scrub del camino de
    // efectos): se descarta el tramo y la voz pasa a bypass permanente.
    for (let i = from; i < to; i++) {
      if (!Number.isFinite(sl[i]!) || !Number.isFinite(sr[i]!)) {
        this.broken = true;
        return false;
      }
    }
    for (let i = from; i < to; i++) {
      outL[i]! += sl[i]! * gainL;
      outR[i]! += sr[i]! * gainR;
    }
    return ret;
  }
}

// ── EQ de strip ──────────────────────────────────────────────────────────────

/** Frecuencias fijas del EQ rápido de pista (shelf · campana · shelf). */
const EQ_LOW_HZ = 120;
const EQ_MID_HZ = 1000;
const EQ_MID_Q = 0.9;
const EQ_HIGH_HZ = 6000;

/**
 * EQ de 3 bandas por pista: dos shelves y una campana, en estéreo. Los
 * coeficientes se recalculan SOLO cuando cambia alguna ganancia (moverlos por
 * bloque con un LFO encima costaría más que filtrar).
 */
/** Orígenes del bloque para el bucle de clips de audio (ver `process`). */
const CLIP_BASES = new Float64Array(4);

/** Trabajo de `StripEq.process` (un solo hilo de audio; se usa y se suelta en la llamada). */
const STRIP_EQ_L = new Float64Array(MAX_BLOCK);
const STRIP_EQ_R = new Float64Array(MAX_BLOCK);

class StripEq {
  private lowL = new Biquad();
  private lowR = new Biquad();
  private midL = new Biquad();
  private midR = new Biquad();
  private highL = new Biquad();
  private highR = new Biquad();
  private readonly filters = [this.lowL, this.lowR, this.midL, this.midR, this.highL, this.highR];
  /** Últimas ganancias aplicadas [bajo, medio, alto] (NaN = ninguna). */
  private last = new Float64Array([NaN, NaN, NaN]);

  /**
   * Recibe la pista y no sus tres ganancias: se llama por bloque, y tres
   * números con decimales como argumentos de una llamada que no se inlina
   * eran tres HeapNumbers por bloque y pista con EQ (~11 KB/s).
   */
  update(track: CompiledMixerTrack, sr: number): void {
    // `+` delante: el campo de la pista llega sin tipo conocido, y comparar
    // «cualquier cosa» con un double obliga al JIT a empaquetar el double
    // para la comparación genérica. Con `+` los dos lados son números.
    const last = this.last;
    const lo = +track.eqLow;
    const md = +track.eqMid;
    const hi = +track.eqHigh;
    if (lo === last[0] && md === last[1] && hi === last[2]) return;
    last[0] = lo;
    last[1] = md;
    last[2] = hi;
    const low = last[0];
    const mid = last[1];
    const high = last[2];
    this.lowL.lowShelf(EQ_LOW_HZ, low, sr);
    this.lowR.copyFrom(this.lowL);
    this.midL.peaking(EQ_MID_HZ, mid, EQ_MID_Q, sr);
    this.midR.copyFrom(this.midL);
    this.highL.highShelf(EQ_HIGH_HZ, high, sr);
    this.highR.copyFrom(this.highL);
  }

  /**
   * Por bloques (`Biquad.processBlock`) y no con `tick` por muestra: tres
   * `tick` anidados no se inlinan todos, y cada uno que no se inlina
   * empaqueta su entrada y su salida en HeapNumbers nuevos (~3 MB/s con un
   * EQ de pista activo; ver `test/alloc-heap-v1.test.ts`). El resultado es
   * el mismo bit a bit: cada etapa ve la salida de la anterior en double
   * (el scratch es `Float64Array`), y solo se redondea a float32 al final,
   * igual que antes.
   */
  process(l: Float32Array, r: Float32Array, n: number): void {
    const sl = STRIP_EQ_L;
    const sr = STRIP_EQ_R;
    for (let i = 0; i < n; i++) {
      sl[i] = l[i]!;
      sr[i] = r[i]!;
    }
    this.lowL.processPair(this.lowR, sl, sr, 0, n);
    this.midL.processPair(this.midR, sl, sr, 0, n);
    this.highL.processPair(this.highR, sl, sr, 0, n);
    let sum = 0;
    for (let i = 0; i < n; i++) sum += sl[i]! + sr[i]!;
    if (!Number.isFinite(sum)) {
      // Como un efecto (`FxSlot.recover`): un NaN de una voz o de un sample se
      // quedaría en estos filtros, y la pista callada hasta reabrir el proyecto.
      for (let i = 0; i < this.filters.length; i++) this.filters[i]!.restart();
      copyAudio(l, l, n);
      copyAudio(r, r, n);
      return;
    }
    for (let i = 0; i < n; i++) {
      l[i] = sl[i]!;
      r[i] = sr[i]!;
    }
  }
}

// ── Curvas de tempo ──────────────────────────────────────────────────────────

/**
 * Entrada y salida de `automationValueAt`: `[1]` es el beat que se consulta y
 * `[0]` el valor que sale. Ni el beat entra como argumento ni el valor sale
 * como `number | null`: un número con decimales que cruza una llamada que no
 * se inlina se empaqueta en un HeapNumber nuevo, y `applyAutomation` la llama
 * por curva y por bloque (medido: ~12 KB/s por curva, ver
 * `test/alloc-heap-v1.test.ts`).
 */
const AUTO_VALUE = new Float64Array(2);

/**
 * Valor de una curva de automatización en el beat `AUTO_VALUE[1]` (en
 * `AUTO_VALUE[0]`), o false si la curva no cubre ese beat (antes de su inicio
 * o después de su última muestra). Es la misma interpolación lineal que aplica
 * `applyAutomation`, compartida para que la integral de
 * `secondsAtBeatRuntime` no tenga una segunda versión que se desincronice.
 */
function automationValueAt(a: CompiledAutomationEvent): boolean {
  const beat = AUTO_VALUE[1]!;
  if (a.activeStartBeat !== undefined && beat < a.activeStartBeat) return false;
  if (a.activeEndBeat !== undefined && beat >= a.activeEndBeat) return false;
  const rel = beat - a.startBeat;
  if (rel < 0) return false;
  const idx = rel / a.step;
  const i0 = Math.floor(idx);
  if (i0 >= a.values.length) return false;
  const jumps = a.jumps;
  if (jumps !== undefined) {
    // Un selector: la opción en la que está, sin pasar por las de en medio (DSP-33).
    let j = jumps.length - 2;
    while (j > 0 && jumps[j]! > beat + 1e-9) j -= 2;
    AUTO_VALUE[0] = jumps[j + 1]!;
    return true;
  }
  const i1 = Math.min(a.values.length - 1, i0 + 1);
  const frac = idx - i0;
  const v0 = a.values[i0]!;
  // `v0 + (v1 − v0)·f` y no `v0·(1−f) + v1·f`: en un tramo plano da `v0`
  // EXACTO, y la otra forma puede salir un ulp por encima o por debajo —lo
  // bastante para que la guarda de «no escribir si no cambia» (02-A1) viera
  // un cambio que no existe y rehiciera el `setParams` del efecto—. Sin rama
  // a propósito: una rama nueva en esta función tan caliente desoptimizaba al
  // tomarla por primera vez. Ningún fixture del golden lleva curvas (solo
  // LFOs, que no pasan por aquí), así que el cambio de redondeo no lo mueve.
  AUTO_VALUE[0] = v0 + (a.values[i1]! - v0) * frac;
  return true;
}

/**
 * Tempo del mapa de marcadores en `beat`. Antes del primer tramo vale el tempo
 * de ese primer tramo (extrapolación hacia atrás), igual que `secondsAtBeat`.
 */
function tempoAtBeatMap(
  map: readonly TempoSegment[] | undefined,
  beat: number,
  fallback: number,
  fromLeft = false,
): number {
  if (!map || map.length === 0) return fallback;
  let t = map[0]!.tempo;
  for (let i = 0; i < map.length; i++) {
    if (fromLeft ? map[i]!.beat < beat : map[i]!.beat <= beat + 1e-9) t = map[i]!.tempo;
    else break;
  }
  return t > 0 ? t : 1;
}

// ── Matemáticas de los LFOs ──────────────────────────────────────────────────

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Oscilador bipolar -1..1. Todas las formas arrancan en 0 subiendo (salvo la
 * cuadrada, que arranca arriba, y S&H, que es escalonada) para que cambiar de
 * forma no salte de valor.
 */
export function lfoWave(shape: number, cycles: number): number {
  const ph = cycles - Math.floor(cycles);
  switch (shape) {
    case 1: // triángulo
      return ph < 0.25 ? 4 * ph : ph < 0.75 ? 2 - 4 * ph : 4 * ph - 4;
    case 2: // sierra ascendente
      return 2 * ph - 1;
    case 3: // cuadrada
      return ph < 0.5 ? 1 : -1;
    case 4: // sample & hold (determinista por ciclo)
      return hashUnit(Math.floor(cycles)) * 2 - 1;
    default: // seno
      return Math.sin(2 * Math.PI * ph);
  }
}

/** Ruido reproducible 0..1 a partir de un entero (S&H sin estado). */
function hashUnit(n: number): number {
  let x = Math.imul(n | 0, 1103515245) + 12345;
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 2246822519) >>> 0;
  x = (x ^ (x >>> 13)) >>> 0;
  return x / 4294967295;
}

/** Ganancia de L y de R al empezar el bloque, y lo que suben por muestra, para `addCut`. Un solo hilo. */
const CUT_G = new Float64Array(4);

/**
 * Suma `src` a `dst` apagándose por `fade`, con la ganancia `CUT_G[side]`. Aparte y corta: `renderCut` corre unos bloques
 * por nota cortada, tarda en optimizarse, y mientras tanto este bucle dejaba ahí dentro 24 KB/s de basura.
 */
function addCut(dst: Float32Array, src: Float32Array, fade: Float64Array, from: number, to: number, first: number, side: number): void {
  const g0 = CUT_G[side]!;
  const step = CUT_G[side + 2]!;
  for (let i = from; i < to; i++) dst[i]! += src[i]! * fade[first + i]! * (g0 + step * (i + 1));
}

/** LUT norm→valor real con interpolación lineal (norm ya viene en 0..1). */
export function evalLut(lut: Float32Array, norm: number): number {
  const last = lut.length - 1;
  const x = clamp01(norm) * last;
  const i = Math.min(last - 1, Math.floor(x));
  const f = x - i;
  return lut[i]! * (1 - f) + lut[i + 1]! * f;
}

/**
 * Inversa de `evalLut`: valor real → norm 0..1. La LUT es monótona (todas las
 * curvas de parámetro lo son), así que basta una búsqueda binaria.
 */
export function invertLut(lut: Float32Array, value: number): number {
  const last = lut.length - 1;
  const lo = lut[0]!;
  const hi = lut[last]!;
  const asc = hi >= lo;
  if (asc ? value <= lo : value >= lo) return 0;
  if (asc ? value >= hi : value <= hi) return 1;
  let a = 0;
  let b = last;
  while (b - a > 1) {
    const mid = (a + b) >> 1;
    const v = lut[mid]!;
    if (asc ? v <= value : v >= value) a = mid;
    else b = mid;
  }
  const va = lut[a]!;
  const vb = lut[b]!;
  const span = vb - va;
  const f = span === 0 ? 0 : (value - va) / span;
  return (a + f) / last;
}
