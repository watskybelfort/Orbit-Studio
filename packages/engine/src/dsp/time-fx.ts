/**
 * Orbit Tiempo (DSP-01): a la mitad, repetir, frenazo, al revés… sin tocar el arreglo.
 *
 * Un anillo guarda lo que entra y la salida lo lee con un desfase que depende del compás. Cada vez que el desfase salta
 * hay un fundido, y la lectura que se va sigue a su propia velocidad: por eso no hay clics.
 *
 * Cuenta las vueltas del loop desde que se pulsa Play: «final de 8 compases» también existe con un patrón de uno.
 * `fire` dispara a mano, mande lo que mande «Cuándo»: es lo que hacen los pads y «Probar» mientras se mantienen.
 */

import { choice } from './choice';
import { Crossover } from './crossover';
import type { EffectUnit } from './effects';

const CHUNK = 128;
/** Modos, en el orden de la lista. */
const SPEED = [0.5, 2 / 3, 0.25] as const;
const REPEAT = 3;
const BRAKE = 4;
const START = 5;
const REVERSE = 6;
const GATE = 7;
const MODES = 8;
/** Tramo: en beats los tres primeros, y en compases los tres últimos. */
const SPAN_BEATS = [0.5, 1, 2] as const;
const SPAN_BARS = [1, 2, 4] as const;
/** Trozo en beats: 1/64 · 1/32T · 1/32 · 1/16T · 1/16 · 1/8T · 1/8 · 1/4. */
const SLICE = [1 / 16, 1 / 12, 1 / 8, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 1] as const;
/** Compases de cada grupo, según «Cuándo»: siempre, cinco finales y a mano. */
const GROUP = [0, 1, 2, 4, 8, 16, 0] as const;
/** Lo que cabe en el anillo: cuatro compases al revés a 90 BPM. */
const RING_SECONDS = 20;
/** Por debajo, «Grave intacto» está apagado. */
const LOW_OFF = 20.5;
/** Más de lo que retrasa una cadena, y menos de lo que nadie deja entre el Play y el final del loop. */
const START_LAG_SECONDS = 0.1;

const XL = new Float64Array(CHUNK);
const XR = new Float64Array(CHUNK);
const LL = new Float64Array(CHUNK);
const LR = new Float64Array(CHUNK);
const HL = new Float64Array(CHUNK);
const HR = new Float64Array(CHUNK);
/** Entran desfase y ganancia; se acumulan izquierda y derecha. Así ningún decimal cruza la llamada. */
const IO = new Float64Array(4);

/** Índices del estado que pasa de un bloque a otro. */
const D = 0; // la lectura que suena: desfase, cuánto crece por muestra y ganancia
const V = 1;
const G = 2;
const OLD_D = 3; // las mismas tres de la que se va
const OLD_V = 4;
const OLD_G = 5;
const OPEN = 6; // la puerta
const KEY = 7; // tramo en curso; −1 = pasa limpio
const NEXT = 8; // beat que toca, para notar un salto
const FIRED = 9; // beat del disparo a mano, contando vueltas
const LAPS = 10; // beats de las vueltas dadas desde el Play
const ACT = 11; // 0 = sale la entrada tal cual
const LOW = 12; // cruce puesto

export class TimeFxUnit implements EffectUnit {
  private readonly ringL: Float32Array;
  private readonly ringR: Float32Array;
  private readonly mask: number;
  private write = 0;
  /** beat de la muestra 0, beats por muestra, 1 si rueda, inicio y largo del loop (0 = sin loop), beats por compás. */
  private transport: Float64Array = new Float64Array([0, 140 / 60 / 48000, 0, 0, 0, 4]);
  private readonly cross: Crossover;
  private readonly s = new Float64Array(13);
  /** Trozo abierto de la puerta, exponente de la frenada, corte del grave, y alisado de la puerta. */
  private readonly k = new Float64Array(4);
  private mode = 0;
  private span = 3;
  private slice = 4;
  private when = 0;
  private fire = 0;
  private wasFiring = 0;
  private wasRolling = false;
  private mix = 1;
  /** La que suena ahora; va hacia `mix` a lo largo del bloque. −1 = sin estrenar. */
  private readonly mixNow = new Float64Array([-1]);
  private smooth = 1;
  private fade = 0;
  private fadeLength = 1;
  /** Sube cuando hay que fundir aunque el tramo sea el mismo: otro modo, otro trozo, un salto del cursor. */
  private version = 0;
  private readonly meter = new Float64Array([1, 0]);

  constructor(private readonly sr: number) {
    const size = 1 << Math.ceil(Math.log2(RING_SECONDS * sr));
    this.mask = size - 1;
    this.ringL = new Float32Array(size);
    this.ringR = new Float32Array(size);
    this.cross = new Crossover(sr);
    this.reset();
    this.setParams({});
  }

  bindTransport(t: Float64Array): void {
    this.transport = t;
  }

  setParams(p: Record<string, number>): void {
    const mode = choice(p['mode'], MODES, 0);
    const span = choice(p['span'], SPAN_BEATS.length + SPAN_BARS.length, 3);
    const slice = choice(p['chunk'], SLICE.length, 4);
    if (mode !== this.mode || span !== this.span || slice !== this.slice) this.version = (this.version + 1) & 0xffff;
    this.mode = mode;
    this.span = span;
    this.slice = slice;
    this.when = choice(p['when'], GROUP.length, 0);
    this.fire = choice(p['fire'], 2, 0);
    this.k[0] = p['open'] ?? 0.5;
    this.k[1] = p['brake'] ?? 1;
    const low = p['lowKeep'] ?? 20;
    if (low !== this.k[2]) {
      this.k[2] = low;
      this.cross.tune(this.k, 2);
    }
    const seconds = p['smooth'] ?? 0.012;
    this.smooth = Math.max(16, Math.round(seconds * this.sr));
    this.k[3] = Math.exp(-4 / (seconds * this.sr));
  }

  /** La mezcla, por dentro: el seco lleva el mismo giro de fase que el grave intacto, y no se cancelan. */
  blend(mix: number): void {
    this.mix = mix;
  }

  reset(): void {
    this.mixNow[0] = -1;
    this.ringL.fill(0);
    this.ringR.fill(0);
    this.write = 0;
    this.cross.reset();
    this.s.fill(0);
    this.s[G] = 1;
    this.s[OLD_G] = 1;
    this.s[OPEN] = 1;
    this.s[KEY] = -1;
    this.fade = 0;
    this.version = 0;
    this.wasFiring = 0;
    this.wasRolling = false;
    this.meter[1] = 0;
  }

  /** Su dato propio: cuántos beats por detrás va lo que suena. */
  readMeter(out: Float64Array, at: number): void {
    out[at] = this.meter[0]!;
    out[at + 1] = this.meter[1]!;
  }

  /** Suma a `IO[2]` e `IO[3]` lo que entró hace `IO[0]` muestras, por `IO[1]`. Hermite de 4 puntos. */
  private read(): void {
    const { mask, ringL, ringR } = this;
    const d = IO[0]!;
    const g = IO[1]!;
    const whole = Math.floor(d);
    const t = d - whole;
    const p = this.write - whole;
    const p0 = (whole > 0 ? p + 1 : p) & mask;
    const p1 = p & mask;
    const p2 = (p - 1) & mask;
    const p3 = (p - 2) & mask;
    const w0 = ((1 - 0.5 * t) * t - 0.5) * t * g;
    const w1 = ((1.5 * t - 2.5) * t * t + 1) * g;
    const w2 = ((2 - 1.5 * t) * t + 0.5) * t * g;
    const w3 = (0.5 * t - 0.5) * t * t * g;
    IO[2]! += w0 * ringL[p0]! + w1 * ringL[p1]! + w2 * ringL[p2]! + w3 * ringL[p3]!;
    IO[3]! += w0 * ringR[p0]! + w1 * ringR[p1]! + w2 * ringR[p2]! + w3 * ringR[p3]!;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    for (let from = 0; from < n; from += CHUNK) this.run(l, r, from, Math.min(CHUNK, n - from));
  }

  private run(l: Float32Array, r: Float32Array, from: number, n: number): void {
    const { transport: tr, s, k, mode, mask, ringL, ringR } = this;
    const perSample = tr[1]!;
    const first = tr[0]! + from * perSample;
    const rolling = tr[2]! > 0;
    const loopLength = tr[4]!;
    const loopEnd = tr[3]! + loopLength;
    const bar = tr[5]!;
    const beatSamples = 1 / perSample;
    const slice = SLICE[this.slice]!;
    let span = this.span < 3 ? SPAN_BEATS[this.span]! : SPAN_BARS[this.span - 3]! * bar;
    // Si no cabe en el anillo, medio tramo.
    while ((mode === REVERSE ? 2 : 1) * span * beatSamples > mask - 8192) span /= 2;
    const group = GROUP[this.when]! * bar;
    if (group > 0 && span > group) span = group;
    const fadeNew = Math.max(1, Math.min(this.smooth, Math.round((mode === REPEAT ? 0.5 * slice : 0.25 * span) * beatSamples)));

    // El Play empieza la cuenta; un salto del cursor funde; y una vuelta que cayó justo entre dos bloques también cuenta.
    const jump = first - s[NEXT]!;
    if (rolling && !this.wasRolling) {
      // Detrás de un efecto que va tarde, lo primero que llega es de antes del Play, y el reloj lo pone al final de un pase
      // que no ha existido: esa vuelta no cuenta.
      s[LAPS] = loopLength > 0 && loopEnd - first < START_LAG_SECONDS * this.sr * perSample ? -loopLength : 0;
      this.version = (this.version + 1) & 0xffff;
    } else if (rolling && Math.abs(jump) > 2 * perSample) {
      // La vuelta cae en una muestra entera: el beat se corre hasta una, y eso no es un salto.
      if (loopLength > 0 && Math.abs(jump + loopLength) < 2 * perSample) s[LAPS]! += loopLength;
      else if (loopLength > 0 && Math.abs(jump - loopLength) < 2 * perSample) s[LAPS]! -= loopLength;
      else this.version = (this.version + 1) & 0xffff;
    }
    this.wasRolling = rolling;

    // Dentro del bloque, el beat sigue creciendo al dar la vuelta: lo que resta el loop lo suma la cuenta.
    const fire = this.fire === 1;
    if (fire && this.wasFiring === 0) {
      // El 1/16 más cercano, también hacia atrás: pulsado un pelo tarde, entra ya y a tiempo.
      const now = first + s[LAPS]!;
      s[FIRED] = Math.round(now * 4) / 4;
      this.version = (this.version + 1) & 0xffff;
    }
    this.wasFiring = this.fire;

    const wantsLow = k[2]! > LOW_OFF;
    const splits = wantsLow || s[LOW]! > 0;
    for (let i = 0; i < n; i++) {
      XL[i] = l[from + i]!;
      XR[i] = r[from + i]!;
    }
    if (splits) {
      if (s[LOW]! <= 0) this.cross.reset();
      this.cross.divide(XL, XR, n, LL, LR, HL, HR);
    }

    const { version } = this;
    const open = k[0]! * slice;
    const brake = k[1]!;
    const gateCoef = k[3]!;
    const ramp = 1 / this.smooth;
    const laps = s[LAPS]!;
    const fired = s[FIRED]!;
    let d0 = s[D]!;
    let v0 = s[V]!;
    let g0 = s[G]!;
    let dOld = s[OLD_D]!;
    let vOld = s[OLD_V]!;
    let gOld = s[OLD_G]!;
    let gate = s[OPEN]!;
    let last = s[KEY]!;
    let act = s[ACT]!;
    let low = s[LOW]!;
    let fade = this.fade;
    let fadeLength = this.fadeLength;
    let write = this.write;
    let lowest = 1;
    let mix = this.mixNow[0]! < 0 ? this.mix : this.mixNow[0]!;
    const mixStep = (this.mix - mix) / n;
    for (let i = 0; i < n; i++) {
      mix += mixStep;
      const x = XL[i]!;
      const y = XR[i]!;
      if (splits) {
        low = wantsLow ? Math.min(1, low + ramp) : Math.max(0, low - ramp);
        ringL[write] = x + low * (HL[i]! - x);
        ringR[write] = y + low * (HR[i]! - y);
      } else {
        ringL[write] = x;
        ringR[write] = y;
      }

      // Dónde estamos y si toca actuar.
      const beat = first + i * perSample + laps;
      let turn = -1;
      let t = 0;
      if (rolling) {
        if (fire) {
          t = beat - fired;
          if (t >= 0) {
            // Un frenazo o un arranque mantenidos no vuelven a empezar: se quedan como acaban hasta soltar.
            turn = mode === BRAKE || mode === START ? 0 : Math.floor(t / span);
            t -= turn * span;
          }
        } else if (group > 0) {
          const g = Math.floor(beat / group);
          t = beat - g * group - (group - span);
          if (t >= 0) turn = g;
        } else if (this.when === 0) {
          turn = Math.floor(beat / span);
          t = beat - turn * span;
        }
      }
      const on = turn >= 0;
      // Cada tramo, cada trozo y cada cambio, una clave distinta.
      const key = on ? version * 1e10 + (turn % 1e6) * 1e4 + (mode === REPEAT ? Math.floor(t / slice) : 0) : -1;
      if (key !== last && fade === 0) {
        dOld = d0;
        vOld = v0;
        gOld = g0;
        fade = fadeLength = on ? fadeNew : this.smooth;
        last = key;
      }
      let d = 0;
      let v = 0;
      let g = 1;
      let opened = 1;
      if (key !== last) {
        // Aún fundiendo del cambio anterior: sigue como iba, y espera.
        v = v0;
        d = d0 + v;
        g = g0;
      } else if (on) {
        if (mode < REPEAT) {
          v = 1 - SPEED[mode]!;
          d = v * t * beatSamples;
        } else if (mode === REPEAT) {
          d = Math.floor(t / slice) * slice * beatSamples;
        } else if (mode === BRAKE) {
          const u = Math.max(0, 1 - t / span);
          const q = Math.pow(u, brake);
          v = 1 - q;
          d = (Math.min(t, span) - (span / (brake + 1)) * (1 - q * u)) * beatSamples;
          g = Math.min(1, 12 * u);
        } else if (mode === START) {
          const u = Math.min(1, t / span);
          const q = Math.pow(u, brake);
          v = 1 - q;
          d = (Math.min(t, span) - (span / (brake + 1)) * q * u) * beatSamples;
          g = Math.min(1, 12 * u);
        } else if (mode === REVERSE) {
          v = 2;
          d = 2 * t * beatSamples;
        } else if (mode === GATE) {
          opened = t % slice < open ? 1 : 0;
        }
      }
      gate = opened + gateCoef * (gate - opened);
      act = on || fade > 0 || gate < 0.9999 ? Math.min(1, act + ramp) : Math.max(0, act - ramp);
      if (act > 0 || splits) {
        IO[2] = 0;
        IO[3] = 0;
        this.write = write;
        let leaving = 0;
        if (fade > 0) {
          const q = fade / fadeLength;
          leaving = q * q * (3 - 2 * q);
          dOld += vOld;
          fade--;
          IO[0] = Math.min(Math.max(0, dOld), mask - 8);
          IO[1] = leaving * gOld;
          this.read();
        }
        IO[0] = Math.min(Math.max(0, d), mask - 8);
        IO[1] = (1 - leaving) * g;
        this.read();
        let wetL = IO[2]! * gate;
        let wetR = IO[3]! * gate;
        if (splits) {
          wetL += low * LL[i]!;
          wetR += low * LR[i]!;
          const dryL = x + low * (LL[i]! + HL[i]! - x);
          const dryR = y + low * (LR[i]! + HR[i]! - y);
          l[from + i] = x + act * (dryL + mix * (wetL - dryL) - x);
          r[from + i] = y + act * (dryR + mix * (wetR - dryR) - y);
        } else {
          // Sin cruce, lo que pasa limpio ya es la entrada: no hace falta mezclar.
          l[from + i] = x + mix * (wetL - x);
          r[from + i] = y + mix * (wetR - y);
        }
        if (g * gate < lowest) lowest = g * gate;
      }
      d0 = d;
      v0 = v;
      g0 = g;
      write = (write + 1) & mask;
    }
    s[D] = d0;
    s[V] = v0;
    s[G] = g0;
    s[OLD_D] = dOld;
    s[OLD_V] = vOld;
    s[OLD_G] = gOld;
    s[OPEN] = gate;
    s[KEY] = last;
    s[ACT] = act;
    s[LOW] = low;
    // Dónde tiene que estar el beat del bloque que viene.
    let next = first + n * perSample;
    if (loopLength > 0 && next >= loopEnd) {
      next -= loopLength;
      s[LAPS] = laps + loopLength;
    }
    s[NEXT] = rolling ? next : first;
    this.mixNow[0] = this.mix;
    this.fade = fade;
    this.fadeLength = fadeLength;
    this.write = write;
    this.meter[0] = lowest;
    this.meter[1] = d0 * perSample;
  }
}
