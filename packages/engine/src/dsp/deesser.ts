/**
 * Orbit De-esser (DSP-05): baja las eses y no toca lo demás.
 *
 * El umbral es RELATIVO: compara lo que hay por encima de la frecuencia con el total. Una «s» es casi toda agudos y una
 * vocal casi nada, cante quien cante flojo o fuerte, así que la misma perilla vale para una toma entera.
 *
 * Baja una estantería aguda de polos fijos: mover la reducción no recalcula filtros y no hace ruido. Sin latencia.
 */

import { choice } from './choice';
import type { EffectUnit } from './effects';
import { timeCoef } from './filters';

const CHUNK = 128;
/** La estantería empieza por debajo de donde se busca: así baja la «s» entera y no solo su punta. */
const SHELF = 0.7;
/** Decibelios de reducción por decibelio pasado. */
const SLOPE = 1.5;
/** Por debajo de −67 dBFS no hay ninguna «s»: es ruido de fondo. */
const FLOOR = 2e-7;
const DB = 10 / Math.LN10;
const HALF_NEPER = Math.LN10 / 40;
const SWITCH_SECONDS = 0.01;

/** Entrada, su banda alta por el detector, y las salidas paso banda y paso alto de la estantería. */
const XL = new Float64Array(CHUNK);
const XR = new Float64Array(CHUNK);
const DL = new Float64Array(CHUNK);
const DR = new Float64Array(CHUNK);
const BL = new Float64Array(CHUNK);
const BR = new Float64Array(CHUNK);
const HL = new Float64Array(CHUNK);
const HR = new Float64Array(CHUNK);

/** Filtro de variable de estado en estéreo; `y` = paso alto y `band` = paso banda. `z`: dónde empieza su estado. */
function highBand(
  c: Float64Array, s: Float64Array, z: number, n: number,
  inL: Float64Array, inR: Float64Array, highL: Float64Array, highR: Float64Array, bandL: Float64Array, bandR: Float64Array,
): void {
  const a1 = c[0]!;
  const a2 = c[1]!;
  const a3 = c[2]!;
  let i1 = s[z]!;
  let i2 = s[z + 1]!;
  let j1 = s[z + 2]!;
  let j2 = s[z + 3]!;
  for (let i = 0; i < n; i++) {
    const x = inL[i]!;
    const v3 = x - i2;
    const v1 = a1 * i1 + a2 * v3;
    const v2 = i2 + a2 * i1 + a3 * v3;
    i1 = 2 * v1 - i1 + 1e-20;
    i2 = 2 * v2 - i2;
    const y = inR[i]!;
    const w3 = y - j2;
    const w1 = a1 * j1 + a2 * w3;
    const w2 = j2 + a2 * j1 + a3 * w3;
    j1 = 2 * w1 - j1 + 1e-20;
    j2 = 2 * w2 - j2;
    highL[i] = x - Math.SQRT2 * v1 - v2;
    highR[i] = y - Math.SQRT2 * w1 - w2;
    bandL[i] = v1;
    bandR[i] = w1;
  }
  s[z] = i1;
  s[z + 1] = i2;
  s[z + 2] = j1;
  s[z + 3] = j2;
}

export class DeEsserUnit implements EffectUnit {
  private readonly shelf = new Float64Array(3);
  private readonly detector = new Float64Array(3);
  /** Estado de los tres filtros: la estantería y las dos etapas del detector. */
  private readonly z = new Float64Array(12);
  /** Potencia de las eses, potencia total, reducción en dB, «Oír» y «Toda la voz» (de 0 a 1). */
  private readonly s = new Float64Array(5);
  /** Subida y bajada de cada detector, ataque, relajación y paso de los interruptores. */
  private readonly k = new Float64Array(7);
  /** Frecuencia, umbral y tope de reducción: los de ahora y los pedidos. */
  private readonly now = new Float64Array(3);
  private readonly to = new Float64Array([5500, -12, 8]);
  /** Para `readMeter`: la reducción más honda del bloque y lo más «s» que sonó, en dB de agudos frente al total. */
  private readonly seen = new Float64Array([0, -60]);
  private listen = 0;
  private whole = 0;
  private fresh = true;

  constructor(private readonly sr: number) {
    this.k[0] = timeCoef(0.0005, sr);
    this.k[1] = timeCoef(0.012, sr);
    this.k[2] = timeCoef(0.004, sr);
    this.k[3] = timeCoef(0.06, sr);
    this.k[6] = 1 / (SWITCH_SECONDS * sr);
    this.setParams({});
  }

  setParams(p: Record<string, number>): void {
    this.to[0] = Math.min(this.sr * 0.45, p['freq'] ?? 5500);
    this.to[1] = p['threshold'] ?? -12;
    this.to[2] = p['cut'] ?? 8;
    this.k[4] = timeCoef(p['attack'] ?? 0.001, this.sr);
    this.k[5] = timeCoef(p['release'] ?? 0.04, this.sr);
    this.whole = choice(p['band'], 2, 0);
    this.listen = choice(p['listen'], 2, 0);
    if (this.fresh) this.land();
  }

  private land(): void {
    this.now.set(this.to);
    this.tune();
    this.s[3] = this.listen;
    this.s[4] = this.whole;
  }

  reset(): void {
    this.z.fill(0);
    this.s.fill(0);
    this.fresh = true;
    this.land();
  }

  readMeter(out: Float64Array, at: number): void {
    out[at] = Math.exp(-2 * HALF_NEPER * this.seen[0]!);
    out[at + 1] = this.seen[1]!;
  }

  /** Los filtros, a la frecuencia de ahora. */
  private tune(): void {
    for (let f = 0; f < 2; f++) {
      const c = f === 0 ? this.shelf : this.detector;
      const g = Math.tan((Math.PI * this.now[0]! * (f === 0 ? SHELF : 1)) / this.sr);
      c[0] = 1 / (1 + g * (g + Math.SQRT2));
      c[1] = g * c[0]!;
      c[2] = g * c[1]!;
    }
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    this.fresh = false;
    this.seen[0] = 0;
    this.seen[1] = -60;
    for (let from = 0; from < n; from += CHUNK) this.run(l, r, from, Math.min(CHUNK, n - from), n - from);
  }

  private run(l: Float32Array, r: Float32Array, from: number, m: number, left: number): void {
    const { now, to, z, s, k } = this;
    const part = m / left;
    for (let i = 0; i < 3; i++) {
      if (now[i] === to[i]) continue;
      now[i] = part === 1 ? to[i]! : now[i]! + (to[i]! - now[i]!) * part;
      if (i === 0) this.tune();
    }
    for (let i = 0; i < m; i++) {
      XL[i] = l[from + i]!;
      XR[i] = r[from + i]!;
    }
    // La estantería va la última: `B` y `H` son suyas.
    highBand(this.detector, z, 0, m, XL, XR, DL, DR, BL, BR);
    highBand(this.detector, z, 4, m, DL, DR, DL, DR, BL, BR);
    highBand(this.shelf, z, 8, m, XL, XR, HL, HR, BL, BR);

    const threshold = now[1]!;
    const range = now[2]!;
    const essUp = k[0]!;
    const essDown = k[1]!;
    const allUp = k[2]!;
    const allDown = k[3]!;
    const attack = k[4]!;
    const release = k[5]!;
    const step = k[6]!;
    let ess = s[0]!;
    let all = s[1]!;
    let cut = s[2]!;
    let listen = s[3]!;
    let whole = s[4]!;
    let deepest = this.seen[0]!;
    let closest = this.seen[1]!;
    for (let i = 0; i < m; i++) {
      const x = XL[i]!;
      const y = XR[i]!;
      const pe = DL[i]! * DL[i]! + DR[i]! * DR[i]!;
      const pa = x * x + y * y;
      ess = pe + (pe > ess ? essUp : essDown) * (ess - pe);
      all = pa + (pa > all ? allUp : allDown) * (all - pa);
      let wanted = 0;
      if (ess > FLOOR) {
        const share = DB * Math.log(ess / (all + 1e-12));
        if (share > closest) closest = share;
        const over = share - threshold;
        if (over > 0) wanted = Math.min(range, SLOPE * over);
      }
      cut = wanted + (wanted > cut ? attack : release) * (cut - wanted);
      if (cut > deepest) deepest = cut;
      listen = this.listen > listen ? Math.min(1, listen + step) : Math.max(this.listen, listen - step);
      whole = this.whole > whole ? Math.min(1, whole + step) : Math.max(this.whole, whole - step);
      if (cut < 1e-4) {
        if (listen > 0) {
          l[from + i] = x * (1 - listen);
          r[from + i] = y * (1 - listen);
        }
        continue;
      }
      // Lo que se quita: de la estantería, o de todo.
      const half = Math.exp(-HALF_NEPER * cut);
      const high = 1 - half * half;
      const band = Math.SQRT2 * (1 - half);
      const eL = high * HL[i]! + band * BL[i]!;
      const eR = high * HR[i]! + band * BR[i]!;
      const cutL = eL + whole * (high * x - eL);
      const cutR = eR + whole * (high * y - eR);
      const outL = x - cutL;
      const outR = y - cutR;
      l[from + i] = outL + listen * (cutL - outL);
      r[from + i] = outR + listen * (cutR - outR);
    }
    s[0] = ess < 1e-30 ? 0 : ess;
    s[1] = all < 1e-30 ? 0 : all;
    s[2] = cut < 1e-9 ? 0 : cut;
    s[3] = listen;
    s[4] = whole;
    this.seen[0] = deepest;
    this.seen[1] = closest;
  }
}
