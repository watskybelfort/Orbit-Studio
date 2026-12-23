/**
 * Orbit Clip (DSP-03): recorta los picos contra un techo que se cumple.
 *
 * Empuje mete la señal contra el techo; Codo dice cuánto antes empieza a doblar. La curva corre sobremuestreada y con
 * ADAA (la media exacta de la curva entre dos muestras, en vez de su valor en cada una), que juntos quitan las notas
 * falsas de recortar. Al bajar de frecuencia el filtro se pasa del techo entre 0,1 y 0,6 dB, y otro recorte ahí las
 * traería de vuelta: lo sujeta un limitador de 32 muestras.
 *
 * A 1x es la curva sola: sin latencia, para cantar oyéndose.
 */

import { choice } from './choice';
import type { EffectUnit } from './effects';
import { timeCoef } from './filters';
import { LimiterGain } from './limiter-gain';
import { OS_BLOCK, OS_LATENCY, Oversampler, type OversampleFactor } from './oversampler';

const FACTORS = [1, 2, 4, 8] as const;
/** Lo que mira por delante el limitador del final. */
const LOOK = 32;
/** ADAA y su FIR retrasan una fracción de muestra: redondeada, 1 en ×2 y nada en el resto. */
const CURVE_LATENCY: Readonly<Record<OversampleFactor, number>> = { 1: 0, 2: 1, 4: 0, 8: 0 };
/** El ADAA se come agudos; este FIR de tres coeficientes se los devuelve antes de la curva. */
const TREBLE: Readonly<Record<OversampleFactor, number>> = { 1: 0, 2: 0.17, 4: 0.14, 8: 0 };
/** De un interruptor a otro, y de una calidad a otra. */
const SWITCH_SECONDS = 0.01;
/** Suelo del medidor de volumen: en silencio, «Igualar» vuelve despacio a lo que pide el empuje. */
const QUIET = 1e-12;
/** Larga: con una ventana corta la ganancia se mueve con cada golpe y bombea. */
const MATCH_SECONDS = 0.8;
const MATCH_MIN = Math.pow(10, -24 / 20);

const A = new Float64Array(OS_BLOCK);
const B = new Float64Array(OS_BLOCK);
const G = new Float64Array(OS_BLOCK);

/** Muestras de la línea del seco: un bloque y la mayor latencia caben de sobra. Potencia de dos. */
const DRY = 256;

const lin = (db: number): number => Math.pow(10, db / 20);

/** Índices de `now` y `to`: por dónde va cada valor que se mueve en rampa, y adónde. */
const IN = 0; // empuje − techo
const CEIL = 1;
const BEND = 2; // dónde empieza a doblar, de 0 (desde cero) a 1 (recorte duro)
const OUT = 3;

export class ClipUnit implements EffectUnit {
  readonly maxLatency = OS_LATENCY[8] + CURVE_LATENCY[8] + LOOK;
  private readonly os = new Oversampler();
  private readonly guard = new LimiterGain(LOOK, LOOK);
  private readonly heldL = new Float64Array(LOOK);
  private readonly heldR = new Float64Array(LOOK);
  private held = 0;
  /** Lo que entró, con su empuje, para «Oír lo quitado». */
  private readonly dryL = new Float64Array(DRY);
  private readonly dryR = new Float64Array(DRY);
  private dry = 0;
  private readonly now = new Float64Array([1, 1, 1, 1]);
  private readonly to = new Float64Array([1, 1, 1, 1]);
  /** Por canal: las dos entradas anteriores del FIR y la última de la curva. */
  private readonly z = new Float64Array(6);
  /** Energía que entra y que sale; interruptores «Igualar» y «Oír», de 0 a 1; y el fundido al cambiar de calidad. */
  private readonly s = new Float64Array(5);
  private readonly meter = new Float64Array(1);
  /** Para `readMeter`: cuánto se queda del pico más alto del bloque, y ese pico, con su empuje. */
  private readonly seen = new Float64Array([1, 0]);
  private readonly step: number;
  private match = 0;
  private listen = 0;
  private quality = 1;
  private wanted = 1;
  private wait = 0;
  private fresh = true;

  constructor(sr: number) {
    this.guard.coefs[0] = timeCoef(0.02, sr);
    this.meter[0] = timeCoef(MATCH_SECONDS, sr);
    this.step = 1 / (SWITCH_SECONDS * sr);
    this.reset();
  }

  get latency(): number {
    return this.wanted === 0 ? 0 : this.curveLatency(this.wanted) + LOOK;
  }

  private curveLatency(quality: number): number {
    const factor = FACTORS[quality]!;
    return OS_LATENCY[factor] + CURVE_LATENCY[factor];
  }

  setParams(p: Record<string, number>): void {
    this.wanted = choice(p['quality'], 4, 1);
    this.match = choice(p['match'], 2, 0);
    this.listen = choice(p['listen'], 2, 0);
    const ceiling = p['ceiling'] ?? -0.3;
    this.to[IN] = lin((p['push'] ?? 0) - ceiling);
    this.to[CEIL] = lin(ceiling);
    this.to[BEND] = 1 - Math.min(1, Math.max(0, p['knee'] ?? 0.25));
    this.to[OUT] = lin(p['output'] ?? 0);
    if (this.fresh) this.land();
  }

  /** Todo donde tiene que estar, sin recorrido: antes de la primera muestra. */
  private land(): void {
    for (let i = 0; i < 4; i++) this.now[i] = this.to[i]!;
    this.quality = this.wanted;
    const push = this.to[IN]! * this.to[CEIL]!;
    this.s[0] = QUIET;
    this.s[1] = QUIET * push * push;
    this.s[2] = this.match;
    this.s[3] = this.listen;
    this.s[4] = 1;
    this.wait = 0;
  }

  /** Vacía lo que guarda la señal. */
  private clear(): void {
    this.os.reset();
    this.guard.reset();
    this.heldL.fill(0);
    this.heldR.fill(0);
    this.held = 0;
    this.dryL.fill(0);
    this.dryR.fill(0);
    this.dry = 0;
    this.z.fill(0);
  }

  reset(): void {
    this.clear();
    this.fresh = true;
    this.land();
    this.seen[0] = 1;
    this.seen[1] = 0;
  }

  readMeter(out: Float64Array, at: number): void {
    out[at] = this.seen[0]!;
    out[at + 1] = this.seen[1]!;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    this.fresh = false;
    this.seen[0] = 1;
    this.seen[1] = 0;
    for (let from = 0; from < n; from += OS_BLOCK) this.run(l, r, from, Math.min(OS_BLOCK, n - from), n - from);
  }

  /** `m` muestras desde `from`; `left` son las que quedan hasta acabar la rampa. */
  private run(l: Float32Array, r: Float32Array, from: number, m: number, left: number): void {
    const { now, to, s, dryL, dryR } = this;
    // Otra calidad es otra latencia y otros filtros: calla 10 ms, cambia y vuelve.
    if (this.quality !== this.wanted && s[4]! <= 0) {
      this.quality = this.wanted;
      this.clear();
      this.wait = this.latency;
    }
    const quality = this.quality;
    const factor = FACTORS[quality]!;
    let gain = now[IN]!;
    const gainStep = (to[IN]! - gain) / left;
    let dry = this.dry;
    let top = 0;
    for (let i = 0; i < m; i++) {
      gain += gainStep;
      const a = l[from + i]! * gain;
      const b = r[from + i]! * gain;
      const high = Math.max(Math.abs(a), Math.abs(b));
      if (high > top) top = high;
      A[i] = a;
      B[i] = b;
      dryL[dry] = a;
      dryR[dry] = b;
      dry = (dry + 1) & (DRY - 1);
    }
    const bend = now[BEND]!;
    const bendStep = (to[BEND]! - bend) / left;
    const pushed = top * to[CEIL]!;
    if (pushed > this.seen[1]!) {
      const e = to[BEND]!;
      const q = top - e;
      this.seen[1] = pushed;
      this.seen[0] = top <= e ? 1 : top >= 2 - e ? 1 / top : 1 - (q * q) / (4 * (1 - e) * top);
    }
    if (factor === 1) {
      this.fold(A, m, bendStep);
      this.fold(B, m, bendStep);
    } else {
      this.os.up(A, B, m, factor);
      this.foldSmooth(this.os.xL, m * factor, bendStep / factor, 0, TREBLE[factor]);
      this.foldSmooth(this.os.xR, m * factor, bendStep / factor, 3, TREBLE[factor]);
      this.os.down(A, B, m, factor);
      this.hold(m);
    }

    const meter = this.meter[0]!;
    const step = this.step;
    const lag = quality === 0 ? 0 : this.curveLatency(quality) + LOOK;
    let back = (this.dry - lag) & (DRY - 1);
    let ceil = now[CEIL]!;
    const ceilStep = (to[CEIL]! - ceil) / left;
    let out = now[OUT]!;
    const outStep = (to[OUT]! - out) / left;
    let eIn = s[0]!;
    let eOut = s[1]!;
    let match = s[2]!;
    let listen = s[3]!;
    let fade = s[4]!;
    let wait = this.wait;
    const push = to[IN]! * to[CEIL]!;
    const unpush = 1 / (push * push);
    const quietOut = QUIET * push * push;
    const leaving = quality !== this.wanted;
    for (let i = 0; i < m; i++) {
      ceil += ceilStep;
      out += outStep;
      const a = A[i]! * ceil;
      const b = B[i]! * ceil;
      const inL = dryL[back]! * ceil;
      const inR = dryR[back]! * ceil;
      back = (back + 1) & (DRY - 1);
      // La entrada, a la misma hora que la salida: si no, el primer golpe sale sin igualar.
      const pIn = (inL * inL + inR * inR) * unpush + QUIET;
      const pOut = a * a + b * b + quietOut;
      eIn = pIn + meter * (eIn - pIn);
      eOut = pOut + meter * (eOut - pOut);
      match = this.match > match ? Math.min(1, match + step) : Math.max(this.match, match - step);
      listen = this.listen > listen ? Math.min(1, listen + step) : Math.max(this.listen, listen - step);
      let level = out;
      if (match > 0) {
        const same = Math.min(1, Math.max(MATCH_MIN, Math.sqrt(eIn / eOut)));
        level *= 1 + match * (same - 1);
      }
      if (leaving) fade = Math.max(0, fade - step);
      else if (wait > 0) wait--;
      else if (fade < 1) fade = Math.min(1, fade + step);
      level *= fade;
      const cutL = inL - a;
      const cutR = inR - b;
      l[from + i] = (a + listen * (cutL - a)) * level;
      r[from + i] = (b + listen * (cutR - b)) * level;
    }
    s[0] = eIn;
    s[1] = eOut;
    s[2] = match;
    s[3] = listen;
    s[4] = fade;
    this.wait = wait;
    this.dry = dry;
    const done = m === left;
    now[IN] = done ? to[IN]! : gain;
    now[CEIL] = done ? to[CEIL]! : ceil;
    now[OUT] = done ? to[OUT]! : out;
    now[BEND] = done ? to[BEND]! : bend + bendStep * m;
  }

  /** La curva a secas: recta hasta `a` y tangente al techo, que es 1, en `2 − a`. */
  private fold(x: Float64Array, n: number, bendStep: number): void {
    let a = this.now[BEND]!;
    for (let i = 0; i < n; i++) {
      a += bendStep;
      const v = x[i]!;
      const h = v < 0 ? -v : v;
      const q = h - a;
      const y = h <= a ? h : h >= 2 - a ? 1 : h - (q * q) / (4 * (1 - a));
      x[i] = v < 0 ? -y : y;
    }
  }

  /**
   * La misma curva con ADAA de primer orden: `(F(u) − F(u₁)) / (u − u₁)`, con F su primitiva. `z` es dónde empieza el
   * estado del canal. Todo va dentro del bucle: como función aparte, cada llamada empaquetaría un número.
   */
  private foldSmooth(x: Float64Array, n: number, bendStep: number, z: number, treble: number): void {
    const mem = this.z;
    let a = this.now[BEND]!;
    let w = 1 - a;
    let e = 2 - a;
    let top = 0.5 * e * e - (2 / 3) * w * w;
    const centre = 1 + 2 * treble;
    let x1 = mem[z]!;
    let x2 = mem[z + 1]!;
    let u1 = mem[z + 2]!;
    let F1 = 0;
    // La vuelta −1 solo calcula la primitiva de la última entrada: el codo puede haber cambiado.
    for (let i = -1; i < n; i++) {
      const x0 = i < 0 ? 0 : x[i]!;
      const u = i < 0 ? u1 : centre * x1 - treble * (x0 + x2);
      if (i >= 0 && bendStep !== 0) {
        a += bendStep;
        w = 1 - a;
        e = 2 - a;
        top = 0.5 * e * e - (2 / 3) * w * w;
        const g = u1 < 0 ? -u1 : u1;
        const r = g - a;
        F1 = g <= a ? 0.5 * g * g : g < e ? 0.5 * g * g - (r * r * r) / (12 * w) : top + (g - e);
      }
      const h = u < 0 ? -u : u;
      const q = h - a;
      const F = h <= a ? 0.5 * u * u : h < e ? 0.5 * h * h - (q * q * q) / (12 * w) : top + (h - e);
      if (i >= 0) {
        const d = u - u1;
        if (d >= 1e-5 || d <= -1e-5) {
          x[i] = (F - F1) / d;
        } else {
          // Casi iguales: la curva en el punto medio.
          const p = 0.5 * (u + u1);
          const g = p < 0 ? -p : p;
          const c = g - a;
          const y = g <= a ? g : g >= e ? 1 : g - (c * c) / (4 * w);
          x[i] = p < 0 ? -y : y;
        }
        x2 = x1;
        x1 = x0;
      }
      u1 = u;
      F1 = F;
    }
    mem[z] = x1;
    mem[z + 1] = x2;
    mem[z + 2] = u1;
  }

  /** El limitador del final, sobre `A` y `B`: de aquí nada sale por encima de 1. */
  private hold(m: number): void {
    const { heldL, heldR } = this;
    for (let i = 0; i < m; i++) {
      const peak = Math.max(Math.abs(A[i]!), Math.abs(B[i]!));
      G[i] = peak > 1 ? 1 / peak : 1;
    }
    this.guard.run(G, m);
    let at = this.held;
    for (let i = 0; i < m; i++) {
      const a = heldL[at]!;
      const b = heldR[at]!;
      heldL[at] = A[i]!;
      heldR[at] = B[i]!;
      at = at + 1 === LOOK ? 0 : at + 1;
      A[i] = a * G[i]!;
      B[i] = b * G[i]!;
    }
    this.held = at;
  }
}
