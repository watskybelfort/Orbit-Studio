/**
 * Orbit Autotune: afinación EN TIEMPO REAL como efecto de insert.
 *
 * Lo pidió el flujo del producto —trap/reggaetón con la voz afinada a la
 * escala del tema— y no cabe en «Afinar al tema» (render offline, PSOLA con
 * marcas de época): aquí la voz entra por el micro y tiene que salir afinada
 * mientras se graba, con unos milisegundos de retraso y nada más.
 *
 * ── Las dos mitades ──────────────────────────────────────────────────────────
 *
 * DETECTOR. YIN (diferencia + normalización acumulada) sobre una copia
 * diezmada a ~11-12 kHz del mono (L+R)/2, pasada antes por dos low-pass de
 * Butterworth para que el diezmado no pliegue nada. Corre cada 32 muestras
 * diezmadas (~2,7 ms) sobre una ventana de ~14 ms y busca el periodo entre
 * 70 Hz y 1 kHz. Si la mínima normalizada no baja de 0,35 o la señal no llega
 * a -50 dBFS, no es voz (una «s», una respiración, silencio) y no se corrige:
 * la corrección se SOSTIENE 60 ms por si es un hueco del detector dentro de
 * una nota, y después vuelve a cero.
 *
 * CORRECTOR. Desplazador por líneas de retardo con dos cabezas de lectura y
 * fundido de Hann en contrafase (los pesos suman 1 en todo momento). Las dos
 * cabezas leen al ritmo `ratio` y saltan, cada una cuando su peso es 0, una
 * vez por ventana (≥ 12 ms, múltiplo par del periodo): es un desplazador por
 * grains síncrono al tono. El salto cae a un número ENTERO de periodos de la
 * otra cabeza, así que en una voz periódica las dos leen la misma fase de la
 * onda y suman sin peine; sin corrección cae en el mismo retardo que la otra
 * y el efecto es un retardo puro, transparente también para una «s».
 * Latencia: 16 muestras + menos de un periodo (+ una ventana × |1 − ratio|
 * al subir el tono) ≈ 1-6 ms en una voz.
 *
 * La corrección (semitonos) se desliza hacia el objetivo con la constante de
 * tiempo de `speed`: 0 ms es el salto instantáneo de nota a nota —el efecto
 * trap— y 40-80 ms deja pasar el vibrato y suena natural. `amount` escala la
 * corrección (1 = a la nota exacta).
 *
 * ── Hilo de audio ────────────────────────────────────────────────────────────
 *
 * Cero alocaciones en `process()`: todos los buffers (anillos, ventana YIN,
 * curva de diferencias) se reservan en el constructor. El `mix` del slot lo
 * aplica el kernel; con mix < 1 la señal seca va sin el retardo del
 * corrector y suena a doblaje —por eso la cadena vocal lo pone a 1—.
 */

import { AUTOTUNE_SCALES, SCALES } from '@orbit/core';
import type { EffectUnit } from './effects';
import { Biquad } from './filters';

/** Anillo de entrada (potencia de 2). Cabe la ventana más larga a 96 kHz. */
const RING = 8192;
const RING_MASK = RING - 1;
/** Anillo del mono diezmado que lee el detector. */
const DEC_RING = 1024;
const DEC_MASK = DEC_RING - 1;
/** Retardo mínimo de una cabeza: margen para la interpolación de 4 puntos. */
const MIN_DELAY = 16;
/** Ventana mínima del corrector, en segundos. */
const MIN_WINDOW_SEC = 0.012;
const MAX_WINDOW = 3000;
/** Tope del retardo: ventana + un periodo de sincronía + margen, dentro del anillo. */
const MAX_DELAY = RING - 8;
const F0_MIN = 70;
const F0_MAX = 1000;
/** Primera mínima de la diferencia normalizada que se acepta (YIN). */
const YIN_THRESHOLD = 0.15;
/** Por encima de esto, aunque sea la mínima global, no es voz. */
const VOICED_MAX = 0.35;
/** RMS mínimo de la ventana para considerarla voz (≈ -50 dBFS). */
const RMS_GATE = 0.003;
/** Cuánto se sostiene la corrección en un hueco del detector. */
const HOLD_SEC = 0.06;
/** Semitonos de histéresis antes de saltar a otra nota de la escala. */
const HYSTERESIS = 0.15;
/** Cada cuántas muestras diezmadas se vuelve a detectar. */
const DETECT_HOP = 32;
const LN2_12 = Math.LN2 / 12;

export class AutotuneUnit implements EffectUnit {
  private readonly bufL = new Float32Array(RING);
  private readonly bufR = new Float32Array(RING);
  private w = 0;

  // Detector
  private readonly lp1 = new Biquad();
  private readonly lp2 = new Biquad();
  private readonly dec: number;
  private readonly srd: number;
  private readonly tauMin: number;
  private readonly tauMax: number;
  private readonly yinWin: number;
  private readonly decBuf = new Float32Array(DEC_RING);
  private readonly scratch: Float32Array;
  private readonly diff: Float32Array;
  private decCount = 0;
  private dw = 0;
  private decFilled = 0;
  private sinceDetect = 0;

  // Estado de tono
  private voiced = false;
  private holdLeft = 0;
  private readonly holdSamples: number;
  private heldNote = -1;
  private desired = 0;
  private corr = 0;
  private corrCoef = 1;
  private periodIn: number;

  // Parámetros
  private amount = 1;
  private root = 9;
  private readonly mask = new Uint8Array(12);

  // Corrector
  /** Fase común de los pesos: la cabeza 1 pesa hann(phase); la 2, el resto. */
  private phase = 0.5;
  /** Retardo de cada cabeza, en muestras. */
  private d1: number;
  private d2: number;
  private wTarget: number;
  private readonly minWindow: number;

  constructor(private readonly sr: number) {
    this.dec = Math.max(1, Math.round(sr / 12000));
    this.srd = sr / this.dec;
    this.tauMin = Math.max(2, Math.floor(this.srd / F0_MAX));
    this.tauMax = Math.min(DEC_RING / 2 - 2, Math.ceil(this.srd / F0_MIN));
    this.yinWin = this.tauMax;
    this.scratch = new Float32Array(this.yinWin + this.tauMax + 1);
    this.diff = new Float32Array(this.tauMax + 2);
    const cutoff = Math.min(0.42 * this.srd, 4500);
    this.lp1.lowpass(cutoff, 0.5412, sr);
    this.lp2.lowpass(cutoff, 1.3066, sr);
    this.holdSamples = Math.round(HOLD_SEC * sr);
    this.minWindow = MIN_WINDOW_SEC * sr;
    this.periodIn = sr / 200;
    this.wTarget = this.windowFor(this.periodIn);
    this.d1 = MIN_DELAY + 0.5 * this.wTarget;
    this.d2 = MIN_DELAY;
    this.setParams({});
  }

  setParams(p: Record<string, number>): void {
    const root = Math.round(p['root'] ?? 9);
    this.root = ((root % 12) + 12) % 12;
    const scaleIndex = Math.max(0, Math.min(AUTOTUNE_SCALES.length - 1, Math.round(p['scale'] ?? 2)));
    const name = AUTOTUNE_SCALES[scaleIndex]!;
    const steps = SCALES[name];
    for (let i = 0; i < 12; i++) this.mask[i] = steps ? 0 : 1;
    if (steps) for (const s of steps) this.mask[s % 12] = 1;
    const speedMs = Math.max(1, p['speed'] ?? 0);
    this.corrCoef = 1 - Math.exp(-1 / ((speedMs * this.sr) / 1000));
    this.amount = Math.max(0, Math.min(1, p['amount'] ?? 1));
    // Una nota sostenida que deja de pertenecer a la escala no se queda.
    this.heldNote = -1;
  }

  /** Ventana del corrector: múltiplo par del periodo, ≥ 12 ms. */
  private windowFor(period: number): number {
    const two = 2 * period;
    const k = Math.max(1, Math.ceil(this.minWindow / two));
    return Math.min(MAX_WINDOW, two * k);
  }

  /**
   * Retardo de una cabeza que salta: `anchor` desplazado hacia atrás lo justo
   * (menos de un periodo) para quedar a un número entero de periodos de la
   * otra cabeza. Así las dos leen la misma fase de la onda y suman sin peine.
   */
  private syncedDelay(anchor: number, other: number): number {
    const period = this.periodIn;
    const off = (((other - anchor) % period) + period) % period;
    return anchor + off;
  }

  private inScale(note: number): boolean {
    return this.mask[(((note - this.root) % 12) + 12) % 12] === 1;
  }

  /** La nota de la escala más cercana, con histéresis sobre la que ya suena. */
  private targetNote(midi: number): number {
    let best = Math.round(midi);
    let bestDist = Infinity;
    const lo = Math.floor(midi) - 6;
    const hi = Math.ceil(midi) + 6;
    for (let k = lo; k <= hi; k++) {
      if (!this.inScale(k)) continue;
      const d = Math.abs(k - midi);
      if (d < bestDist) {
        bestDist = d;
        best = k;
      }
    }
    const held = this.heldNote;
    if (held >= 0 && this.inScale(held) && Math.abs(midi - held) - bestDist < HYSTERESIS) best = held;
    this.heldNote = best;
    return best;
  }

  /** YIN sobre la ventana diezmada más reciente. */
  private detect(): void {
    const span = this.yinWin + this.tauMax;
    if (this.decFilled < span + 1) return;
    const x = this.scratch;
    const start = this.dw - span;
    let energy = 0;
    for (let k = 0; k < span; k++) {
      const v = this.decBuf[(start + k) & DEC_MASK]!;
      x[k] = v;
      if (k < this.yinWin) energy += v * v;
    }
    const rms = Math.sqrt(energy / this.yinWin);
    const d = this.diff;
    d[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= this.tauMax; tau++) {
      let s = 0;
      for (let j = 0; j < this.yinWin; j++) {
        const a = x[j]! - x[j + tau]!;
        s += a * a;
      }
      running += s;
      d[tau] = running > 0 ? (s * tau) / running : 1;
    }
    let best = -1;
    for (let tau = this.tauMin; tau <= this.tauMax; tau++) {
      if (d[tau]! < YIN_THRESHOLD) {
        while (tau + 1 <= this.tauMax && d[tau + 1]! < d[tau]!) tau++;
        best = tau;
        break;
      }
    }
    if (best < 0) {
      let min = Infinity;
      for (let tau = this.tauMin; tau <= this.tauMax; tau++) {
        if (d[tau]! < min) {
          min = d[tau]!;
          best = tau;
        }
      }
      if (min >= VOICED_MAX) best = -1;
    }
    if (best < 0 || rms < RMS_GATE) {
      this.voiced = false;
      return;
    }
    let shift = 0;
    if (best > this.tauMin && best < this.tauMax) {
      const a = d[best - 1]!;
      const b = d[best]!;
      const c = d[best + 1]!;
      const den = a - 2 * b + c;
      if (den > 1e-12) shift = Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den));
    }
    const f0 = this.srd / (best + shift);
    const midi = 69 + 12 * Math.log2(f0 / 440);
    this.voiced = true;
    this.holdLeft = this.holdSamples;
    this.periodIn = this.sr / f0;
    this.wTarget = this.windowFor(this.periodIn);
    const target = this.targetNote(midi);
    this.desired = (target - midi) * this.amount;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const bufL = this.bufL;
    const bufR = this.bufR;
    for (let i = 0; i < n; i++) {
      const xl = l[i]!;
      const xr = r[i]!;
      const w = this.w;
      bufL[w] = xl;
      bufR[w] = xr;

      // ── Detector ──
      const mono = this.lp2.tick(this.lp1.tick((xl + xr) * 0.5));
      if (++this.decCount >= this.dec) {
        this.decCount = 0;
        this.decBuf[this.dw] = mono;
        this.dw = (this.dw + 1) & DEC_MASK;
        if (this.decFilled < DEC_RING) this.decFilled++;
        if (++this.sinceDetect >= DETECT_HOP) {
          this.sinceDetect = 0;
          this.detect();
        }
      }
      if (this.holdLeft > 0) this.holdLeft--;
      else if (!this.voiced) {
        this.desired = 0;
        this.heldNote = -1;
      }

      // ── Corrección ──
      this.corr += (this.desired - this.corr) * this.corrCoef;
      const ratio = Math.exp(this.corr * LN2_12);
      // Las dos cabezas leen al mismo ritmo (`ratio`), así que su separación
      // no cambia entre saltos. Los pesos los lleva una fase común que avanza
      // a ritmo FIJO (una vuelta por ventana, salga el ratio que salga): con
      // una corrección pequeña, atar los saltos al recorrido del retardo los
      // espaciaría segundos, y en ese tiempo la voz cambia de periodo y las
      // dos cabezas se desalinean.
      const step = 1 - ratio;
      const wt = this.wTarget;
      const prev = this.phase;
      let phase = prev + 1 / wt;
      let d1 = this.d1 + step;
      let d2 = this.d2 + step;
      // Cada cabeza salta cuando su peso es 0: al extremo desde el que va a
      // recorrer su vida (una ventana) y a un número entero de periodos de la
      // otra. Sin corrección, eso es el MISMO retardo que la otra: un retardo
      // puro, transparente también para lo que no es voz.
      const anchor = MIN_DELAY + (step < 0 ? -step * wt : 0);
      if (phase >= 1) {
        phase -= 1;
        d1 = this.syncedDelay(anchor, d2);
      } else if (prev < 0.5 && phase >= 0.5) {
        d2 = this.syncedDelay(anchor, d1);
      }
      // Red de seguridad para un cambio de sentido con la ventana moviéndose.
      d1 = d1 < MIN_DELAY ? MIN_DELAY : d1 > MAX_DELAY ? MAX_DELAY : d1;
      d2 = d2 < MIN_DELAY ? MIN_DELAY : d2 > MAX_DELAY ? MAX_DELAY : d2;
      this.phase = phase;
      this.d1 = d1;
      this.d2 = d2;
      const g1 = 0.5 - 0.5 * Math.cos(2 * Math.PI * phase);
      const g2 = 1 - g1;
      l[i] = g1 * readHermite(bufL, w, d1) + g2 * readHermite(bufL, w, d2);
      r[i] = g1 * readHermite(bufR, w, d1) + g2 * readHermite(bufR, w, d2);
      this.w = (w + 1) & RING_MASK;
    }
  }
}

/** Lectura fraccionaria (Hermite de 4 puntos) `d` muestras por detrás de `w`. */
function readHermite(buf: Float32Array, w: number, d: number): number {
  const pos = w - d;
  const ip = Math.floor(pos);
  const f = pos - ip;
  const xm1 = buf[(ip - 1) & RING_MASK]!;
  const x0 = buf[ip & RING_MASK]!;
  const x1 = buf[(ip + 1) & RING_MASK]!;
  const x2 = buf[(ip + 2) & RING_MASK]!;
  const c1 = 0.5 * (x1 - xm1);
  const c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2;
  const c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);
  return ((c3 * f + c2) * f + c1) * f + x0;
}
