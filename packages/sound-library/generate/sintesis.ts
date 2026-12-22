/**
 * Las piezas de síntesis que comparten los generadores del pack de fábrica:
 * PRNG sembrado, tablas de banda limitada, filtros, envolventes y el post
 * anti-clic. Salió de `instruments.ts` al aparecer un segundo módulo que las
 * necesitaba (los instrumentos físicos y los golpes por capas): dos copias del
 * mismo filtro acaban siendo dos filtros.
 *
 * Todo puro y determinista: ni fs, ni `Math.random`.
 */

import type { StereoRender } from './instruments';

// ── Constantes de afinación ──────────────────────────────────────────────────

export const TAU = Math.PI * 2;
export const HZ_C2 = 65.41;
export const HZ_C3 = 130.81;
export const HZ_C4 = 261.63;
export const HZ_C5 = 523.25;

/** Relación de frecuencias para un desvío en centésimas de semitono. */
export function centavos(c: number): number {
  return Math.pow(2, c / 1200);
}

// ── PRNG determinista ────────────────────────────────────────────────────────

/** Hash FNV-1a de 32 bits: semilla estable a partir del slug. */
export function hashSlug(slug: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Semilla de UNA toma concreta: el instrumento y la altura a la que se graba.
 *
 * La altura entra en la semilla a propósito. Las tres tomas de un pad comparten
 * slug, y con la semilla vieja compartían también las desafinaciones, las fases
 * de arranque y las frecuencias de la deriva lenta: al sonar juntas en el
 * teclado no sonaban a sección, sonaban a una sola fuente doblada, porque su
 * "respiración" iba enganchada. Se redondea a centésimas de Hz para que la
 * semilla no dependa del ruido del punto flotante.
 */
export function semillaDe(slug: string, f0: number): number {
  return hashSlug(`${slug}@${Math.round(f0 * 100)}`);
}

/** mulberry32: PRNG rápido y determinista; devuelve [0, 1). */
export function mulberry32(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Osciladores de tabla (banda limitada, sin alias) ─────────────────────────

export const TAM_TABLA = 4096;
export const cacheTablas = new Map<string, Float32Array>();

/** Tabla aditiva de un ciclo, normalizada a pico 1 y cacheada por clave. */
export function tablaAditiva(
  clave: string,
  parciales: number,
  amplitud: (n: number) => number,
): Float32Array {
  const guardada = cacheTablas.get(clave);
  if (guardada) return guardada;
  const t = new Float32Array(TAM_TABLA);
  for (let n = 1; n <= parciales; n++) {
    const a = amplitud(n);
    if (a === 0) continue;
    for (let i = 0; i < TAM_TABLA; i++) {
      t[i] = t[i]! + a * Math.sin((TAU * n * i) / TAM_TABLA);
    }
  }
  let pico = 0;
  for (let i = 0; i < TAM_TABLA; i++) {
    const v = Math.abs(t[i]!);
    if (v > pico) pico = v;
  }
  if (pico > 0) {
    for (let i = 0; i < TAM_TABLA; i++) t[i] = t[i]! / pico;
  }
  cacheTablas.set(clave, t);
  return t;
}

export function tablaSierra(parciales: number): Float32Array {
  return tablaAditiva(`sierra-${parciales}`, parciales, (n) => 1 / n);
}

/**
 * Nº de parciales para una raíz: banda limitada y al Nyquist.
 *
 * El tope sube de 12 a 14 kHz con el pack multisample, y es la mejora que
 * viene gratis: el margen existía para que el sampler pudiera repitchear hacia
 * arriba sin alias grosero, y con una raíz por octava el estiramiento hacia
 * arriba es de media octava (×1,41) en vez de tres octavas. 14 kHz × 1,41 son
 * 19,8 kHz, todavía por debajo del Nyquist de 44,1. Y el tamaño del archivo no
 * cambia: en PCM depende de la duración, no del ancho de banda.
 */
export function parcialesPara(f0: number, sr: number): number {
  const tope = Math.min(14000, sr * 0.42);
  return Math.max(8, Math.min(120, Math.floor(tope / f0)));
}

/** Lectura de tabla con interpolación lineal; `fase` en ciclos (0..1 se repite). */
export function leerTabla(tabla: Float32Array, fase: number): number {
  const p = (fase - Math.floor(fase)) * TAM_TABLA;
  const i = p | 0;
  const f = p - i;
  const a = tabla[i]!;
  const b = tabla[(i + 1) & (TAM_TABLA - 1)]!;
  return a + (b - a) * f;
}

/** Pulso de ancho variable como resta de dos sierras (media cero, sin DC). */
export function leerPulso(sierra: Float32Array, fase: number, ancho: number): number {
  return 0.5 * (leerTabla(sierra, fase) - leerTabla(sierra, fase + ancho));
}

// ── Filtros ──────────────────────────────────────────────────────────────────

/** Paso bajo de un polo (6 dB/oct): suavizados, excitaciones y cuerpos cálidos. */
export class FiltroLP1 {
  private y = 0;
  constructor(private readonly sr: number) {}
  procesar(x: number, fcHz: number): number {
    const a = 1 - Math.exp((-TAU * fcHz) / this.sr);
    this.y += a * (x - this.y);
    return this.y;
  }
}

/**
 * Filtro de variable de estado TPT (Zavalishin): estable con el cutoff
 * modulado por muestra. Deja lp/bp/hp en campos (sin alocar por muestra).
 */
export class FiltroSVF {
  private ic1 = 0;
  private ic2 = 0;
  lp = 0;
  bp = 0;
  hp = 0;
  constructor(private readonly sr: number) {}
  procesar(x: number, fcHz: number, q: number): void {
    const g = Math.tan((Math.PI * Math.min(fcHz, this.sr * 0.45)) / this.sr);
    const k = 1 / Math.max(0.4, q);
    const a1 = 1 / (1 + g * (g + k));
    const v1 = a1 * (this.ic1 + g * (x - this.ic2));
    const v2 = this.ic2 + g * v1;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    this.lp = v2;
    this.bp = v1;
    this.hp = x - k * v1 - v2;
  }
}

// ── Envolventes y post-procesado ─────────────────────────────────────────────

/** Ataque smoothstep de `ataqueSec` (0 → 1 sin click ni codo duro). */
export function envAtaque(t: number, ataqueSec: number): number {
  if (ataqueSec <= 0) return 1;
  const x = t / ataqueSec;
  if (x >= 1) return 1;
  if (x <= 0) return 0;
  return x * x * (3 - 2 * x);
}

/** Meseta hasta `inicioRel` y cola exponencial con constante `relSec`. */
export function envSalida(t: number, inicioRel: number, relSec: number): number {
  return t <= inicioRel ? 1 : Math.exp(-(t - inicioRel) / relSec);
}

/** Rampa 0→1 entre `desde` y `desde + dur`: vibratos tardíos, etc. */
export function rampa(t: number, desde: number, dur: number): number {
  if (t <= desde) return 0;
  const x = (t - desde) / dur;
  return x >= 1 ? 1 : x;
}

export function crearCanales(sr: number, dur: number): { l: Float32Array; r: Float32Array; n: number } {
  const n = Math.max(1, Math.round(dur * sr));
  return { l: new Float32Array(n), r: new Float32Array(n), n };
}

/** Fade-in lineal de 3 ms y fade-out de 40 ms (anti-click en ambos bordes). */
export function aplicarFades(l: Float32Array, r: Float32Array, sr: number): void {
  const nIn = Math.min(l.length, Math.max(1, Math.round(0.003 * sr)));
  for (let i = 0; i < nIn; i++) {
    const g = i / nIn; // la primera muestra queda exactamente en 0
    l[i] = l[i]! * g;
    r[i] = r[i]! * g;
  }
  const nOut = Math.min(l.length, Math.max(1, Math.round(0.04 * sr)));
  const desde = l.length - nOut;
  for (let i = 0; i < nOut; i++) {
    const g = 1 - (i + 1) / nOut; // la última muestra queda exactamente en 0
    l[desde + i] = l[desde + i]! * g;
    r[desde + i] = r[desde + i]! * g;
  }
}

/** Normaliza in-place al pico objetivo (~0.9 lineal). */
export function normalizarPico(slug: string, l: Float32Array, r: Float32Array, objetivo: number): void {
  let p = 0;
  for (let i = 0; i < l.length; i++) {
    const a = Math.abs(l[i]!);
    const b = Math.abs(r[i]!);
    if (a > p) p = a;
    if (b > p) p = b;
  }
  if (p <= 1e-9) throw new Error(`"${slug}": render en silencio, revisa la síntesis`);
  const g = objetivo / p;
  for (let i = 0; i < l.length; i++) {
    l[i] = l[i]! * g;
    r[i] = r[i]! * g;
  }
}

/** Post común: fades anti-click + pico interno a 0.9. */
export function terminar(slug: string, l: Float32Array, r: Float32Array, sr: number): StereoRender {
  aplicarFades(l, r, sr);
  normalizarPico(slug, l, r, 0.9);
  return { left: l, right: r };
}

// ── Respuesta a la pulsación ─────────────────────────────────────────────────

/**
 * Cuánto se abre un parámetro al pegar más fuerte: `minimo` con `dyn` = 0, su
 * valor entero con `dyn` = 1.
 *
 * Es la forma de casi todas las respuestas a la pulsación —cortes de filtro,
 * índices de FM, niveles de los parciales de arriba—: no caen a cero al tocar
 * flojo, caen a un suelo, porque un piano tocado bajito sigue teniendo cuerpo.
 */
export function conPulsacion(dyn: number, minimo: number): number {
  return minimo + (1 - minimo) * dyn;
}

/**
 * Lo mismo para lo que SÍ se apaga casi del todo: martillos, púas, ticks y
 * clicks de tecla.
 *
 * El transitorio de ataque es la parte que más depende de la fuerza —es
 * literalmente la energía del golpe—, y esa curva por encima de 1 es lo que
 * hace que tocar flojo suene a acariciar el instrumento y no a pegarle igual
 * pero más bajito.
 */
export function golpeDe(dyn: number, exponente = 1.5): number {
  return Math.pow(dyn, exponente);
}

// ── Piezas para golpes y modelos físicos ─────────────────────────────────────

/** Ruido blanco sembrado, -1..1. */
export function ruidoBlanco(n: number, rng: () => number): Float32Array {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = rng() * 2 - 1;
  return x;
}

/** Suma `x·g` sobre `destino` a partir de la muestra `desde`. */
export function sumar(destino: Float32Array, x: Float32Array, g = 1, desde = 0): void {
  const n = Math.min(x.length, destino.length - desde);
  for (let i = 0; i < n; i++) destino[desde + i] = destino[desde + i]! + x[i]! * g;
}

/** Pasa `x` por un SVF fijo y devuelve la salida pedida (12 dB/oct). */
export function colar(
  x: Float32Array,
  sr: number,
  salida: 'lp' | 'bp' | 'hp',
  fcHz: number,
  q = 0.707,
): Float32Array {
  const f = new FiltroSVF(sr);
  const y = new Float32Array(x.length);
  // La banda del SVF tiene ganancia Q en el centro: se normaliza a 1 para que
  // estrechar una banda no la suba de nivel.
  const g = salida === 'bp' ? 1 / q : 1;
  for (let i = 0; i < x.length; i++) {
    f.procesar(x[i]!, fcHz, q);
    y[i] = f[salida] * g;
  }
  return y;
}

/**
 * Baja de `sr·factor` a `sr` con un FIR de Blackman (corte a 0,45 del destino).
 *
 * Los saturadores de los golpes corren sobremuestreados: un `tanh` a 44,1 kHz
 * dobla sobre la banda todo lo que crea por encima de Nyquist, y en un 808 eso
 * es un pitido inarmónico que acompaña a la nota.
 */
export function diezmar(x: Float32Array, factor: number): Float32Array {
  if (factor === 1) return x;
  const M = 48 * factor;
  const h = new Float64Array(M + 1);
  const fc = 0.45 / factor;
  let suma = 0;
  for (let i = 0; i <= M; i++) {
    const t = i - M / 2;
    const sinc = t === 0 ? 2 * fc : Math.sin(TAU * fc * t) / (Math.PI * t);
    const w = 0.42 - 0.5 * Math.cos((TAU * i) / M) + 0.08 * Math.cos((2 * TAU * i) / M);
    h[i] = sinc * w;
    suma += h[i]!;
  }
  const n = Math.floor(x.length / factor);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = i * factor + M / 2;
    let s = 0;
    for (let k = 0; k <= M; k++) s += h[k]! * (x[c - k] ?? 0);
    y[i] = s / suma;
  }
  return y;
}

/** Un modo de vibración: frecuencia, nivel y constante de caída (s). */
export interface Modo {
  hz: number;
  nivel: number;
  tau: number;
  /** Fase inicial en radianes (0 = arranca en cero, sin clic). */
  fase?: number;
}

/**
 * Banco modal: la suma de los modos de un cuerpo que se golpea. `caida` dobla
 * la afinación al principio (el parche se tensa con el golpe y vuelve).
 */
export function modal(
  n: number,
  sr: number,
  modos: readonly Modo[],
  caida?: { semis: number; tau: number },
): Float32Array {
  const y = new Float32Array(n);
  for (const m of modos) {
    if (m.hz >= sr * 0.45) continue;
    let fase = m.fase ?? 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const e = Math.exp(-t / m.tau);
      if (e < 1e-5) break;
      y[i] = y[i]! + m.nivel * e * Math.sin(fase);
      const dobla = caida ? 2 ** ((caida.semis / 12) * Math.exp(-t / caida.tau)) : 1;
      fase += (TAU * m.hz * dobla) / sr;
    }
  }
  return y;
}

/** Pico absoluto de una señal. */
export function picoDe(x: Float32Array): number {
  let p = 0;
  for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]!));
  return p;
}

/** Lleva la señal a un pico dado, in-place, y la devuelve. */
export function aPico(x: Float32Array, objetivo = 1): Float32Array {
  const p = picoDe(x);
  if (p > 0) for (let i = 0; i < x.length; i++) x[i] = (x[i]! * objetivo) / p;
  return x;
}

/** Saturación simétrica compensada: a nivel bajo pasa igual, arriba redondea. */
export function saturar(x: Float32Array, k: number): Float32Array {
  const c = Math.tanh(k);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i]! * k) / c;
  return x;
}
