/**
 * Unidades de efecto del mixer. Procesan bloques L/R in-place.
 * El dry/wet (mix) lo aplica el kernel; el sidechain llega como buffers aparte.
 * Nada de alocaciones dentro de process().
 */

import type { EffectKind } from '@orbit/core';
import { AutotuneUnit } from './autotune';
import { OrbitConvolver } from './convolver';
import { DelayLine } from './delayline';
import { Allpass1, Biquad, COEF_SMOOTH_SECONDS, EnvFollower, SVF, timeCoef } from './filters';
import { TWO_PI } from './osc';
import { Reverb } from './reverb';
import { Vinyl } from './vinyl';

export interface EffectUnit {
  setParams(params: Record<string, number>): void;
  setTempo?(bpm: number): void;
  process(
    l: Float32Array,
    r: Float32Array,
    n: number,
    scL: Float32Array | null,
    scR: Float32Array | null,
  ): void;
  /** Retardo que mete el efecto, en muestras. Constante mientras no cambien los params. */
  readonly latency?: number;
  /** Notas MIDI objetivo (modo MIDI): flags[0..127] = 1 si suena. Sin alocar. */
  setTargetNotes?(flags: Uint8Array): void;
  /**
   * Historial de tono desde la última llamada, en `out` (preasignado por quien
   * llama), de 4 en 4: [midiEntrada, midiObjetivo, midiSalida, sonoro(0|1)].
   * Devuelve cuántos puntos escribió (≤ out.length/4). Sin voz: midi = NaN.
   */
  readPitch?(out: Float32Array): number;
}

const dbToLin = (db: number) => Math.pow(10, db / 20);

// Flush de denormales (mismo mecanismo que reverb.ts y filters.ts): DelayUnit,
// FlangerUnit y PhaserUnit tienen lazos de feedback estructuralmente idénticos
// a los combs de la reverb (línea de retardo + ganancia < 1 realimentada), así
// que la cola sin entrada tiene el mismo riesgo de quedarse rondando en rango
// denormal — o, peor, sin llegar nunca a 0 exacto (medido en Biquad: con dos
// estados acoplados el sistema puede caer en un ciclo límite DENTRO del rango
// subnormal que no converge solo, y se queda ahí para siempre en vez de
// decaer). DelayUnit y PhaserUnit ya heredan un piso no-nulo de su propio
// Biquad/Allpass1 en el lazo (filters.ts ya lo tapa), pero sumar aquí también
// deja el fix autocontenido en la línea de retardo misma —no depende de que
// el filtro de turno nunca cambie— y cubre a FlangerUnit, que no tiene ningún
// filtro en su lazo. El punto fijo (eps/(1-feedback), feedback máx. 0.95 en
// delay/0.9 en flanger/phaser por el ParamSpec) da ≤2e-19: muy por debajo del
// piso de 24 bits (~6e-8).
const ANTI_DENORMAL = 1e-20;

// ── EQ paramétrico ───────────────────────────────────────────────────────────

class EqUnit implements EffectUnit {
  private hpL = new Biquad(); private hpR = new Biquad();
  private lowL = new Biquad(); private lowR = new Biquad();
  private midL = new Biquad(); private midR = new Biquad();
  private highL = new Biquad(); private highR = new Biquad();
  private lpL = new Biquad(); private lpR = new Biquad();
  private useHp = false;
  private useLp = false;

  constructor(private sr: number) {}

  setParams(p: Record<string, number>): void {
    const hp = p['hpFreq'] ?? 20;
    const lp = p['lpFreq'] ?? 20000;
    this.useHp = hp > 22;
    this.useLp = lp < 19500;
    if (this.useHp) { this.hpL.highpass(hp, 0.707, this.sr); this.hpR.copyFrom(this.hpL); }
    if (this.useLp) { this.lpL.lowpass(lp, 0.707, this.sr); this.lpR.copyFrom(this.lpL); }
    this.lowL.lowShelf(p['lowFreq'] ?? 120, p['lowGain'] ?? 0, this.sr);
    this.lowR.copyFrom(this.lowL);
    this.midL.peaking(p['midFreq'] ?? 1000, p['midGain'] ?? 0, p['midQ'] ?? 1, this.sr);
    this.midR.copyFrom(this.midL);
    this.highL.highShelf(p['highFreq'] ?? 6000, p['highGain'] ?? 0, this.sr);
    this.highR.copyFrom(this.highL);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    for (let i = 0; i < n; i++) {
      let a = l[i]!;
      let b = r[i]!;
      if (this.useHp) { a = this.hpL.tick(a); b = this.hpR.tick(b); }
      a = this.lowL.tick(a); b = this.lowR.tick(b);
      a = this.midL.tick(a); b = this.midR.tick(b);
      a = this.highL.tick(a); b = this.highR.tick(b);
      if (this.useLp) { a = this.lpL.tick(a); b = this.lpR.tick(b); }
      l[i] = a; r[i] = b;
    }
  }
}

// ── Compresor (con sidechain opcional) ───────────────────────────────────────

class CompressorUnit implements EffectUnit {
  private env = new EnvFollower();
  private attackCoef = 0;
  private releaseCoef = 0;
  private threshold = -18;
  private ratio = 4;
  private knee = 6;
  private makeupLin = 1;

  constructor(private sr: number) {}

  setParams(p: Record<string, number>): void {
    this.attackCoef = timeCoef(p['attack'] ?? 0.01, this.sr);
    this.releaseCoef = timeCoef(p['release'] ?? 0.15, this.sr);
    this.threshold = p['threshold'] ?? -18;
    this.ratio = Math.max(1, p['ratio'] ?? 4);
    this.knee = p['knee'] ?? 6;
    this.makeupLin = dbToLin(p['makeup'] ?? 0);
  }

  process(l: Float32Array, r: Float32Array, n: number, scL: Float32Array | null, scR: Float32Array | null): void {
    const detL = scL ?? l;
    const detR = scR ?? r;
    for (let i = 0; i < n; i++) {
      const det = Math.max(Math.abs(detL[i]!), Math.abs(detR[i]!));
      const env = this.env.tick(det, this.attackCoef, this.releaseCoef);
      const envDb = env <= 1e-6 ? -120 : 20 * Math.log10(env);
      const over = envDb - this.threshold;
      let gr = 0;
      if (over > this.knee / 2) {
        gr = over * (1 / this.ratio - 1);
      } else if (over > -this.knee / 2) {
        const x = over + this.knee / 2;
        gr = ((1 / this.ratio - 1) * x * x) / (2 * this.knee);
      }
      const g = dbToLin(gr) * this.makeupLin;
      l[i]! *= g;
      r[i]! *= g;
    }
  }
}

// ── Limiter lookahead ────────────────────────────────────────────────────────

const LOOKAHEAD = 64;

/**
 * Detector de true peak (BS.1770-4, anexo 2): el pico ENTRE muestras se estima
 * sobremuestreando ×4 con un sinc de 8 coeficientes y ventana de Hann. Las tres
 * fases intermedias (¼, ½, ¾) se precalculan aquí, fuera del audio thread.
 */
const TP_TAPS = 8;
const TP_PHASES = [0.25, 0.5, 0.75] as const;
const TP_COEF: Float64Array = (() => {
  const c = new Float64Array(TP_PHASES.length * TP_TAPS);
  TP_PHASES.forEach((p, ph) => {
    let sum = 0;
    for (let j = 0; j < TP_TAPS; j++) {
      const d = j - (3 + p); // distancia al punto interpolado entre h[3] y h[4]
      const sinc = Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d);
      const w = 0.5 * (1 + Math.cos((Math.PI * d) / 4));
      c[ph * TP_TAPS + j] = sinc * w;
      sum += sinc * w;
    }
    // Ganancia DC unidad: una señal constante no "crece" entre muestras.
    for (let j = 0; j < TP_TAPS; j++) c[ph * TP_TAPS + j]! /= sum;
  });
  return c;
})();

class LimiterUnit implements EffectUnit {
  private dl = new DelayLine(LOOKAHEAD + 4);
  private dr = new DelayLine(LOOKAHEAD + 4);
  private envGain = 1;
  private releaseCoef = 0;
  private gainIn = 1;
  private ceilingLin = dbToLin(-0.3);

  // Cola monótona creciente para el MÍNIMO de `target` sobre la ventana de
  // lookahead. Sin ella, la ganancia se calculaba con la muestra que ENTRA pero
  // se aplicaba a la que SALE (64 muestras después): el envolvente ya había
  // liberado hacia 1 y el pico salía por encima del techo (un click de +12 dB
  // clipeaba a +1.3 dBFS). Con el mínimo de la ventana, la ganancia ya está
  // baja cuando el pico llega a la salida.
  private static readonly DQ_CAP = LOOKAHEAD + 2;
  private dqVal = new Float64Array(LimiterUnit.DQ_CAP);
  private dqAt = new Int32Array(LimiterUnit.DQ_CAP);
  private dqHead = 0;
  private dqCount = 0;
  private sampleIdx = 0;
  // True peak (opcional): historia de 8 muestras por canal, preasignada.
  private truePeak = false;
  private histL = new Float64Array(TP_TAPS);
  private histR = new Float64Array(TP_TAPS);
  private histPos = 0;

  constructor(private sr: number) {}

  setParams(p: Record<string, number>): void {
    this.gainIn = dbToLin(p['gain'] ?? 0);
    this.ceilingLin = dbToLin(p['ceiling'] ?? -0.3);
    this.releaseCoef = timeCoef(p['release'] ?? 0.05, this.sr);
    this.truePeak = (p['truePeak'] ?? 0) >= 0.5;
  }

  /** Pico entre muestras del tramo que acaba de completar la historia (sobremuestreo ×4). */
  private interPeak(h: Float64Array): number {
    let peak = 0;
    for (let ph = 0; ph < TP_PHASES.length; ph++) {
      let y = 0;
      for (let j = 0; j < TP_TAPS; j++) y += h[(this.histPos + j) % TP_TAPS]! * TP_COEF[ph * TP_TAPS + j]!;
      const a = Math.abs(y);
      if (a > peak) peak = a;
    }
    return peak;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const cap = LimiterUnit.DQ_CAP;
    // Rebase muy de tarde en tarde para que sampleIdx no desborde el Int32 (a
    // 48 kHz, ~12 h de audio continuo): los índices solo importan en relativo.
    if (this.sampleIdx >= 0x40000000) {
      for (let k = 0; k < this.dqCount; k++) {
        const s = (this.dqHead + k) % cap;
        this.dqAt[s]! -= this.sampleIdx;
      }
      this.sampleIdx = 0;
    }
    for (let i = 0; i < n; i++) {
      const inL = l[i]! * this.gainIn;
      const inR = r[i]! * this.gainIn;
      let peak = Math.max(Math.abs(inL), Math.abs(inR), 1e-9);
      if (this.truePeak) {
        // La historia avanza con la muestra nueva; el tramo interpolado queda
        // 4 muestras atrás, que el lookahead de 64 cubre de sobra.
        this.histL[this.histPos] = inL;
        this.histR[this.histPos] = inR;
        this.histPos = (this.histPos + 1) % TP_TAPS;
        peak = Math.max(peak, this.interPeak(this.histL), this.interPeak(this.histR));
      }
      const target = Math.min(1, this.ceilingLin / peak);
      // Encolar por el back manteniendo la monotonía (el mínimo queda al frente).
      while (this.dqCount > 0) {
        const back = (this.dqHead + this.dqCount - 1) % cap;
        if (this.dqVal[back]! >= target) this.dqCount--;
        else break;
      }
      const slot = (this.dqHead + this.dqCount) % cap;
      this.dqVal[slot] = target;
      this.dqAt[slot] = this.sampleIdx;
      this.dqCount++;
      // Desencolar por el frente lo que ya salió de la ventana de lookahead.
      while (this.dqCount > 0 && this.dqAt[this.dqHead]! < this.sampleIdx - LOOKAHEAD) {
        this.dqHead = (this.dqHead + 1) % cap;
        this.dqCount--;
      }
      const windowMin = this.dqVal[this.dqHead]!;
      // Ataque anticipado (el mínimo baja en cuanto el pico ENTRA en la ventana);
      // la liberación solo actúa cuando el pico ya salió.
      if (windowMin < this.envGain) this.envGain = windowMin;
      else this.envGain = windowMin + (this.envGain - windowMin) * this.releaseCoef;
      const outL = this.dl.read(LOOKAHEAD);
      const outR = this.dr.read(LOOKAHEAD);
      this.dl.write(inL);
      this.dr.write(inR);
      l[i] = outL * this.envGain;
      r[i] = outR * this.envGain;
      this.sampleIdx++;
    }
  }
}

// ── Reverb ───────────────────────────────────────────────────────────────────

class ReverbUnit implements EffectUnit {
  private rv: Reverb;
  private out: [number, number] = [0, 0];

  constructor(private sr: number) {
    this.rv = new Reverb(sr);
  }

  setParams(p: Record<string, number>): void {
    this.rv.set(p['size'] ?? 0.6, p['damp'] ?? 0.4, p['width'] ?? 1, p['predelay'] ?? 0.02, this.sr);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    for (let i = 0; i < n; i++) {
      this.rv.tick(l[i]!, r[i]!, this.out);
      l[i] = this.out[0];
      r[i] = this.out[1];
    }
  }
}

// ── Convolver (reverb por convolución con IR sintética) ──────────────────────

class ConvolverUnit implements EffectUnit {
  private cv: OrbitConvolver;

  constructor(sr: number) {
    this.cv = new OrbitConvolver(sr);
  }

  setParams(p: Record<string, number>): void {
    // La IR solo se regenera si cambia size/decay/damp (lo hace OrbitConvolver);
    // predelay y width son proceso, no cola.
    this.cv.set(
      p['size'] ?? 0.6,
      p['decay'] ?? 1.8,
      p['damp'] ?? 0.45,
      p['predelay'] ?? 0.02,
      p['width'] ?? 1,
    );
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    this.cv.process(l, r, n);
  }
}

// ── Vinilo (lo-fi de disco) ──────────────────────────────────────────────────

class VinylUnit implements EffectUnit {
  private vy: Vinyl;

  constructor(sr: number) {
    this.vy = new Vinyl(sr);
  }

  setParams(p: Record<string, number>): void {
    this.vy.set(
      p['crackle'] ?? 0.35,
      p['noise'] ?? 0.3,
      p['wow'] ?? 0.3,
      p['flutter'] ?? 0.25,
      p['tone'] ?? 8000,
    );
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    this.vy.process(l, r, n);
  }
}

// ── Delay sincronizado ───────────────────────────────────────────────────────

const DELAY_BEATS = [0.125, 0.25, 0.375, 0.5, 0.75, 1, 1.5, 2];

class DelayUnit implements EffectUnit {
  private dl: DelayLine;
  private dr: DelayLine;
  private fbFilterL = new Biquad();
  private fbFilterR = new Biquad();
  private delaySamples = 12000;
  private feedback = 0.4;
  private pingpong = true;
  private bpm = 140;
  private timeIndex = 4;

  constructor(private sr: number) {
    /*
     * 6 s y no 4: el tempo mínimo son 20 BPM, y "1/2" son dos pulsos = 6 s.
     * Con 4 s el delay recortaba el valor en SILENCIO y el eco de 1/2 a 20 BPM
     * llegaba a los 4 s (medido: muestra 176 398 en vez de 264 600). Son 64 KB
     * más por unidad estéreo; el bug costaba la mitad de la cola.
     */
    this.dl = new DelayLine(sr * 6);
    this.dr = new DelayLine(sr * 6);
  }

  setTempo(bpm: number): void {
    this.bpm = bpm;
    this.recalc();
  }

  private recalc(): void {
    const beats = DELAY_BEATS[Math.round(this.timeIndex)] ?? 0.75;
    this.delaySamples = Math.min(this.sr * 6 - 2, beats * (60 / this.bpm) * this.sr);
  }

  setParams(p: Record<string, number>): void {
    this.timeIndex = p['time'] ?? 4;
    this.feedback = p['feedback'] ?? 0.4;
    this.pingpong = (p['pingpong'] ?? 1) >= 0.5;
    const f = p['filter'] ?? 3500;
    this.fbFilterL.lowpass(f, 0.707, this.sr);
    this.fbFilterR.copyFrom(this.fbFilterL);
    this.recalc();
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    for (let i = 0; i < n; i++) {
      const tapL = this.fbFilterL.tick(this.dl.read(this.delaySamples));
      const tapR = this.fbFilterR.tick(this.dr.read(this.delaySamples));
      if (this.pingpong) {
        this.dl.write(l[i]! * 0.5 + r[i]! * 0.5 + tapR * this.feedback + ANTI_DENORMAL);
        this.dr.write(tapL * this.feedback + ANTI_DENORMAL);
      } else {
        this.dl.write(l[i]! + tapL * this.feedback + ANTI_DENORMAL);
        this.dr.write(r[i]! + tapR * this.feedback + ANTI_DENORMAL);
      }
      l[i] = tapL;
      r[i] = tapR;
    }
  }
}

// ── Chorus / Flanger ─────────────────────────────────────────────────────────

class ChorusUnit implements EffectUnit {
  private lines: DelayLine[] = [];
  private phases: number[] = [];
  private rate = 0.8;
  private depth = 0.5;
  private voices = 3;

  constructor(private sr: number) {
    for (let i = 0; i < 6; i++) {
      this.lines.push(new DelayLine(Math.ceil(sr * 0.06)));
      this.phases.push(i / 6);
    }
  }

  setParams(p: Record<string, number>): void {
    this.rate = p['rate'] ?? 0.8;
    this.depth = p['depth'] ?? 0.5;
    this.voices = Math.min(6, Math.max(2, Math.round(p['voices'] ?? 3)));
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const inc = this.rate / this.sr;
    const base = 0.014 * this.sr;
    const mod = 0.008 * this.sr * this.depth;
    for (let i = 0; i < n; i++) {
      const mono = (l[i]! + r[i]!) * 0.5;
      let outL = 0;
      let outR = 0;
      for (let v = 0; v < this.voices; v++) {
        const line = this.lines[v]!;
        const ph = this.phases[v]!;
        const d = base + mod * Math.sin(TWO_PI * ph);
        const s = line.read(d);
        line.write(mono);
        // Cada voz se reparte por el campo estéreo con potencia constante, en
        // vez de ir alternando izquierda/derecha: alternando, con un número
        // IMPAR de voces la izquierda recibe un tap más que la derecha y la
        // imagen se descentra. Con 3 voces —el valor por defecto— eran 2,35 dB
        // a la izquierda.
        const pan = this.voices === 1 ? 0 : (v / (this.voices - 1)) * 2 - 1;
        outL += s * Math.sqrt((1 - pan) / 2);
        outR += s * Math.sqrt((1 + pan) / 2);
        this.phases[v] = (ph + inc * (1 + v * 0.07)) % 1;
      }
      const norm = 2 / this.voices;
      l[i] = outL * norm;
      r[i] = outR * norm;
    }
  }
}

class FlangerUnit implements EffectUnit {
  private dl: DelayLine;
  private dr: DelayLine;
  private phase = 0;
  private rate = 0.3;
  private depth = 0.6;
  private feedback = 0.5;
  private fbL = 0;
  private fbR = 0;

  constructor(private sr: number) {
    this.dl = new DelayLine(Math.ceil(sr * 0.02));
    this.dr = new DelayLine(Math.ceil(sr * 0.02));
  }

  setParams(p: Record<string, number>): void {
    this.rate = p['rate'] ?? 0.3;
    this.depth = p['depth'] ?? 0.6;
    this.feedback = p['feedback'] ?? 0.5;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const inc = this.rate / this.sr;
    for (let i = 0; i < n; i++) {
      const lfo = 0.5 + 0.5 * Math.sin(TWO_PI * this.phase);
      const d = (0.001 + 0.007 * this.depth * lfo) * this.sr;
      const tapL = this.dl.read(d);
      const tapR = this.dr.read(d * 1.02);
      this.dl.write(l[i]! + this.fbL * this.feedback + ANTI_DENORMAL);
      this.dr.write(r[i]! + this.fbR * this.feedback + ANTI_DENORMAL);
      this.fbL = tapL;
      this.fbR = tapR;
      l[i] = l[i]! + tapL;
      r[i] = r[i]! + tapR;
      this.phase = (this.phase + inc) % 1;
    }
  }
}

// ── Phaser ───────────────────────────────────────────────────────────────────

class PhaserUnit implements EffectUnit {
  private apsL: Allpass1[] = [];
  private apsR: Allpass1[] = [];
  private phase = 0;
  private rate = 0.4;
  private depth = 0.7;
  private stages = 4;
  private feedback = 0.3;
  private fbL = 0;
  private fbR = 0;

  constructor(private sr: number) {
    for (let i = 0; i < 8; i++) {
      this.apsL.push(new Allpass1());
      this.apsR.push(new Allpass1());
    }
  }

  setParams(p: Record<string, number>): void {
    this.rate = p['rate'] ?? 0.4;
    this.depth = p['depth'] ?? 0.7;
    this.stages = Math.min(8, Math.max(2, Math.round(p['stages'] ?? 4)));
    this.feedback = p['feedback'] ?? 0.3;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const inc = this.rate / this.sr;
    for (let i = 0; i < n; i++) {
      const lfo = 0.5 + 0.5 * Math.sin(TWO_PI * this.phase);
      const f = 300 * Math.pow(10, this.depth * lfo);
      // Estos allpass se quedan a propósito en el suavizado por bloque (ver
      // `CoefSource` en filters.ts). Sí, el LFO los mueve por muestra, pero
      // aquí el one-pole de 5 ms no le quita punch a nada: el barrido dura del
      // orden del segundo y 5 ms de retraso sobre la posición de la muesca no
      // se oyen, mientras que `depth`/`stages` sí llegan por bloque. Quitarlo
      // movería el sonido del phaser a cambio de nada.
      for (let s = 0; s < this.stages; s++) {
        this.apsL[s]!.set(f * (1 + s * 0.15), this.sr);
        this.apsR[s]!.set(f * (1 + s * 0.15) * 1.03, this.sr);
      }
      let a = l[i]! + this.fbL * this.feedback;
      let b = r[i]! + this.fbR * this.feedback;
      for (let s = 0; s < this.stages; s++) {
        a = this.apsL[s]!.tick(a);
        b = this.apsR[s]!.tick(b);
      }
      this.fbL = a + ANTI_DENORMAL;
      this.fbR = b + ANTI_DENORMAL;
      l[i] = l[i]! + a;
      r[i] = r[i]! + b;
      this.phase = (this.phase + inc) % 1;
    }
  }
}

// ── Distorsión / Bitcrush ────────────────────────────────────────────────────

class DistortionUnit implements EffectUnit {
  private toneL = new Biquad();
  private toneR = new Biquad();
  private drive = 0.4;
  private mode = 0;
  private output = 1;

  constructor(private sr: number) {}

  setParams(p: Record<string, number>): void {
    this.drive = p['drive'] ?? 0.4;
    this.mode = Math.round(p['mode'] ?? 0);
    this.output = p['output'] ?? 1;
    this.toneL.lowpass(p['tone'] ?? 4000, 0.707, this.sr);
    this.toneR.copyFrom(this.toneL);
  }

  private shape(x: number): number {
    const k = 1 + this.drive * 24;
    switch (this.mode) {
      case 1: {
        const y = x * k * 0.5;
        return Math.max(-1, Math.min(1, y));
      }
      case 2: {
        const y = x * k * 0.4;
        // Foldback: pliega la señal dentro de [-1, 1]. Triángulo centrado en
        // (y-1): para |y|<=1 devuelve el propio y (identidad, aún no pliega) y
        // conserva la polaridad. Con (y+1) salía -y — la señal quedaba en
        // contrafase y un seno por debajo del umbral se atenuaba en vez de
        // saturar. El % de JS conserva el signo, así que se normaliza a módulo
        // positivo para que la curva sea simétrica.
        const m = (((y - 1) % 4) + 4) % 4;
        return Math.abs(m - 2) - 1;
      }
      default:
        return Math.tanh(x * k) / Math.tanh(k * 0.25);
    }
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    for (let i = 0; i < n; i++) {
      l[i] = this.toneL.tick(this.shape(l[i]!)) * this.output * 0.5;
      r[i] = this.toneR.tick(this.shape(r[i]!)) * this.output * 0.5;
    }
  }
}

class BitcrushUnit implements EffectUnit {
  private bits = 8;
  private down = 4;
  private counter = 0;
  private holdL = 0;
  private holdR = 0;

  setParams(p: Record<string, number>): void {
    this.bits = Math.max(2, Math.round(p['bits'] ?? 8));
    this.down = Math.max(1, Math.round(p['downsample'] ?? 4));
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const levels = Math.pow(2, this.bits - 1);
    for (let i = 0; i < n; i++) {
      if (this.counter === 0) {
        this.holdL = Math.round(l[i]! * levels) / levels;
        this.holdR = Math.round(r[i]! * levels) / levels;
      }
      this.counter = (this.counter + 1) % this.down;
      l[i] = this.holdL;
      r[i] = this.holdR;
    }
  }
}

// ── Autofilter ───────────────────────────────────────────────────────────────

class AutofilterUnit implements EffectUnit {
  // 'per-sample': el corte lo mueven el LFO y el seguidor de envolvente
  // muestra a muestra, ya continuos. Ver `CoefSource` en filters.ts — y con
  // ello esta unidad se hace cargo de suavizar sus DOS parámetros por bloque
  // (`cutoffLive`/`resLive` más abajo), que es la otra mitad del trato.
  private svfL = new SVF('per-sample');
  private svfR = new SVF('per-sample');
  private follower = new EnvFollower();
  private phase = 0;
  private type = 0;
  private cutoff = 1200;
  private resonance = 0.4;
  private lfoRate = 2;
  private lfoAmount = 0;
  private envAmount = 0;
  private attackCoef: number;
  private releaseCoef: number;
  private lastCutoff = -1;
  private lastRes = -1;
  /**
   * `cutoff` y `resonance` llegan por `setParams()`, o sea una vez por bloque
   * (automatización, LFO de proyecto, la perilla girando): son una ESCALERA.
   * Antes esos escalones se los tragaba el suavizado interno del SVF; ahora
   * que el SVF aplica de una, el escalón hay que rellenarlo aquí o vuelve el
   * zipper por el único camino que de verdad lo tenía. Estos dos son la copia
   * VIVA, deslizada con el mismo tau de 5 ms; lo que se multiplica por la
   * modulación continua es la copia, no el objetivo.
   */
  private cutoffLive = -1;
  private resLive = -1;
  private readonly baseCoef: number;

  constructor(private sr: number) {
    this.attackCoef = timeCoef(0.005, sr);
    this.releaseCoef = timeCoef(0.12, sr);
    this.baseCoef = timeCoef(COEF_SMOOTH_SECONDS, sr);
  }

  setParams(p: Record<string, number>): void {
    this.type = Math.round(p['type'] ?? 0);
    this.cutoff = p['cutoff'] ?? 1200;
    this.resonance = p['resonance'] ?? 0.4;
    this.lfoRate = p['lfoRate'] ?? 2;
    this.lfoAmount = p['lfoAmount'] ?? 0;
    this.envAmount = p['envAmount'] ?? 0;
    // El primer setParams() no es automatización: no hay "antes" del que
    // deslizar, y arrancar la copia viva desde -1 metería un barrido de
    // entrada en cada efecto recién creado.
    if (this.cutoffLive < 0) {
      this.cutoffLive = this.cutoff;
      this.resLive = this.resonance;
    }
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const inc = this.lfoRate / this.sr;
    const c = this.baseCoef;
    for (let i = 0; i < n; i++) {
      // Los dos parámetros por bloque, deslizados (ver `cutoffLive`). Cuando
      // nadie los mueve, `live === target` EXACTO y estas dos líneas son la
      // identidad: el preset por defecto sigue sin recalcular un coeficiente.
      this.cutoffLive = this.cutoff + c * (this.cutoffLive - this.cutoff);
      this.resLive = this.resonance + c * (this.resLive - this.resonance);
      const det = Math.max(Math.abs(l[i]!), Math.abs(r[i]!));
      const env = this.follower.tick(det, this.attackCoef, this.releaseCoef);
      const lfo = Math.sin(TWO_PI * this.phase);
      // Modulación en octavas alrededor del cutoff base.
      const octaves = this.lfoAmount * 2 * lfo + this.envAmount * 3 * Math.min(1, env * 2);
      const fc = this.cutoffLive * Math.pow(2, octaves);
      const res = this.resLive;
      // Coeficientes solo cuando el punto de operación se mueve de verdad
      // (> 0.2 %), igual que voices.ts y prisma-voice.ts: `set()` cuesta un
      // `Math.tan`, y con lfoAmount=envAmount=0 (el preset por defecto) `fc`
      // es constante — sin esta guarda se repetiría ese cálculo en CADA
      // muestra sin necesidad. La RESONANCIA entra en la guarda por derecho
      // propio: mirando solo el corte, automatizarla con el corte quieto no
      // llegaba nunca al filtro.
      if (
        fc > this.lastCutoff * 1.002 || fc < this.lastCutoff * 0.998 ||
        res > this.lastRes * 1.002 || res < this.lastRes * 0.998
      ) {
        this.lastCutoff = fc;
        this.lastRes = res;
        this.svfL.set(fc, res, this.sr);
        this.svfR.set(fc, res, this.sr);
      }
      l[i] = this.svfL.tick(l[i]!, this.type);
      r[i] = this.svfR.tick(r[i]!, this.type);
      this.phase = (this.phase + inc) % 1;
    }
  }
}

// ── Gate ─────────────────────────────────────────────────────────────────────

class GateUnit implements EffectUnit {
  private follower = new EnvFollower();
  private gain = 1;
  private thresholdLin = dbToLin(-40);
  private attackCoef = 0;
  private releaseCoef = 0;
  private detCoefA: number;
  private detCoefR: number;

  constructor(private sr: number) {
    this.detCoefA = timeCoef(0.0005, sr);
    this.detCoefR = timeCoef(0.05, sr);
    this.attackCoef = timeCoef(0.002, sr);
    this.releaseCoef = timeCoef(0.1, sr);
  }

  setParams(p: Record<string, number>): void {
    this.thresholdLin = dbToLin(p['threshold'] ?? -40);
    this.attackCoef = timeCoef(p['attack'] ?? 0.002, this.sr);
    this.releaseCoef = timeCoef(p['release'] ?? 0.1, this.sr);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    for (let i = 0; i < n; i++) {
      const det = Math.max(Math.abs(l[i]!), Math.abs(r[i]!));
      const env = this.follower.tick(det, this.detCoefA, this.detCoefR);
      const target = env >= this.thresholdLin ? 1 : 0;
      const coef = target > this.gain ? this.attackCoef : this.releaseCoef;
      this.gain = target + (this.gain - target) * coef;
      l[i]! *= this.gain;
      r[i]! *= this.gain;
    }
  }
}

// ── Utilidades estéreo ───────────────────────────────────────────────────────

class StereoUnit implements EffectUnit {
  private sideHpL = new Biquad();
  private width = 1;
  private gain = 1;
  private monoBelow = 110;

  constructor(private sr: number) {
    this.sideHpL.highpass(110, 0.707, sr);
  }

  setParams(p: Record<string, number>): void {
    this.width = p['width'] ?? 1;
    this.gain = p['gain'] ?? 1;
    this.monoBelow = p['monoBelow'] ?? 110;
    if (this.monoBelow > 1) this.sideHpL.highpass(this.monoBelow, 0.707, this.sr);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    for (let i = 0; i < n; i++) {
      const mid = (l[i]! + r[i]!) * 0.5;
      let side = (l[i]! - r[i]!) * 0.5 * this.width;
      // Low-end mono: el componente side pierde los graves.
      if (this.monoBelow > 1) side = this.sideHpL.tick(side);
      l[i] = (mid + side) * this.gain;
      r[i] = (mid - side) * this.gain;
    }
  }
}

class PassthroughUnit implements EffectUnit {
  setParams(): void {}
  process(): void {}
}

// ── Fábrica ──────────────────────────────────────────────────────────────────

export function createEffect(kind: EffectKind, sr: number): EffectUnit {
  switch (kind) {
    case 'eq': return new EqUnit(sr);
    case 'compressor': return new CompressorUnit(sr);
    case 'limiter': return new LimiterUnit(sr);
    case 'reverb': return new ReverbUnit(sr);
    case 'convolver': return new ConvolverUnit(sr);
    case 'vinyl': return new VinylUnit(sr);
    case 'delay': return new DelayUnit(sr);
    case 'chorus': return new ChorusUnit(sr);
    case 'flanger': return new FlangerUnit(sr);
    case 'phaser': return new PhaserUnit(sr);
    case 'distortion': return new DistortionUnit(sr);
    case 'bitcrush': return new BitcrushUnit();
    case 'autofilter': return new AutofilterUnit(sr);
    case 'gate': return new GateUnit(sr);
    case 'stereo': return new StereoUnit(sr);
    case 'analyzer': return new PassthroughUnit();
    case 'autotune': return new AutotuneUnit(sr);
    // Los plugins JS los instancia el kernel desde su registro (makePluginUnit);
    // si llega aquí (plugin sin registrar), el slot pasa el audio limpio.
    case 'plugin': return new PassthroughUnit();
  }
}
