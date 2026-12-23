/**
 * Voces de instrumento. Cada voz renderiza SUMANDO al buffer de su pista de
 * mixer; la ganancia L/R (canal vol/pan ya resueltos) la pasa el kernel por
 * bloque, así los cambios en vivo entran sin recrear la voz.
 */

import { DRUM_MAP, midiToHz, SLIDE_CURVE, sliceRange, zonesForNote, zoneTranspose, type KeymapZone } from '@orbit/core';

import { ADSR, DecayEnv } from './env';
import { Noise, OSC_DT, Osc, TWO_PI } from './osc';
import { Biquad, GUARDED_RES, SVF } from './filters';
import { PrismaVoice, type PrismaDef } from './prisma-voice';
import { LiveParam } from './live-param';
import { SlideRamp } from './slide-ramp';
import { DspVoice, Voice, type LiveChannel, type SampleData, type VoiceContext } from './voice-base';

// La base vive en `voice-base.ts` (ver el porqué allí), pero se re-exporta
// desde aquí: el kernel y los tests llevan importándola de `./dsp/voices`
// desde la primera versión y no hay motivo para moverles el suelo.
export { Voice } from './voice-base';
export type { SampleData, VoiceContext } from './voice-base';
export type { PrismaDef, PrismaLayerDef, PrismaMacroDef } from './prisma-voice';

// Buffers de trabajo de las voces que van por pasadas sobre el bloque (synth,
// supersaw, vox). Es por la basura: con todo en un bucle por muestra, el JIT no
// inlineaba todos los `tick` de osciladores, envolventes y filtros, y cada
// double que cruzaba una de esas llamadas se empaquetaba en un HeapNumber
// nuevo —MB/s por voz, medido en `alloc-dsp-heap-v1.test.ts`—. Con pasadas,
// cada objeto recorre el bloque en su propia clase (`Osc.block`,
// `SVF.processBlock`…) y recibe la MISMA secuencia que antes, así que la salida
// es la misma bit a bit (golden). `Float64Array` para no redondear a float32
// entre etapas. Del módulo y no por voz: las voces se renderizan una detrás de
// otra en el mismo hilo y cada `render` los usa enteros antes de volver.
const V_CHUNK = 128;
const V_A = new Float64Array(V_CHUNK);
const V_B = new Float64Array(V_CHUNK);
const V_C = new Float64Array(V_CHUNK);
const V_D = new Float64Array(V_CHUNK);

// ── Orbit Sub (808) ──────────────────────────────────────────────────────────

export class Sub808Voice extends DspVoice {
  private phase = 0;
  private freq: number = 0;
  private targetFreq: number = 0;
  private glideCoef: number = 0;
  private pitchEnv = 1;
  private pitchCoef: number = 0;
  private amp = new DecayEnv();
  private tone = new SVF();
  private readonly drive: LiveParam;
  private punch: number = 0;
  private releaseCoef: number = 0;
  private releaseGain = 1;
  /** Semitonos de afinación del canal: el slide también los tiene que aplicar. */
  private tune: number = 0;
  /** Slide del largo de su nota; sin él, el portamento de la perilla Glide. */
  private byNote = false;
  private slide = new SlideRamp();

  constructor(
    channelIndex: number,
    key: number,
    order: number,
    private velocity: number,
    p: Record<string, number>,
    private sr: number,
  ) {
    super(channelIndex, key, order);
    this.tune = p['tune'] ?? 0;
    this.freq = midiToHz(key + this.tune);
    this.targetFreq = this.freq;
    this.glideCoef = Math.exp(-1 / (Math.max(0.001, p['glide'] ?? 0.06) * sr));
    this.byNote = (p['slideLen'] ?? 0) >= 0.5;
    this.punch = p['punch'] ?? 0.5;
    this.pitchCoef = Math.exp(-1 / (0.02 * sr));
    this.drive = new LiveParam(1 + (p['drive'] ?? 0.45) * 7);
    this.amp.trigger(p['decay'] ?? 1.2, sr);
    this.tone.set(p['tone'] ?? 900, 0.1, sr);
    this.releaseCoef = Math.exp(-1 / (0.05 * sr));
  }

  protected override retune(snap = false): void {
    // Con `tune`: sin él, un 808 afinado -12 st aterrizaba el slide una octava
    // arriba de lo esperado.
    this.targetFreq = midiToHz(this.key + this.tune + this.bend);
    // El portamento del 808 es su carácter: la rueda ARRASTRA la altura, no
    // salta. Salvo al nacer, donde saltar es lo correcto.
    if (snap) this.freq = this.targetFreq;
  }

  override glideTo(key: number, velocity: number, samples = 0): void {
    super.glideTo(key, velocity);
    if (this.byNote && samples > 0) this.slide.start(12 * Math.log2(this.freq / this.targetFreq), samples);
    // Re-dispara la envolvente suavemente para sostener la cola del slide.
    this.releasing = false;
    this.releaseGain = 1;
  }

  override setLive({ params: p }: LiveChannel, key?: string): void {
    if (key === undefined || key === 'drive') this.drive.to(1 + (p['drive'] ?? 0.45) * 7);
    if (key === undefined || key === 'tone') this.tone.set(p['tone'] ?? 900, 0.1, this.sr);
  }

  noteOff(): void {
    this.releasing = true;
  }

  override renderInto(outL: Float32Array, outR: Float32Array, from: number, to: number, gains: Float64Array): boolean {
    const gainL = gains[0]!;
    const gainR = gains[1]!;
    // Por trozos y con el tono en `processBlock`: `this.tone.tick(s, 0)` por
    // muestra devolvía un double que, si V8 no inlineaba la llamada, salía
    // empaquetado (HeapNumber) en CADA muestra. Que la inlinee o no depende de
    // lo que el proceso haya ejecutado antes, así que no se puede fiar: medido
    // 886 KB/s con una historia y ~0 con otra (`alloc-dsp-heap-v1`). Mismas
    // operaciones en el mismo orden: el tono no comparte estado con el
    // oscilador ni con la envolvente, y `processBlock` es el cuerpo de `tick`.
    for (let base = from; base < to; base += V_CHUNK) {
      const n = Math.min(V_CHUNK, to - base);
      this.drive.advance(n, this.sr);
      const drive = this.drive.from;
      const driveStep = this.drive.step;
      const driveNorm = Math.tanh(drive * 0.8);
      const normStep = driveStep === 0 ? 0 : (Math.tanh((drive + driveStep * n) * 0.8) - driveNorm) / n;
      const sliding = this.slide.active;
      let df = 0;
      if (sliding) {
        this.slide.advance(n);
        df = (this.targetFreq * Math.pow(2, this.slide.off / 12) - this.freq) / n;
      }
      for (let j = 0; j < n; j++) {
        if (sliding) this.freq += df;
        else this.freq = this.targetFreq + (this.freq - this.targetFreq) * this.glideCoef;
        this.pitchEnv *= this.pitchCoef;
        // Suelo: sin él `pitchEnv` acaba en el subnormal más pequeño y SE QUEDA
        // ahí (4,9e-324 por un coeficiente < 1 vuelve a redondear a 4,9e-324):
        // una multiplicación subnormal por muestra mientras viva la nota.
        // Bit a bit: bajo 1e-20, `1 + punch·3·pitchEnv` ya es exactamente 1
        // para cualquier punch < 3700.
        if (this.pitchEnv < 1e-20) this.pitchEnv = 0;
        const f = this.freq * (1 + this.punch * 3 * this.pitchEnv);
        this.phase += f / this.sr;
        this.phase -= Math.floor(this.phase);
        const s = Math.sin(TWO_PI * this.phase);
        V_A[j] = Math.tanh(s * (drive + driveStep * j)) / (driveNorm + normStep * j);
      }
      this.tone.processBlock(V_A, 0, n, 0);
      this.amp.fill(V_B, 0, n);
      for (let j = 0; j < n; j++) {
        const env = V_B[j]!;
        if (this.releasing) this.releaseGain *= this.releaseCoef;
        const v = V_A[j]! * env * this.releaseGain * this.velocity;
        outL[base + j]! += v * gainL;
        outR[base + j]! += v * gainR;
      }
    }
    return this.amp.active && this.releaseGain > 0.0005;
  }
}

// ── Orbit Synth (sustractivo) ────────────────────────────────────────────────

export class SynthVoice extends DspVoice {
  private oscs: Osc[] = [];
  private detunes: number[] = [];
  private ampEnv = new ADSR();
  private filtEnv = new ADSR();
  // 'per-sample': el corte lo mueve `filtEnv` muestra a muestra, ya continuo.
  // El one-pole de 5 ms de filters.ts está pensado para el otro llamante (el
  // que empuja un escalón por bloque) y aquí solo sumaba retraso encima del
  // ADSR. `cutoff`/`resonance` se fijan al nacer la voz y no vuelven a
  // moverse, así que esta voz no tiene ningún parámetro por bloque del que
  // hacerse cargo. Ver `CoefSource` en filters.ts.
  private svfL = new SVF('per-sample');
  private wave: number = 0;
  private readonly cutoff: LiveParam;
  private readonly resonance: LiveParam;
  private readonly envAmount: LiveParam;
  private unison: number = 0;
  private baseFreq: number = 0;
  /** Octavas de desplazamiento del canal: la rueda también las respeta. */
  private octave: number = 0;

  constructor(
    channelIndex: number,
    key: number,
    order: number,
    private velocity: number,
    p: Record<string, number>,
    private sr: number,
  ) {
    super(channelIndex, key, order);
    this.wave = p['wave'] ?? 0;
    this.cutoff = new LiveParam(p['cutoff'] ?? 4000);
    this.resonance = new LiveParam(p['resonance'] ?? 0.2);
    this.envAmount = new LiveParam(p['envAmount'] ?? 0.4);
    this.unison = Math.min(5, Math.max(1, Math.round(p['unison'] ?? 1)));
    const detune = p['detune'] ?? 0.1;
    this.octave = p['octave'] ?? 0;
    this.baseFreq = midiToHz(key + this.octave * 12);
    for (let i = 0; i < this.unison; i++) {
      this.oscs.push(new Osc(i / this.unison));
      const spread = this.unison === 1 ? 0 : (i / (this.unison - 1)) * 2 - 1;
      this.detunes.push(Math.pow(2, (spread * detune * 50) / 1200));
    }
    this.ampEnv.set(p['attack'] ?? 0.005, p['decay'] ?? 0.3, p['sustain'] ?? 0.7, p['release'] ?? 0.25, sr);
    this.filtEnv.set(p['attack'] ?? 0.005, (p['decay'] ?? 0.3) * 1.4, 0.2, p['release'] ?? 0.25, sr);
    this.ampEnv.on();
    this.filtEnv.on();
  }

  protected override retune(): void {
    // Los detunes del unísono son razones sobre la fundamental, así que se
    // doblan solos: basta con mover la fundamental.
    this.baseFreq = midiToHz(this.key + this.octave * 12 + this.bend);
  }

  override setLive({ params: p }: LiveChannel, key?: string): void {
    if (key === undefined || key === 'cutoff') this.cutoff.to(p['cutoff'] ?? 4000);
    if (key === undefined || key === 'resonance') this.resonance.to(p['resonance'] ?? 0.2);
    if (key === undefined || key === 'envAmount') this.envAmount.to(p['envAmount'] ?? 0.4);
  }

  noteOff(): void {
    this.releasing = true;
    this.ampEnv.off();
    this.filtEnv.off();
  }

  override renderInto(outL: Float32Array, outR: Float32Array, from: number, to: number, gains: Float64Array): boolean {
    const gainL = gains[0]!;
    const gainR = gains[1]!;
    const norm = 1 / Math.sqrt(this.unison);
    for (let start = from; start < to; start += V_CHUNK) {
      const m = Math.min(V_CHUNK, to - start);
      // Corte pedido en cada muestra (V_A).
      // Envolventes con `ADSR.fill` y no con `tick()` por muestra: ver env.ts.
      this.filtEnv.fill(V_A, 0, m);
      this.cutoff.advance(m, this.sr);
      this.envAmount.advance(m, this.sr);
      this.resonance.advance(m, this.sr);
      const cut = this.cutoff.from;
      const cutStep = this.cutoff.step;
      const amount = this.envAmount.from;
      const amountStep = this.envAmount.step;
      for (let j = 0; j < m; j++) {
        V_A[j] = (cut + cutStep * j) * Math.pow(2, (amount + amountStep * j) * 4 * V_A[j]!);
      }
      // La guarda de abajo mira el corte: con él quieto, la resonancia nueva no entraría.
      if (this.resonance.step !== 0) this.svfL.forgetGuard();
      // Suma del unísono (V_B), oscilador por oscilador: por muestra se suma
      // en el mismo orden que antes, desde 0.
      for (let j = 0; j < m; j++) V_B[j] = 0;
      for (let o = 0; o < this.unison; o++) {
        OSC_DT[0] = (this.baseFreq * this.detunes[o]!) / this.sr;
        this.oscs[o]!.block(V_C, 0, m, this.wave);
        for (let j = 0; j < m; j++) V_B[j]! += V_C[j]!;
      }
      for (let j = 0; j < m; j++) V_B[j] = V_B[j]! * norm;
      // Coeficientes solo cuando el corte se mueve de verdad (> 0.2 %), igual
      // que prisma-voice.ts y AutofilterUnit; la guarda vive ahora dentro de
      // `processGuarded`. Ahorra el `Math.tan` de `set()` cuando `fc` está
      // quieto (release, sustain con envAmount chico), y nada más: está MEDIDO
      // que durante los 5 ms de ataque por defecto `fc` se mueve más de 0.2 %
      // en casi todas las muestras, así que no era —ni podía ser— lo que le
      // devolviera el punch al pluck. Eso lo arregla el `'per-sample'` del SVF
      // de arriba. Son dos cosas distintas y las dos hacen falta.
      GUARDED_RES[0] = this.resonance.from + this.resonance.step * m;
      this.svfL.processGuarded(V_B, V_A, 0, m, 0, this.sr);
      this.ampEnv.fill(V_C, 0, m);
      for (let j = 0; j < m; j++) {
        const v = V_B[j]! * V_C[j]! * this.velocity * 0.6;
        outL[start + j]! += v * gainL;
        outR[start + j]! += v * gainR;
      }
    }
    return this.ampEnv.active;
  }
}

// ── Orbit Saw (supersaw 7 osc) ───────────────────────────────────────────────

const SS_DETUNE = [-1, -0.64, -0.27, 0, 0.27, 0.64, 1];
const SS_PAN = [-1, 0.7, -0.4, 0, 0.4, -0.7, 1];

export class SupersawVoice extends DspVoice {
  private oscs: Osc[] = [];
  private ratios: number[] = [];
  private env = new ADSR();
  private svfL = new SVF();
  private svfR = new SVF();
  private readonly blend: LiveParam;
  private readonly width: LiveParam;
  private baseFreq: number = 0;
  private octave: number = 0;

  constructor(
    channelIndex: number,
    key: number,
    order: number,
    private velocity: number,
    p: Record<string, number>,
    private sr: number,
  ) {
    super(channelIndex, key, order);
    const detune = p['detune'] ?? 0.4;
    this.blend = new LiveParam(p['blend'] ?? 0.7);
    this.width = new LiveParam(p['width'] ?? 0.8);
    this.octave = p['octave'] ?? 0;
    this.baseFreq = midiToHz(key + this.octave * 12);
    for (let i = 0; i < 7; i++) {
      this.oscs.push(new Osc((i * 0.618) % 1));
      this.ratios.push(Math.pow(2, (SS_DETUNE[i]! * detune * 60) / 1200));
    }
    this.env.set(p['attack'] ?? 0.01, 1, 1, p['release'] ?? 0.4, sr);
    this.env.on();
    const cutoff = p['cutoff'] ?? 8000;
    this.svfL.set(cutoff, 0.1, sr);
    this.svfR.set(cutoff, 0.1, sr);
  }

  protected override retune(): void {
    // Las siete razones de detune cuelgan de la fundamental: mover la
    // fundamental dobla el supersaw entero sin deshacer su anchura.
    this.baseFreq = midiToHz(this.key + this.octave * 12 + this.bend);
  }

  override setLive({ params: p }: LiveChannel, key?: string): void {
    if (key === undefined || key === 'cutoff') {
      this.svfL.set(p['cutoff'] ?? 8000, 0.1, this.sr);
      this.svfR.set(p['cutoff'] ?? 8000, 0.1, this.sr);
    }
    if (key === undefined || key === 'blend') this.blend.to(p['blend'] ?? 0.7);
    if (key === undefined || key === 'width') this.width.to(p['width'] ?? 0.8);
    if (key === undefined || key === 'detune') {
      const detune = p['detune'] ?? 0.4;
      for (let i = 0; i < 7; i++) this.ratios[i] = Math.pow(2, (SS_DETUNE[i]! * detune * 60) / 1200);
    }
  }

  noteOff(): void {
    this.releasing = true;
    this.env.off();
  }

  override renderInto(outL: Float32Array, outR: Float32Array, from: number, to: number, gains: Float64Array): boolean {
    const gainL = gains[0]!;
    const gainR = gains[1]!;
    for (let start = from; start < to; start += V_CHUNK) {
      const m = Math.min(V_CHUNK, to - start);
      // Siete sierras sumadas con su paneo en V_A (L) y V_B (R), oscilador por
      // oscilador: por muestra, mismas sumas en el mismo orden que antes.
      for (let j = 0; j < m; j++) {
        V_A[j] = 0;
        V_B[j] = 0;
      }
      this.blend.advance(m, this.sr);
      this.width.advance(m, this.sr);
      const widthEnd = this.width.from + this.width.step * m;
      for (let o = 0; o < 7; o++) {
        OSC_DT[0] = (this.baseFreq * this.ratios[o]!) / this.sr;
        this.oscs[o]!.block(V_C, 0, m, 0);
        const amt = o === 3 ? 1 : this.blend.from;
        const amtStep = o === 3 ? 0 : this.blend.step;
        const pan = SS_PAN[o]! * this.width.from;
        const panEnd = SS_PAN[o]! * widthEnd;
        const toL = 1 - Math.max(0, pan);
        const toR = 1 + Math.min(0, pan);
        const stepL = (1 - Math.max(0, panEnd) - toL) / m;
        const stepR = (1 + Math.min(0, panEnd) - toR) / m;
        for (let j = 0; j < m; j++) {
          const s = V_C[j]! * (amt + amtStep * j);
          V_A[j]! += s * (toL + stepL * j);
          V_B[j]! += s * (toR + stepR * j);
        }
      }
      this.svfL.processPair(this.svfR, V_A, V_B, 0, m, 0);
      this.env.fill(V_C, 0, m);
      for (let j = 0; j < m; j++) {
        const e = V_C[j]! * this.velocity * 0.22;
        outL[start + j]! += V_A[j]! * e * gainL;
        outR[start + j]! += V_B[j]! * e * gainR;
      }
    }
    return this.env.active;
  }
}

// ── Orbit FM (2 operadores) ──────────────────────────────────────────────────

export class FmVoice extends DspVoice {
  private carPhase = 0;
  private modPhase = 0;
  private env = new ADSR();
  private idxEnv = new DecayEnv();
  private freq: number = 0;
  private ratio: number = 0;
  private readonly index: LiveParam;
  private octave: number = 0;

  constructor(
    channelIndex: number,
    key: number,
    order: number,
    private velocity: number,
    p: Record<string, number>,
    private sr: number,
  ) {
    super(channelIndex, key, order);
    this.octave = p['octave'] ?? 0;
    this.freq = midiToHz(key + this.octave * 12);
    this.ratio = p['ratio'] ?? 2;
    this.index = new LiveParam(p['index'] ?? 3);
    this.idxEnv.trigger(p['indexDecay'] ?? 0.4, sr);
    this.env.set(p['attack'] ?? 0.002, p['decay'] ?? 1.2, p['sustain'] ?? 0, p['release'] ?? 0.4, sr);
    this.env.on();
  }

  protected override retune(): void {
    // El modulador cuelga de la portadora por `ratio`, así que el timbre no se
    // mueve al doblar: se dobla la portadora y el índice se mantiene.
    this.freq = midiToHz(this.key + this.octave * 12 + this.bend);
  }

  override setLive({ params: p }: LiveChannel, key?: string): void {
    if (key === undefined || key === 'index') this.index.to(p['index'] ?? 3);
    if (key === undefined || key === 'ratio') this.ratio = p['ratio'] ?? 2;
  }

  noteOff(): void {
    this.releasing = true;
    this.env.off();
  }

  override renderInto(outL: Float32Array, outR: Float32Array, from: number, to: number, gains: Float64Array): boolean {
    const gainL = gains[0]!;
    const gainR = gains[1]!;
    const dtC = this.freq / this.sr;
    const dtM = (this.freq * this.ratio) / this.sr;
    // Por trozos, con las envolventes en `fill` y las fases en locales: ver
    // env.ts y SlicerVoice (un double por muestra que cruza una llamada o un
    // campo puede salir empaquetado). Mismas operaciones en el mismo orden.
    const velocity = this.velocity;
    for (let base = from; base < to; base += V_CHUNK) {
      const n = Math.min(V_CHUNK, to - base);
      this.idxEnv.fill(V_A, 0, n);
      this.index.advance(n, this.sr);
      const index = this.index.from;
      const indexStep = this.index.step;
      this.env.fill(V_B, 0, n);
      let modPhase = this.modPhase;
      let carPhase = this.carPhase;
      for (let j = 0; j < n; j++) {
        modPhase = (modPhase + dtM) % 1;
        carPhase = (carPhase + dtC) % 1;
        const mod = Math.sin(TWO_PI * modPhase) * (index + indexStep * j) * V_A[j]!;
        const s = Math.sin(TWO_PI * carPhase + mod);
        const v = s * V_B[j]! * velocity * 0.6;
        outL[base + j]! += v * gainL;
        outR[base + j]! += v * gainR;
      }
      this.modPhase = modPhase;
      this.carPhase = carPhase;
    }
    return this.env.active;
  }
}

// ── Orbit Drums (kit sintetizado) ────────────────────────────────────────────

export class DrumVoice extends DspVoice {
  private piece: string;
  private t = 0;
  private amp = new DecayEnv();
  private pitchEnv = 1;
  private pitchCoef = 1;
  private baseFreq = 100;
  private phase = 0;
  private noise: Noise;
  private bp = new Biquad();
  private useBp = false;
  /**
   * Frecuencia tonal del golpe SIN doblar, y el filtro con el que se le da
   * cuerpo. Los dos se guardan porque la rueda de tono los mueve a la vez:
   * una caja doblada sube entera —su seno y su cuerpo de ruido—, no solo el
   * seno. Doblar únicamente la parte tonal dejaría el kit a medias (el tom se
   * mueve, el hat no), que es peor que no doblar.
   */
  private tonalHz = 100;
  private filt: { kind: 'hp' | 'peak'; f: number; gain: number; q: number } | null = null;
  private noiseMix = 0;
  private toneMix = 1;
  private clapBursts = 0;
  private drive = 1;
  private done = false;

  constructor(
    channelIndex: number,
    key: number,
    order: number,
    private velocity: number,
    p: Record<string, number>,
    private sr: number,
  ) {
    super(channelIndex, key, order);
    this.piece = DRUM_MAP[key] ?? 'kick';
    this.noise = new Noise(0x9e3779b1 ^ (key * 2654435761));
    // Los `case` de abajo declaran el filtro con estos dos ayudantes en vez de
    // tocar el biquad a pelo: así queda guardado y la rueda puede rehacerlo.
    const highpass = (f: number, q: number) => {
      this.filt = { kind: 'hp', f, gain: 0, q };
      this.useBp = true;
    };
    const peaking = (f: number, gain: number, q: number) => {
      this.filt = { kind: 'peak', f, gain, q };
      this.useBp = true;
    };
    const tone = p['tone'] ?? 0.5;
    const decay = p['decay'] ?? 1;
    const punch = p['punch'] ?? 0.5;
    const kit = Math.round(p['kit'] ?? 0); // 0 trap, 1 boom bap, 2 latin

    switch (this.piece) {
      case 'kick': {
        this.tonalHz = kit === 1 ? 60 : 48 + tone * 20;
        this.pitchEnv = 4 + punch * 6;
        this.pitchCoef = Math.exp(-1 / (0.012 * sr));
        this.amp.trigger((kit === 1 ? 0.25 : 0.45) * decay, sr);
        this.drive = 1 + punch * 2;
        break;
      }
      case 'snare': {
        this.tonalHz = 170 + tone * 60;
        this.pitchEnv = 1.5;
        this.pitchCoef = Math.exp(-1 / (0.01 * sr));
        this.amp.trigger(0.18 * decay, sr);
        highpass(1400, 0.9);
        this.noiseMix = 0.7;
        this.toneMix = 0.5;
        break;
      }
      case 'clap': {
        this.amp.trigger(0.16 * decay, sr);
        peaking(1100, 12, 2.2);
        this.noiseMix = 1;
        this.toneMix = 0;
        this.clapBursts = 3;
        break;
      }
      case 'hat':
      case 'openhat': {
        this.amp.trigger((this.piece === 'hat' ? 0.045 : 0.35) * decay, sr);
        highpass(7000 + tone * 3000, 0.8);
        this.noiseMix = 1;
        this.toneMix = 0;
        break;
      }
      case 'tom': {
        this.tonalHz = 100 + tone * 80;
        this.pitchEnv = 2;
        this.pitchCoef = Math.exp(-1 / (0.03 * sr));
        this.amp.trigger(0.3 * decay, sr);
        break;
      }
      case 'conga': {
        this.tonalHz = 180 + tone * 100;
        this.pitchEnv = 0.8;
        this.pitchCoef = Math.exp(-1 / (0.008 * sr));
        this.amp.trigger((kit === 2 ? 0.22 : 0.15) * decay, sr);
        this.noiseMix = 0.08;
        highpass(2000, 0.7);
        break;
      }
      case 'rim': {
        this.amp.trigger(0.03 * decay, sr);
        peaking(900, 15, 4);
        this.noiseMix = 0.6;
        this.tonalHz = 800;
        this.toneMix = 0.5;
        break;
      }
      case 'shaker': {
        this.amp.trigger(0.09 * decay, sr);
        highpass(5500, 0.8);
        this.noiseMix = 1;
        this.toneMix = 0;
        break;
      }
      case 'crash': {
        this.amp.trigger(1.4 * decay, sr);
        highpass(4500, 0.6);
        this.noiseMix = 1;
        this.toneMix = 0;
        break;
      }
      default: {
        this.amp.trigger(0.2 * decay, sr);
      }
    }
    // Deja el biquad puesto (y la frecuencia resuelta) con la rueda al centro.
    this.retune();
  }

  /**
   * La rueda mueve el golpe ENTERO: la parte tonal y el filtro que le da
   * cuerpo. En un hat no hay seno que doblar —es ruido filtrado, no tiene
   * altura—, pero su banda sí sube, y por eso un kit doblado suena doblado
   * completo en vez de que se muevan tres piezas de nueve.
   *
   * Rehacer los coeficientes del biquad no aloca: es aritmética sobre campos
   * que ya existen, y solo pasa cuando la rueda se mueve o nace una voz.
   */
  protected override retune(): void {
    const ratio = Math.pow(2, this.bend / 12);
    this.baseFreq = this.tonalHz * ratio;
    const f = this.filt;
    if (!f) return;
    // Tope por debajo de Nyquist: doblar +2 octavas un hat de 10 kHz pediría
    // una banda por encima del muestreo, y ahí el biquad se vuelve inestable.
    const hz = Math.min(this.sr * 0.45, Math.max(20, f.f * ratio));
    if (f.kind === 'hp') this.bp.highpass(hz, f.q, this.sr);
    else this.bp.peaking(hz, f.gain, f.q, this.sr);
  }

  noteOff(): void {
    // Percusión one-shot: ignora note-off (salvo openhat → choke rápido).
    if (this.piece === 'openhat') this.amp.trigger(0.02, this.sr);
  }

  override renderInto(outL: Float32Array, outR: Float32Array, from: number, to: number, gains: Float64Array): boolean {
    const gainL = gains[0]!;
    const gainR = gains[1]!;
    if (this.done) return false;
    // El ruido y su pasabanda, por trozos (`Noise.fill` + `processBlock`), por
    // lo mismo que el tono de Sub808Voice: `noise.tick()` y `bp.tick(nz)` por
    // muestra devolvían doubles que salían empaquetados cuando V8 no inlineaba
    // la llamada. Ni el ruido ni el filtro comparten estado con el resto, y el
    // generador avanza las mismas veces (solo si hay mezcla de ruido).
    const noisy = this.noiseMix > 0;
    // La envolvente también por trozos (`DecayEnv.fill`), salvo en el clap: sus
    // ráfagas la re-disparan a mitad de trozo, y ahí sigue con `tick()`.
    // `clapBursts` nunca baja de 1 una vez puesto, así que la rama es fija.
    const clap = this.clapBursts > 0;
    for (let base = from; base < to; base += V_CHUNK) {
      const n = Math.min(V_CHUNK, to - base);
      if (noisy) {
        this.noise.fill(V_B, 0, n);
        if (this.useBp) this.bp.processBlock(V_B, 0, n);
      }
      if (!clap) this.amp.fill(V_C, 0, n);
      for (let j = 0; j < n; j++) {
        this.pitchEnv *= this.pitchCoef;
        // Suelo bit a bit (bajo 1e-20, `1 + pitchEnv` ya es 1): ver Sub808Voice.
        if (this.pitchEnv < 1e-20) this.pitchEnv = 0;
        let s = 0;
        if (this.toneMix > 0) {
          const f = this.baseFreq * (1 + this.pitchEnv);
          this.phase += f / this.sr;
          this.phase -= Math.floor(this.phase);
          s += Math.sin(TWO_PI * this.phase) * this.toneMix;
        }
        if (noisy) s += V_B[j]! * this.noiseMix;
        let env = clap ? this.amp.tick() : V_C[j]!;
        // Clap: ráfagas retriggeadas cada ~11 ms.
        if (clap) {
          this.t++;
          if (this.t % Math.floor(0.011 * this.sr) === 0 && this.clapBursts > 1) {
            this.amp.trigger(0.16, this.sr);
            this.clapBursts--;
          }
          env = Math.min(1, env * 1.2);
        }
        if (this.drive > 1) s = Math.tanh(s * this.drive);
        const v = s * env * this.velocity;
        outL[base + j]! += v * gainL;
        outR[base + j]! += v * gainR;
      }
    }
    if (!this.amp.active && this.clapBursts <= 1) this.done = true;
    return !this.done;
  }
}

/** `decay` del sampler a tope: sin caída. */
const SAMPLER_NO_DECAY = 8;

// ── Orbit Sampler ────────────────────────────────────────────────────────────

export class SamplerVoice extends DspVoice {
  private pos: number = 0;
  private rate: number = 0;
  /**
   * De qué sale `rate`: la razón entre el muestreo de la fuente y el del
   * motor, y los semitonos de transposición SIN la rueda. Guardarlos por
   * separado es lo que deja doblar el tono sin reconstruir la voz — y sin
   * arrastrar el error de ir multiplicando `rate` por razones sucesivas, que
   * al soltar la rueda no vuelve exactamente al sitio.
   */
  private rateBase: number = 0;
  private semisBase: number = 0;
  /** ¿La tecla cambia la altura? Si no, un slide tampoco. */
  private keytrack: boolean;
  private slide = new SlideRamp();
  /** Lo que tarda en llegar a otra altura cuando no se lo dice una nota slide. */
  private glideSamples: number = 0;
  private env = new ADSR();
  private sr: number = 0;
  private data: SampleData | null;
  private reverse: boolean;
  private loop: boolean;
  /** +1 normal, -1 fase invertida. */
  private polarity: number = 0;
  private readonly gain: LiveParam;
  /** Lo que su zona del keymap le sube o baja encima de la ganancia del canal. */
  zoneGain = 1;
  /** Región de lectura en samples de la FUENTE (start/end del canal). */
  private lo: number = 0;
  private hi: number = 0;
  /** Fades en samples de la fuente (0 = sin fade). */
  private fadeInSrc: number = 0;
  private fadeOutSrc: number = 0;

  constructor(
    channelIndex: number,
    key: number,
    order: number,
    private velocity: number,
    p: Record<string, number>,
    ctx: VoiceContext,
    sampleId: string | undefined,
  ) {
    super(channelIndex, key, order);
    this.data = sampleId ? ctx.samples.get(sampleId) ?? null : null;
    this.keytrack = (p['keytrack'] ?? 1) >= 0.5;
    this.semisBase = (p['pitch'] ?? 0) + (this.keytrack ? key - (p['root'] ?? 60) : 0);
    this.glideSamples = SLIDE_CURVE * Math.max(0, p['glide'] ?? 0.06) * ctx.sr;
    const srcRate = this.data?.rate ?? ctx.sr;
    this.rateBase = srcRate / ctx.sr;
    this.rate = this.rateBase * Math.pow(2, this.semisBase / 12);
    this.reverse = (p['reverse'] ?? 0) >= 0.5;
    this.loop = (p['loop'] ?? 0) >= 0.5;
    // Un sample en loop que no hiciera caso al final de la nota no acabaría nunca.
    this.whole = (p['oneShot'] ?? 0) >= 0.5 && !this.loop;
    this.polarity = (p['polarity'] ?? 0) >= 0.5 ? -1 : 1;
    this.sr = ctx.sr;
    this.gain = new LiveParam(p['gain'] ?? 1);

    // Recorte start/end: el "acortar" del sonido. `end` por debajo de `start`
    // no se acepta (dejaría la región del revés y la voz muda).
    const srcLen = this.data?.left.length ?? 0;
    // Con menos de dos muestras no hay interpolación posible: la voz no suena.
    if (srcLen < 2) this.data = null;
    const last = Math.max(0, srcLen - 2);
    const startFrac = Math.min(1, Math.max(0, p['start'] ?? 0));
    const endFrac = Math.min(1, Math.max(0, p['end'] ?? 1));
    // `hi` NUNCA puede pasar de `last`. El `Math.max(this.lo + 1, …)` de antes
    // lo empujaba a `last + 1` con `start` a tope (que es un valor legal de la
    // perilla), y ahí la interpolación lee `d.left[len]` = undefined: NaN en la
    // mezcla. Y un NaN no se queda quieto — el limiter del master, o cualquier
    // filtro IIR, se queda con la ganancia en NaN PARA SIEMPRE y el WAV entero
    // sale a basura (medido: 88 319 muestras de 88 320).
    this.lo = Math.min(last, Math.floor(startFrac * last));
    this.hi = Math.min(last, Math.max(this.lo, Math.floor(endFrac * last)));
    this.pos = this.reverse ? this.hi : this.lo;

    this.fadeInSrc = Math.max(0, p['fadeIn'] ?? 0) * srcRate;
    this.fadeOutSrc = Math.max(0, p['fadeOut'] ?? 0) * srcRate;

    // Con la caída a tope no hay caída: lo que dura el sample.
    const decay = p['decay'] ?? SAMPLER_NO_DECAY;
    if (decay < SAMPLER_NO_DECAY) this.env.set(p['attack'] ?? 0.001, decay, 0, p['release'] ?? 0.05, ctx.sr);
    else this.env.set(p['attack'] ?? 0.001, 1, 1, p['release'] ?? 0.05, ctx.sr);
    this.env.on();
  }

  protected override retune(): void {
    // En un sampler doblar el tono es leer más rápido o más lento: se recalcula
    // desde la base, nunca escalando el `rate` que ya había.
    this.rate = this.rateBase * Math.pow(2, (this.semisBase + this.slide.off + this.bend) / 12);
  }

  override glideTo(key: number, _velocity: number, samples = 0): void {
    const semis = this.keytrack ? key - this.key : 0;
    this.key = key;
    this.slideBy(semis, samples);
  }

  /** Se desliza `semis` semitonos desde donde esté, sin volver a atacar. */
  slideBy(semis: number, samples: number): void {
    if (semis === 0) return;
    this.semisBase += semis;
    this.slide.start(this.slide.off - semis, samples > 0 ? samples : this.glideSamples);
  }

  override setLive({ params: p }: LiveChannel, key?: string): void {
    if (key === undefined || key === 'gain') this.gain.to((p['gain'] ?? 1) * this.zoneGain);
  }

  noteOff(): void {
    if (this.whole) return;
    this.releasing = true;
    this.env.off();
  }

  override renderInto(outL: Float32Array, outR: Float32Array, from: number, to: number, gains: Float64Array): boolean {
    const gainL = gains[0]!;
    const gainR = gains[1]!;
    const d = this.data;
    if (!d) return false;
    let step = this.reverse ? -this.rate : this.rate;
    // Por trozos, con la envolvente en `ADSR.fill` y la posición en una local
    // que se guarda al final de cada trozo: `this.env.tick()` y
    // `this.pos += step` por muestra sacaban un double empaquetado por muestra
    // cuando V8 no inlineaba (o no podía guardar el campo sin caja), cosa que
    // depende de la historia del proceso (`alloc-dsp-heap-v1`, historia
    // mezclada). La envolvente avanza una vez por muestra leída, igual que
    // antes: si la voz muere a mitad de trozo, lo que sobra no se usa.
    const lo = this.lo;
    const hi = this.hi;
    const reverse = this.reverse;
    const fadeInSrc = this.fadeInSrc;
    const fadeOutSrc = this.fadeOutSrc;
    const polarity = this.polarity;
    for (let base = from; base < to; base += V_CHUNK) {
      const n = Math.min(V_CHUNK, to - base);
      this.env.fill(V_A, 0, n);
      this.gain.advance(n, this.sr);
      const gain = this.gain.from;
      const gainStep = this.gain.step;
      // Deslizándose, el paso va en rampa por el trozo: la altura no da escalones.
      let bendStep = 0;
      if (this.slide.active) {
        this.slide.advance(n);
        this.retune();
        bendStep = ((reverse ? -this.rate : this.rate) - step) / n;
      }
      let pos = this.pos;
      for (let j = 0; j < n; j++) {
        if (pos < lo || pos > hi) {
          // Fuera de la región: o vuelve a empezar, o la voz terminó.
          if (!this.loop) {
            this.pos = pos;
            return false;
          }
          pos = reverse ? hi : lo;
        }
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const sl = d.left[idx]! * (1 - frac) + d.left[idx + 1]! * frac;
        const srr = d.right[idx]! * (1 - frac) + d.right[idx + 1]! * frac;
        let e = V_A[j]! * this.velocity * (gain + gainStep * j);
        // Los fades se miden en la fuente, así que no cambian al transponer.
        if (fadeInSrc > 0) {
          const entered = reverse ? hi - pos : pos - lo;
          if (entered < fadeInSrc) e *= entered / fadeInSrc;
        }
        if (fadeOutSrc > 0) {
          const left = reverse ? pos - lo : hi - pos;
          if (left < fadeOutSrc) e *= left < 0 ? 0 : left / fadeOutSrc;
        }
        e *= polarity;
        const i = base + j;
        outL[i]! += sl * e * gainL;
        outR[i]! += srr * e * gainR;
        pos += step;
        step += bendStep;
      }
      this.pos = pos;
    }
    return this.env.active;
  }
}

// ── Orbit Nova (instrumento de presets) ──────────────────────────────────────

/** Capa de un preset ya resuelta para el kernel. */
export interface NovaLayerDef {
  engine: string;
  params: Record<string, number>;
  gain: number;
  pan: number;
  transpose: number;
}

/** Macro del preset: qué parámetros mueve y entre qué valores. */
export interface NovaMacroDef {
  targets: { layer: number; param: string; min: number; max: number }[];
}

/** Una capa viva de Nova. Clase y no literal: ver `LiveUnit` en prisma-voice.ts. */
class NovaLayer {
  gainL: number = 0;
  gainR: number = 0;
  /** Lo que la capa ve como su canal: sus parámetros con las macros y las perillas del canal ya puestas. */
  readonly live: LiveChannel;

  constructor(
    readonly voice: Voice,
    readonly def: NovaLayerDef,
    params: Record<string, number>,
  ) {
    this.live = { params };
  }

  /** `width`: la anchura del canal, 0..1, con 0,5 en la del preset. */
  place(width: number): void {
    const pan = Math.max(-1, Math.min(1, this.def.pan * (width * 2)));
    this.gainL = this.def.gain * Math.cos(((pan + 1) / 4) * Math.PI) * 1.414;
    this.gainR = this.def.gain * Math.sin(((pan + 1) / 4) * Math.PI) * 1.414;
  }
}

/**
 * Los parámetros de la capa `i` de un preset, en `out`: los del preset, encima los de sus macros y encima las perillas del
 * canal, que siguen mandando sobre lo que la macro deje.
 */
function novaLayerParams(def: NovaLayerDef, i: number, p: Record<string, number>, macros: readonly NovaMacroDef[], out: Record<string, number>): void {
  for (const key in def.params) out[key] = def.params[key]!;
  for (let m = 0; m < macros.length; m++) {
    const value = p[NOVA_MACRO_KEYS[m]!] ?? 0.5;
    const targets = macros[m]!.targets;
    for (let k = 0; k < targets.length; k++) {
      const t = targets[k]!;
      if (t.layer !== -1 && t.layer !== i) continue;
      out[t.param] = t.min + (t.max - t.min) * value;
    }
  }
  // Factores exponenciales: 0.5 (centro) = tal cual lo dejó el preset.
  const filterMul = Math.pow(2, ((p['filter'] ?? 0.5) - 0.5) * 4);
  const attackMul = Math.pow(2, ((p['attack'] ?? 0.5) - 0.5) * 4);
  const releaseMul = Math.pow(2, ((p['release'] ?? 0.5) - 0.5) * 4);
  if (out['cutoff'] !== undefined) out['cutoff'] *= filterMul;
  if (out['tone'] !== undefined) out['tone'] *= filterMul;
  if (out['attack'] !== undefined) out['attack'] *= attackMul;
  if (out['release'] !== undefined) out['release'] *= releaseMul;
  else if (out['decay'] !== undefined) out['decay'] *= releaseMul;
}

const NOVA_MACRO_KEYS = ['macro1', 'macro2'];

/**
 * Voz de Nova: apila las voces de sus capas y las mezcla.
 *
 * Las perillas fijas del canal (filtro, ataque, release, drive, width, octava)
 * y las dos macros del preset se resuelven AQUÍ, al disparar la nota, sobre
 * una copia de los params de cada capa — el preset nunca se modifica y dos
 * canales con el mismo sonido no se pisan.
 */
export class NovaVoice extends DspVoice {
  private layers: NovaLayer[] = [];
  /** Ganancias de la capa en curso para `renderInto` (ver `Voice.renderInto`). */
  private readonly layerGains = new Float64Array(2);
  private readonly drive: LiveParam;
  /** Cuánto de la saturación se oye: sin drive las capas suman directas, y entrar o salir de ahí va fundido. */
  private readonly sat: LiveParam;
  private readonly width: LiveParam;

  constructor(
    channelIndex: number,
    key: number,
    order: number,
    velocity: number,
    p: Record<string, number>,
    private ctx: VoiceContext,
    defs: NovaLayerDef[],
    macros: NovaMacroDef[],
  ) {
    super(channelIndex, key, order);
    const octave = Math.round(p['octave'] ?? 0);
    const drive = p['drive'] ?? 0;
    this.drive = new LiveParam(drive);
    this.sat = new LiveParam(drive > 0.001 ? 1 : 0);
    this.width = new LiveParam(p['width'] ?? 0.5);

    for (let i = 0; i < defs.length; i++) {
      const def = defs[i]!;
      const params: Record<string, number> = {};
      novaLayerParams(def, i, p, macros, params);

      const layerKey = key + def.transpose + octave * 12;
      const voice = createVoice(def.engine, channelIndex, layerKey, order, velocity, params, ctx);
      const layer = new NovaLayer(voice, def, params);
      layer.place(this.width.target);
      this.layers.push(layer);
    }
  }

  override setLive(ch: LiveChannel, key?: string): void {
    const p = ch.params;
    if (key === undefined || key === 'width') this.width.to(p['width'] ?? 0.5);
    if (key === undefined || key === 'drive') {
      const drive = p['drive'] ?? 0;
      // Al apagarse se queda en el drive que tenía y lo que baja es la mezcla.
      if (drive > 0.001) this.drive.to(drive);
      this.sat.to(drive > 0.001 ? 1 : 0);
    }
    if (key !== undefined && key !== 'filter' && !key.startsWith('macro')) return;
    const macros = ch.nova?.macros;
    if (!macros) return;
    for (let i = 0; i < this.layers.length; i++) {
      const l = this.layers[i]!;
      novaLayerParams(l.def, i, p, macros, l.live.params);
      l.voice.setLive(l.live);
    }
  }

  noteOff(): void {
    this.releasing = true;
    for (const l of this.layers) l.voice.noteOff();
  }

  override glideTo(key: number, velocity: number, samples = 0): void {
    // El SALTO y no la tecla: cada capa está en la suya, con su transposición y la octava del canal.
    const semis = key - this.key;
    super.glideTo(key, velocity);
    for (const l of this.layers) l.voice.glideTo(l.voice.key + semis, velocity, samples);
  }

  /**
   * Nova no tiene altura propia: la tienen sus capas. Doblar el preset es
   * doblarlas todas por igual, y cada una lo aplica con su motor (una capa de
   * sampler cambia el ritmo de lectura, una de sinte mueve el oscilador).
   */
  override setBend(semitones: number, snap = false): void {
    super.setBend(semitones, snap);
    for (const l of this.layers) l.voice.setBend(semitones, snap);
  }

  override renderInto(
    outL: Float32Array,
    outR: Float32Array,
    from: number,
    to: number,
    gains: Float64Array,
  ): boolean {
    const gainL = gains[0]!;
    const gainR = gains[1]!;
    let alive = false;
    const sl = this.ctx.scratchL;
    const sr = this.ctx.scratchR;
    // Sin drive las capas suman directas al bus: ni copia ni buffer intermedio.
    const lg = this.layerGains;
    const layers = this.layers;
    const n = to - from;
    if (this.width.moving) {
      this.width.advance(n, this.ctx.sr);
      for (let li = 0; li < layers.length; li++) layers[li]!.place(this.width.from + this.width.step * n);
    }
    this.sat.advance(n, this.ctx.sr);
    if ((this.sat.from === 0 && this.sat.step === 0) || !sl || !sr) {
      for (let li = 0; li < layers.length; li++) {
        const l = layers[li]!;
        lg[0] = gainL * l.gainL;
        lg[1] = gainR * l.gainR;
        alive = l.voice.renderInto(outL, outR, from, to, lg) || alive;
      }
      return alive;
    }
    sl.fill(0, from, to);
    sr.fill(0, from, to);
    for (let li = 0; li < layers.length; li++) {
      const l = layers[li]!;
      lg[0] = l.gainL;
      lg[1] = l.gainR;
      alive = l.voice.renderInto(sl, sr, from, to, lg) || alive;
    }
    this.drive.advance(n, this.ctx.sr);
    const k = 1 + this.drive.from * 9;
    const kEnd = 1 + (this.drive.from + this.drive.step * n) * 9;
    const kStep = (kEnd - k) / n;
    const comp = 1 / Math.tanh(k);
    const compStep = kStep === 0 ? 0 : (1 / Math.tanh(kEnd) - comp) / n;
    if (this.sat.from === 1 && this.sat.step === 0) {
      for (let i = from; i < to; i++) {
        const j = i - from;
        outL[i]! += Math.tanh(sl[i]! * (k + kStep * j)) * (comp + compStep * j) * gainL;
        outR[i]! += Math.tanh(sr[i]! * (k + kStep * j)) * (comp + compStep * j) * gainR;
      }
      return alive;
    }
    const sat = this.sat.from;
    const satStep = this.sat.step;
    for (let i = from; i < to; i++) {
      const j = i - from;
      const wet = sat + satStep * j;
      const x = sl[i]!;
      const y = sr[i]!;
      outL[i]! += (x + (Math.tanh(x * (k + kStep * j)) * (comp + compStep * j) - x) * wet) * gainL;
      outR[i]! += (y + (Math.tanh(y * (k + kStep * j)) * (comp + compStep * j) - y) * wet) * gainR;
    }
    return alive;
  }
}

// ── Orbit Vox (voz por formantes) ────────────────────────────────────────────

/**
 * Formantes de las cinco vocales: tres picos por vocal (Hz) con su ganancia
 * relativa. Son los valores clásicos de voz masculina/neutra; con el filtro
 * resonante encima ya se reconoce la vocal cantada.
 */
const VOWEL_FORMANTS: { f: number; g: number; q: number }[][] = [
  // A
  [
    { f: 700, g: 1, q: 6 },
    { f: 1220, g: 0.5, q: 8 },
    { f: 2600, g: 0.28, q: 10 },
  ],
  // E
  [
    { f: 460, g: 1, q: 6 },
    { f: 1900, g: 0.55, q: 9 },
    { f: 2600, g: 0.3, q: 10 },
  ],
  // I
  [
    { f: 300, g: 1, q: 6 },
    { f: 2200, g: 0.6, q: 10 },
    { f: 3000, g: 0.32, q: 11 },
  ],
  // O
  [
    { f: 480, g: 1, q: 6 },
    { f: 760, g: 0.5, q: 8 },
    { f: 2400, g: 0.16, q: 10 },
  ],
  // U
  [
    { f: 320, g: 1, q: 6 },
    { f: 700, g: 0.42, q: 8 },
    { f: 2300, g: 0.12, q: 10 },
  ],
];

/**
 * Voz sintética por formantes: una fuente rica (pulso glotal aproximado por
 * sierra suavizada + soplo de ruido) pasada por tres campanas resonantes que
 * son las que "dicen" la vocal. Con vibrato lento la voz deja de sonar a
 * máquina; sin él canta demasiado recto para ser creíble.
 */
export class VoxVoice extends DspVoice {
  private phase = 0;
  private freq: number = 0;
  private env = new ADSR();
  private noise = new Noise();
  private bands: Biquad[] = [];
  private gains: LiveParam[] = [];
  private readonly breath: LiveParam;
  private vibratoDepth: number = 0;
  private vibratoPhase = 0;
  /** Octavas de desplazamiento del canal: el slide también las aplica. */
  private octave: number = 0;

  constructor(
    channelIndex: number,
    key: number,
    order: number,
    private velocity: number,
    p: Record<string, number>,
    private sr: number,
  ) {
    super(channelIndex, key, order);
    this.octave = p['octave'] ?? 0;
    this.freq = midiToHz(key + this.octave * 12);
    this.breath = new LiveParam(p['breath'] ?? 0.25);
    this.vibratoDepth = (p['vibrato'] ?? 0.3) * 0.03; // hasta ~3 % de altura
    const vowel = Math.min(4, Math.max(0, Math.round(p['vowel'] ?? 0)));
    for (const formant of VOWEL_FORMANTS[vowel]!) {
      const biquad = new Biquad();
      biquad.peaking(formant.f, 14, formant.q, sr);
      this.bands.push(biquad);
      this.gains.push(new LiveParam(formant.g));
    }
    this.env.set(p['attack'] ?? 0.08, 0.3, 0.85, p['release'] ?? 0.4, sr);
    this.env.on();
  }

  override setLive({ params: p }: LiveChannel, key?: string): void {
    if (key === undefined || key === 'breath') this.breath.to(p['breath'] ?? 0.25);
    if (key === undefined || key === 'vibrato') this.vibratoDepth = (p['vibrato'] ?? 0.3) * 0.03;
    // La vocal sí entra sobre la marcha: son tres picos que se deslizan, y una curva encima la hace hablar.
    if (key === undefined || key === 'vowel') {
      const vowel = VOWEL_FORMANTS[Math.min(4, Math.max(0, Math.round(p['vowel'] ?? 0)))]!;
      for (let i = 0; i < vowel.length; i++) {
        const formant = vowel[i]!;
        this.bands[i]!.peaking(formant.f, 14, formant.q, this.sr);
        this.gains[i]!.to(formant.g);
      }
    }
  }

  noteOff(): void {
    this.releasing = true;
    this.env.off();
  }

  protected override retune(): void {
    this.freq = midiToHz(this.key + this.octave * 12 + this.bend);
  }

  override renderInto(
    outL: Float32Array,
    outR: Float32Array,
    from: number,
    to: number,
    gains: Float64Array,
  ): boolean {
    const gainL = gains[0]!;
    const gainR = gains[1]!;
    for (let start = from; start < to; start += V_CHUNK) {
      const m = Math.min(V_CHUNK, to - start);
      // Aliento (V_A) y fuente glotal (V_B).
      this.noise.fill(V_A, 0, m);
      this.breath.advance(m, this.sr);
      const breath = this.breath.from;
      const breathStep = this.breath.step;
      for (let j = 0; j < m; j++) {
        // Vibrato de 5.2 Hz sobre la altura.
        this.vibratoPhase += (2 * Math.PI * 5.2) / this.sr;
        if (this.vibratoPhase > TWO_PI) this.vibratoPhase -= TWO_PI;
        const f = this.freq * (1 + Math.sin(this.vibratoPhase) * this.vibratoDepth);
        this.phase += f / this.sr;
        this.phase -= Math.floor(this.phase);
        // Pulso glotal: sierra con el filo redondeado (menos alias, más voz).
        const saw = 2 * this.phase - 1;
        V_B[j] = saw - saw * saw * saw * 0.3 + V_A[j]! * (breath + breathStep * j) * 0.5;
      }
      // Formantes, banda por banda, sumados en V_D en su orden desde 0.
      for (let j = 0; j < m; j++) V_D[j] = 0;
      for (let b = 0; b < this.bands.length; b++) {
        for (let j = 0; j < m; j++) V_C[j] = V_B[j]!;
        this.bands[b]!.processBlock(V_C, 0, m);
        const gain = this.gains[b]!;
        gain.advance(m, this.sr);
        const g = gain.from;
        const gStep = gain.step;
        for (let j = 0; j < m; j++) V_D[j]! += V_C[j]! * (g + gStep * j);
      }
      this.env.fill(V_C, 0, m);
      for (let j = 0; j < m; j++) {
        const s = V_D[j]! * 0.22 * V_C[j]! * this.velocity;
        outL[start + j]! += s * gainL;
        outR[start + j]! += s * gainR;
      }
    }
    return this.env.active;
  }
}

// ── Orbit Slicer (un trozo del sample por nota) ──────────────────────────────

/**
 * Trocea un sample en N partes iguales y dispara una por nota, empezando en
 * C3 (36) como un drum rack: la tecla elige el trozo. Es el Fruity Slicer de
 * toda la vida — el pegamento entre un loop y el step sequencer.
 */
export class SlicerVoice extends DspVoice {
  private pos = 0;
  private end = 0;
  private rate: number = 0;
  private rateBase: number = 0;
  private semisBase: number = 0;
  private env = new ADSR();
  private data: SampleData | null;
  private reverse: boolean;

  constructor(
    channelIndex: number,
    key: number,
    order: number,
    private velocity: number,
    p: Record<string, number>,
    ctx: VoiceContext,
    sampleId: string | undefined,
    slicePoints?: readonly number[],
  ) {
    super(channelIndex, key, order);
    this.data = sampleId ? ctx.samples.get(sampleId) ?? null : null;
    const len = this.data?.left.length ?? 0;
    // C3 = primer trozo; las teclas de arriba avanzan y se envuelven. Con
    // cortes propios (los del detector de transientes) mandan ellos; sin
    // ellos, el reparto en partes iguales de toda la vida.
    const range = sliceRange(slicePoints, Math.round(key) - 36, p['slices'] ?? 8);
    this.reverse = (p['reverse'] ?? 0) >= 0.5;
    const start = Math.floor(range.start * len);
    const stop = Math.min(len, Math.max(start + 1, Math.floor(range.end * len)));
    this.pos = this.reverse ? stop - 1 : start;
    this.end = this.reverse ? start : stop;
    const srcRate = this.data?.rate ?? ctx.sr;
    this.rateBase = srcRate / ctx.sr;
    this.semisBase = p['pitch'] ?? 0;
    this.rate = this.rateBase * Math.pow(2, this.semisBase / 12);
    this.env.set(p['attack'] ?? 0.002, 1, 1, p['release'] ?? 0.06, ctx.sr);
    this.env.on();
    this.whole = (p['oneShot'] ?? 0) >= 0.5;
  }

  /**
   * El Slicer no reafina por tecla —la tecla elige el TROZO—, pero la rueda
   * sí lo dobla: es un sampler, y doblar un trozo de loop es lo que se hace
   * para encajarlo con lo de al lado.
   */
  protected override retune(): void {
    this.rate = this.rateBase * Math.pow(2, (this.semisBase + this.bend) / 12);
  }

  noteOff(): void {
    if (this.whole) return;
    this.releasing = true;
    this.env.off();
  }

  override renderInto(
    outL: Float32Array,
    outR: Float32Array,
    from: number,
    to: number,
    gains: Float64Array,
  ): boolean {
    const gainL = gains[0]!;
    const gainR = gains[1]!;
    const d = this.data;
    if (!d) return false;
    const left = d.left;
    const right = d.right;
    const last = left.length - 1;
    const reverse = this.reverse;
    const end = this.end;
    const step = reverse ? -this.rate : this.rate;
    // Por trozos, con la envolvente en `ADSR.fill` y la posición en una local:
    // ver SamplerVoice. Medido con historia mezclada: 1,3 MB/s en este bucle.
    // Ojo al salir: `pos` se guarda en línea y no pasándolo a un método. Un
    // double de bucle que llega a una llamada no inlineada obliga a V8 a
    // tenerlo empaquetado EN TODO EL BUCLE (2 MB/s medidos con un `stopAt(pos)`).
    for (let base = from; base < to; base += V_CHUNK) {
      const n = Math.min(V_CHUNK, to - base);
      this.env.fill(V_A, 0, n);
      let pos = this.pos;
      for (let j = 0; j < n; j++) {
        const i = base + j;
        const idx = Math.floor(pos);
        if (idx < 0 || idx > last) {
          this.pos = pos;
          return false;
        }
        // La última muestra solo es legible en REVERSA: ahí es el ARRANQUE del
        // último trozo (`stop - 1`), y con la guarda vieja (`idx >= last`) la voz
        // moría antes de leer nada y el trozo no sonaba. En avance se mantiene la
        // guarda de siempre: no hay muestra siguiente con la que interpolar.
        const finalReverse = idx === last;
        if (finalReverse && !reverse) {
          this.pos = pos;
          return false;
        }
        // En reversa `end` es el principio del trozo: con `<=` se cortaba justo al
        // llegar y nunca sonaba la primera muestra; con `<` sí suena.
        if (reverse ? idx < end : idx >= end) {
          this.pos = pos;
          return false;
        }
        const next = finalReverse ? last : idx + 1;
        const frac = finalReverse ? 0 : pos - idx;
        const sl = left[idx]! * (1 - frac) + left[next]! * frac;
        const sr = right[idx]! * (1 - frac) + right[next]! * frac;
        const e = V_A[j]! * this.velocity;
        outL[i]! += sl * e * gainL;
        outR[i]! += sr * e * gainR;
        pos += step;
      }
      this.pos = pos;
    }
    return this.env.active;
  }
}

/**
 * Sampler multisample: la nota dispara las zonas del keymap que la cubren.
 *
 * No reimplementa la lectura del sample — la delega en `SamplerVoice`, una por
 * zona. Ese código tiene sus guardas de interpolación bien pagadas (un índice
 * de más produce un NaN que se queda para siempre en el limiter del master y
 * convierte el export entero en basura), y copiarlo para tener dos versiones
 * que se desincronizan es exactamente lo que no hay que hacer.
 *
 * Las capas son UNA voz para el kernel: un acorde de cuatro notas con tres
 * micros cada una no puede contar como doce voces contra el tope.
 */
export class MultiSamplerVoice extends DspVoice {
  private layers: SamplerVoice[] = [];
  /** El grupo de corte de su zona, dentro del canal (ver `KeymapZone.cutGroup`). */
  cutGroup: number | undefined;

  constructor(
    channelIndex: number,
    key: number,
    order: number,
    velocity: number,
    p: Record<string, number>,
    ctx: VoiceContext,
    zones: readonly KeymapZone[],
  ) {
    super(channelIndex, key, order);
    for (const zone of zonesForNote(zones, key, velocity)) {
      // El recorte start/end y los fades del canal NO se aplican: son de un
      // sample concreto y aquí hay veinte de duraciones distintas. Lo que sí
      // manda el canal es la envolvente, el loop, la fase y la ganancia.
      const layerParams: Record<string, number> = {
        ...p,
        keytrack: 0,
        pitch: (p['pitch'] ?? 0) + zoneTranspose(zone, key),
        gain: (p['gain'] ?? 1) * zone.gain,
        oneShot: zone.oneShot === undefined ? p['oneShot'] ?? 0 : zone.oneShot ? 1 : 0,
        start: 0,
        end: 1,
        fadeIn: 0,
        fadeOut: 0,
      };
      const layer = new SamplerVoice(channelIndex, key, order, velocity, layerParams, ctx, zone.sampleId);
      layer.zoneGain = zone.gain;
      this.layers.push(layer);
      if (layer.whole) this.whole = true;
      this.cutGroup ??= zone.cutGroup;
    }
  }

  override glideTo(key: number, _velocity: number, samples = 0): void {
    const semis = key - this.key;
    this.key = key;
    for (const l of this.layers) l.slideBy(semis, samples);
  }

  override setLive(ch: LiveChannel, key?: string): void {
    for (let i = 0; i < this.layers.length; i++) this.layers[i]!.setLive(ch, key);
  }

  noteOff(): void {
    this.releasing = true;
    for (const l of this.layers) l.noteOff();
  }

  /** Las capas del keymap se doblan juntas: es UNA nota, no varias. */
  override setBend(semitones: number, snap = false): void {
    super.setBend(semitones, snap);
    for (const l of this.layers) l.setBend(semitones, snap);
  }

  override dispose(): void {
    for (const l of this.layers) l.dispose();
    this.layers.length = 0;
  }

  override renderInto(outL: Float32Array, outR: Float32Array, from: number, to: number, gains: Float64Array): boolean {
    let alive = false;
    for (const l of this.layers) {
      // Se renderizan TODAS aunque una haya terminado antes: cada capa suma lo
      // suyo y la voz vive mientras quede alguna. Cortar en la primera muerta
      // silenciaría a las que aún tienen cola.
      if (l.renderInto(outL, outR, from, to, gains)) alive = true;
    }
    return alive;
  }
}

// ── Fábrica ──────────────────────────────────────────────────────────────────


export function createVoice(
  kind: string,
  channelIndex: number,
  key: number,
  order: number,
  velocity: number,
  params: Record<string, number>,
  ctx: VoiceContext,
  sampleId?: string,
  nova?: { layers: NovaLayerDef[]; macros: NovaMacroDef[] },
  prisma?: PrismaDef,
  slicePoints?: readonly number[],
  keymap?: readonly KeymapZone[],
): Voice {

  switch (kind) {
    case 'nova':
      return nova
        ? new NovaVoice(channelIndex, key, order, velocity, params, ctx, nova.layers, nova.macros)
        : new SynthVoice(channelIndex, key, order, velocity, params, ctx.sr);
    // Sin preset resuelto (proyecto de otra versión, id desconocido) el canal
    // cae al sinte básico en vez de quedarse mudo.
    case 'prisma':
      return prisma && prisma.layers.length > 0
        ? new PrismaVoice(channelIndex, key, order, velocity, params, ctx, prisma)
        : new SynthVoice(channelIndex, key, order, velocity, params, ctx.sr);
    case 'sub808': return new Sub808Voice(channelIndex, key, order, velocity, params, ctx.sr);
    case 'synth': return new SynthVoice(channelIndex, key, order, velocity, params, ctx.sr);
    case 'supersaw': return new SupersawVoice(channelIndex, key, order, velocity, params, ctx.sr);
    case 'fm': return new FmVoice(channelIndex, key, order, velocity, params, ctx.sr);
    case 'drums': return new DrumVoice(channelIndex, key, order, velocity, params, ctx.sr);
    // Con keymap manda el keymap; sin él, el sampler de un solo sample de
    // siempre. Quitar el keymap devuelve el canal exactamente a como estaba.
    case 'sampler':
      return keymap && keymap.length > 0
        ? new MultiSamplerVoice(channelIndex, key, order, velocity, params, ctx, keymap)
        : new SamplerVoice(channelIndex, key, order, velocity, params, ctx, sampleId);

    case 'vox': return new VoxVoice(channelIndex, key, order, velocity, params, ctx.sr);
    case 'slicer': return new SlicerVoice(channelIndex, key, order, velocity, params, ctx, sampleId, slicePoints);
    default: return new SynthVoice(channelIndex, key, order, velocity, params, ctx.sr);
  }
}
