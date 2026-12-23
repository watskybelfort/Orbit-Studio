/**
 * Orbit Drive: saturar, recortar o plegar.
 *
 * A 1x es la curva de siempre, muestra a muestra, y así suena un proyecto que no diga otra cosa. A 2x y 4x (DSP-17) la
 * misma curva corre sobremuestreada y con ADAA —la media exacta de la curva entre dos muestras—, que juntos quitan las
 * notas falsas: con un tono de 5 kHz en Fold bajan de −11 a −74 dB.
 *
 * «Igualar volumen» es una ganancia fija: la que deja un seno de −12 dB con el nivel con el que entró. Sin ella gana
 * siempre el que suena más fuerte, no el mejor.
 */

import { choice } from './choice';
import type { EffectUnit } from './effects';
import { Biquad } from './filters';
import { OS_BLOCK, OS_LATENCY, Oversampler, type OversampleFactor } from './oversampler';

const FACTORS = [1, 2, 4] as const;
/** Lo que suman el ADAA y su FIR, redondeado (ver `clip.ts`). */
const CURVE_LATENCY: Readonly<Record<OversampleFactor, number>> = { 1: 0, 2: 1, 4: 0, 8: 0 };
/** El FIR que devuelve los agudos que se come el ADAA. */
const TREBLE: Readonly<Record<OversampleFactor, number>> = { 1: 0, 2: 0.17, 4: 0.14, 8: 0 };
/** Cuánto entra en la curva de cada modo. */
const SCALE = [1, 0.5, 0.4] as const;
/** De una calidad a otra: otra latencia y otros filtros. */
const SWITCH_SECONDS = 0.01;
const LN2 = Math.LN2;

const A = new Float64Array(OS_BLOCK);
const B = new Float64Array(OS_BLOCK);
/** Medio ciclo de seno de −12 dBFS, para igualar. */
const PROBE = Float64Array.from({ length: 32 }, (_, i) => 0.25 * Math.sin((Math.PI * (i + 0.5)) / 32));

export class DriveUnit implements EffectUnit {
  readonly maxLatency = OS_LATENCY[4];
  private readonly toneL = new Biquad();
  private readonly toneR = new Biquad();
  private readonly os = new Oversampler();
  private drive = 0.4;
  private driveNow = 0.4;
  private mode = 0;
  /** La salida, con lo que iguale. */
  private output = 1;
  private outputNow = 1;
  private fresh = true;
  /** La ganancia de entrada de la curva al empezar el trozo, y cuánto sube por muestra. */
  private k = 1;
  private kStep = 0;
  private quality = 0;
  private wanted = 0;
  private wait = 0;
  /** Por canal: las dos entradas anteriores del FIR y la última de la curva. */
  private readonly z = new Float64Array(6);
  /** Sobremuestreado: cuánto sube la ganancia por muestra de aquí, y el FIR de agudos. */
  private readonly up = new Float64Array(2);
  /** El fundido al cambiar de calidad, de 0 a 1. */
  private readonly fade = new Float64Array([1]);
  /** Con qué se calculó la ganancia de igualar, y cuánto dio. */
  private readonly matched = new Float64Array([NaN, NaN, 1]);
  private readonly step: number;

  constructor(private readonly sr: number) {
    this.step = 1 / (SWITCH_SECONDS * sr);
  }

  get latency(): number {
    return this.latencyOf(this.wanted);
  }

  private latencyOf(quality: number): number {
    const factor = FACTORS[quality]!;
    return OS_LATENCY[factor] + CURVE_LATENCY[factor];
  }

  setParams(p: Record<string, number>): void {
    this.drive = p['drive'] ?? 0.4;
    this.mode = choice(p['mode'], 3, 0);
    this.output = p['output'] ?? 1;
    this.wanted = choice(p['quality'], FACTORS.length, 0);
    if (choice(p['match'], 2, 0) === 1) {
      const m = this.matched;
      if (m[0] !== this.drive || m[1] !== this.mode) this.probe();
      this.output *= m[2]!;
    }
    if (this.fresh) this.land();
    this.toneL.lowpass(p['tone'] ?? 4000, 0.707, this.sr);
    this.toneR.copyFrom(this.toneL);
  }

  private land(): void {
    this.driveNow = this.drive;
    this.outputNow = this.output;
    this.quality = this.wanted;
    this.fade[0] = 1;
    this.wait = 0;
  }

  /** La ganancia que deja `PROBE` como entró. */
  private probe(): void {
    const m = this.matched;
    m[0] = this.drive;
    m[1] = this.mode;
    this.k = 1 + this.drive * 24;
    this.kStep = 0;
    let into = 0;
    for (let i = 0; i < PROBE.length; i++) {
      A[i] = PROBE[i]!;
      into += PROBE[i]! * PROBE[i]!;
    }
    this.shapeBlock(A, PROBE.length);
    let out = 0;
    for (let i = 0; i < PROBE.length; i++) out += 0.25 * A[i]! * A[i]!; // sale a la mitad
    m[2] = Math.min(16, Math.max(1 / 16, Math.sqrt(into / Math.max(1e-9, out))));
  }

  /** Vacía lo que guarda la señal. */
  private clear(): void {
    this.toneL.restart();
    this.toneR.restart();
    this.os.reset();
    this.z.fill(0);
  }

  reset(): void {
    this.clear();
    this.fresh = true;
    this.land();
  }

  /**
   * La curva sobre `buf[0..m)`, en sitio. Un bucle por modo y no un
   * `shape(x)` por muestra: esa llamada, sin inlinear, empaquetaba la muestra
   * de ida y de vuelta (ver `FX_A` en effects.ts).
   */
  private shapeBlock(buf: Float64Array, m: number): void {
    let k = this.k;
    const kStep = this.kStep;
    switch (this.mode) {
      case 1:
        for (let j = 0; j < m; j++) {
          k += kStep;
          const y = buf[j]! * k * 0.5;
          buf[j] = Math.max(-1, Math.min(1, y));
        }
        break;
      case 2:
        for (let j = 0; j < m; j++) {
          k += kStep;
          const y = buf[j]! * k * 0.4;
          // Foldback: pliega la señal dentro de [-1, 1]. Triángulo centrado en
          // (y-1): para |y|<=1 devuelve el propio y (identidad, aún no pliega)
          // y conserva la polaridad. Con (y+1) salía -y — la señal quedaba en
          // contrafase y un seno por debajo del umbral se atenuaba en vez de
          // saturar. El % de JS conserva el signo, así que se normaliza a
          // módulo positivo para que la curva sea simétrica.
          const mm = (((y - 1) % 4) + 4) % 4;
          buf[j] = Math.abs(mm - 2) - 1;
        }
        break;
      default: {
        if (kStep !== 0) {
          for (let j = 0; j < m; j++) {
            k += kStep;
            buf[j] = Math.tanh(buf[j]! * k) / Math.tanh(k * 0.25);
          }
          break;
        }
        // El denominador es constante en el bloque: fuera del bucle (el mismo
        // double; era la mitad de los `tanh` del modo por defecto).
        const norm = Math.tanh(k * 0.25);
        for (let j = 0; j < m; j++) buf[j] = Math.tanh(buf[j]! * k) / norm;
      }
    }
  }

  /**
   * La misma curva con ADAA de primer orden, `(F(u) − F(u₁)) / (u − u₁)`, con F su primitiva. `z` es dónde
   * empieza el estado del canal. Todo dentro del bucle, como en `clip.ts`.
   */
  private shapeSmooth(x: Float64Array, n: number, z: number): void {
    const kStep = this.up[0]!;
    const treble = this.up[1]!;
    const mem = this.z;
    const mode = this.mode;
    const scale = SCALE[mode]!;
    const centre = 1 + 2 * treble;
    let k = this.k;
    let norm = mode === 0 ? 1 / Math.tanh(k * 0.25) : 1;
    let x1 = mem[z]!;
    let x2 = mem[z + 1]!;
    let u1 = mem[z + 2]!;
    let F1 = 0;
    // La vuelta −1 solo calcula la primitiva de la última entrada: el modo puede haber cambiado.
    for (let i = -1; i < n; i++) {
      const x0 = i < 0 ? 0 : x[i]!;
      if (i >= 0 && kStep !== 0) {
        k += kStep;
        if (mode === 0) norm = 1 / Math.tanh(k * 0.25);
      }
      const u = i < 0 ? u1 : (centre * x1 - treble * (x0 + x2)) * k * scale;
      const h = u < 0 ? -u : u;
      let F: number;
      if (mode === 0) {
        F = h + Math.log1p(Math.exp(-2 * h)) - LN2;
      } else if (mode === 1) {
        F = h <= 1 ? 0.5 * u * u : h - 0.5;
      } else {
        const t = u + 1;
        const m = t - 4 * Math.floor(t * 0.25) - 1;
        F = m <= 1 ? 0.5 * m * m : 1 - 0.5 * (m - 2) * (m - 2);
      }
      if (i >= 0) {
        const d = u - u1;
        let y: number;
        if (d >= 1e-5 || d <= -1e-5) {
          y = (F - F1) / d;
        } else {
          // Casi iguales: la curva en el punto medio.
          const c = 0.5 * (u + u1);
          if (mode === 0) {
            y = Math.tanh(c);
          } else if (mode === 1) {
            y = c > 1 ? 1 : c < -1 ? -1 : c;
          } else {
            const t = c + 1;
            const m = t - 4 * Math.floor(t * 0.25) - 1;
            y = m <= 1 ? m : 2 - m;
          }
        }
        x[i] = y * norm;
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

  process(l: Float32Array, r: Float32Array, n: number): void {
    let out = this.outputNow;
    const outStep = (this.output - out) / n;
    this.k = 1 + this.driveNow * 24;
    this.kStep = ((this.drive - this.driveNow) * 24) / n;
    this.fresh = false;
    this.driveNow = this.drive;
    this.outputNow = this.output;
    for (let start = 0; start < n; start += OS_BLOCK) {
      const m = Math.min(OS_BLOCK, n - start);
      if (this.quality !== this.wanted && this.fade[0]! <= 0) {
        this.quality = this.wanted;
        this.clear();
        this.wait = this.latency;
      }
      for (let j = 0; j < m; j++) {
        A[j] = l[start + j]!;
        B[j] = r[start + j]!;
      }
      const factor = FACTORS[this.quality]!;
      if (factor === 1) {
        this.shapeBlock(A, m);
        this.shapeBlock(B, m);
      } else {
        this.os.up(A, B, m, factor);
        this.up[0] = this.kStep / factor;
        this.up[1] = TREBLE[factor];
        this.shapeSmooth(this.os.xL, m * factor, 0);
        this.shapeSmooth(this.os.xR, m * factor, 3);
        this.os.down(A, B, m, factor);
      }
      this.k += this.kStep * m;
      this.toneL.processPair(this.toneR, A, B, 0, m);
      for (let j = 0; j < m; j++) {
        out += outStep;
        l[start + j] = A[j]! * out * 0.5;
        r[start + j] = B[j]! * out * 0.5;
      }
      if (this.quality !== this.wanted || this.fade[0]! < 1) this.dip(l, r, start, m);
    }
  }

  /** Otra calidad: calla 10 ms, cambia y vuelve cuando el sobremuestreo ya tiene señal. */
  private dip(l: Float32Array, r: Float32Array, start: number, m: number): void {
    const leaving = this.quality !== this.wanted;
    const step = this.step;
    let fade = this.fade[0]!;
    let wait = this.wait;
    for (let i = start; i < start + m; i++) {
      if (leaving) fade = Math.max(0, fade - step);
      else if (wait > 0) wait--;
      else fade = Math.min(1, fade + step);
      l[i]! *= fade;
      r[i]! *= fade;
    }
    this.fade[0] = fade;
    this.wait = wait;
  }
}
