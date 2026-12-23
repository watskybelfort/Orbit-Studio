/**
 * Voz de Orbit Prisma — el instrumento grande de presets.
 *
 * El kernel NO conoce la librería de sonidos: recibe las capas ya resueltas
 * (`PrismaDef`) y con eso construye la voz, igual que con Nova. Así un preset
 * nuevo no obliga a tocar el motor.
 *
 * Estructura de una voz:
 *
 *   capa 1 ─┐ (n unísonos, cada uno con su detune y su pan)
 *   capa 2 ─┼─→ filtro común (LP/HP/BP/Notch con envolvente y keytrack)
 *   capa 3 ─┤   → drive → tono (graves/agudos) → nivel/pan → salida
 *   capa 4 ─┘
 *
 * Cada capa lleva SU envolvente de amplitud (la del canal escalada por los
 * multiplicadores del preset) y la voz entera comparte la envolvente de
 * modulación y un LFO. Los dos pueden apuntar a tono, cutoff, nivel, wave o
 * pan, que es lo que hace que un mismo montaje de capas dé sonidos distintos.
 *
 * Reglas de la casa que se respetan aquí:
 * - Cero `Math.random()`: el ruido y las fases "aleatorias" salen de un hash
 *   del número de nota, así dos renders del mismo proyecto son idénticos.
 * - Las tablas de onda se calculan UNA vez al cargar el módulo, no por nota.
 * - Las líneas de retardo de la cuerda pulsada vienen de un pool preasignado:
 *   una nota no aloca 10 KB de buffer en mitad del bloque de audio.
 */

import { ADSR } from './env';
import { Biquad, GUARDED_RES, SVF } from './filters';
import { TWO_PI } from './osc';
import { LiveParam } from './live-param';
import { DspVoice, type LiveChannel, type VoiceContext } from './voice-base';

// ── Contrato con el compilador ───────────────────────────────────────────────

/** Capa de un preset ya resuelta para el kernel (espejo de PrismaLayer). */
export interface PrismaLayerDef {
  engine: string;
  wave: number;
  level: number;
  pan: number;
  semi: number;
  fine: number;
  attackMul: number;
  decayMul: number;
  releaseMul: number;
  sustainAdd: number;
  cutoffOct: number;
  keyLo: number;
  keyHi: number;
  velTrack: number;
  phase: number;
  params: Record<string, number>;
}

/** Macro del preset: qué mueve, en qué capa (-1 = el canal) y entre qué valores. */
export interface PrismaMacroDef {
  targets: { layer: number; param: string; min: number; max: number }[];
  /**
   * Lo que vale la macro en el proyecto. La perilla ya lo lleva dentro: la voz solo le suma lo que una curva o un LFO la
   * separen de ahí. Sin él, la macro pone la perilla donde dice.
   */
  saved?: number;
}

/**
 * Lo que vale una perilla de canal con su macro en `now`. Una perilla que sigue donde la dejó la macro sale EXACTA, como
 * cuando la macro la escribía: un proyecto viejo con una curva encima no cambia ni un bit.
 */
function macroMoves(knob: number, min: number, max: number, saved: number | undefined, now: number): number {
  const to = min + (max - min) * now;
  if (saved === undefined) return to;
  const at = clamp01(saved);
  if (at === now) return knob;
  const from = min + (max - min) * at;
  return knob === from ? to : knob + (to - from);
}

export interface PrismaDef {
  /** De qué preset sale. Una nota que ya suena no obedece a las perillas de otro. */
  id?: string;
  layers: PrismaLayerDef[];
  macros: PrismaMacroDef[];
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Hash determinista 0..1 (fases y semillas "aleatorias" reproducibles). */
function hashUnit(n: number): number {
  let x = Math.imul(n | 0, 1103515245) + 12345;
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 2246822519) >>> 0;
  x = (x ^ (x >>> 13)) >>> 0;
  return x / 4294967295;
}

const midiToHz = (key: number): number => 440 * Math.pow(2, (key - 69) / 12);

/** Semitonos → multiplicador de frecuencia (exp es más rápido que pow). */
const semiRatio = (semis: number): number => Math.exp(semis * 0.05776226504666211);

// ── Tablas de onda ───────────────────────────────────────────────────────────
// Cinco formas por síntesis aditiva, cada una en cuatro versiones con distinto
// límite de armónicos. Elegir la versión según la frecuencia es lo que evita el
// alias en las notas agudas sin apagar las graves.

const TABLE_SIZE = 2048;
const SHAPES = 5;
// Mips: TRES por octava (uno cada 4 semitonos), del más rico (1023
// armónicos, lo que cabe en 2048 puntos) al de un armónico. El mip j no tiene
// alias hasta dt_j = DT0·r^j (su armónico más alto cae justo en Nyquist), y
// entre dt_{j-1} y dt_j se funde con el siguiente según la posición: el
// contenido llega siempre al menos a 0,5/r = 0,397·sr (19 kHz a 48 kHz) y no
// hay escalones al cruzar de mip con un vibrato. Antes eran cuatro mips (128,
// 48, 16 y 5 armónicos) elegidos a saltos: de B4 a C5 la energía por encima de
// 9 kHz caía de −17 a −101 dB.
const MIPS_PER_OCTAVE = 3;
const MIP_MAX_HARMONICS = 256;
const DT0 = 0.5 / MIP_MAX_HARMONICS;
const MIPS = 26;

function mipHarmonics(j: number): number {
  const dt = DT0 * Math.pow(2, j / MIPS_PER_OCTAVE);
  return Math.max(1, Math.min(MIP_MAX_HARMONICS, Math.floor(0.5 / dt)));
}

/** Amplitud del armónico k (1-based) de cada forma. 0 = no suena. */
function harmonicAmp(shape: number, k: number): number {
  switch (shape) {
    case 0: // seno
      return k === 1 ? 1 : 0;
    case 1: // triángulo
      return k % 2 === 1 ? (((k - 1) / 2) % 2 === 0 ? 1 : -1) / (k * k) : 0;
    case 2: // sierra
      return 1 / k;
    case 3: // cuadrada
      return k % 2 === 1 ? 1 / k : 0;
    default: // dientes: armónicos que caen despacio, áspera y presente
      return 1 / Math.sqrt(k);
  }
}

/**
 * Síntesis aditiva con un seno tabulado (`sin(2π·k·i/N)` = tabla[(k·i) mod N],
 * exacto en los puntos de la tabla) y acumulando de mip en mip: el mip j+1 es
 * el j menos los armónicos que le sobran, así que cada armónico se suma una
 * sola vez. Todos los mips de una forma se normalizan con el MISMO factor (el
 * pico del más rico): así un armónico suena igual de fuerte en todos y el
 * nivel no salta al cambiar de mip (antes cada mip se normalizaba a su propio
 * pico).
 */
/**
 * Tamaño de la tabla del mip j: el mínimo (potencia de 2, ≥ 2048) que deja
 * al menos 8 puntos por periodo de su armónico más alto. Con menos, la
 * lectura lineal crea imágenes (alias) — medido: 256 armónicos en 2048
 * puntos daban −63 dB de alias en graves, peor que los −72 de antes, cuyo mip
 * más rico tenía justo 8 puntos por periodo (128 en 2048).
 */
const TABLE_OS = 32;
function tableSize(j: number): number {
  let size = TABLE_SIZE;
  while (size < TABLE_OS * mipHarmonics(j)) size *= 2;
  return size;
}

/**
 * Síntesis aditiva con un seno tabulado (`sin(2π·k·i/N)` = tabla[(k·i) mod N],
 * exacto en los puntos de la tabla). Todos los mips de una forma se
 * normalizan con el MISMO factor (el pico del más rico): un armónico suena
 * igual de fuerte en todos y el nivel no salta al cambiar de mip.
 */
function buildTables(): Float32Array[] {
  const sines = new Map<number, Float64Array>();
  const sineOf = (size: number): Float64Array => {
    let t = sines.get(size);
    if (!t) {
      t = new Float64Array(size);
      for (let i = 0; i < size; i++) t[i] = Math.sin((i / size) * TWO_PI);
      sines.set(size, t);
    }
    return t;
  };
  const tables: Float32Array[] = [];
  for (let shape = 0; shape < SHAPES; shape++) {
    const raw: Float64Array[] = [];
    for (let j = 0; j < MIPS; j++) {
      const size = tableSize(j);
      const mask = size - 1;
      const sine = sineOf(size);
      const acc = new Float64Array(size);
      const lim = mipHarmonics(j);
      for (let k = 1; k <= lim; k++) {
        const amp = harmonicAmp(shape, k);
        if (amp === 0) continue;
        for (let i = 0; i < size; i++) acc[i]! += amp * sine[(k * i) & mask]!;
      }
      raw.push(acc);
    }
    let peak = 0;
    for (const v of raw[0]!) peak = Math.max(peak, Math.abs(v));
    const norm = peak > 0 ? 1 / peak : 1;
    for (const acc of raw) {
      const t = new Float32Array(acc.length);
      for (let i = 0; i < acc.length; i++) t[i] = acc[i]! * norm;
      tables.push(t);
    }
  }
  return tables;
}

const TABLES = buildTables();
/** Tamaño de tabla de cada mip (igual para todas las formas). */
const TABLE_SIZES = Int32Array.from({ length: MIPS }, (_, j) => tableSize(j));

/** Posición continua en la escala de mips para un avance de fase (≤ 0: el más rico). */
function mipPos(dt: number): number {
  return dt <= DT0 ? 0 : MIPS_PER_OCTAVE * Math.log2(dt / DT0);
}

/** Mip sin alias para `dt` (sin fundido): el usan pulso, formantes y el respaldo. */
function mipFor(dt: number): number {
  const x = mipPos(dt);
  return x <= 0 ? 0 : Math.min(MIPS - 1, Math.ceil(x));
}

/** Lectura interpolada de una tabla (phase 0..1). */
function readTable(shape: number, mip: number, phase: number): number {
  const table = TABLES[shape * MIPS + mip]!;
  const size = table.length;
  const mask = size - 1;
  const x = phase * size;
  const i = x | 0;
  const f = x - i;
  const a = table[i & mask]!;
  const b = table[(i + 1) & mask]!;
  return a + (b - a) * f;
}

/** Lectura con morph continuo entre formas: `wave` 0..1 recorre las cinco. */
function readMorph(wave: number, mip: number, phase: number): number {
  const w = wave * (SHAPES - 1);
  const lo = w | 0;
  if (lo >= SHAPES - 1) return readTable(SHAPES - 1, mip, phase);
  const f = w - lo;
  const a = readTable(lo, mip, phase);
  return f === 0 ? a : a + (readTable(lo + 1, mip, phase) - a) * f;
}

// ── Pool de líneas de retardo (cuerda pulsada) ───────────────────────────────
// Karplus–Strong necesita un buffer del tamaño de un periodo. Alocarlo por nota
// dentro del bloque de audio sería justo lo que la casa prohíbe, así que hay un
// pool fijo: si se agota, la capa cae al motor de tabla y no se nota más que en
// el timbre.

const PLUCK_MAX = 2400; // ~20 Hz a 48 kHz
const PLUCK_POOL_SIZE = 48;
const PLUCK_POOL: Float32Array[] = Array.from(
  { length: PLUCK_POOL_SIZE },
  () => new Float32Array(PLUCK_MAX),
);
let pluckFree = PLUCK_POOL_SIZE;

function takePluckLine(): Float32Array | null {
  return pluckFree > 0 ? PLUCK_POOL[--pluckFree]! : null;
}

function giveBackPluckLine(line: Float32Array): void {
  if (pluckFree < PLUCK_POOL_SIZE) PLUCK_POOL[pluckFree++] = line;
}

/** Cuántas líneas quedan libres (los tests comprueban que se devuelven). */
export function pluckLinesFree(): number {
  return pluckFree;
}

// ── Buffers de trabajo ───────────────────────────────────────────────────────
// `render` va por trozos de hasta CHUNK muestras y, dentro de cada trozo, por
// capa y por oscilador (ver `PrismaVoice.render`). Estos buffers llevan lo que
// antes vivía en variables locales de una sola muestra. Son del módulo, no de
// la voz: las voces se renderizan una detrás de otra en el mismo hilo y cada
// `render` los usa enteros antes de volver, así que compartirlos es seguro y
// no cuesta memoria por nota. Se crean UNA vez al cargar el módulo.
//
// Son `Float64Array` a propósito: guardar un double en float32 lo redondearía,
// y la salida dejaría de ser bit a bit la de antes (test
// `prisma-bitexact.test.ts`).

const CHUNK = 128;
/** Por muestra del trozo: frecuencia ya modulada de la voz. */
const C_FREQ = new Float64Array(CHUNK);
/** `wave` de la voz ya modulado, sin la parte de cada capa. */
const C_WAVE = new Float64Array(CHUNK);
/** Valor de la envolvente de modulación (lo usa también el filtro). */
const C_MODENV = new Float64Array(CHUNK);
const C_CUTOFF = new Float64Array(CHUNK);
const C_LEVEL = new Float64Array(CHUNK);
const C_PAN = new Float64Array(CHUNK);
/** Suma de capas (antes `sumL`/`sumR`). */
const SUM_L = new Float64Array(CHUNK);
const SUM_R = new Float64Array(CHUNK);
/** De la capa en curso: envolvente, avance de fase y `wave` por muestra. */
const L_ENV = new Float64Array(CHUNK);
const L_DT = new Float64Array(CHUNK);
const L_WAVE = new Float64Array(CHUNK);
/**
 * ¿`L_DT` y `L_WAVE` valen lo mismo en todas las muestras del trozo? Lo pone
 * `layersPass` antes de llamar a los osciladores de la capa: sin LFO ni
 * envolvente sobre el tono o la onda (lo normal en un pad o un 808 sostenido)
 * el oscilador no tiene que recalcular nada por muestra.
 */
let layerFlat = false;
/** Suma de los unísonos de la capa en curso (antes `l`/`r`). */
const U_L = new Float64Array(CHUNK);
const U_R = new Float64Array(CHUNK);
/** Ruido blanco de la capa de ruido, antes y después de su pasa-banda. */
const N_BUF = new Float64Array(CHUNK);
/** `dt` y `wave` para `NoiseOsc.retarget` (ver allí por qué no son argumentos). */
const NOISE_ARGS = new Float64Array(2);
/** Formantes: fuente glotal, una campana y la suma de las tres. */
const F_SRC = new Float64Array(CHUNK);
const F_TMP = new Float64Array(CHUNK);
const F_ACC = new Float64Array(CHUNK);
/** Corte que `filterPass` manda poner en cada muestra (NaN = no se toca). */
const F_CUT = new Float64Array(CHUNK);

// ── Osciladores ──────────────────────────────────────────────────────────────

/**
 * Un oscilador de una capa.
 *
 * `block` recorre `n` muestras de la capa en curso: lee el avance de fase y el
 * `wave` ya modulados de `L_DT`/`L_WAVE`, y suma su salida con el paneo de su
 * unísono en `U_L`/`U_R`. Cada clase escribe su bucle con el cálculo DENTRO,
 * sin llamar a un `tick` por muestra, por dos razones medidas:
 * - Velocidad: un `unit.osc.tick()` con nueve clases detrás es un punto de
 *   llamada megamórfico y V8 no inlinea ninguna; era lo que más pesaba de
 *   Prisma en el perfil del hilo de audio.
 * - Basura: un double que cruza una llamada no inlineada (el `dt` de
 *   entrada, la muestra de salida) se empaqueta en un HeapNumber nuevo. Con
 *   un `tick` por muestra eran MB/s (`alloc-dsp-heap-v1.test.ts`).
 * Recibe la `LiveUnit` entera y no sus tres números por la misma razón.
 */
interface PrismaOsc {
  block(n: number, unit: LiveUnit): void;
  /** Devuelve recursos prestados (solo la cuerda pulsada tiene). */
  dispose(): void;
}

/** Tabla de ondas con morph. El motor base de casi todo. */
class WtOsc implements PrismaOsc {
  private phase: number = 0;

  constructor(phase: number) {
    this.phase = phase;
  }

  tick(dt: number, wave: number): number {
    const t = this.phase;
    this.phase += dt;
    this.phase -= Math.floor(this.phase);
    return readMorph(wave, mipFor(dt), t);
  }

  /**
   * `tick` escrito en línea para el bloque: es el oscilador que más suena
   * (casi todos los presets llevan capas de tabla, a menudo con unísono) y el
   * que más pesaba en el perfil. Son LAS MISMAS operaciones que
   * `tick` → `mipFor` → `readMorph` → `readTable`, en el mismo orden y con los
   * mismos redondeos; lo único que se ahorra es repetir la cuenta del índice
   * (`x`, `i`, `f`), que en el morph se hacía dos veces con la misma fase, y
   * buscar la tabla en `TABLES` por llamada.
   */
  block(n: number, unit: LiveUnit): void {
    if (layerFlat) {
      this.flatBlock(n, unit);
      return;
    }
    const ratio = unit.ratio;
    const gainL = unit.gainL;
    const gainR = unit.gainR;
    let phase = this.phase;
    // Mips del fundido: se recalculan solo si cambia `dt` (sin modulación de
    // tono, una vez por nota).
    let lastDt = -1;
    let m0 = 0;
    let m1 = 0;
    let mt = 0;
    let sz0 = TABLE_SIZES[0]!;
    let sz1 = sz0;
    let mk0 = sz0 - 1;
    let mk1 = mk0;
    // Las cuatro tablas (forma `lo` y `lo + 1` en los dos mips) solo cambian
    // cuando cambia la forma o los mips: se buscan en `TABLES` entonces y no
    // en cada muestra. Son los mismos arrays: bit a bit igual. `curLo = -1`
    // obliga a buscarlas (al empezar y cada vez que se mueven los mips).
    let curLo = -1;
    let ta = TABLES[0]!;
    let tb = ta;
    let tc = ta;
    let td = ta;
    for (let j = 0; j < n; j++) {
      const dt = L_DT[j]! * ratio;
      const wave = L_WAVE[j]!;
      const t = phase;
      phase += dt;
      // = `phase -= Math.floor(phase)`: entre 1 y 2 el suelo es 1. El salto se
      // predice casi siempre; el `floor` alargaba la cadena en cada muestra.
      if (phase >= 1) phase -= phase < 2 ? 1 : Math.floor(phase);
      if (dt !== lastDt) {
        lastDt = dt;
        curLo = -1;
        const x = mipPos(dt);
        if (x <= 0) {
          m0 = 0;
          m1 = 0;
          mt = 0;
        } else {
          const c = Math.ceil(x);
          m0 = c < MIPS ? c : MIPS - 1;
          m1 = c + 1 < MIPS ? c + 1 : MIPS - 1;
          mt = x - (c - 1);
        }
        sz0 = TABLE_SIZES[m0]!;
        sz1 = TABLE_SIZES[m1]!;
        mk0 = sz0 - 1;
        mk1 = sz1 - 1;
      }
      // Índices en cada uno de los dos mips (pueden tener tamaños distintos).
      const xa = t * sz0;
      const xia = xa | 0;
      const xfa = xa - xia;
      const ia0 = xia & mk0;
      const ia1 = (xia + 1) & mk0;
      const xb = t * sz1;
      const xib = xb | 0;
      const xfb = xb - xib;
      const ib0 = xib & mk1;
      const ib1 = (xib + 1) & mk1;
      const w = wave * (SHAPES - 1);
      const lo0 = w | 0;
      const lo = lo0 >= SHAPES - 1 ? SHAPES - 1 : lo0;
      const f = lo0 >= SHAPES - 1 ? 0 : w - lo0;
      if (lo !== curLo) {
        curLo = lo;
        ta = TABLES[lo * MIPS + m0]!;
        tb = TABLES[lo * MIPS + m1]!;
        // Con `lo` en la última forma `f` es 0 y la segunda pareja no se lee.
        if (lo < SHAPES - 1) {
          tc = TABLES[(lo + 1) * MIPS + m0]!;
          td = TABLES[(lo + 1) * MIPS + m1]!;
        }
      }
      // Forma `lo` en los dos mips, fundidos.
      const a0 = ta[ia0]!;
      const b0 = tb[ib0]!;
      const va = a0 + (ta[ia1]! - a0) * xfa;
      const vb = b0 + (tb[ib1]! - b0) * xfb;
      let s = va + (vb - va) * mt;
      if (f !== 0) {
        const c0 = tc[ia0]!;
        const d0 = td[ib0]!;
        const vc = c0 + (tc[ia1]! - c0) * xfa;
        const vd = d0 + (td[ib1]! - d0) * xfb;
        const s2 = vc + (vd - vc) * mt;
        s = s + (s2 - s) * f;
      }
      U_L[j]! += s * gainL;
      U_R[j]! += s * gainR;
    }
    this.phase = phase;
  }

  /**
   * `block` con el tono y la onda quietos en todo el trozo (`layerFlat`): mips,
   * forma, tablas y fundidos salen del bucle. Las mismas operaciones por
   * muestra y en el mismo orden, así que bit a bit lo mismo.
   */
  private flatBlock(n: number, unit: LiveUnit): void {
    const gainL = unit.gainL;
    const gainR = unit.gainR;
    const dt = L_DT[0]! * unit.ratio;
    let m0 = 0;
    let m1 = 0;
    let mt = 0;
    const pos = mipPos(dt);
    if (pos > 0) {
      const c = Math.ceil(pos);
      m0 = c < MIPS ? c : MIPS - 1;
      m1 = c + 1 < MIPS ? c + 1 : MIPS - 1;
      mt = pos - (c - 1);
    }
    const sz0 = TABLE_SIZES[m0]!;
    const sz1 = TABLE_SIZES[m1]!;
    const mk0 = sz0 - 1;
    const mk1 = sz1 - 1;
    const w = L_WAVE[0]! * (SHAPES - 1);
    const lo0 = w | 0;
    const last = lo0 >= SHAPES - 1;
    const lo = last ? SHAPES - 1 : lo0;
    const f = last ? 0 : w - lo0;
    const ta = TABLES[lo * MIPS + m0]!;
    const tb = TABLES[lo * MIPS + m1]!;
    let phase = this.phase;
    if (f === 0) {
      for (let j = 0; j < n; j++) {
        const t = phase;
        phase += dt;
        if (phase >= 1) phase -= phase < 2 ? 1 : Math.floor(phase);
        const xa = t * sz0;
        const xia = xa | 0;
        const xb = t * sz1;
        const xib = xb | 0;
        const a0 = ta[xia & mk0]!;
        const b0 = tb[xib & mk1]!;
        const va = a0 + (ta[(xia + 1) & mk0]! - a0) * (xa - xia);
        const vb = b0 + (tb[(xib + 1) & mk1]! - b0) * (xb - xib);
        const s = va + (vb - va) * mt;
        U_L[j]! += s * gainL;
        U_R[j]! += s * gainR;
      }
      this.phase = phase;
      return;
    }
    const tc = TABLES[(lo + 1) * MIPS + m0]!;
    const td = TABLES[(lo + 1) * MIPS + m1]!;
    for (let j = 0; j < n; j++) {
      const t = phase;
      phase += dt;
      if (phase >= 1) phase -= phase < 2 ? 1 : Math.floor(phase);
      const xa = t * sz0;
      const xia = xa | 0;
      const xfa = xa - xia;
      const ia0 = xia & mk0;
      const ia1 = (xia + 1) & mk0;
      const xb = t * sz1;
      const xib = xb | 0;
      const xfb = xb - xib;
      const ib0 = xib & mk1;
      const ib1 = (xib + 1) & mk1;
      const a0 = ta[ia0]!;
      const b0 = tb[ib0]!;
      const c0 = tc[ia0]!;
      const d0 = td[ib0]!;
      const va = a0 + (ta[ia1]! - a0) * xfa;
      const vb = b0 + (tb[ib1]! - b0) * xfb;
      const vc = c0 + (tc[ia1]! - c0) * xfa;
      const vd = d0 + (td[ib1]! - d0) * xfb;
      const s1 = va + (vb - va) * mt;
      const s = s1 + (vc + (vd - vc) * mt - s1) * f;
      U_L[j]! += s * gainL;
      U_R[j]! += s * gainR;
    }
    this.phase = phase;
  }

  dispose(): void {}
}

/**
 * Pulso de ancho variable: dos sierras band-limited restadas. `wave` es el
 * duty (0.5 = cuadrada); moverlo con un LFO da el PWM de toda la vida.
 */
class PulseOsc implements PrismaOsc {
  private phase: number = 0;

  constructor(phase: number) {
    this.phase = phase;
  }

  block(n: number, unit: LiveUnit): void {
    const ratio = unit.ratio;
    const gainL = unit.gainL;
    const gainR = unit.gainR;
    let phase = this.phase;
    for (let j = 0; j < n; j++) {
      const dt = L_DT[j]! * ratio;
      const wave = L_WAVE[j]!;
      const t = phase;
      phase += dt;
      phase -= Math.floor(phase);
      const d0 = 0.06 + wave * 0.88;
      const duty = d0 < 0.02 ? 0.02 : d0 > 0.98 ? 0.98 : d0;
      const mip = mipFor(dt);
      let t2 = t + duty;
      if (t2 >= 1) t2 -= 1;
      const tb = TABLES[2 * MIPS + mip]!;
      const tsz = tb.length;
      const tmk = tsz - 1;
      const x1 = t * tsz;
      const i1 = x1 | 0;
      const a1 = tb[i1 & tmk]!;
      const r1 = a1 + (tb[(i1 + 1) & tmk]! - a1) * (x1 - i1);
      const x2 = t2 * tsz;
      const i2 = x2 | 0;
      const a2 = tb[i2 & tmk]!;
      const r2 = a2 + (tb[(i2 + 1) & tmk]! - a2) * (x2 - i2);
      const s = (r1 - r2) * 0.6;
      U_L[j]! += s * gainL;
      U_R[j]! += s * gainR;
    }
    this.phase = phase;
  }

  dispose(): void {}
}

/** Ruido por un pasa-banda que sigue a la tecla: aire, caja, hats, viento. */
class NoiseOsc implements PrismaOsc {
  private state: number = 0;
  private svf = new SVF();
  private res: number = 0;
  private lastCenter = 0;
  /**
   * `dt` y `wave` con los que se calculó `center` por última vez. El centro
   * solo depende de ellos, y sin modulación de tono ni de wave no cambian en
   * toda la nota: recalcularlo era un `Math.pow` por muestra Y por unísono
   * (el pad del perfil, con unison 3, se llevaba así el 14 % del hilo de
   * audio en esta sola línea). Con las mismas entradas, mismo `center` y misma
   * decisión de la guarda del 1 %: saltarlo no cambia ni un bit.
   */
  private lastDt = Number.NaN;
  private lastWave = Number.NaN;

  constructor(seed: number, q: number, private readonly sr: number) {
    this.state = (seed | 0) || 1;
    // El spec del preset habla en Q (0.3..12); el SVF quiere res 0..1.
    this.res = clamp((q - 0.5) / 9.5, 0, 1);
  }

    /**
   * El centro con sus entradas nuevas (en `NOISE_ARGS`: dt, wave). Es el
   * camino raro —sin modulación de tono ni de wave, UNA vez por nota— y
   * recibe los dos números por un buffer y no como argumentos para no
   * empaquetarlos en cada llamada cuando sí hay modulación.
   */
  private retarget(): void {
    const dt = NOISE_ARGS[0]!;
    const wave = NOISE_ARGS[1]!;
    this.lastDt = dt;
    this.lastWave = wave;
    // El centro sube con `wave` y con la nota tocada: dos octavas por debajo
    // hasta cinco por encima. Los coeficientes solo se recalculan cuando el
    // centro se mueve de verdad (> 1 %), no en cada sample.
    const center = clamp(dt * this.sr * Math.pow(2, -2 + wave * 7), 40, this.sr * 0.45);
    if (center > this.lastCenter * 1.01 || center < this.lastCenter * 0.99) {
      this.lastCenter = center;
      this.svf.set(center, this.res, this.sr);
    }
  }

  /**
   * Ruido blanco en `N_BUF` y luego el pasa-banda por tramos: el SVF recorre
   * el bloque dentro de su clase (`processBlock`) y solo se corta el tramo
   * donde el centro cambia, en esa misma muestra. Así el filtro ve la misma
   * secuencia de `set()` y muestras que con un `tick` por muestra.
   */
  block(n: number, unit: LiveUnit): void {
    const ratio = unit.ratio;
    const gainL = unit.gainL;
    const gainR = unit.gainR;
    const svf = this.svf;
    let state = this.state;
    let runStart = 0;
    for (let j = 0; j < n; j++) {
      const dt = L_DT[j]! * ratio;
      const wave = L_WAVE[j]!;
      if (dt !== this.lastDt || wave !== this.lastWave) {
        if (j > runStart) svf.processBlock(N_BUF, runStart, j, 2);
        runStart = j;
        NOISE_ARGS[0] = dt;
        NOISE_ARGS[1] = wave;
        this.retarget();
      }
      let x = state;
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      state = x | 0;
      N_BUF[j] = (state / 0x7fffffff) * 0.999;
    }
    svf.processBlock(N_BUF, runStart, n, 2);
    this.state = state;
    for (let j = 0; j < n; j++) {
      const s = N_BUF[j]! * 2.2;
      U_L[j]! += s * gainL;
      U_R[j]! += s * gainR;
    }
  }

  dispose(): void {}
}

/** FM de dos operadores con realimentación; `wave` es el índice. */
class FmOsc implements PrismaOsc {
  private carrier: number = 0;
  private modPhase: number = 0;
  private last = 0;

  constructor(
    phase: number,
    private readonly ratio: number,
    private readonly feedback: number,
  ) {
    this.carrier = phase;
    this.modPhase = phase;
  }

  block(n: number, unit: LiveUnit): void {
    const ratio = unit.ratio;
    const gainL = unit.gainL;
    const gainR = unit.gainR;
    const fmRatio = this.ratio;
    const feedback = this.feedback;
    let modPhase = this.modPhase;
    let carrier = this.carrier;
    let last = this.last;
    for (let j = 0; j < n; j++) {
      const dt = L_DT[j]! * ratio;
      const wave = L_WAVE[j]!;
      modPhase += dt * fmRatio;
      if (modPhase >= 1) modPhase -= 1;
      const mod = Math.sin(TWO_PI * modPhase + last * feedback * 4);
      last = mod;
      carrier += dt;
      if (carrier >= 1) carrier -= 1;
      const s = Math.sin(TWO_PI * carrier + mod * wave * 10);
      U_L[j]! += s * gainL;
      U_R[j]! += s * gainR;
    }
    this.modPhase = modPhase;
    this.carrier = carrier;
    this.last = last;
  }

  dispose(): void {}
}

/**
 * Cuerda pulsada (Karplus–Strong): un golpe de ruido dando vueltas por una
 * línea de retardo del largo de un periodo, con un filtro que la va apagando.
 * `wave` es el brillo de la púa; `damp` cuánto dura.
 */
class PluckOsc implements PrismaOsc {
  private line: Float32Array | null;
  private fallback: WtOsc | null;
  private len = 2;
  private pos = 0;
  private last = 0;
  private damp: number = 0;
  private primed = false;
  private seed: number = 0;
  /**
   * Allpass de primer orden que pone la parte fraccional del periodo (afinación
   * de Jaffe–Smith). Sin él la cuerda solo podía medir un número entero de
   * muestras y, encima, el promedio de dos muestras le suma medio sample de
   * retardo: siempre sonaba baja. Medido a 48 kHz: -10 cents en F#4, -24 en
   * C6, -42 en C7 (a 44,1 kHz, hasta -79). Con él, menos de 1 cent de C2 a E7.
   */
  private apC = 0;
  private apX1 = 0;
  private apY1 = 0;

  constructor(seed: number, damp: number, phase: number) {
    this.line = takePluckLine();
    this.fallback = this.line ? null : new WtOsc(phase);
    this.damp = clamp01(damp);
    this.seed = (seed | 0) || 1;
  }

  private white(): number {
    let x = this.seed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.seed = x | 0;
    return (this.seed / 0x7fffffff) * 0.999;
  }

  /** Excitación: la línea se llena con el golpe de ruido. Una vez por nota. */
  private prime(dt: number, wave: number, line: Float32Array): void {
    // El largo se fija con la primera frecuencia: una cuerda no cambia de
    // tamaño a mitad de nota (eso sería un glide, no una cuerda).
    // Periodo = línea (entera) + 0,5 (el promedio) + Δ (el allpass). Δ se deja
    // en [0,1, 1,1): por debajo de 0,1 el allpass se acerca a C = 1 y se
    // vuelve lento y resonante.
    const period = dt > 0 ? 1 / dt : PLUCK_MAX;
    this.len = clamp(Math.floor(period - 0.6), 2, PLUCK_MAX);
    const frac = clamp(period - 0.5 - this.len, 0.1, 1.1);
    this.apC = (1 - frac) / (1 + frac);
    this.apX1 = 0;
    this.apY1 = 0;
    const bright = clamp01(wave);
    let smoothed = 0;
    for (let i = 0; i < this.len; i++) {
      const n = this.white();
      // Más brillo = menos suavizado en la excitación.
      smoothed = n * (0.3 + bright * 0.7) + smoothed * (0.7 - bright * 0.7);
      line[i] = smoothed;
    }
    this.pos = 0;
    this.last = 0;
    this.primed = true;
  }

  block(n: number, unit: LiveUnit): void {
    const ratio = unit.ratio;
    const gainL = unit.gainL;
    const gainR = unit.gainR;
    const line = this.line;
    if (!line) {
      // Sin línea libre en el pool: suena el respaldo de tabla con wave fijo.
      const fb = this.fallback!;
      for (let j = 0; j < n; j++) {
        const s = fb.tick(L_DT[j]! * ratio, 0.35);
        U_L[j]! += s * gainL;
        U_R[j]! += s * gainR;
      }
      return;
    }
    if (!this.primed) this.prime(L_DT[0]! * ratio, L_WAVE[0]!, line);
    const keep = 0.9995 - this.damp * 0.02;
    const len = this.len;
    const apC = this.apC;
    let apX1 = this.apX1;
    let apY1 = this.apY1;
    let pos = this.pos;
    let last = this.last;
    for (let j = 0; j < n; j++) {
      const current = line[pos]!;
      // Media móvil de dos muestras: pasa-bajos suave que apaga los agudos
      // antes que los graves, como una cuerda de verdad.
      const filtered = (current + last) * 0.5;
      last = current;
      const tuned = apC * filtered + apX1 - apC * apY1;
      apX1 = filtered;
      apY1 = tuned;
      line[pos] = tuned * keep;
      pos++;
      if (pos >= len) pos = 0;
      U_L[j]! += current * gainL;
      U_R[j]! += current * gainR;
    }
    this.pos = pos;
    this.last = last;
    this.apX1 = apX1;
    this.apY1 = apY1;
  }

  dispose(): void {
    if (this.line) {
      giveBackPluckLine(this.line);
      this.line = null;
    }
  }
}

/** Aditivo de registros tipo órgano; `wave` va abriendo los tiradores. */
const ORGAN_PARTIALS = [1, 2, 3, 4, 6, 8];

class OrganOsc implements PrismaOsc {
  private phase: number = 0;
  private perc: number = 0;
  private percEnv = 1;
  private percCoef: number = 0;

  constructor(phase: number, perc: number, sr: number) {
    this.phase = phase;
    this.perc = clamp01(perc);
    this.percCoef = Math.exp(-1 / (0.12 * sr));
  }

  block(n: number, unit: LiveUnit): void {
    const ratio = unit.ratio;
    const gainL = unit.gainL;
    const gainR = unit.gainR;
    const perc = this.perc;
    const percCoef = this.percCoef;
    const nPartials = ORGAN_PARTIALS.length;
    let phase = this.phase;
    let percEnv = this.percEnv;
    for (let j = 0; j < n; j++) {
      const dt = L_DT[j]! * ratio;
      const wave = L_WAVE[j]!;
      phase += dt;
      phase -= Math.floor(phase);
      const tb = TABLES[0]!; // forma 0 (seno): un armónico, igual en todos los mips
      let s = 0;
      let norm = 0;
      for (let i = 0; i < nPartials; i++) {
        // Cada registro entra cuando `wave` lo alcanza: la perilla se recorre
        // como los tiradores de un Hammond, no como un filtro.
        const reach = clamp01(wave * nPartials - i + 0.5);
        if (reach <= 0) continue;
        const k = ORGAN_PARTIALS[i]!;
        const amp = reach / k;
        let ph = phase * k;
        ph -= ph | 0;
        const x = ph * tb.length;
        const xi = x | 0;
        const a = tb[xi & (tb.length - 1)]!;
        s += (a + (tb[(xi + 1) & (tb.length - 1)]! - a) * (x - xi)) * amp;
        norm += amp;
      }
      if (norm > 0) s /= norm;
      if (perc > 0.001) {
        percEnv *= percCoef;
        // Suelo: sin él `percEnv` llega a subnormal a los ~85 s de nota y se
        // queda atascado en 4,9e-324 para siempre (una multiplicación
        // subnormal por muestra, ~14 veces más lenta). Bajo 1e-30 lo que
        // aporta es < 5e-31 (−600 dB): inaudible. No es bit a bit en general
        // —con `s` justo en un cruce por cero, sumar 5e-31 puede mover su
        // último bit—, pero el golden no lo ve (llegar a 1e-30 pide 8,3 s de
        // nota sostenida).
        if (percEnv < 1e-30) percEnv = 0;
        let ph = phase * 4;
        ph -= ph | 0;
        const x = ph * tb.length;
        const xi = x | 0;
        const a = tb[xi & (tb.length - 1)]!;
        s += (a + (tb[(xi + 1) & (tb.length - 1)]! - a) * (x - xi)) * percEnv * perc * 0.5;
      }
      U_L[j]! += s * gainL;
      U_R[j]! += s * gainR;
    }
    this.phase = phase;
    this.percEnv = percEnv;
  }

  dispose(): void {}
}

/**
 * Campana/metal: parciales inarmónicos con decaimientos distintos. Los ratios
 * son los clásicos de campana tubular; `inharm` los estira y `wave` decide
 * cuántos se oyen.
 */
const BELL_RATIOS = [1, 2.76, 5.4, 8.93, 13.34, 18.64, 24.2, 30.6];

class BellOsc implements PrismaOsc {
  private readonly count: number = 0;
  private readonly stretch: number = 0;
  private readonly phases: Float64Array;
  private readonly amps: Float64Array;
  private readonly coefs: Float64Array;

  constructor(phase: number, partials: number, inharm: number, sr: number) {
    this.count = clamp(Math.round(partials), 2, BELL_RATIOS.length) | 0;
    this.stretch = 1 + clamp01(inharm) * 0.6;
    this.phases = new Float64Array(this.count);
    this.amps = new Float64Array(this.count);
    this.coefs = new Float64Array(this.count);
    for (let i = 0; i < this.count; i++) {
      this.phases[i] = (phase + i * 0.317) % 1;
      this.amps[i] = 1 / (1 + i * 1.1);
      // Los parciales agudos se apagan antes: eso es lo que hace "campana".
      this.coefs[i] = Math.exp(-1 / (sr * (1.6 / (1 + i * 0.9))));
    }
  }

  block(n: number, unit: LiveUnit): void {
    const ratio = unit.ratio;
    const gainL = unit.gainL;
    const gainR = unit.gainR;
    const count = this.count;
    const stretch = this.stretch;
    const phases = this.phases;
    const amps = this.amps;
    const coefs = this.coefs;
    for (let j = 0; j < n; j++) {
      const dt = L_DT[j]! * ratio;
      const wave = L_WAVE[j]!;
      const heard = 1 + wave * (count - 1);
      let s = 0;
      let norm = 0;
      for (let i = 0; i < count; i++) {
        if (i > heard) break;
        const pr = 1 + (BELL_RATIOS[i]! - 1) * stretch;
        let ph = phases[i]! + dt * pr;
        ph -= ph | 0;
        phases[i] = ph;
        const amp = amps[i]! * clamp01(heard - i);
        // Suelo: mismo atasco subnormal que `OrganOsc.percEnv` (a los ~156 s
        // en el parcial más agudo). Bajo 1e-30 el parcial aporta < 3e-30 a la
        // salida (−590 dB): inaudible; el golden no lo ve.
        const next = amps[i]! * coefs[i]!;
        amps[i] = next < 1e-30 ? 0 : next;
        s += Math.sin(TWO_PI * ph) * amp;
        norm += amp;
      }
      const out = norm > 0 ? s / (norm < 0.35 ? 0.35 : norm) : 0;
      U_L[j]! += out * gainL;
      U_R[j]! += out * gainR;
    }
  }

  dispose(): void {}
}

/** Formantes vocales: `wave` recorre A → E → I → O → U. */
const VOWELS: number[][] = [
  [700, 1220, 2600],
  [460, 1900, 2600],
  [300, 2200, 3000],
  [480, 760, 2400],
  [320, 700, 2300],
];
const VOWEL_GAINS = [1, 0.5, 0.28];

class FormantOsc implements PrismaOsc {
  private phase: number = 0;
  private readonly bands = [new Biquad(), new Biquad(), new Biquad()];
  private lastStep = -1;

  constructor(phase: number, private readonly sr: number) {
    this.phase = phase;
  }

  private setVowel(wave: number): void {
    const w = wave * (VOWELS.length - 1);
    const lo = Math.min(VOWELS.length - 1, w | 0);
    const hi = Math.min(VOWELS.length - 1, lo + 1);
    const f = w - lo;
    for (let b = 0; b < 3; b++) {
      const freq = VOWELS[lo]![b]! + (VOWELS[hi]![b]! - VOWELS[lo]![b]!) * f;
      this.bands[b]!.peaking(freq, 14, 7 + b * 2, this.sr);
    }
  }

  /** Pasa `F_SRC[from..to)` por las tres campanas y lo suma en `F_ACC`. */
  private bandsRun(from: number, to: number): void {
    for (let b = 0; b < 3; b++) {
      for (let j = from; j < to; j++) F_TMP[j] = F_SRC[j]!;
      this.bands[b]!.processBlock(F_TMP, from, to);
      const g = VOWEL_GAINS[b]!;
      for (let j = from; j < to; j++) F_ACC[j]! += F_TMP[j]! * g;
    }
  }

  block(n: number, unit: LiveUnit): void {
    const ratio = unit.ratio;
    const gainL = unit.gainL;
    const gainR = unit.gainR;
    let phase = this.phase;
    let runStart = 0;
    for (let j = 0; j < n; j++) {
      const dt = L_DT[j]! * ratio;
      const wave = L_WAVE[j]!;
      // Recalcular las tres campanas por sample sería tirar CPU: la vocal
      // solo se mueve cuando alguien la mueve, y con paso de 1/64 no se oye
      // escalón. Estos biquads se quedan a propósito en `'per-block'` (ver
      // `CoefSource` en filters.ts): lo que reciben NO es un valor continuo
      // por muestra, es una escalera de 1/64 — exactamente el caso que el
      // suavizado existe para rellenar. Aquí quitarlo devolvería el escalón,
      // no punch. Las campanas van por tramos: el tramo se corta justo donde
      // cambia la vocal, así cada biquad ve sus `peaking()` en la misma
      // muestra que antes.
      const step = (wave * 64) | 0;
      if (step !== this.lastStep) {
        if (j > runStart) this.bandsRun(runStart, j);
        runStart = j;
        this.lastStep = step;
        this.setVowel(step / 64);
      }
      phase += dt;
      phase -= Math.floor(phase);
      // Pulso glotal: sierra con el filo redondeado (menos alias, más voz).
      const mip = mipFor(dt);
      const tb = TABLES[2 * MIPS + mip]!;
      const x = phase * tb.length;
      const xi = x | 0;
      const a = tb[xi & (tb.length - 1)]!;
      const saw = a + (tb[(xi + 1) & (tb.length - 1)]! - a) * (x - xi);
      F_SRC[j] = saw - saw * saw * saw * 0.3;
      F_ACC[j] = 0;
    }
    this.bandsRun(runStart, n);
    this.phase = phase;
    for (let j = 0; j < n; j++) {
      const s = F_ACC[j]! * 0.6;
      U_L[j]! += s * gainL;
      U_R[j]! += s * gainR;
    }
  }

  dispose(): void {}
}

/** Seno grave con caída de tono y saturación: el sub/808 de la casa. */
class SubOsc implements PrismaOsc {
  private phase: number = 0;
  private drop = 1;
  private readonly dropCoef: number = 0;
  /** `wave` y `tanh(k)` de la última muestra: `wave` casi nunca se mueve. */
  private lastWave = Number.NaN;
  private norm = 1;

  constructor(phase: number, sr: number) {
    this.phase = phase;
    this.dropCoef = Math.exp(-1 / (0.018 * sr));
  }

  block(n: number, unit: LiveUnit): void {
    const ratio = unit.ratio;
    const gainL = unit.gainL;
    const gainR = unit.gainR;
    const dropCoef = this.dropCoef;
    let drop = this.drop;
    let phase = this.phase;
    for (let j = 0; j < n; j++) {
      const dt = L_DT[j]! * ratio;
      const wave = L_WAVE[j]!;
      drop *= dropCoef;
      // Suelo de la caída de tono. Sin él, `drop` baja a subnormal a los
      // ~12,7 s de nota y SE QUEDA en el subnormal más pequeño para siempre
      // (4,9e-324 por un coeficiente < 1 vuelve a redondear a 4,9e-324): una
      // multiplicación subnormal por muestra, medida 14 veces más lenta que
      // una normal, mientras dure la nota. Bajo 1e-20 el término ya no hace
      // nada —`1 + drop · 1.2` es exactamente 1 desde drop < 9,2e-17 (a
      // ~0,66 s)—, así que ponerlo a 0 no cambia ni un bit de la salida.
      if (drop < 1e-20) drop = 0;
      phase += dt * (1 + drop * 1.2);
      phase -= Math.floor(phase);
      const s = Math.sin(TWO_PI * phase);
      const k = 1 + wave * 9;
      // Mismo divisor que antes (`Math.tanh(k)`), solo que calculado cuando
      // cambia `wave`: se divide por él igual, no se multiplica por su inverso.
      if (wave !== this.lastWave) {
        this.lastWave = wave;
        this.norm = Math.tanh(k);
      }
      const out = Math.tanh(s * k) / this.norm;
      U_L[j]! += out * gainL;
      U_R[j]! += out * gainR;
    }
    this.drop = drop;
    this.phase = phase;
  }

  dispose(): void {}
}

function createOsc(
  def: PrismaLayerDef,
  seed: number,
  phase: number,
  sr: number,
): PrismaOsc {
  const p = def.params;
  switch (def.engine) {
    case 'pulse': return new PulseOsc(phase);
    case 'noise': return new NoiseOsc(seed, p['q'] ?? 3, sr);
    case 'fm': return new FmOsc(phase, p['ratio'] ?? 2, clamp01(p['feedback'] ?? 0));
    case 'pluck': return new PluckOsc(seed, p['damp'] ?? 0.4, phase);
    case 'organ': return new OrganOsc(phase, p['perc'] ?? 0, sr);
    case 'bell': return new BellOsc(phase, p['partials'] ?? 5, p['inharm'] ?? 0.4, sr);
    case 'formant': return new FormantOsc(phase, sr);
    case 'sub': return new SubOsc(phase, sr);
    default: return new WtOsc(phase);
  }
}

// ── Drive sobremuestreado ×2 ─────────────────────────────────────────────────
// `tanh` a la frecuencia de muestreo genera armónicos por encima de Nyquist que
// vuelven doblados (alias): medido, −29/−32 dB con drive 0,6 sobre una sierra.
// Aquí la saturación corre a 2× entre dos filtros de media banda: lo que
// genera entre 1× y 2× Nyquist se queda fuera en vez de doblarse.

/**
 * Media banda IIR polifásico (dos ramas de allpass de primer orden, diseño de
 * HIIR de L. de Soras con 4 coeficientes y transición 0,04: banda de paso
 * plana hasta ~20 kHz a 48 kHz, rechazo medido ~50 dB). Mucho más barato que
 * un FIR largo: 4 secciones de tres operaciones por muestra y sentido.
 * H(z) = ½·[A0(z²) + z⁻¹·A1(z²)].
 */
const HB_A0 = Float64Array.of(0.13570398134779132, 0.6977781305199374);
const HB_A1 = Float64Array.of(0.4256488803262474, 0.90561229880179);
const N0 = HB_A0.length;
const N1 = HB_A1.length;

/**
 * tanh por la fracción continua de Lambert (7/6), saturada en |x| ≥ 5. Error
 * máximo 1,0e-4 (−80 dB, justo en la saturación; mucho menos por debajo),
 * ~3 veces más rápida que `Math.tanh`: es lo que deja el sobremuestreo dentro
 * del presupuesto de CPU.
 */
function tanhR(x: number): number {
  if (x > 5) return 1;
  if (x < -5) return -1;
  const x2 = x * x;
  return (x * (135135 + x2 * (17325 + x2 * (378 + x2)))) / (135135 + x2 * (62370 + x2 * (3150 + x2 * 28)));
}

/** tanh(x·k)·comp a 2× entre dos medias bandas IIR. */
class TanhOS2 {
  // Estado [x_prev, y_prev] de cada sección: subida (ramas 0 y 1) y bajada.
  private readonly u0 = new Float64Array(2 * N0);
  private readonly u1 = new Float64Array(2 * N1);
  private readonly d0 = new Float64Array(2 * N0);
  private readonly d1 = new Float64Array(2 * N1);
  private readonly delayed = new Float64Array(1);
  /**
   * [k, comp] y lo que crecen por muestra mientras la perilla se mueve. Van aquí y no como argumentos de
   * `process` porque dos doubles cruzando una llamada no inlineada se
   * empaquetan (HeapNumber) en cada trozo: medido 46 KB/s con el
   * `inst-prisma-default` en `alloc-dsp-heap-v1`.
   */
  private readonly kc = new Float64Array(4);

  /** El drive de este trozo, de `d.from` en adelante. */
  drive(d: LiveParam, n: number): void {
    const kc = this.kc;
    const k = 1 + d.from * 9;
    kc[0] = k;
    kc[1] = 1 / Math.tanh(k);
    kc[2] = d.step * 9;
    kc[3] = d.step === 0 ? 0 : (1 / Math.tanh(k + d.step * 9 * n) - kc[1]!) / n;
  }

  process(buf: Float64Array, n: number): void {
    const k0 = this.kc[0]!;
    const comp0 = this.kc[1]!;
    const kStep = this.kc[2]!;
    const compStep = this.kc[3]!;
    const u0 = this.u0;
    const u1 = this.u1;
    const d0 = this.d0;
    const d1 = this.d1;
    let delayed = this.delayed[0]!;
    for (let j = 0; j < n; j++) {
      const x = buf[j]!;
      const k = k0 + kStep * j;
      const comp = comp0 + compStep * j;
      // Subida: la rama 0 da la muestra par a 2×, la rama 1 la impar.
      let e = x;
      for (let i = 0; i < N0; i++) {
        const y = HB_A0[i]! * (e - u0[2 * i + 1]!) + u0[2 * i]!;
        u0[2 * i] = e;
        u0[2 * i + 1] = y;
        e = y;
      }
      let o = x;
      for (let i = 0; i < N1; i++) {
        const y = HB_A1[i]! * (o - u1[2 * i + 1]!) + u1[2 * i]!;
        u1[2 * i] = o;
        u1[2 * i + 1] = y;
        o = y;
      }
      // Saturación a 2× con `tanhR` (ver abajo): dos por muestra en vez de
      // un `Math.tanh`, al mismo coste.
      let ze = tanhR(e * k) * comp;
      let zo = tanhR(o * k) * comp;
      // Bajada: ½·(A0(par) + A1(impar) retrasada una muestra).
      for (let i = 0; i < N0; i++) {
        const y = HB_A0[i]! * (ze - d0[2 * i + 1]!) + d0[2 * i]!;
        d0[2 * i] = ze;
        d0[2 * i + 1] = y;
        ze = y;
      }
      for (let i = 0; i < N1; i++) {
        const y = HB_A1[i]! * (zo - d1[2 * i + 1]!) + d1[2 * i]!;
        d1[2 * i] = zo;
        d1[2 * i + 1] = y;
        zo = y;
      }
      buf[j] = 0.5 * (ze + delayed);
      delayed = zo;
    }
    this.delayed[0] = delayed;
  }
}

// ── Capa viva ────────────────────────────────────────────────────────────────

// Clases y no objetos literales, a propósito. El código optimizado de los
// `block` y de `render` depende de la forma (el *map*) de estos objetos. La de
// un literal `{ osc, ratio, … }` la sostienen solo los objetos vivos: cuando
// se callan todas las voces el GC se la lleva, V8 tira el código que dependía
// de ella («embedded weak objects cleared», visto con `--trace-deopt`) y los
// bucles vuelven a correr sin optimizar —donde cada double es un HeapNumber
// nuevo— hasta que se recalientan. La forma de una clase la sostiene el propio
// constructor y no muere nunca.

class LiveUnit {
  constructor(
    readonly osc: PrismaOsc,
    /** Dónde cae este unísono en el abanico, de -1 a 1. */
    readonly spread: number,
    /** Multiplicador de frecuencia de este unísono (detune). */
    public ratio: number,
    public gainL: number,
    public gainR: number,
  ) {}

  /** `pan`: el de su capa, con la anchura del canal ya puesta. El unísono se abanica alrededor sin salirse. */
  place(layerPan: number, uniWidth: number): void {
    const pan = clamp(layerPan + this.spread * uniWidth * (1 - Math.abs(layerPan)), -1, 1);
    const angle = ((pan + 1) / 4) * Math.PI;
    this.gainL = Math.cos(angle) * 1.414;
    this.gainR = Math.sin(angle) * 1.414;
  }
}

class LiveLayer {
  lpL = 0;
  lpR = 0;
  constructor(
    readonly units: LiveUnit[],
    readonly env: ADSR,
    /** Desplazamiento de wave propio de la capa, centrado en 0.5. */
    readonly wave: number,
    readonly level: number,
    /** Ratio de frecuencia de la capa (semis + fine). */
    readonly ratio: number,
    /** Coeficiente del pasa-bajos de un polo de la capa; 0 = sin filtro. */
    public lpCoef: number,
    /** El pan del preset y cuánto corre el corte del canal en esta capa: para rehacerlos con la nota sonando. */
    readonly pan: number,
    readonly cutoffMul: number,
  ) {}
}

/** El pasa-bajos de un polo de una capa: el corte del canal, corrido lo que diga el preset. */
function layerLp(cutoff: number, mul: number, sr: number): number {
  return Math.exp((-2 * Math.PI * Math.min(cutoff * mul, sr * 0.45)) / sr);
}

const MACRO_KEYS = ['macro1', 'macro2', 'macro3', 'macro4', 'macro5', 'macro6', 'macro7', 'macro8'];

/** La perilla `key` del canal ahora, con lo que su macro la mueva. La misma cuenta que al nacer la voz. */
function liveKnob(ch: LiveChannel, key: string, fallback: number): number {
  const v = ch.params[key] ?? fallback;
  const macros = ch.prisma?.macros;
  if (!macros) return v;
  for (let m = 0; m < macros.length; m++) {
    const targets = macros[m]!.targets;
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i]!;
      if (t.layer >= 0 || t.param !== key) continue;
      return macroMoves(v, t.min, t.max, macros[m]!.saved, clamp01(ch.params[MACRO_KEYS[m]!] ?? 0.5));
    }
  }
  return v;
}

// ── Destinos de modulación ───────────────────────────────────────────────────

const MOD_PITCH = 0;
const MOD_CUTOFF = 1;
const MOD_LEVEL = 2;
const MOD_WAVE = 3;

/** Oscilador del LFO por voz (bipolar -1..1). */
function lfoWave(shape: number, phase: number): number {
  const ph = phase - Math.floor(phase);
  switch (shape | 0) {
    case 1:
      return ph < 0.25 ? 4 * ph : ph < 0.75 ? 2 - 4 * ph : 4 * ph - 4;
    case 2:
      return 2 * ph - 1;
    case 3:
      return ph < 0.5 ? 1 : -1;
    case 4:
      return hashUnit(Math.floor(phase)) * 2 - 1;
    default:
      return Math.sin(TWO_PI * ph);
  }
}

// ── La voz ───────────────────────────────────────────────────────────────────

/**
 * Cuánto puede moverse el desplazamiento del corte (`shift`, en las unidades
 * de `filterPass`) sin que el corte pueda salir de la guarda del 0,2 %.
 *
 * El corte es `clamp(base · exp(shift · 72 · ln2/12))`. Con |Δshift| ≤ 0,00045
 * el exponente se mueve ≤ 0,00187 y el cociente entre dos cortes queda en
 * [0,99813, 1,00187] (el `clamp` es monótono y solo puede acercarlo a 1),
 * holgadamente dentro de (0,998, 1,002): ~1,3·10⁻⁴ de margen contra errores
 * de redondeo del orden de 10⁻¹⁵. Saltarse la cuenta en ese caso da la MISMA
 * decisión que hacerla, y es justo el caso de un barrido lento (LFO de 0,1 Hz,
 * ataque de mod de segundos) donde el `Math.exp` por muestra se notaba en el
 * perfil.
 */
const SHIFT_SAFE = 0.00045;

/** Techo de osciladores por voz: capas × unísono nunca pasa de aquí. */
const MAX_UNITS = 12;

export class PrismaVoice extends DspVoice {
  private readonly sr: number = 0;
  private readonly layers: LiveLayer[] = [];
  private readonly modEnv = new ADSR();
  // 'per-sample': el corte lo mueven la envolvente de modulación y el LFO
  // muestra a muestra, ya continuos, y `cutoff`/`resonance` son readonly (se
  // fijan al nacer la voz). Mismo caso que SynthVoice; ver `CoefSource` en
  // filters.ts.
  private readonly filtL = new SVF('per-sample');
  private readonly filtR = new SVF('per-sample');
  private readonly toneLowL = new Biquad();
  private readonly toneLowR = new Biquad();
  private readonly toneHighL = new Biquad();
  private readonly toneHighR = new Biquad();

  /** Frecuencia de la nota con la que nació (base del glide). */
  private readonly bornFreq: number = 0;
  /**
   * Transposición del canal (octava + semis + fino) como multiplicador, fijada
   * UNA vez al nacer. Antes se recalculaba en cada `glideTo` dividiendo por
   * `this.key`, que ya era la tecla del slide anterior: del segundo slide en
   * adelante se aplicaba el intervalo previo como desafinación y la voz se
   * quedaba clavada en la nota del primero.
   */
  private readonly tuneRatio: number = 0;
  private freq: number = 0;
  private targetFreq: number = 0;
  private readonly glideCoef: number = 0;

  private readonly cutoff: LiveParam;
  private readonly resonance: LiveParam;
  private readonly filterType: number = 0;
  private readonly filterEnv: LiveParam;
  private readonly keytrackMul: number = 0;
  private filterOn: boolean;
  private lastCutoff = -1;
  /** `shift` con el que se calculó `lastCutoff` (NaN = todavía ninguno). */
  private lastSetShift = Number.NaN;

  private readonly modAmount: LiveParam;
  private readonly modTarget: number = 0;
  private readonly lfoShape: number = 0;
  private lfoInc: number = 0;
  private readonly lfoAmount: LiveParam;
  private readonly lfoTarget: number = 0;
  private readonly lfoDelaySamples: number = 0;
  private lfoPhase = 0;
  private lfoAge = 0;

  private readonly velGain: number = 0;
  private readonly level: LiveParam;
  private readonly width: LiveParam;
  private readonly uniWidth: number = 0;
  private readonly wave: LiveParam;
  private readonly drive: LiveParam;
  /** Cuánto de la saturación se oye: sin drive no se satura, y entrar o salir de ahí va fundido. */
  private readonly sat: LiveParam;
  private readonly driveL: TanhOS2;
  private readonly driveR: TanhOS2;
  private hasTone: boolean;

  private alive = true;
  private disposed = false;

  constructor(
    channelIndex: number,
    key: number,
    order: number,
    velocity: number,
    channelParams: Record<string, number>,
    ctx: VoiceContext,
    def: PrismaDef,
  ) {
    super(channelIndex, key, order);
    const sr = ctx.sr;
    this.sr = sr;

    // 1) Macros del preset sobre COPIAS: el preset no se toca nunca y dos
    //    canales con el mismo sonido no se pisan.
    const p: Record<string, number> = { ...channelParams };
    const defs: PrismaLayerDef[] = def.layers.map((l) => ({ ...l, params: { ...l.params } }));
    for (let m = 0; m < def.macros.length; m++) {
      const value = clamp01(p[`macro${m + 1}`] ?? 0.5);
      for (const t of def.macros[m]!.targets) {
        const v = t.min + (t.max - t.min) * value;
        if (t.layer < 0) {
          const saved = def.macros[m]!.saved;
          const knob = p[t.param];
          // Una perilla que falta vale lo de fábrica, como en cualquier otro sitio: lo pone quien la lee, más abajo.
          if (knob !== undefined || saved === undefined) p[t.param] = macroMoves(knob ?? v, t.min, t.max, saved, value);
          continue;
        }
        const layer = defs[t.layer];
        if (!layer) continue;
        // Campo de la capa si existe; si no, parámetro propio del motor.
        if (Object.prototype.hasOwnProperty.call(layer, t.param)) {
          (layer as unknown as Record<string, number>)[t.param] = v;
        } else {
          layer.params[t.param] = v;
        }
      }
    }

    // 2) Perillas del canal.
    const octave = Math.round(p['octave'] ?? 0);
    this.wave = new LiveParam(clamp01(p['wave'] ?? 0.5));
    this.level = new LiveParam(Math.max(0, p['level'] ?? 1));
    this.width = new LiveParam(clamp(p['width'] ?? 1, 0, 2));
    const velSens = clamp01(p['velSens'] ?? 0.6);
    this.velGain = 1 - velSens + velSens * clamp01(velocity);

    this.tuneRatio = semiRatio(octave * 12 + (p['semi'] ?? 0) + (p['fine'] ?? 0) / 100);
    this.bornFreq = midiToHz(key) * this.tuneRatio;
    this.freq = this.bornFreq;
    this.targetFreq = this.bornFreq;
    const glide = Math.max(0, p['glide'] ?? 0);
    this.glideCoef = glide < 0.0005 ? 0 : Math.exp(-1 / (glide * sr));

    this.cutoff = new LiveParam(clamp(p['cutoff'] ?? 20000, 20, 20000));
    this.resonance = new LiveParam(clamp01(p['resonance'] ?? 0.15));
    this.filterType = clamp(Math.round(p['filterType'] ?? 0), 0, 3);
    this.filterEnv = new LiveParam(clamp(p['filterEnv'] ?? 0, -1, 1));
    const keytrack = clamp01(p['keytrack'] ?? 0);
    // Keytrack: el filtro sube con la tecla tomando C5 (60) como referencia.
    this.keytrackMul = keytrack === 0 ? 1 : semiRatio((key - 60) * keytrack);
    // Un LP totalmente abierto y sin resonancia no hace nada audible: mejor no
    // gastar el filtro en cada sample.
    this.filterOn = this.wantsFilter();

    this.modAmount = new LiveParam(clamp(p['modAmount'] ?? 0, -1, 1));
    this.modTarget = clamp(Math.round(p['modTarget'] ?? 1), 0, 4);
    this.modEnv.set(
      Math.max(0.0005, p['modAttack'] ?? 0.005),
      Math.max(0.001, p['modDecay'] ?? 0.4),
      clamp01(p['modSustain'] ?? 0),
      Math.max(0.001, p['modRelease'] ?? 0.3),
      sr,
    );
    this.modEnv.on();

    this.lfoShape = clamp(Math.round(p['lfoShape'] ?? 0), 0, 4);
    this.lfoInc = Math.max(0.01, p['lfoRate'] ?? 5) / sr;
    this.lfoAmount = new LiveParam(clamp01(p['lfoAmount'] ?? 0));
    this.lfoTarget = clamp(Math.round(p['lfoTarget'] ?? 0), 0, 4);
    this.lfoDelaySamples = Math.max(0, p['lfoDelay'] ?? 0) * sr;

    const drive = clamp01(p['drive'] ?? 0);
    this.drive = new LiveParam(drive);
    this.sat = new LiveParam(drive > 0.001 ? 1 : 0);
    // Siempre, aunque nazca sin drive: la perilla puede subir con la nota sonando, y ahí no se reserva nada.
    this.driveL = new TanhOS2();
    this.driveR = new TanhOS2();

    const bass = p['bass'] ?? 0;
    const treble = p['treble'] ?? 0;
    this.hasTone = bass !== 0 || treble !== 0;
    if (this.hasTone) this.setTone(bass, treble);

    // 3) Capas audibles en esta tecla, con el unísono repartido para no pasar
    //    del techo de osciladores.
    const unison = clamp(Math.round(p['unison'] ?? 1), 1, 8);
    const uniDetune = clamp01(p['uniDetune'] ?? 0.25);
    const uniWidth = clamp01(p['uniWidth'] ?? 0.6);
    this.uniWidth = uniWidth;
    const audible = defs.filter((l) => key >= l.keyLo && key <= l.keyHi);
    const perLayer = Math.max(
      1,
      Math.min(unison, Math.floor(MAX_UNITS / Math.max(1, audible.length))),
    );

    const attack = Math.max(0.0005, p['attack'] ?? 0.005);
    const decay = Math.max(0.001, p['decay'] ?? 0.6);
    const sustain = clamp01(p['sustain'] ?? 0.8);
    const release = Math.max(0.001, p['release'] ?? 0.3);

    for (let li = 0; li < audible.length; li++) {
      const d = audible[li]!;
      const env = new ADSR();
      env.set(
        Math.max(0.0005, attack * d.attackMul),
        Math.max(0.001, decay * d.decayMul),
        clamp01(sustain + d.sustainAdd),
        Math.max(0.001, release * d.releaseMul),
        sr,
      );
      env.on();

      const layerPan = clamp(d.pan * this.width.target, -1, 1);
      // Ruido con unísono: dos unidades abiertas, no N desafinadas. Desafinar
      // ruido no se oye (medido: el centroide se mueve ≤ 2 % con detune 1) y
      // lo único que aporta el unísono a una capa de ruido es decorrelar L/R;
      // con dos fuentes independientes, una a cada lado, la decorrelación es
      // total (corr ≈ 0) y el resto de unidades solo gastaban CPU — y, con la
      // del centro, volvían a correlar el estéreo (unison 3: corr 0,34).
      const nUnits = d.engine === 'noise' ? Math.min(perLayer, 2) : perLayer;
      const units: LiveUnit[] = [];
      for (let u = 0; u < nUnits; u++) {
        const spread = nUnits === 1 ? 0 : (u / (nUnits - 1)) * 2 - 1;
        const seed = ((ctx.nth ?? order) * 9176 + li * 613 + u * 71 + key) | 0;
        const phase = d.phase < 0 ? hashUnit(seed) : (d.phase + u * 0.37) % 1;
        // uniDetune 1 = ±50 cents.
        const unit = new LiveUnit(createOsc(d, seed, phase, sr), spread, semiRatio((spread * uniDetune * 50) / 100), 0, 0);
        unit.place(layerPan, uniWidth);
        units.push(unit);
      }

      const cutoffMul = d.cutoffOct === 0 ? 1 : Math.pow(2, d.cutoffOct);
      const layerVel = 1 - d.velTrack + d.velTrack * clamp01(velocity);
      this.layers.push(
        new LiveLayer(
          units,
          env,
          d.wave - 0.5,
          (d.level * layerVel) / Math.sqrt(nUnits),
          semiRatio(d.semi + d.fine / 100),
          cutoffMul === 1 ? 0 : layerLp(this.cutoff.target, cutoffMul, sr),
          d.pan,
          cutoffMul,
        ),
      );
    }
  }

  /** Un LP totalmente abierto y sin resonancia no hace nada audible. */
  private wantsFilter(): boolean {
    return this.filterType !== 0 || this.cutoff.target < 19000 || this.resonance.target > 0.02 || this.filterEnv.target !== 0;
  }

  override setLive(ch: LiveChannel, key?: string): void {
    const p = ch.params;
    // Una macro puede llevar cualquiera: se leen todas.
    const all = key === undefined || key.startsWith('macro');
    if (all || key === 'cutoff') this.cutoff.to(clamp(liveKnob(ch, 'cutoff', 20000), 20, 20000));
    if (all || key === 'resonance') this.resonance.to(clamp01(liveKnob(ch, 'resonance', 0.15)));
    if (all || key === 'filterEnv') this.filterEnv.to(clamp(liveKnob(ch, 'filterEnv', 0), -1, 1));
    // Encendido se queda: apagarlo a media nota sería un salto de fase.
    if (!this.filterOn && this.wantsFilter()) this.filterOn = true;
    if (all || key === 'level') this.level.to(Math.max(0, liveKnob(ch, 'level', 1)));
    if (all || key === 'width') this.width.to(clamp(liveKnob(ch, 'width', 1), 0, 2));
    if (all || key === 'wave') this.wave.to(clamp01(liveKnob(ch, 'wave', 0.5)));
    if (all || key === 'modAmount') this.modAmount.to(clamp(liveKnob(ch, 'modAmount', 0), -1, 1));
    if (all || key === 'lfoAmount') this.lfoAmount.to(clamp01(liveKnob(ch, 'lfoAmount', 0)));
    if (all || key === 'lfoRate') this.lfoInc = Math.max(0.01, liveKnob(ch, 'lfoRate', 5)) / this.sr;
    if (all || key === 'drive') {
      const drive = clamp01(liveKnob(ch, 'drive', 0));
      // Al apagarse se queda en el drive que tenía y lo que baja es la mezcla.
      if (drive > 0.001) this.drive.to(drive);
      this.sat.to(drive > 0.001 ? 1 : 0);
    }
    if (all || key === 'uniDetune') {
      const detune = clamp01(liveKnob(ch, 'uniDetune', 0.25));
      for (let i = 0; i < this.layers.length; i++) {
        const units = this.layers[i]!.units;
        for (let u = 0; u < units.length; u++) units[u]!.ratio = semiRatio((units[u]!.spread * detune * 50) / 100);
      }
    }
    if (all || key === 'bass' || key === 'treble') {
      const bass = liveKnob(ch, 'bass', 0);
      const treble = liveKnob(ch, 'treble', 0);
      if (!this.hasTone && (bass !== 0 || treble !== 0)) {
        // De plano, y de ahí a su sitio: el primer ajuste de un filtro entra de golpe.
        this.setTone(0, 0);
        this.hasTone = true;
      }
      if (this.hasTone) this.setTone(bass, treble);
    }
  }

  private setTone(bass: number, treble: number): void {
    this.toneLowL.lowShelf(180, bass, this.sr);
    this.toneLowR.copyFrom(this.toneLowL);
    this.toneHighL.highShelf(3500, treble, this.sr);
    this.toneHighR.copyFrom(this.toneHighL);
  }

  /** Lo que se rehace por trozo mientras se mueven el corte o la anchura. */
  private followKnobs(n: number): void {
    const sr = this.sr;
    const layers = this.layers;
    if (this.width.moving) {
      this.width.advance(n, sr);
      const width = this.width.from + this.width.step * n;
      for (let i = 0; i < layers.length; i++) {
        const l = layers[i]!;
        const pan = clamp(l.pan * width, -1, 1);
        for (let u = 0; u < l.units.length; u++) l.units[u]!.place(pan, this.uniWidth);
      }
    }
    this.cutoff.advance(n, sr);
    if (this.cutoff.step === 0) return;
    const cutoff = this.cutoff.from + this.cutoff.step * n;
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i]!;
      if (l.cutoffMul !== 1) l.lpCoef = layerLp(cutoff, l.cutoffMul, sr);
    }
  }

  noteOff(): void {
    this.releasing = true;
    this.modEnv.off();
    for (const l of this.layers) l.env.off();
  }

  /**
   * Nota slide/legato: la voz cambia de altura sin retrigger. Se conserva la
   * relación entre la frecuencia de nacimiento y la tecla original, así la
   * octava y el fino del canal siguen aplicando después del salto.
   */
  override glideTo(key: number, velocity: number): void {
    super.glideTo(key, velocity);
    this.releasing = false;
  }

  /**
   * Reafina la voz viva desde la tecla y la rueda. Todas las capas cuelgan de
   * `freq` por su razón, así que mover `freq` mueve el preset entero sin
   * deshacer el unísono ni el detune de cada capa.
   *
   * `bornFreq` NO se toca: es la altura con la que nació la nota y de ella
   * cuelga el seguimiento de teclado del filtro. Doblar el tono mueve la
   * altura, no reabre el filtro — que es lo que se espera de una rueda.
   */
  protected override retune(snap = false): void {
    this.targetFreq = midiToHz(this.key + this.bend) * this.tuneRatio;
    if (snap || this.glideCoef === 0) this.freq = this.targetFreq;
  }

  override renderInto(
    outL: Float32Array,
    outR: Float32Array,
    from: number,
    to: number,
    gains: Float64Array,
  ): boolean {
    if (!this.alive) return false;
    if (this.layers.length === 0) {
      this.alive = false;
      this.dispose();
      return false;
    }
    // Por trozos de CHUNK muestras (los buffers de trabajo son de ese
    // tamaño). El kernel ya llama con bloques de MAX_BLOCK = 128, así que en
    // la práctica es un solo trozo; partir no cambia nada porque cada trozo
    // sigue exactamente la misma secuencia muestra a muestra.
    for (let start = from; start < to; start += CHUNK) {
      const end = start + CHUNK < to ? start + CHUNK : to;
      if (!this.renderChunk(outL, outR, start, end - start, gains)) {
        this.alive = false;
        this.dispose();
        return false;
      }
    }
    return true;
  }

  /**
   * Un trozo de `n` ≤ CHUNK muestras desde `start`. Devuelve false si la voz
   * murió dentro (y entonces, como antes, no escribe desde esa muestra).
   *
   * Antes todo iba en un único bucle por muestra: control → capas → filtro.
   * Ahora son tres pasadas sobre el trozo, y el resultado es el MISMO bit a
   * bit porque cada objeto (envolvente, oscilador, filtro) recibe exactamente
   * la misma secuencia de llamadas que antes; lo único que cambia es el
   * orden ENTRE objetos independientes, que no se comunican dentro de una
   * muestra. Las sumas sí dependen del orden y lo conservan: los unísonos se
   * suman en `U_L` en su orden, y las capas en `SUM_L` en el suyo, empezando
   * desde 0 como los `let l = 0` / `let sumL = 0` de antes.
   */
  private renderChunk(
    outL: Float32Array,
    outR: Float32Array,
    start: number,
    n: number,
    gains: Float64Array,
  ): boolean {
    // Tres métodos y no uno: con todo junto el cuerpo era tan grande que V8
    // agotaba su presupuesto de inlineado y dejaba como llamadas de verdad los
    // `tick` de las envolventes, del filtro y de los biquads de tono.
    this.followKnobs(n);
    this.controlPass(n);
    const voiceLen = this.layersPass(n);
    this.outputPass(outL, outR, start, voiceLen, gains);
    return voiceLen === n;
  }

  /** 1) Control de la voz por muestra: glide, envolvente de modulación, LFO y a dónde va cada uno. */
  private controlPass(n: number): void {
    this.modAmount.advance(n, this.sr);
    this.lfoAmount.advance(n, this.sr);
    this.wave.advance(n, this.sr);
    const modAmount = this.modAmount.from;
    const modStep = this.modAmount.step;
    const modOn = modAmount !== 0 || modStep !== 0;
    const lfoAmount = this.lfoAmount.from;
    const lfoStep = this.lfoAmount.step;
    const lfoOn = lfoAmount > 0.0005 || lfoStep !== 0;
    const wave = this.wave.from;
    const waveStep = this.wave.step;
    for (let j = 0; j < n; j++) {
      // Glide hacia la nota destino (mono/legato).
      if (this.glideCoef !== 0 && this.freq !== this.targetFreq) {
        this.freq = this.targetFreq + (this.freq - this.targetFreq) * this.glideCoef;
      }

      // La envolvente de modulación avanza SIEMPRE: la usa también el filtro.
      const modEnvValue = this.modEnv.tick();
      const mod = modOn ? modEnvValue * (modAmount + modStep * j) : 0;

      let lfo = 0;
      if (lfoOn) {
        this.lfoAge++;
        if (this.lfoAge >= this.lfoDelaySamples) {
          this.lfoPhase += this.lfoInc;
          lfo = lfoWave(this.lfoShape, this.lfoPhase) * (lfoAmount + lfoStep * j);
        }
      }

      let pitchMod = 0;
      let cutoffMod = 0;
      let levelMod = 0;
      let waveMod = 0;
      let panMod = 0;
      if (mod !== 0) {
        if (this.modTarget === MOD_PITCH) pitchMod += mod * 24;
        else if (this.modTarget === MOD_CUTOFF) cutoffMod += mod;
        else if (this.modTarget === MOD_LEVEL) levelMod += mod;
        else if (this.modTarget === MOD_WAVE) waveMod += mod;
        else panMod += mod;
      }
      if (lfo !== 0) {
        if (this.lfoTarget === MOD_PITCH) pitchMod += lfo * 12;
        else if (this.lfoTarget === MOD_CUTOFF) cutoffMod += lfo;
        else if (this.lfoTarget === MOD_LEVEL) levelMod += lfo;
        else if (this.lfoTarget === MOD_WAVE) waveMod += lfo;
        else panMod += lfo;
      }

      C_FREQ[j] = pitchMod === 0 ? this.freq : this.freq * semiRatio(pitchMod);
      C_WAVE[j] = wave + waveStep * j - 0.5 + waveMod;
      C_MODENV[j] = modEnvValue;
      C_CUTOFF[j] = cutoffMod;
      C_LEVEL[j] = levelMod;
      C_PAN[j] = panMod;
      SUM_L[j] = 0;
      SUM_R[j] = 0;
    }
  }

  /**
   * 2) Capas, una entera detrás de otra. Devuelve cuántas muestras del trozo
   * sigue viva la voz.
   */
  private layersPass(n: number): number {
    const sr = this.sr;
    // Capas, una entera detrás de otra. Una envolvente que termina no
    //    vuelve a arrancar dentro de un render (no hay `on()` aquí), así que
    //    las muestras vivas de cada capa son un prefijo [0, alive) del trozo.
    //    La voz muere en la primera muestra en la que no queda ninguna capa
    //    viva: el máximo de esos prefijos, si todos se cortan dentro.
    const layers = this.layers;
    let voiceLen = 0;
    for (let li = 0; li < layers.length; li++) {
      const layer = layers[li]!;
      const env = layer.env;
      // Muestras vivas de la capa: hasta donde la envolvente se apague.
      const alive = env.fillAlive(L_ENV, n);
      if (alive > voiceLen) voiceLen = alive;
      if (alive === 0) continue;
      // Sin glide ni modulación de tono la frecuencia es la misma en todo el
      // trozo: la división se reutiliza mientras la entrada no cambie (mismo
      // número de entrada, mismo resultado).
      const freqRatio = layer.ratio;
      const layerWave = layer.wave;
      let lastFreq = C_FREQ[0]!;
      let dt = (lastFreq * freqRatio) / sr;
      const wave0 = C_WAVE[0]!;
      let flat = true;
      for (let j = 0; j < alive; j++) {
        const f = C_FREQ[j]!;
        if (f !== lastFreq) {
          lastFreq = f;
          dt = (f * freqRatio) / sr;
          flat = false;
        }
        const w = C_WAVE[j]!;
        if (w !== wave0) flat = false;
        L_DT[j] = dt;
        L_WAVE[j] = clamp01(0.5 + w + layerWave);
        U_L[j] = 0;
        U_R[j] = 0;
      }
      layerFlat = flat;

      const units = layer.units;
      for (let u = 0; u < units.length; u++) {
        const unit = units[u]!;
        unit.osc.block(alive, unit);
      }

      const level = layer.level;
      const k = layer.lpCoef;
      if (k === 0) {
        for (let j = 0; j < alive; j++) {
          const amp = L_ENV[j]! * level;
          SUM_L[j]! += U_L[j]! * amp;
          SUM_R[j]! += U_R[j]! * amp;
        }
        continue;
      }
      // El estado del pasa-bajos, en locales: escribirlo en el objeto y volver
      // a leerlo en cada muestra era una ida y vuelta a memoria por canal.
      let lpL = layer.lpL;
      let lpR = layer.lpR;
      for (let j = 0; j < alive; j++) {
        lpL = U_L[j]! * (1 - k) + lpL * k;
        lpR = U_R[j]! * (1 - k) + lpR * k;
        const amp = L_ENV[j]! * level;
        SUM_L[j]! += lpL * amp;
        SUM_R[j]! += lpR * amp;
      }
      layer.lpL = lpL;
      layer.lpR = lpR;
    }
    return voiceLen;
  }

  /**
   * 3) Filtro común, drive, tono, nivel y pan de las `len` primeras muestras,
   * en pasadas sobre `SUM_L`/`SUM_R`. Cada filtro recibe sus muestras en el
   * mismo orden que antes y no hay nada que cruce de una pasada a otra salvo
   * la señal, así que el resultado es idéntico al bucle único de antes.
   */
  private outputPass(
    outL: Float32Array,
    outR: Float32Array,
    start: number,
    len: number,
    gains: Float64Array,
  ): void {
    const gainL = gains[0]!;
    const gainR = gains[1]!;
    if (this.filterOn) this.filterPass(len);
    this.sat.advance(len, this.sr);
    if (this.sat.from !== 0 || this.sat.step !== 0) this.saturate(len);
    if (this.hasTone) {
      this.toneLowL.processPair(this.toneLowR, SUM_L, SUM_R, 0, len);
      this.toneHighL.processPair(this.toneHighR, SUM_L, SUM_R, 0, len);
    }

    this.level.advance(len, this.sr);
    const level = this.level.from;
    const levelStep = this.level.step;
    const velGain = this.velGain;
    for (let j = 0; j < len; j++) {
      let sumL = SUM_L[j]!;
      let sumR = SUM_R[j]!;
      let amp = (level + levelStep * j) * velGain * 0.5;
      const levelMod = C_LEVEL[j]!;
      if (levelMod !== 0) amp *= clamp(1 + levelMod, 0, 2);
      const panMod = C_PAN[j]!;
      if (panMod !== 0) {
        const pan = clamp(panMod, -1, 1);
        sumL *= 1 - (pan > 0 ? pan : 0);
        sumR *= 1 + (pan < 0 ? pan : 0);
      }
      outL[start + j]! += sumL * amp * gainL;
      outR[start + j]! += sumR * amp * gainR;
    }
  }

  /** El drive sobre `SUM_L`/`SUM_R`. Lo de antes de saturar espera en `U_L`/`U_R`, que aquí ya están libres. */
  private saturate(len: number): void {
    this.drive.advance(len, this.sr);
    this.driveL.drive(this.drive, len);
    this.driveR.drive(this.drive, len);
    const sat = this.sat.from;
    const satStep = this.sat.step;
    const whole = sat === 1 && satStep === 0;
    if (!whole) {
      for (let j = 0; j < len; j++) {
        U_L[j] = SUM_L[j]!;
        U_R[j] = SUM_R[j]!;
      }
    }
    this.driveL.process(SUM_L, len);
    this.driveR.process(SUM_R, len);
    if (whole) return;
    for (let j = 0; j < len; j++) {
      const wet = sat + satStep * j;
      SUM_L[j] = U_L[j]! + (SUM_L[j]! - U_L[j]!) * wet;
      SUM_R[j] = U_R[j]! + (SUM_R[j]! - U_R[j]!) * wet;
    }
  }

  /** Filtro común de la voz sobre `SUM_L`/`SUM_R`. */
  private filterPass(len: number): void {
    const sr = this.sr;
    const type = this.filterType;
    const knob = this.cutoff.from;
    const knobStep = this.cutoff.step;
    const keytrackMul = this.keytrackMul;
    this.resonance.advance(len, sr);
    this.filterEnv.advance(len, sr);
    const envAmount = this.filterEnv.from;
    const envStep = this.filterEnv.step;
    const still = knobStep === 0 && this.resonance.step === 0;
    // Primero se decide, muestra a muestra, dónde se mueve el corte (F_CUT,
    // NaN = no) y luego los dos filtros recorren el trozo con
    // `processSetAt`, que hace `set` + `tick` en el mismo orden. Con
    // `filtL.tick(x, type)` por muestra la muestra cruzaba la llamada de ida y
    // de vuelta (empaquetada si el JIT no la inlineaba). L y R no comparten
    // estado: pasar L entero y luego R da lo mismo que intercalarlos.
    let lastCutoff = this.lastCutoff;
    let lastSetShift = this.lastSetShift;
    // Los atajos de abajo miran el desplazamiento y el corte: una resonancia nueva no los movería.
    if (this.resonance.step !== 0) lastCutoff = -1;
    for (let j = 0; j < len; j++) {
      F_CUT[j] = Number.NaN;
      const shift = C_CUTOFF[j]! + (envAmount + envStep * j) * C_MODENV[j]!;
      // Atajo exacto: si el desplazamiento apenas se movió desde el último
      // `set()`, el corte no puede haber salido de la guarda del 0,2 % de
      // abajo, y la cuenta (con su `Math.exp`) no cambiaría nada. Ver
      // `SHIFT_SAFE`. Los dos distintos de 0 porque `shift === 0` toma la
      // rama SIN `clamp`, y entre las dos ramas el corte puede saltar.
      const d = shift - lastSetShift;
      if (still && shift !== 0 && lastSetShift !== 0 && d < SHIFT_SAFE && d > -SHIFT_SAFE) {
        // Sin `set()`: igual que cuando la guarda de abajo no salta.
      } else {
        const base = (knob + knobStep * j) * keytrackMul;
        const target =
          shift === 0
            ? base
            : clamp(base * semiRatio(shift * 72), 20, 20000);
        // Coeficientes solo cuando el corte se mueve de verdad (> 0.2 %). Es
        // la MISMA guarda que voices.ts y AutofilterUnit, y ahorra el
        // `Math.tan` de `set()`; el retraso del suavizado lo quita el
        // `'per-sample'` del filtro, no esto.
        if (target > lastCutoff * 1.002 || target < lastCutoff * 0.998) {
          lastCutoff = target;
          lastSetShift = shift;
          F_CUT[j] = target;
        }
      }
    }
    this.lastCutoff = lastCutoff;
    this.lastSetShift = lastSetShift;
    // 0 LP · 1 HP · 2 BP · 3 notch (el SVF hace el notch bien: x - k·BP).
    GUARDED_RES[0] = this.resonance.from + this.resonance.step * len;
    this.filtL.processSetAtPair(this.filtR, SUM_L, SUM_R, F_CUT, 0, len, type, sr);
  }

  /** Devuelve al pool las líneas de retardo prestadas. Idempotente. */
  override dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const l of this.layers) {
      for (const u of l.units) u.osc.dispose();
    }
  }
}
