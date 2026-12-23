/**
 * Orbit Bombeo (DSP-02): el volumen baja y vuelve con una curva, a cada golpe.
 *
 * Tres disparos: el reloj del tema, las notas de un canal o el audio de otra pista. Con las notas da igual que el bombo
 * suene fuerte o flojo: baja siempre lo mismo, y en su muestra. Un compresor no puede prometer eso.
 *
 * «Agudos» dice cuánto baja lo que hay por encima del corte: a 100, todo por igual y sin filtros por medio.
 */

import { choice } from './choice';
import { Crossover } from './crossover';
import type { EffectUnit } from './effects';
import { timeCoef } from './filters';

const CHUNK = 128;
/** Beats de cada duración; el compás depende del tema. */
const BEATS = [0.25, 0.5, 0.75, 1, 2, 0] as const;
/** Golpes que caben en un bloque: 128 muestras son 2,7 ms. */
const MAX_HITS = 16;
/** El detector de golpes: la envolvente cae en 12 ms, la media tarda 20, y dos golpes no van a menos de 45. */
const FALL_SECONDS = 0.012;
const MEAN_SECONDS = 0.02;
const APART_SECONDS = 0.045;
const JUMP = 1.8;
const SWITCH_SECONDS = 0.01;
/** «Hace mucho»: sin golpe todavía, el volumen está arriba. */
const LONG_AGO = 1e12;

const XL = new Float64Array(CHUNK);
const XR = new Float64Array(CHUNK);
const LL = new Float64Array(CHUNK);
const LR = new Float64Array(CHUNK);
const HL = new Float64Array(CHUNK);
const HR = new Float64Array(CHUNK);
const GAIN = new Float64Array(CHUNK);

/** Índices de `now` y `to`. */
const DEPTH = 0;
const HIGHS = 1;
const SPLIT = 2;

export class PumpUnit implements EffectUnit {
  /** beat de la muestra 0, beats por muestra, 1 si rueda, inicio y largo del loop (0 = sin loop), beats por compás. */
  private transport: Float64Array = new Float64Array([0, 140 / 60 / 48000, 0, 0, 0, 4]);
  private readonly cross: Crossover;
  private readonly now = new Float64Array([0.6, 1, 150]);
  private readonly to = new Float64Array([0.6, 1, 150]);
  /** Ganancia, muestras desde el último golpe, envolvente y media del detector, y cruce puesto (de 0 a 1). */
  private readonly s = new Float64Array([1, LONG_AGO, 0, 0, 0]);
  /** Abajo, exponente de la curva, adelanto en segundos, alisado y umbral. */
  private readonly k = new Float64Array(5);
  private readonly fall: Float64Array;
  private readonly hits = new Int32Array(MAX_HITS);
  private hitCount = 0;
  private trigger = 0;
  private amount = 0.6;
  private mix = 1;
  private length = 3;
  private fresh = true;
  private readonly meter = new Float64Array([1, 1]);

  constructor(private readonly sr: number) {
    this.cross = new Crossover(sr);
    this.fall = new Float64Array([timeCoef(FALL_SECONDS, sr), timeCoef(MEAN_SECONDS, sr), 1 / (SWITCH_SECONDS * sr)]);
    this.setParams({});
  }

  bindTransport(t: Float64Array): void {
    this.transport = t;
  }

  /** Una nota del canal que lo dispara entra en la muestra `at` del bloque que viene. */
  hit(at: number): void {
    if (this.hitCount < MAX_HITS) this.hits[this.hitCount++] = at;
  }

  setParams(p: Record<string, number>): void {
    this.trigger = choice(p['trigger'], 3, 0);
    this.length = choice(p['length'], BEATS.length, 3);
    this.amount = Math.min(1, Math.max(0, p['amount'] ?? 0.6));
    this.to[DEPTH] = this.amount * this.mix;
    this.to[HIGHS] = Math.min(1, Math.max(0, p['highs'] ?? 1));
    this.to[SPLIT] = p['split'] ?? 150;
    this.k[0] = Math.min(0.95, Math.max(0, p['hold'] ?? 0.05));
    this.k[1] = Math.pow(4, p['curve'] ?? 0);
    this.k[2] = p['lead'] ?? 0.003;
    this.k[3] = timeCoef(p['smooth'] ?? 0.002, this.sr);
    this.k[4] = Math.pow(10, (p['threshold'] ?? -24) / 20);
    if (this.fresh) this.land();
  }

  /** La mezcla es bajar menos. Fuera, el seco no lleva el giro de fase del cruce y se cancelaría con él. */
  blend(mix: number): void {
    if (mix === this.mix) return;
    this.mix = mix;
    this.to[DEPTH] = this.amount * mix;
    if (this.fresh) this.land();
  }

  private land(): void {
    this.now.set(this.to);
    this.cross.tune(this.now, SPLIT);
    this.s[4] = this.to[HIGHS]! < 1 ? 1 : 0;
  }

  reset(): void {
    this.cross.reset();
    this.s[0] = 1;
    this.s[1] = LONG_AGO;
    this.s[2] = 0;
    this.s[3] = 0;
    this.hitCount = 0;
    this.meter[0] = 1;
    this.meter[1] = 1;
    this.fresh = true;
    this.land();
  }

  /** La ganancia más baja del bloque, y por dónde va la curva: 0 en el golpe, 1 de vuelta. */
  readMeter(out: Float64Array, at: number): void {
    out[at] = this.meter[0]!;
    out[at + 1] = this.meter[1]!;
  }

  process(l: Float32Array, r: Float32Array, n: number, scL: Float32Array | null, scR: Float32Array | null): void {
    this.fresh = false;
    this.meter[0] = 1;
    for (let from = 0; from < n; from += CHUNK) {
      const m = Math.min(CHUNK, n - from);
      this.follow(from, m, n - from, scL, scR);
      this.apply(l, r, from, m, n - from);
    }
    this.hitCount = 0;
  }

  /** La ganancia de cada muestra, en `GAIN`. */
  private follow(from: number, m: number, left: number, scL: Float32Array | null, scR: Float32Array | null): void {
    const { transport: t, s, k, now, to, fall, hits, trigger } = this;
    const perSample = t[1]!;
    const rolling = t[2]! > 0;
    const loopLength = t[4]!;
    const loopEnd = t[3]! + loopLength;
    const beats = this.length === 5 ? t[5]! : BEATS[this.length]!;
    const step = perSample / beats;
    const hold = k[0]!;
    const back = 1 / (1 - hold);
    const power = k[1]!;
    const smooth = k[3]!;
    const threshold = k[4]!;
    const apart = APART_SECONDS * this.sr;
    const ahead = k[2]! * this.sr * perSample;
    let depth = now[DEPTH]!;
    const depthStep = (to[DEPTH]! - depth) / left;
    let gain = s[0]!;
    let since = s[1]!;
    let env = s[2]!;
    let mean = s[3]!;
    let lowest = this.meter[0]!;
    let phase = 1;
    let next = 0;
    for (let i = 0; i < m; i++) {
      depth += depthStep;
      phase = 1;
      if (trigger === 0) {
        if (rolling) {
          let beat = t[0]! + (from + i) * perSample + ahead;
          if (loopLength > 0 && beat >= loopEnd) beat -= loopLength;
          const turns = beat / beats;
          phase = turns - Math.floor(turns);
        }
      } else {
        let hit = false;
        if (trigger === 1) {
          while (next < this.hitCount && hits[next]! <= from + i) {
            if (hits[next] === from + i) hit = true;
            next++;
          }
        } else if (scL && scR) {
          const v = Math.max(Math.abs(scL[from + i]!), Math.abs(scR[from + i]!));
          env = v > env ? v : env * fall[0]!;
          mean = env + fall[1]! * (mean - env);
          hit = env > threshold && env > JUMP * mean && since > apart;
        }
        since = hit ? 0 : since + 1;
        phase = since * step;
      }
      const up = phase <= hold ? 0 : phase >= 1 ? 1 : Math.pow((phase - hold) * back, power);
      const wanted = 1 - depth * (1 - up);
      gain = wanted + smooth * (gain - wanted);
      GAIN[i] = gain;
      if (gain < lowest) lowest = gain;
    }
    s[0] = gain;
    s[1] = Math.min(since, LONG_AGO);
    s[2] = env < 1e-30 ? 0 : env;
    s[3] = mean < 1e-30 ? 0 : mean;
    now[DEPTH] = m === left ? to[DEPTH]! : depth;
    this.meter[0] = lowest;
    this.meter[1] = Math.min(1, phase);
  }

  private apply(l: Float32Array, r: Float32Array, from: number, m: number, left: number): void {
    const { now, to, s } = this;
    const split = to[HIGHS]! < 1;
    let through = s[4]!;
    if (!split && through <= 0) {
      now[HIGHS] = 1;
      for (let i = 0; i < m; i++) {
        l[from + i]! *= GAIN[i]!;
        r[from + i]! *= GAIN[i]!;
      }
      return;
    }
    if (now[SPLIT] !== to[SPLIT]) {
      now[SPLIT] = m === left ? to[SPLIT]! : now[SPLIT]! + ((to[SPLIT]! - now[SPLIT]!) * m) / left;
      this.cross.tune(now, SPLIT);
    }
    // El cruce acaba de ponerse: vacío, y entra en fundido.
    if (through <= 0) this.cross.reset();
    for (let i = 0; i < m; i++) {
      XL[i] = l[from + i]!;
      XR[i] = r[from + i]!;
    }
    this.cross.divide(XL, XR, m, LL, LR, HL, HR);
    const step = this.fall[2]!;
    let highs = now[HIGHS]!;
    const highsStep = (to[HIGHS]! - highs) / left;
    for (let i = 0; i < m; i++) {
      highs += highsStep;
      through = split ? Math.min(1, through + step) : Math.max(0, through - step);
      const g = GAIN[i]!;
      const h = 1 - highs * (1 - g);
      const a = XL[i]! * g;
      const b = XR[i]! * g;
      l[from + i] = a + through * (LL[i]! * g + HL[i]! * h - a);
      r[from + i] = b + through * (LR[i]! * g + HR[i]! * h - b);
    }
    now[HIGHS] = m === left ? to[HIGHS]! : highs;
    s[4] = through;
  }
}
