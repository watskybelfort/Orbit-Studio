/**
 * Orbit Convolver: reverb por convolución con IR SINTÉTICA.
 *
 * Nada de archivos de IR: la respuesta se genera aquí (ruido con semilla fija
 * decayendo, filtrado y normalizado por energía), así el .orbit sigue siendo
 * autocontenido y dos renders del mismo proyecto dan el mismo WAV.
 *
 * La convolución es particionada por FFT con overlap-add y línea de retardo en
 * frecuencia (FDL). Las particiones NO son todas de 128: una cola de 8 s a 48 k
 * son 3000 particiones de 128 y eso no cabe en el hilo de audio. Se usan tres
 * etapas — 128, 1024 y 4096 — donde cada etapa cubre desplazamientos de la IR
 * mayores o iguales a su propio bloque, que es justo la condición para que su
 * latencia de bloque quede absorbida por el retardo que ya tiene esa parte de
 * la cola. La etapa de 128 arranca en el desplazamiento 0 y por eso procesa el
 * bloque actual en el acto (sin latencia interna).
 *
 * Medido (2026-12-17, máquina cargada con otros procesos; vale la comparación,
 * no el absoluto), 20 s de ruido a 48 kHz: media 0,20 ms por bloque con la
 * cola de 1,8 s y 0,32 ms con la de 8 s; p99 2,1 y 2,3 ms, sobre los 2,67 ms
 * que dura un quantum. El peor bloque sigue pasando del quantum cuando
 * cierran a la vez las etapas de 1024 y 4096 (dos pares de FFT de 2048 y
 * 8192 por canal en un solo bloque): repartir esas FFT o empaquetar L+R en una
 * sola FFT compleja cambia el redondeo, así que va con el golden (02-H2).
 */

import { Fft } from './fft';
import { Noise, TWO_PI } from './osc';

/** Bloque del kernel: la unidad con la que entra y sale el audio. */
export const CONV_BLOCK = 128;

/** Techo de la cola. Más allá el coste de memoria/CPU no compensa. */
export const MAX_IR_SECONDS = 8;

/** Etapas: [tamaño de bloque, nº de particiones]. La última crece con la IR. */
const STAGE_BLOCK_1 = 1024;
const STAGE_BLOCK_2 = 4096;
const STAGE_0_PARTS = STAGE_BLOCK_1 / CONV_BLOCK; // cubre [0, 1024)
const STAGE_1_PARTS = STAGE_BLOCK_2 / STAGE_BLOCK_1 - 1; // cubre [1024, 8192)

/**
 * Una etapa YA CALCULADA: su forma y los espectros de sus particiones de IR
 * (`parts` bloques de `block + 1` bins complejos, re/im intercalados). Es lo
 * caro de cambiar de IR —las FFT de toda la cola—, y es solo una función de
 * la IR, así que se puede hacer en otro hilo y mandarse transferida.
 */
export interface ConvStageSpec {
  block: number;
  parts: number;
  /** Desplazamiento de la IR que cubre la etapa. */
  offset: number;
  h: Float32Array;
}

/** Una IR estéreo ya partida en etapas, lista para `OrbitConvolver.install`. */
export interface ConvolverIrSpec {
  /** Muestras de la IR (lo que dura su cola). */
  length: number;
  l: ConvStageSpec[];
  r: ConvStageSpec[];
}

/** La forma de las etapas para una IR de `len` muestras. */
function stageLayout(len: number): { block: number; parts: number; offset: number }[] {
  const out: { block: number; parts: number; offset: number }[] = [];
  if (len <= 0) return out;
  out.push({ block: CONV_BLOCK, parts: Math.min(STAGE_0_PARTS, Math.ceil(len / CONV_BLOCK)), offset: 0 });
  if (len > STAGE_BLOCK_1) {
    const p1 = Math.min(STAGE_1_PARTS, Math.ceil((len - STAGE_BLOCK_1) / STAGE_BLOCK_1));
    out.push({ block: STAGE_BLOCK_1, parts: p1, offset: STAGE_BLOCK_1 });
  }
  if (len > STAGE_BLOCK_2) {
    out.push({ block: STAGE_BLOCK_2, parts: Math.ceil((len - STAGE_BLOCK_2) / STAGE_BLOCK_2), offset: STAGE_BLOCK_2 });
  }
  return out;
}

/**
 * Los espectros de una IR mono, partición a partición, cediendo el paso
 * (`yield`) tras cada una: quien llama decide cuántas hace por tarea. Los
 * números son los mismos se hagan de golpe o a trozos (mismas FFT, mismo
 * orden): la vía síncrona y la del hilo de la UI dan la misma IR bit a bit.
 */
function* stageSpectra(ir: Float32Array, length: number): Generator<void, ConvStageSpec[], void> {
  const len = Math.min(length, ir.length);
  const specs: ConvStageSpec[] = [];
  for (const { block, parts, offset } of stageLayout(len)) {
    const size = block * 2;
    const bins = block + 1;
    const stride = bins * 2;
    const fft = new Fft(size);
    const workRe = new Float32Array(size);
    const workIm = new Float32Array(size);
    const h = new Float32Array(parts * stride);
    // Espectro de cada partición de la IR (mitad alta rellena a cero: es lo
    // que convierte la convolución circular de la FFT en lineal).
    for (let k = 0; k < parts; k++) {
      const start = offset + k * block;
      workRe.fill(0);
      workIm.fill(0);
      const count = Math.min(block, Math.max(0, len - start));
      for (let j = 0; j < count; j++) workRe[j] = ir[start + j]!;
      fft.forward(workRe, workIm);
      const base = k * stride;
      for (let b = 0; b < bins; b++) {
        h[base + b * 2] = workRe[b]!;
        h[base + b * 2 + 1] = workIm[b]!;
      }
      yield;
    }
    specs.push({ block, parts, offset, h });
  }
  return specs;
}

function runToEnd<T>(it: Generator<void, T, void>): T {
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

// ── Una etapa de la convolución particionada ─────────────────────────────────

/**
 * Convoluciona el trozo de IR [offset, offset + parts*block) con la entrada.
 * Guarda solo la mitad hermítica del espectro (la entrada es real): la mitad
 * superior se reconstruye por simetría antes de la IFFT.
 */
class ConvStage {
  readonly block: number;
  readonly parts: number;
  private readonly fft: Fft;
  private readonly size: number = 0; // tamaño FFT = 2 * block
  private readonly bins: number = 0; // block + 1 bins útiles
  private readonly stride: number = 0; // bins * 2 (re/im intercalados)
  private readonly h: Float32Array; // espectros de las particiones de la IR
  private readonly fdl: Float32Array; // espectros de los bloques de entrada
  private readonly workRe: Float32Array;
  private readonly workIm: Float32Array;
  private readonly inBuf: Float32Array; // acumulador de entrada del bloque
  /** Los bits de `inBuf`, para ver en una pasada si el bloque es todo +0. */
  private readonly inBits: Uint32Array;
  /** 1/N de la IFFT, aplicado en el overlap-add (ver `compute`). */
  private readonly invN: number;
  private readonly emit: Float32Array; // salida lista de la etapa
  private readonly carry: Float32Array; // segunda mitad del overlap-add
  private readonly accRe: Float32Array; // suma parcial de X[m-k]·H[k], k>=1
  private readonly accIm: Float32Array;
  /** Particiones que se acumulan por cada sub-bloque de 128 muestras. */
  private readonly perSub: number = 0;
  /** true solo para la etapa que empieza en el desplazamiento 0. */
  private readonly immediate: boolean;
  private head: number = 0;
  private pos = 0;
  private macCursor = 0;

  constructor(spec: ConvStageSpec) {
    this.block = spec.block;
    this.parts = spec.parts;
    const block = this.block;
    this.size = block * 2;
    this.bins = block + 1;
    this.stride = this.bins * 2;
    this.fft = new Fft(this.size);
    // Los espectros de la IR llegan hechos (`stageSpectra`): pueden venir de
    // otro hilo (`convolverIrSteps`), y así construir la etapa en el hilo de
    // audio es solo reservar sus buffers de trabajo, sin una sola FFT.
    this.h = spec.h;
    this.fdl = new Float32Array(this.parts * this.stride);
    this.workRe = new Float32Array(this.size);
    this.workIm = new Float32Array(this.size);
    this.inBuf = new Float32Array(block);
    this.inBits = new Uint32Array(this.inBuf.buffer);
    this.invN = 1 / this.size;
    this.emit = new Float32Array(block);
    this.carry = new Float32Array(block);
    this.accRe = new Float32Array(this.bins);
    this.accIm = new Float32Array(this.bins);
    this.perSub = Math.max(1, Math.ceil(((this.parts - 1) * CONV_BLOCK) / block));
    this.immediate = spec.offset === 0;
    this.head = this.parts - 1;
  }

  /** Suma su aportación de CONV_BLOCK muestras sobre `out`. Sin alocar. */
  process(x: Float32Array, out: Float32Array): void {
    if (this.immediate) {
      // Etapa de cabeza: el bloque que acaba de entrar ya sale en este mismo
      // bloque, por eso el efecto no añade latencia propia.
      for (let i = 0; i < CONV_BLOCK; i++) this.inBuf[i] = x[i]!;
      this.spreadMac();
      this.compute();
      for (let i = 0; i < CONV_BLOCK; i++) out[i] = out[i]! + this.emit[i]!;
      return;
    }
    // Etapas de cola: emiten lo calculado al cerrar su bloque anterior; ese
    // desfase de un bloque es justo el desplazamiento de IR que cubren.
    const p = this.pos;
    for (let i = 0; i < CONV_BLOCK; i++) {
      out[i] = out[i]! + this.emit[p + i]!;
      this.inBuf[p + i] = x[i]!;
    }
    this.pos = p + CONV_BLOCK;
    this.spreadMac();
    if (this.pos >= this.block) {
      this.pos = 0;
      this.compute();
    }
  }

  /**
   * Reparte las multiplicaciones de las particiones viejas por los sub-bloques
   * de 128. Se puede porque sus espectros ya estaban en la FDL desde el cierre
   * anterior: solo la partición 0 necesita el bloque que acaba de entrar. Sin
   * esto, el cierre de la etapa larga se comía de golpe varias veces el
   * presupuesto de un quantum y eso es un corte de audio.
   */
  private spreadMac(): void {
    const parts = this.parts;
    if (parts <= 1) return;
    const { bins, stride, h, fdl, accRe, accIm } = this;
    let j = this.macCursor;
    const end = Math.min(parts - 1, j + this.perSub);
    for (; j < end; j++) {
      const xo = ((this.head - j + parts) % parts) * stride;
      const ho = (j + 1) * stride;
      for (let b = 0; b < bins; b++) {
        const xr = fdl[xo + b * 2]!;
        const xi = fdl[xo + b * 2 + 1]!;
        const hr = h[ho + b * 2]!;
        const hi = h[ho + b * 2 + 1]!;
        accRe[b] = accRe[b]! + xr * hr - xi * hi;
        accIm[b] = accIm[b]! + xr * hi + xi * hr;
      }
    }
    this.macCursor = j;
  }

  private compute(): void {
    const { size, bins, stride, block, h, fdl, workRe, workIm, accRe, accIm } = this;
    // 1) Espectro del bloque de entrada → primera posición de la FDL.
    workRe.set(this.inBuf);
    workRe.fill(0, block);
    workIm.fill(0);
    // Un bloque de entrada todo a +0 (silencio entre golpes, la cola vieja que
    // sigue sonando con entrada a cero tras cambiar de IR) tiene espectro todo
    // +0: la FFT de ceros positivos no produce otra cosa (cada mariposa suma
    // y resta +0 y −0 que dan +0), así que se salta y los bits son los mismos.
    // Se miran los BITS y no `=== 0`: un −0 sí podría dejar algún −0.
    if (!this.silentIn()) this.fft.forward(workRe, workIm);
    this.head = (this.head + 1) % this.parts;
    const base = this.head * stride;
    for (let b = 0; b < bins; b++) {
      fdl[base + b * 2] = workRe[b]!;
      fdl[base + b * 2 + 1] = workIm[b]!;
    }
    // 2) Solo falta la partición 0 (la única que usa el bloque recién entrado):
    // el resto de la suma ya viene repartida en el acumulador.
    for (let b = 0; b < bins; b++) {
      const xr = workRe[b]!;
      const xi = workIm[b]!;
      const hr = h[b * 2]!;
      const hi = h[b * 2 + 1]!;
      accRe[b] = accRe[b]! + xr * hr - xi * hi;
      accIm[b] = accIm[b]! + xr * hi + xi * hr;
    }
    for (let b = 0; b < bins; b++) {
      workRe[b] = accRe[b]!;
      workIm[b] = accIm[b]!;
    }
    accRe.fill(0);
    accIm.fill(0);
    this.macCursor = 0;
    // 3) Espejo hermítico (bins 0..block salen del acumulador, el resto por
    // simetría) y vuelta al tiempo.
    for (let b = 1; b < block; b++) {
      workRe[size - b] = workRe[b]!;
      workIm[size - b] = -workIm[b]!;
    }
    // 4) IFFT sin escalar y overlap-add con el 1/N dentro: una pasada menos
    // sobre 2·N y solo la parte real (la imaginaria se tiraba). `fround`
    // reproduce el redondeo a float32 de la pasada de escalado de antes, así
    // que los bits salen iguales que con `inverse` (02-H2).
    this.fft.inverseUnscaled(workRe, workIm);
    const inv = this.invN;
    for (let j = 0; j < block; j++) {
      this.emit[j] = Math.fround(workRe[j]! * inv) + this.carry[j]!;
      this.carry[j] = workRe[block + j]! * inv;
    }
  }

  /** ¿`inBuf` es todo +0? (bits a cero; sin alocar). */
  private silentIn(): boolean {
    const bits = this.inBits;
    for (let i = 0; i < bits.length; i++) if (bits[i] !== 0) return false;
    return true;
  }

  clear(): void {
    this.fdl.fill(0);
    this.emit.fill(0);
    this.carry.fill(0);
    this.inBuf.fill(0);
    this.accRe.fill(0);
    this.accIm.fill(0);
    this.pos = 0;
    this.macCursor = 0;
    this.head = this.parts - 1;
  }
}

// ── Convolución mono ─────────────────────────────────────────────────────────

/** Convolucionador mono por particiones. Consume y produce bloques de 128. */
export class PartitionedConvolver {
  private stages: ConvStage[] = NO_STAGES;

  /** Carga la IR y reconstruye las etapas. Asigna: NUNCA desde process(). */
  setIr(ir: Float32Array, length: number): void {
    this.setStages(runToEnd(stageSpectra(ir, length)));
  }

  /** Etapas ya calculadas (ver `ConvStageSpec`). Asigna sus buffers de trabajo: fuera de process(). */
  setStages(specs: readonly ConvStageSpec[]): void {
    this.stages = specs.length === 0 ? NO_STAGES : specs.map((spec) => new ConvStage(spec));
  }

  /** Suelta la IR y su memoria (sin alocar: se queda con la lista vacía compartida). */
  release(): void {
    this.stages = NO_STAGES;
  }

  get active(): boolean {
    return this.stages.length > 0;
  }

  /** `inBuf` y `out` deben ser arrays distintos de CONV_BLOCK muestras. */
  processBlock(inBuf: Float32Array, out: Float32Array): void {
    out.fill(0, 0, CONV_BLOCK);
    for (let s = 0; s < this.stages.length; s++) {
      this.stages[s]!.process(inBuf, out);
    }
  }

  clear(): void {
    for (let s = 0; s < this.stages.length; s++) this.stages[s]!.clear();
  }
}

const NO_STAGES: ConvStage[] = [];

// ── IR sintética ─────────────────────────────────────────────────────────────

/** Semillas fijas y distintas por canal: eso descorrelaciona L/R. */
const IR_SEED_L = 0x51a9b3;
const IR_SEED_R = 0x2c7d61;

/** Reflexiones tempranas por canal (más de estas ya suena a flanger). */
const ER_TAPS = 7;

function renderIrChannel(
  out: Float32Array,
  sr: number,
  size: number,
  rt60: number,
  damp: number,
  seed: number,
): void {
  const n = out.length;
  const noise = new Noise(seed);
  const jitter = new Noise(seed ^ 0x5bf03635);
  // -60 dB justo al cumplirse `decay`: eso es la RT60 de la sala.
  const decayPerSample = Math.exp(-6.907755 / Math.max(1, rt60 * sr));
  // La energía no entra de golpe: una sala grande tarda más en difundirse.
  const build = Math.max(1, Math.floor(sr * (0.004 + 0.055 * size)));
  // damp=0 deja pasar hasta 20 kHz, damp=1 cierra en 400 Hz.
  const fcOpen = Math.min(sr * 0.45, 400 * Math.pow(50, 1 - damp));
  // Reflexiones tempranas: taps discretos con espaciado NO armónico (si fueran
  // periódicos sonarían a peine) que entran en la misma cadena que la cola, así
  // comparten envolvente y damping. `size` los aleja: es la sensación de sala.
  const first = 0.004 + 0.026 * size;
  const erIdx = new Int32Array(ER_TAPS);
  const erGain = new Float32Array(ER_TAPS);
  let erPos = 0;
  for (let j = 0; j < ER_TAPS; j++) {
    const gap = first * (0.7 + 0.5 * j) * (1 + jitter.tick() * 0.3);
    erPos += Math.max(1, Math.round(gap * sr));
    erIdx[j] = erPos;
    // Polaridad alterna: dos paredes seguidas no devuelven el mismo signo.
    erGain[j] = 2.6 * Math.pow(0.74, j) * (j % 2 === 0 ? 1 : -1);
  }
  let tap = 0;
  let env = 1;
  let lp = 0;
  let coef = 1 - Math.exp((-TWO_PI * fcOpen) / sr);
  for (let i = 0; i < n; i++) {
    // El corte cae con la cola: los agudos de una sala mueren antes que los
    // graves. Se recalcula cada 64 muestras (esto es construcción, no audio).
    if ((i & 63) === 0) {
      const fc = fcOpen * (0.35 + 0.65 * env);
      coef = 1 - Math.exp((-TWO_PI * fc) / sr);
    }
    const grow = i < build ? i / build : 1;
    let src = noise.tick() * grow * grow;
    if (tap < ER_TAPS && erIdx[tap]! === i) {
      src += erGain[tap]!;
      tap++;
    }
    lp += coef * (src * env - lp);
    out[i] = lp;
    env *= decayPerSample;
  }
  // Bloqueo de DC: el ruido con envolvente arrastra offset y eso se oiría como
  // un golpe de subgraves en cada disparo del reverb.
  const hc = Math.exp((-TWO_PI * 22) / sr);
  let prevIn = 0;
  let prevOut = 0;
  for (let i = 0; i < n; i++) {
    const x = out[i]!;
    prevOut = hc * (prevOut + x - prevIn);
    prevIn = x;
    out[i] = prevOut;
  }
  // Normalización por ENERGÍA (no por pico): así el nivel del wet no depende
  // del decay ni de dónde caiga el pico aleatorio de la cola.
  let energy = 0;
  for (let i = 0; i < n; i++) energy += out[i]! * out[i]!;
  if (energy > 1e-20) {
    const g = 1 / Math.sqrt(energy);
    for (let i = 0; i < n; i++) out[i] = out[i]! * g;
  }
}

/**
 * IR estéreo sintética. Cada canal queda con energía 1 (suma de cuadrados),
 * que es lo que mantiene el wet al nivel del dry sea cual sea la cola.
 */
export function buildSyntheticIr(
  sr: number,
  size: number,
  decay: number,
  damp: number,
): { l: Float32Array; r: Float32Array } {
  const rt60 = Math.min(MAX_IR_SECONDS, Math.max(0.05, decay));
  const len = Math.max(CONV_BLOCK, Math.round(rt60 * sr));
  const l = new Float32Array(len);
  const r = new Float32Array(len);
  const sz = Math.min(1, Math.max(0, size));
  const dp = Math.min(1, Math.max(0, damp));
  renderIrChannel(l, sr, sz, rt60, dp, IR_SEED_L);
  renderIrChannel(r, sr, sz, rt60, dp, IR_SEED_R);
  return { l, r };
}

/**
 * La IR sintética YA PARTIDA en etapas, a trozos: un `yield` tras cada canal
 * de IR y tras cada partición. Es lo que corre en el hilo de la UI
 * (`render/convolver-ir.ts`) para que el hilo de audio no haga nunca esas
 * FFT. `size`, `decay` y `damp` son los ya redondeados a la rejilla.
 */
export function* convolverIrSteps(
  sr: number,
  size: number,
  decay: number,
  damp: number,
): Generator<void, ConvolverIrSpec, void> {
  const rt60 = Math.min(MAX_IR_SECONDS, Math.max(0.05, decay));
  const len = Math.max(CONV_BLOCK, Math.round(rt60 * sr));
  const sz = Math.min(1, Math.max(0, size));
  const dp = Math.min(1, Math.max(0, damp));
  const l = new Float32Array(len);
  renderIrChannel(l, sr, sz, rt60, dp, IR_SEED_L);
  yield;
  const r = new Float32Array(len);
  renderIrChannel(r, sr, sz, rt60, dp, IR_SEED_R);
  yield;
  const sl = yield* stageSpectra(l, len);
  const sr2 = yield* stageSpectra(r, len);
  return { length: len, l: sl, r: sr2 };
}

/** Lo mismo, de una vez (render offline, tests, y el hilo de audio si nadie se lo sirve). */
export function buildConvolverIr(sr: number, size: number, decay: number, damp: number): ConvolverIrSpec {
  return runToEnd(convolverIrSteps(sr, size, decay, damp));
}

/** Lo que el kernel pide para un Convolver: su IR, con la rejilla ya aplicada. */
export interface ConvolverIrRequest {
  /** Id de la petición (el kernel la casa con su convolver al volver). */
  id: number;
  /** Id del convolver: dos peticiones del mismo, solo vale la última. */
  conv: number;
  /** Versión de los params del convolver al pedir: una respuesta vieja se tira. */
  seq: number;
  sr: number;
  size: number;
  decay: number;
  damp: number;
}

// ── Buzón de IR (02-H1) ──────────────────────────────────────────────────────
//
// Cambiar `size`/`decay`/`damp` del Convolver regeneraba la IR y TODAS sus
// FFT dentro del hilo de audio: de 47 a 227 ms por paso de la perilla (de 18
// a 85 quanta sin audio), y cada paso cortaba en seco la cola que sonaba.
//
// En modo asíncrono (lo enciende el worklet), `OrbitConvolver.set` ya no
// construye nada: deja el convolver en este buzón, el kernel lo convierte en
// una petición (`takeConvolverIrRequests`), el hilo de la UI la calcula a
// trozos y la devuelve (`convolverIr`). Mientras llega, suena la IR anterior.
// Fuera del worklet (render offline, tests) el modo es síncrono, como
// siempre: el render sigue siendo determinista y el golden no se mueve.

let irAsync = false;
const IR_OUTBOX: OrbitConvolver[] = [];
let nextConvId = 1;

/** El worklet lo enciende: a partir de ahí las IR se piden, no se construyen aquí. */
export function setConvolverIrAsync(on: boolean): void {
  irAsync = on;
}

/** ¿Algún convolver espera IR? Getter sin alocar, para mirarlo desde process(). */
export function convolverIrPending(): boolean {
  return IR_OUTBOX.length > 0;
}

/** Vacía el buzón (lo llama el kernel). Un evento: aloca la lista. */
export function drainConvolverIrOutbox(): OrbitConvolver[] {
  const out = IR_OUTBOX.slice();
  IR_OUTBOX.length = 0;
  for (const c of out) c.queued = false;
  return out;
}

/**
 * Cuánto sigue sonando la IR vieja tras cambiar de IR: su longitud más el
 * retraso de la etapa larga (lo que aún tiene a medio emitir).
 */
const TAIL_SLACK = STAGE_BLOCK_2 + CONV_BLOCK;
/** Fundido de salida de una cola vieja que hay que soltar antes de tiempo. */
const DIE_BLOCKS = 8;

// ── Reverb de convolución estéreo ────────────────────────────────────────────

/**
 * Envuelve dos convolucionadores (uno por canal, IRs descorrelacionadas) con
 * predelay y width. Devuelve SOLO el wet: el dry/wet lo mezcla el kernel.
 * Introduce 128 muestras de latencia (2.7 ms a 48 k) porque necesita el bloque
 * completo; en un reverb eso es predelay de más, inaudible.
 */
export class OrbitConvolver {
  /**
   * Tres pares de convolucionadores que rotan: `cur` recibe la entrada; `tail`
   * es la IR anterior, que sigue sonando con entrada a CERO hasta agotar su
   * cola; `dying`, una cola aún más vieja que hubo que soltar antes de tiempo
   * y se va en un fundido corto. Cambiar de IR así no corta nada: lo que entró
   * antes del cambio reverbera con la sala vieja y lo de después con la nueva,
   * que es lo que haría una sala de verdad (y la suma es continua).
   */
  private curL = new PartitionedConvolver();
  private curR = new PartitionedConvolver();
  private tailL = new PartitionedConvolver();
  private tailR = new PartitionedConvolver();
  private dyingL = new PartitionedConvolver();
  private dyingR = new PartitionedConvolver();
  private tailLeft = 0;
  private dyingLeft = 0;
  private hasIr = false;
  /** Muestras de la IR de `cur`: lo que dura su cola cuando pase a `tail`. */
  private irLength = 0;
  private readonly zero = new Float32Array(CONV_BLOCK);
  private readonly tmpL = new Float32Array(CONV_BLOCK);
  private readonly tmpR = new Float32Array(CONV_BLOCK);
  private readonly inL = new Float32Array(CONV_BLOCK);
  private readonly inR = new Float32Array(CONV_BLOCK);
  private readonly outL = new Float32Array(CONV_BLOCK);
  private readonly outR = new Float32Array(CONV_BLOCK);
  /** Predelay propio: cambiarlo no obliga a regenerar la IR. */
  private readonly preL: Float32Array;
  private readonly preR: Float32Array;
  private preIdx = 0;
  private preSamples = 0;
  private fill = 0;
  private width = 1;
  private lastSize = -1;
  private lastDecay = -1;
  private lastDamp = -1;
  /** Identidad para el buzón de IR (ver `setConvolverIrAsync`). */
  readonly convId = nextConvId++;
  /** Versión de los params de la IR: sube con cada cambio. */
  seq = 0;
  /** Ya está en el buzón (no se mete dos veces). */
  queued = false;

  constructor(private readonly sr: number) {
    const maxPre = Math.max(2, Math.ceil(0.25 * sr) + 1);
    this.preL = new Float32Array(maxPre);
    this.preR = new Float32Array(maxPre);
  }

  /**
   * size/damp/width 0..1, decay en segundos, predelay en segundos.
   * La IR solo se regenera si cambia algo que la define, y esos tres valores se
   * redondean a una rejilla: construir la IR cuesta las FFTs de toda la cola, y
   * si alguien automatiza `decay` esto se llamaría en cada bloque. El paso de la
   * rejilla (1/32 y 50 ms) queda por debajo de lo que se oye.
   */
  set(size: number, decay: number, damp: number, predelay: number, width: number): void {
    const sz = Math.round(size * 32) / 32;
    const dc = Math.round(decay * 20) / 20;
    const dp = Math.round(damp * 32) / 32;
    if (sz !== this.lastSize || dc !== this.lastDecay || dp !== this.lastDamp) {
      this.lastSize = sz;
      this.lastDecay = dc;
      this.lastDamp = dp;
      this.seq++;
      if (irAsync) {
        // Se pide al hilo de la UI; mientras llega, suena la IR que hay.
        if (!this.queued) {
          this.queued = true;
          IR_OUTBOX.push(this);
        }
      } else {
        this.install(buildConvolverIr(this.sr, sz, dc, dp));
      }
    }
    this.width = Math.min(1, Math.max(0, width));
    this.preSamples = Math.min(
      this.preL.length - 1,
      Math.max(0, Math.floor(predelay * this.sr)),
    );
  }

  /** La petición de IR para los params vigentes (la arma el kernel con su id). */
  irRequest(id: number): ConvolverIrRequest {
    return {
      id,
      conv: this.convId,
      seq: this.seq,
      sr: this.sr,
      size: this.lastSize,
      decay: this.lastDecay,
      damp: this.lastDamp,
    };
  }

  /**
   * Pone una IR ya partida. La primera entra tal cual; las siguientes dejan
   * la anterior sonando su cola con entrada a cero (`tail`). Asigna los
   * buffers de trabajo de las etapas: entre bloques, nunca desde process().
   */
  install(spec: ConvolverIrSpec): void {
    if (!this.hasIr) {
      this.curL.setStages(spec.l);
      this.curR.setStages(spec.r);
      this.irLength = spec.length;
      this.hasIr = true;
      return;
    }
    if (this.tailLeft > 0) {
      // Ya había una cola sonando: se va en un fundido corto. Si además
      // quedaba otra muriendo (tres cambios en ~20 ms), esa se suelta ya.
      const dl = this.dyingL;
      const dr = this.dyingR;
      dl.release();
      dr.release();
      this.dyingL = this.tailL;
      this.dyingR = this.tailR;
      this.dyingLeft = DIE_BLOCKS;
      this.tailL = dl;
      this.tailR = dr;
    }
    const tl = this.tailL;
    const tr = this.tailR;
    this.tailL = this.curL;
    this.tailR = this.curR;
    this.tailLeft = this.irLength + TAIL_SLACK;
    tl.setStages(spec.l);
    tr.setStages(spec.r);
    this.curL = tl;
    this.curR = tr;
    this.irLength = spec.length;
  }

  /** Escribe el wet sobre l/r. Cero alocaciones. */
  process(l: Float32Array, r: Float32Array, n: number): void {
    const pre = this.preL.length;
    const w1 = this.width / 2 + 0.5;
    const w2 = (1 - this.width) / 2;
    for (let i = 0; i < n; i++) {
      // Escribir ANTES de leer: con predelay 0 hay que devolver la muestra de
      // ahora, no dar una vuelta entera al anillo.
      this.preL[this.preIdx] = l[i]!;
      this.preR[this.preIdx] = r[i]!;
      const rd = (this.preIdx - this.preSamples + pre) % pre;
      const dl = this.preL[rd]!;
      const dr = this.preR[rd]!;
      this.preIdx = (this.preIdx + 1) % pre;

      const f = this.fill;
      this.inL[f] = dl;
      this.inR[f] = dr;
      const wl = this.outL[f]!;
      const wr = this.outR[f]!;
      l[i] = wl * w1 + wr * w2;
      r[i] = wr * w1 + wl * w2;
      this.fill = f + 1;
      if (this.fill >= CONV_BLOCK) {
        this.fill = 0;
        this.curL.processBlock(this.inL, this.outL);
        this.curR.processBlock(this.inR, this.outR);
        if (this.tailLeft > 0) this.runTail();
        if (this.dyingLeft > 0) this.runDying();
      }
    }
  }

  /** La IR anterior, con entrada a cero, suma su cola hasta agotarla. */
  private runTail(): void {
    const tl = this.tmpL;
    const tr = this.tmpR;
    this.tailL.processBlock(this.zero, tl);
    this.tailR.processBlock(this.zero, tr);
    const ol = this.outL;
    const or = this.outR;
    for (let j = 0; j < CONV_BLOCK; j++) {
      ol[j] = ol[j]! + tl[j]!;
      or[j] = or[j]! + tr[j]!;
    }
    this.tailLeft -= CONV_BLOCK;
    if (this.tailLeft <= 0) {
      this.tailLeft = 0;
      this.tailL.release();
      this.tailR.release();
    }
  }

  /** Una cola vieja soltada antes de tiempo: se va en `DIE_BLOCKS` bloques. */
  private runDying(): void {
    const tl = this.tmpL;
    const tr = this.tmpR;
    this.dyingL.processBlock(this.zero, tl);
    this.dyingR.processBlock(this.zero, tr);
    const ol = this.outL;
    const or = this.outR;
    const total = DIE_BLOCKS * CONV_BLOCK;
    const done = (DIE_BLOCKS - this.dyingLeft) * CONV_BLOCK;
    for (let j = 0; j < CONV_BLOCK; j++) {
      const g = 1 - (done + j + 1) / total;
      ol[j] = ol[j]! + tl[j]! * g;
      or[j] = or[j]! + tr[j]! * g;
    }
    this.dyingLeft--;
    if (this.dyingLeft <= 0) {
      this.dyingL.release();
      this.dyingR.release();
    }
  }

  clear(): void {
    this.curL.clear();
    this.curR.clear();
    this.tailL.release();
    this.tailR.release();
    this.dyingL.release();
    this.dyingR.release();
    this.tailLeft = 0;
    this.dyingLeft = 0;
    this.preL.fill(0);
    this.preR.fill(0);
    this.outL.fill(0);
    this.outR.fill(0);
    this.preIdx = 0;
    this.fill = 0;
  }
}
