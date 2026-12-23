/**
 * El modo «Suave» del limitador (DSP-16) y quien elige entre él y el de siempre.
 *
 * El clásico baja de golpe, hasta 3,5 dB de una muestra a otra: con un 808 pasado eso es distorsión. Suave ve venir el
 * pico 2 ms antes y baja en rampa (`limiter-gain.ts`), y suelta despacio tras un tramo fuerte: el 808 sale entero.
 *
 * Un proyecto guardado sin `mode` sigue con el clásico, bit a bit: aquí solo se le pasa el bloque.
 */

import { choice } from './choice';
import type { EffectUnit } from './effects';
import { timeCoef } from './filters';
import { LimiterGain } from './limiter-gain';

const CHUNK = 128;
/** Muestras que mira por delante, y cuánto aguanta abajo para que un grave no lo mueva a cada ciclo. */
const LOOK = 96;
const HOLD_SECONDS = 0.012;
/** El tramo que se interpola va 16 muestras tarde. */
const PEAK_DELAY = 16;
/** La soltada lenta: baja en 300 ms y vuelve en doce veces `release`. */
const SLOW_ATTACK = 0.3;
const SLOW_RELEASE = 12;
/** Al cambiar de modo, calla y vuelve. */
const SWITCH_SECONDS = 0.005;

/**
 * Pico real: siete puntos entre cada dos muestras, con un seno cardinal de 32 coeficientes y ventana de Hann.
 * Con 16 clavaba el medidor de la norma, pero en un máster de techno uno más largo leía 0,6 dB por encima del techo.
 */
const TAPS = 32;
const BETWEEN = new Float64Array(7 * TAPS);
/** Cuánto puede crecer como mucho una señal entre muestras con esos coeficientes. */
const GROWTH = (() => {
  let most = 0;
  for (let k = 0; k < 7; k++) {
    let sum = 0;
    for (let j = 0; j < TAPS; j++) {
      const d = j - (TAPS / 2 - 1 + (k + 1) / 8);
      const c = (Math.sin(Math.PI * d) / (Math.PI * d)) * 0.5 * (1 + Math.cos((2 * Math.PI * d) / TAPS));
      BETWEEN[k * TAPS + j] = c;
      sum += c;
    }
    let all = 0;
    for (let j = 0; j < TAPS; j++) {
      BETWEEN[k * TAPS + j]! /= sum;
      all += Math.abs(BETWEEN[k * TAPS + j]!);
    }
    most = Math.max(most, all);
  }
  return most;
})();

const A = new Float64Array(CHUNK);
const B = new Float64Array(CHUNK);
const G = new Float64Array(CHUNK);

export class SmoothLimiter implements EffectUnit {
  private readonly guard: LimiterGain;
  private readonly heldL = new Float64Array(LOOK + PEAK_DELAY);
  private readonly heldR = new Float64Array(LOOK + PEAK_DELAY);
  private held = 0;
  /** Las últimas muestras, escritas dos veces: se leen seguidas, sin dar la vuelta. */
  private readonly pastL = new Float64Array(2 * TAPS);
  private readonly pastR = new Float64Array(2 * TAPS);
  private past = 0;
  /** Ganancia y techo: los de ahora y los pedidos. */
  private readonly now = new Float64Array([1, 1]);
  private readonly to = new Float64Array([1, 1]);
  private readonly meter = new Float64Array([1, 0]);
  private truePeak = 0;
  private fresh = true;

  constructor(private readonly sr: number) {
    this.guard = new LimiterGain(LOOK, Math.round(HOLD_SECONDS * sr));
    this.guard.coefs[1] = timeCoef(SLOW_ATTACK, sr);
  }

  get latency(): number {
    return this.truePeak === 1 ? LOOK + PEAK_DELAY : LOOK;
  }

  setParams(p: Record<string, number>): void {
    this.to[0] = Math.pow(10, (p['gain'] ?? 0) / 20);
    this.to[1] = Math.pow(10, (p['ceiling'] ?? -0.3) / 20);
    const release = p['release'] ?? 0.05;
    this.guard.coefs[0] = timeCoef(release, this.sr);
    this.guard.coefs[2] = timeCoef(SLOW_RELEASE * release, this.sr);
    this.truePeak = choice(p['truePeak'], 2, 0);
    if (this.fresh) this.now.set(this.to);
  }

  reset(): void {
    this.guard.reset();
    this.heldL.fill(0);
    this.heldR.fill(0);
    this.held = 0;
    this.pastL.fill(0);
    this.pastR.fill(0);
    this.past = 0;
    this.now.set(this.to);
    this.fresh = true;
    this.meter[0] = 1;
    this.meter[1] = 0;
  }

  readMeter(out: Float64Array, at: number): void {
    out[at] = this.meter[0]!;
    out[at + 1] = this.meter[1]!;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    this.fresh = false;
    this.meter[0] = 1;
    this.meter[1] = 0;
    for (let from = 0; from < n; from += CHUNK) this.run(l, r, from, Math.min(CHUNK, n - from), n - from);
  }

  private run(l: Float32Array, r: Float32Array, from: number, m: number, left: number): void {
    const { now, to, pastL, pastR, heldL, heldR, meter } = this;
    const between = this.truePeak === 1;
    let gain = now[0]!;
    let ceiling = now[1]!;
    const gainStep = (to[0]! - gain) / left;
    const ceilingStep = (to[1]! - ceiling) / left;
    let past = this.past;
    let loudest = meter[1]!;
    for (let i = 0; i < m; i++) {
      gain += gainStep;
      ceiling += ceilingStep;
      const x = l[from + i]! * gain;
      const y = r[from + i]! * gain;
      A[i] = x;
      B[i] = y;
      pastL[past] = x;
      pastL[past + TAPS] = x;
      pastR[past] = y;
      pastR[past + TAPS] = y;
      past = past + 1 === TAPS ? 0 : past + 1;
      let peak = Math.max(Math.abs(x), Math.abs(y));
      if (between) {
        let near = 0;
        for (let j = past; j < past + TAPS; j++) near = Math.max(near, Math.abs(pastL[j]!), Math.abs(pastR[j]!));
        // Si ni en el peor caso pasa del techo, no hace falta interpolar.
        if (near * GROWTH > ceiling) {
          for (let k = 0; k < 7 * TAPS; k += TAPS) {
            let a = 0;
            let b = 0;
            for (let j = 0; j < TAPS; j++) {
              const c = BETWEEN[k + j]!;
              a += pastL[past + j]! * c;
              b += pastR[past + j]! * c;
            }
            peak = Math.max(peak, Math.abs(a), Math.abs(b));
          }
        }
      }
      if (peak > loudest) loudest = peak;
      G[i] = peak > ceiling ? ceiling / peak : 1;
    }
    const done = m === left;
    now[0] = done ? to[0]! : gain;
    now[1] = done ? to[1]! : ceiling;
    this.past = past;
    this.guard.run(G, m);
    const length = between ? LOOK + PEAK_DELAY : LOOK;
    let at = this.held;
    let lowest = meter[0]!;
    for (let i = 0; i < m; i++) {
      const g = G[i]!;
      if (g < lowest) lowest = g;
      const x = heldL[at]!;
      const y = heldR[at]!;
      heldL[at] = A[i]!;
      heldR[at] = B[i]!;
      at = at + 1 >= length ? 0 : at + 1;
      l[from + i] = x * g;
      r[from + i] = y * g;
    }
    this.held = at;
    meter[0] = lowest;
    meter[1] = loudest;
  }
}

/** Con qué trabaja: el clásico, Suave, o Suave con pico real, que tarda 16 muestras más. */
type Way = 0 | 1 | 2;

/** El limitador entero: el clásico o Suave, según `mode`. */
export class LimiterModes implements EffectUnit {
  readonly maxLatency = LOOK + PEAK_DELAY;
  private readonly smooth: SmoothLimiter;
  private readonly params: Record<string, number> = {};
  private way: Way = 0;
  private wanted: Way = 0;
  /** Por dónde va el fundido de un modo a otro, de 0 (callado) a 1. */
  private readonly fade = new Float64Array([1]);
  private readonly step: number;
  private wait = 0;
  private fresh = true;

  constructor(sr: number, private readonly classic: EffectUnit) {
    this.smooth = new SmoothLimiter(sr);
    this.step = 1 / (SWITCH_SECONDS * sr);
  }

  get latency(): number {
    return this.wanted === 0 ? this.classic.latency ?? 0 : this.wanted === 1 ? LOOK : LOOK + PEAK_DELAY;
  }

  setParams(p: Record<string, number>): void {
    this.wanted = choice(p['mode'], 2, 0) === 0 ? 0 : choice(p['truePeak'], 2, 0) === 0 ? 1 : 2;
    Object.assign(this.params, p);
    if (this.fresh) this.way = this.wanted;
    this.tune();
  }

  /** Las perillas, a quien suena. Mientras se apaga para cambiar de modo sigue con las de antes. */
  private tune(): void {
    if (this.way !== this.wanted) return;
    if (this.way === 0) this.classic.setParams(this.params);
    else this.smooth.setParams(this.params);
  }

  private get unit(): EffectUnit {
    return this.way === 0 ? this.classic : this.smooth;
  }

  reset(): void {
    this.way = this.wanted;
    this.fresh = true;
    this.fade[0] = 1;
    this.wait = 0;
    this.classic.reset();
    this.smooth.reset();
    this.tune();
  }

  readMeter(out: Float64Array, at: number): void {
    this.unit.readMeter?.(out, at);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    this.fresh = false;
    if (this.way !== this.wanted && this.fade[0]! <= 0) {
      this.way = this.wanted;
      this.unit.reset();
      this.tune();
      this.wait = this.latency;
    }
    this.unit.process(l, r, n, null, null);
    if (this.way === this.wanted && this.fade[0] === 1) return;
    const leaving = this.way !== this.wanted;
    let fade = this.fade[0]!;
    let wait = this.wait;
    for (let i = 0; i < n; i++) {
      if (leaving) fade = Math.max(0, fade - this.step);
      else if (wait > 0) wait--;
      else fade = Math.min(1, fade + this.step);
      l[i]! *= fade;
      r[i]! *= fade;
    }
    this.fade[0] = fade;
    this.wait = wait;
  }
}
