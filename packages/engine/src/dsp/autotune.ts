/**
 * Orbit Autotune v2: afinación EN TIEMPO REAL como efecto (docs/AUTOTUNE.md §2).
 *
 * Lo pidió el flujo del producto —trap/reggaetón con la voz afinada a la
 * escala del tema— y no cabe en «Afinar al tema» (render offline): aquí la voz
 * entra por el micro y tiene que salir afinada mientras se graba.
 *
 * ── Las piezas ───────────────────────────────────────────────────────────────
 *
 * DETECTOR (`autotune-detector.ts`). YIN diezmado con rango por tipo de voz,
 * guarda de octava, sonoridad (aperiodicidad + RMS + cruces por cero) y
 * periodo refinado a tasa completa. Una detección cada ~2,5 ms.
 *
 * CONTROL. De cada detección sale la corrección en semitonos:
 *
 *   nota     = la de la escala / `noteMask` / notas MIDI más cercana (histéresis)
 *   centro   = el tono de entrada suavizado (~150 ms): la nota «que se canta»
 *              sin el vibrato; salta con cada cambio de nota
 *   flex     = si |centro − nota| ≤ flex·100 cents, la nota objetivo es el
 *              propio centro (no se corrige); entre 1 y 1,5 veces esa zona se
 *              funde hacia la nota, para que no haya escalón
 *   A        = suavizado de (nota − entrada) con la constante de `speed`
 *              (×(1+8·humanize) en notas sostenidas)
 *   B        = lo mismo con (centro − entrada)
 *   corr     = amount·(A + (1 − vibrato)·((centro − entrada) − B))
 *              + transpose + vibrato añadido
 *
 * Con `vibrato = 1` (defecto) `corr = amount·A`: EXACTAMENTE la corrección
 * de la v3.19 —los cuatro parámetros viejos significan lo mismo y un `.orbit`
 * viejo afina igual—. Lo que sobrevive del vibrato es lo que deja pasar la
 * velocidad: nada a 0 ms (el salto duro del trap), casi todo a 80 ms. Con
 * `vibrato = 0` el término extra quita también ese resto: la nota llega con
 * la velocidad elegida pero recta, sin el vibrato del cantante.
 *
 * DOS CORRECTORES (`mode`), con el mismo detector y el mismo control:
 *
 * CALIDAD (`mode = 0`): TD-PSOLA en tiempo real. Marcas de análisis sobre la
 * entrada, una por periodo (la primera de cada tramo sobre el pico de la onda;
 * las siguientes a un periodo detectado de distancia, enganchadas a la onda
 * por correlación con la anterior), cada una con su periodo y su corrección.
 * En la salida, marcas de síntesis separadas `periodo / ratio`; en cada una
 * se pone un grano de Hann de DOS periodos de la entrada centrado en la marca
 * de análisis más cercana a su instante (tiempo de salida − latencia) de las
 * que ya pueden sonar. Así el tono cambia y la envolvente espectral —las
 * formantes, la voz del cantante— se queda. `formant` re-muestrea cada grano
 * (mueve las formantes sin tocar el tono) y `preserve = 0` re-muestrea por el
 * propio ratio: el desplazamiento clásico que arrastra las formantes.
 *
 * DIRECTO (`mode = 1`, el de fábrica): el desplazador de la v3.19 —dos cabezas
 * de lectura que leen al ritmo `ratio` con fundido de Hann en contrafase y que
 * renacen, cada una cuando su peso es 0, a un número entero de periodos de la
 * otra—, ahora centrado en un retardo FIJO. Arrastra las formantes con el tono
 * (`formant`/`preserve` no aplican), pero en las correcciones de afinar
 * (≤ 1 st, < 6 % de formante) no se oye, y es lo que deja cantar escuchándose.
 * Es el defecto porque un `.orbit` de la v3.19 no trae `mode` y así suena
 * como sonaba.
 *
 * ── Latencia FIJA ────────────────────────────────────────────────────────────
 *
 * Fija para un modo, un rango y una `sr`: lo que no es voz sale retrasado
 * exactamente `latency`, y es lo que permite alinear una toma impresa
 * restándola.
 *
 * Calidad: L = Pmax + 32, con Pmax el periodo del tono más grave del rango. Un
 * grano de dos periodos centrado en su marca empieza a sonar medio grano (un
 * periodo) antes de su centro, y en ese momento su marca y todo lo que va a
 * leer tienen que existir ya: con L = Pmax, la marca de análisis más cercana
 * al instante del grano está como mucho un periodo antes del presente. A
 * 48 kHz: Aguda 469 (9,8 ms) · Media 632 (13,2 ms) · Grave 905 (18,9 ms) ·
 * Instrumento 992 (20,7 ms). (La primera versión usaba 2·Pmax + 32 para
 * elegir siempre la marca más cercana; medido, con el enganche a la onda las
 * garantías son las mismas a mitad de latencia.)
 *
 * Directo: 4 / 5 / 6 / 6 ms (192 / 240 / 288 / 288 muestras a 48 kHz). Las
 * cabezas pasan por ese retardo a mitad de su vida; el sincronismo a la otra
 * cabeza las corre como mucho medio periodo, y si eso las hiciera leer el
 * futuro se corren periodos enteros hacia atrás (en las notas más graves del
 * rango la voz sale algo después de `latency`; lo que no es voz, nunca).
 *
 * En los dos, fuera de la voz (y durante el sostén de 60 ms en huecos del
 * detector) la salida es la entrada retrasada L, y el paso se funde en 5 ms;
 * como una nota que no necesita corrección sale del corrector idéntica a la
 * entrada retrasada L, el fundido no se oye.
 *
 * ── Hilo de audio ────────────────────────────────────────────────────────────
 *
 * Cero alocaciones en `process()`, `setParams()`, `setTargetNotes()` y
 * `readPitch()`: anillos, marcas, granos e historial se reservan en el
 * constructor para el peor rango a esta `sr`. El `mix` del slot lo aplica el
 * kernel; con mix < 1 la señal seca va sin el retardo y suena a doblaje —por
 * eso la cadena vocal lo pone a 1—.
 */

import { AUTOTUNE_SCALES, SCALES } from '@orbit/core';
import type { EffectUnit } from './effects';
import { AUTOTUNE_RANGES, PitchDetector } from './autotune-detector';

/** Marcas de análisis vivas (potencia de 2). Sobra: ≤ ~60 en el peor caso. */
const MARKS = 512;
const MARK_MASK = MARKS - 1;
/** Granos que pueden sonar a la vez (subir 2 octavas con formante abajo ≈ 16). */
const GRAINS = 32;
/** Tabla de Hann sobre u ∈ [−1, 1]. */
const HANN_N = 2048;
/** Puntos del historial de tono que guarda `readPitch` (4 floats cada uno). */
const POINTS = 512;
const LATENCY_MARGIN = 32;
const HOLD_SEC = 0.06;
const XFADE_SEC = 0.005;
/** Semitonos de histéresis antes de saltar a otra nota. */
const HYSTERESIS = 0.15;
/** Constante del centro lento de la nota (separa el vibrato). */
const CENTER_SEC = 0.15;
/** Una nota cuenta como sostenida desde aquí… */
const SUSTAIN_FROM_SEC = 0.1;
/** …y del todo a partir de aquí más esto. */
const SUSTAIN_RAMP_SEC = 0.15;
/** Base de `humanize` cuando `speed` es 0 (si no, a 0 ms no haría nada). */
const HUMANIZE_BASE_MS = 15;
/** El vibrato añadido entra en este tiempo tras cada cambio de nota. */
const VIB_RAMP_SEC = 0.2;
/** Modo Directo: retardo fijo por rango (ms). Ver la cabecera. */
const DIRECT_LATENCY_MS = [4, 5, 6, 6];
/** Retardo mínimo de una cabeza del Directo: margen de la interpolación. */
const DIRECT_MIN_DELAY = 4;
/** Ventana del Directo: ≥ 12 ms y múltiplo de dos periodos (como la v3.19). */
const DIRECT_MIN_WINDOW_SEC = 0.012;
/** …salvo que la excursión no quepa en el retardo; entonces nunca < 4 ms. */
const DIRECT_FLOOR_WINDOW_SEC = 0.004;

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

export class AutotuneUnit implements EffectUnit {
  private readonly sr: number;
  private readonly det: PitchDetector;

  // Entrada
  private readonly bufL: Float32Array;
  private readonly bufR: Float32Array;
  private readonly mask: number;
  /** Muestras procesadas desde el principio (tiempo absoluto). */
  private now = 0;

  // Geometría del rango
  private range = -1;
  /** 0 = Calidad (TD-PSOLA), 1 = Directo (dos cabezas). */
  private mode = -1;
  private lat = 0;
  private pMax = 0;

  // Marcas de análisis
  private readonly mPos = new Float64Array(MARKS);
  private readonly mP = new Float64Array(MARKS);
  private readonly mCorr = new Float64Array(MARKS);
  private readonly mVoiced = new Uint8Array(MARKS);
  private markCount = 0;
  private nextMark = 0;
  private chain = false;
  private voicedFrom = 0;
  /** Marcas colocadas en el tren actual (la primera no tiene a quién engancharse). */
  private chainMarks = 0;

  // Síntesis
  private synth = false;
  private sNext = 0;
  private selK = 0;
  private readonly gS = new Float64Array(GRAINS);
  private readonly gT = new Float64Array(GRAINS);
  private readonly gH = new Float64Array(GRAINS);
  private readonly gFr = new Float64Array(GRAINS);
  private readonly gGain = new Float64Array(GRAINS);
  private readonly gV = new Uint8Array(GRAINS);
  private gCount = 0;
  private readonly hann = new Float64Array(HANN_N + 2);
  private xf = 0;
  private readonly xfStep: number;

  // Directo: dos cabezas de lectura con fundido de Hann en contrafase.
  private dPhase = 0.5;
  private dd1 = 0;
  private dd2 = 0;
  private dWin = 1;
  private dRatio = 1;
  private readonly dMinWin: number;
  private readonly dFloorWin: number;
  private readonly dMaxDelay: number;

  // Control
  private readonly holdSamples: number;
  private holdLeft = 0;
  private curP = 0;
  private curCorr = 0;
  private curVoiced = false;
  private heldNote = -1;
  private center = 0;
  private centerInit = false;
  private sinceNote = 0;
  private ctrlA = 0;
  private ctrlB = 0;
  private vibPhase = 0;
  private centerCoef = 0;

  // Parámetros
  private root = 9;
  private readonly scaleMask = new Uint8Array(12);
  private readonly activeMask = new Uint8Array(12);
  private noteMask = 0;
  private scaleIndex = 2;
  private speedMs = 0;
  private amount = 1;
  private humanize = 0;
  private flexSt = 0;
  private vibKeep = 1;
  private vibDepth = 0;
  private vibRate = 5.5;
  private transpose = 0;
  private formantF = 1;
  private preserve = true;
  private tracking = 0.5;
  private midiMode = false;

  // Modo MIDI
  private readonly targetFlags = new Uint8Array(128);
  private targetCount = 0;

  // Historial para readPitch
  private readonly pts = new Float32Array(POINTS * 4);
  private ptsHead = 0;
  private ptsTail = 0;

  constructor(sr: number) {
    this.sr = sr;
    this.det = new PitchDetector(sr);
    let pMaxAll = 0;
    for (let r = 0; r < AUTOTUNE_RANGES.length; r++) pMaxAll = Math.max(pMaxAll, PitchDetector.maxPeriod(sr, r));
    const ring = nextPow2(4 * pMaxAll + LATENCY_MARGIN + 256);
    this.bufL = new Float32Array(ring);
    this.bufR = new Float32Array(ring);
    this.mask = ring - 1;
    for (let i = 0; i <= HANN_N + 1; i++) {
      const u = Math.min(1, (2 * i) / HANN_N - 1);
      this.hann[i] = 0.5 + 0.5 * Math.cos(Math.PI * u);
    }
    this.xfStep = 1 / Math.max(1, XFADE_SEC * sr);
    this.dMinWin = DIRECT_MIN_WINDOW_SEC * sr;
    this.dFloorWin = DIRECT_FLOOR_WINDOW_SEC * sr;
    this.dMaxDelay = ring - 8;
    this.holdSamples = Math.round(HOLD_SEC * sr);
    this.setParams({});
  }

  /** Retardo del efecto en muestras: fijo para un `mode`, un `range` y una `sr`. */
  get latency(): number {
    return this.lat;
  }

  setParams(p: Record<string, number>): void {
    const root = Math.round(p['root'] ?? 9);
    const rootN = ((root % 12) + 12) % 12;
    const scaleIndex = Math.max(0, Math.min(AUTOTUNE_SCALES.length - 1, Math.round(p['scale'] ?? 2)));
    const noteMask = Math.max(0, Math.min(4095, Math.round(p['noteMask'] ?? 0)));
    if (rootN !== this.root || scaleIndex !== this.scaleIndex || noteMask !== this.noteMask || this.range < 0) {
      this.root = rootN;
      this.scaleIndex = scaleIndex;
      this.noteMask = noteMask;
      const steps = SCALES[AUTOTUNE_SCALES[scaleIndex]!];
      for (let i = 0; i < 12; i++) this.scaleMask[i] = steps ? 0 : 1;
      if (steps) for (let i = 0; i < steps.length; i++) this.scaleMask[steps[i]! % 12] = 1;
      for (let i = 0; i < 12; i++) this.activeMask[i] = noteMask > 0 ? (noteMask >> i) & 1 : this.scaleMask[i]!;
      // Una nota sostenida que deja de pertenecer a la escala no se queda.
      this.heldNote = -1;
    }
    this.speedMs = Math.max(0, Math.min(400, p['speed'] ?? 0));
    this.amount = clamp01(p['amount'] ?? 1);
    this.humanize = clamp01(p['humanize'] ?? 0);
    this.flexSt = clamp01(p['flex'] ?? 0);
    this.vibKeep = clamp01(p['vibrato'] ?? 1);
    this.vibDepth = Math.max(0, Math.min(100, p['vibDepth'] ?? 0)) / 100;
    this.vibRate = Math.max(3, Math.min(8, p['vibRate'] ?? 5.5));
    this.transpose = Math.max(-24, Math.min(24, p['transpose'] ?? 0));
    this.formantF = Math.pow(2, Math.max(-12, Math.min(12, p['formant'] ?? 0)) / 12);
    this.preserve = (p['preserve'] ?? 1) >= 0.5;
    this.midiMode = (p['midi'] ?? 0) >= 0.5;
    const range = Math.max(0, Math.min(AUTOTUNE_RANGES.length - 1, Math.round(p['range'] ?? 1)));
    const tracking = clamp01(p['tracking'] ?? 0.5);
    const mode = (p['mode'] ?? 1) >= 0.5 ? 1 : 0;
    if (range !== this.range || mode !== this.mode) {
      this.range = range;
      this.mode = mode;
      this.tracking = tracking;
      this.det.configure(range, tracking);
      this.pMax = PitchDetector.maxPeriod(this.sr, range);
      this.lat =
        mode === 1
          ? Math.round((DIRECT_LATENCY_MS[range]! * this.sr) / 1000)
          : this.pMax + LATENCY_MARGIN;
      this.centerCoef = 1 - Math.exp(-this.det.hopSamples / (CENTER_SEC * this.sr));
      this.resetState();
    } else if (tracking !== this.tracking) {
      this.tracking = tracking;
      this.det.configure(range, tracking);
    }
  }

  /** Notas MIDI objetivo del modo MIDI: flags[n] ≠ 0 si suena. */
  setTargetNotes(flags: Uint8Array): void {
    let count = 0;
    const n = Math.min(128, flags.length);
    for (let i = 0; i < 128; i++) {
      const v = i < n && flags[i]! !== 0 ? 1 : 0;
      this.targetFlags[i] = v;
      count += v;
    }
    if (count !== this.targetCount) this.heldNote = -1;
    this.targetCount = count;
  }

  /**
   * Historial de tono desde la última llamada: [midiEntrada, midiObjetivo,
   * midiSalida, sonoro] por punto (uno por detección, ~2,5 ms). Sin voz, NaN.
   * Si `out` no cabe todo, lo que falta queda para la siguiente llamada.
   */
  readPitch(out: Float32Array): number {
    if (this.ptsHead - this.ptsTail > POINTS) this.ptsTail = this.ptsHead - POINTS;
    const max = out.length >> 2;
    let k = 0;
    while (k < max && this.ptsTail < this.ptsHead) {
      const at = (this.ptsTail % POINTS) * 4;
      out[4 * k] = this.pts[at]!;
      out[4 * k + 1] = this.pts[at + 1]!;
      out[4 * k + 2] = this.pts[at + 2]!;
      out[4 * k + 3] = this.pts[at + 3]!;
      this.ptsTail++;
      k++;
    }
    return k;
  }

  private resetState(): void {
    this.det.reset();
    this.markCount = 0;
    this.chain = false;
    this.synth = false;
    this.selK = 0;
    this.gCount = 0;
    this.xf = 0;
    this.holdLeft = 0;
    this.curVoiced = false;
    this.dd1 = this.lat;
    this.dd2 = this.lat;
    this.dPhase = 0.5;
    this.dRatio = 1;
    this.resetControl();
  }

  private resetControl(): void {
    this.heldNote = -1;
    this.centerInit = false;
    this.ctrlA = 0;
    this.ctrlB = 0;
    this.curCorr = this.transpose;
    this.sinceNote = 0;
  }

  private inMask(note: number): boolean {
    return this.activeMask[(((note - this.root) % 12) + 12) % 12] === 1;
  }

  /** La nota objetivo más cercana, con histéresis sobre la que ya suena. */
  private pickNote(midi: number): number {
    if (this.midiMode && this.targetCount > 0) {
      let best = -1;
      let bestDist = Infinity;
      for (let k = 0; k < 128; k++) {
        if (this.targetFlags[k] !== 1) continue;
        const d = Math.abs(k - midi);
        if (d < bestDist) {
          bestDist = d;
          best = k;
        }
      }
      const held = this.heldNote;
      if (held >= 0 && held < 128 && this.targetFlags[held] === 1 && Math.abs(midi - held) - bestDist < HYSTERESIS) {
        best = held;
      }
      return best;
    }
    let best = Math.round(midi);
    let bestDist = Infinity;
    const lo = Math.floor(midi) - 7;
    const hi = Math.ceil(midi) + 7;
    for (let k = lo; k <= hi; k++) {
      if (!this.inMask(k)) continue;
      const d = Math.abs(k - midi);
      if (d < bestDist) {
        bestDist = d;
        best = k;
      }
    }
    const held = this.heldNote;
    if (held >= 0 && this.inMask(held) && Math.abs(midi - held) - bestDist < HYSTERESIS) best = held;
    return best;
  }

  private pushPoint(a: number, b: number, c: number, v: number): void {
    const at = (this.ptsHead % POINTS) * 4;
    this.pts[at] = a;
    this.pts[at + 1] = b;
    this.pts[at + 2] = c;
    this.pts[at + 3] = v;
    this.ptsHead++;
    if (this.ptsHead >= 0x40000000) {
      // Que los contadores no pierdan precisión en sesiones eternas.
      const keep = Math.min(POINTS, this.ptsHead - this.ptsTail);
      const base = this.ptsHead - (this.ptsHead % POINTS);
      this.ptsHead -= base;
      this.ptsTail = this.ptsHead - keep;
      if (this.ptsTail < 0) {
        this.ptsHead += POINTS;
        this.ptsTail += POINTS;
      }
    }
  }

  /** Una detección nueva: actualiza la corrección y el tren de marcas. */
  private onDetect(n: number): void {
    const det = this.det;
    const hop = det.hopSamples;
    if (!det.voiced) {
      if (this.chain) {
        this.curVoiced = false;
        this.holdLeft -= hop;
        if (this.holdLeft <= 0) {
          this.chain = false;
          this.resetControl();
        }
      }
      this.pushPoint(NaN, NaN, NaN, 0);
      return;
    }
    this.holdLeft = this.holdSamples;
    let period = det.period;
    if (period > this.pMax) period = this.pMax;
    if (period < 8) period = 8;
    const inM = det.midi;
    const note = this.pickNote(inM);
    const changed = note !== this.heldNote;
    this.heldNote = note;
    if (changed) this.sinceNote = 0;
    else this.sinceNote += hop;
    if (!this.centerInit || changed || Math.abs(inM - this.center) > 1.5) {
      this.center = inM;
      this.centerInit = true;
    } else {
      this.center += (inM - this.center) * this.centerCoef;
    }
    const center = this.center;

    // Flex: dentro de la zona muerta la nota objetivo es el propio centro.
    let eff = note;
    const flex = this.flexSt;
    if (flex > 0) {
      const dev = Math.abs(center - note);
      if (dev <= flex) eff = center;
      else if (dev < 1.5 * flex) eff = center + (note - center) * ((dev - flex) / (0.5 * flex));
    }

    // Velocidad (con humanize en notas sostenidas).
    const sr = this.sr;
    let sustain = (this.sinceNote - SUSTAIN_FROM_SEC * sr) / (SUSTAIN_RAMP_SEC * sr);
    sustain = sustain < 0 ? 0 : sustain > 1 ? 1 : sustain;
    const base = this.speedMs > HUMANIZE_BASE_MS ? this.speedMs : HUMANIZE_BASE_MS;
    const tauMs = this.speedMs + sustain * this.humanize * 8 * base;
    const coef = tauMs <= 0 ? 1 : 1 - Math.exp(-hop / ((tauMs * sr) / 1000));
    const dA = eff - inM;
    const dB = center - inM;
    this.ctrlA += (dA - this.ctrlA) * coef;
    this.ctrlB += (dB - this.ctrlB) * coef;
    let corr = this.amount * (this.ctrlA + (1 - this.vibKeep) * (dB - this.ctrlB)) + this.transpose;

    // Vibrato añadido, que entra después de cada cambio de nota.
    if (this.vibDepth > 0) {
      this.vibPhase += (2 * Math.PI * this.vibRate * hop) / sr;
      if (this.vibPhase > 2 * Math.PI) this.vibPhase -= 2 * Math.PI;
      const ramp = Math.min(1, this.sinceNote / (VIB_RAMP_SEC * sr));
      corr += this.vibDepth * ramp * Math.sin(this.vibPhase);
    }
    this.curCorr = corr;
    this.curP = period;
    this.curVoiced = true;
    if (this.mode === 1) this.directWindow(period, corr);
    this.pushPoint(inM, eff + this.transpose, inM + corr, 1);

    if (!this.chain) this.startChain(n, period);
  }

  /** Empieza un tren de marcas: ancla en el pico de la onda y relleno hacia atrás. */
  private startChain(n: number, period: number): void {
    const hi = Math.floor(n);
    const lo = Math.ceil(hi - period);
    const mask = this.mask;
    let anchor = hi;
    let peak = -1;
    for (let t = lo; t <= hi; t++) {
      const v = Math.abs(this.bufL[t & mask]! + this.bufR[t & mask]!);
      if (v > peak) {
        peak = v;
        anchor = t;
      }
    }
    let low = n - this.lat - period;
    if (this.markCount > 0) {
      const last = (this.markCount - 1) & MARK_MASK;
      const after = this.mPos[last]! + 0.5 * this.mP[last]!;
      if (after > low) low = after;
    }
    const k = anchor > low ? Math.floor((anchor - low) / period) : 0;
    this.nextMark = anchor - k * period;
    // El detector ve una ventana de ~2·Pmax: antes de eso, la voz aún no estaba.
    this.voicedFrom = n - 2 * this.pMax;
    this.chain = true;
    this.chainMarks = 0;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    if (this.mode === 1) {
      this.processDirect(l, r, n);
      return;
    }
    const bufL = this.bufL;
    const bufR = this.bufR;
    const mask = this.mask;
    const lat = this.lat;
    const hann = this.hann;
    for (let i = 0; i < n; i++) {
      const now = this.now;
      const xl = l[i]!;
      const xr = r[i]!;
      const w = now & mask;
      bufL[w] = xl;
      bufR[w] = xr;

      if (this.det.tick((xl + xr) * 0.5)) this.onDetect(now);

      // ── Marcas de análisis ──
      if (this.chain) {
        while (this.nextMark + this.lockReach(this.curP) <= now) {
          const k = this.markCount & MARK_MASK;
          const pos = this.chainMarks > 0 ? this.lockMark(this.nextMark, this.curP) : this.nextMark;
          this.mPos[k] = pos;
          this.mP[k] = this.curP;
          this.mCorr[k] = this.curCorr;
          this.mVoiced[k] = this.curVoiced && pos >= this.voicedFrom ? 1 : 0;
          this.markCount++;
          this.chainMarks++;
          this.nextMark = pos + this.curP;
        }
      }

      // ── Marcas de síntesis: granos nuevos ──
      if (!this.synth && this.markCount > 0) this.startSynth(now);
      if (this.synth) this.spawn(now);

      // ── Suma de granos ──
      let wetL = 0;
      let wetR = 0;
      let bestW = -1;
      let voiced = 0;
      let g = 0;
      while (g < this.gCount) {
        const s = this.gS[g]!;
        const h = this.gH[g]!;
        const m = now - s;
        if (m >= h) {
          // Terminado: el último ocupa su hueco.
          const last = --this.gCount;
          this.gS[g] = this.gS[last]!;
          this.gT[g] = this.gT[last]!;
          this.gH[g] = this.gH[last]!;
          this.gFr[g] = this.gFr[last]!;
          this.gGain[g] = this.gGain[last]!;
          this.gV[g] = this.gV[last]!;
          continue;
        }
        if (m > -h) {
          const u = (m / h + 1) * (HANN_N / 2);
          const iu = Math.floor(u);
          const fu = u - iu;
          const win = hann[iu]! + (hann[iu + 1]! - hann[iu]!) * fu;
          if (win > bestW) {
            bestW = win;
            voiced = this.gV[g]!;
          }
          const wg = win * this.gGain[g]!;
          const pos = this.gT[g]! + m * this.gFr[g]!;
          const ip = Math.floor(pos);
          const f = pos - ip;
          wetL += wg * hermite(bufL, ip, f, mask);
          wetR += wg * hermite(bufR, ip, f, mask);
        }
        g++;
      }

      // ── Fundido voz ↔ resto ──
      const target = voiced;
      if (this.xf < target) this.xf = Math.min(target, this.xf + this.xfStep);
      else if (this.xf > target) this.xf = Math.max(target, this.xf - this.xfStep);
      const d = (now - lat) & mask;
      const dryL = bufL[d]!;
      const dryR = bufR[d]!;
      const xf = this.xf;
      l[i] = dryL + xf * (wetL - dryL);
      r[i] = dryR + xf * (wetR - dryR);
      this.now = now + 1;
    }
  }

  /** Arranca la síntesis en la primera marca cuyo grano aún no ha pasado. */
  private startSynth(now: number): void {
    let k = Math.max(this.selK, this.markCount - MARKS);
    for (; k < this.markCount; k++) {
      if (this.mPos[k & MARK_MASK]! + this.lat >= now) {
        this.synth = true;
        this.selK = k;
        this.sNext = this.mPos[k & MARK_MASK]! + this.lat;
        return;
      }
    }
    this.selK = this.markCount;
  }

  /** Cuánto puede correrse una marca al engancharse a la onda. */
  private lockReach(period: number): number {
    return Math.max(2, Math.ceil(0.04 * period));
  }

  /**
   * Engancha una marca a la ONDA: la candidata (anterior + periodo detectado)
   * se corre hasta ±4 % de periodo a donde el periodo que acaba en ella más se
   * parece al que acaba en la marca anterior (diferencia cuadrática, solo con
   * muestras que ya han llegado, y parábola para la fracción).
   *
   * Sin esto, con la latencia de un periodo las marcas se colocan en el
   * presente con el periodo de una ventana del detector que va por detrás: en
   * un vibrato la distancia entre marcas no es el periodo de verdad, los granos
   * consecutivos no están en fase y el corrector duro dejaba 6,4 cents de
   * temblor (1,4 con las marcas medio periodo atrás, a costa de latencia).
   */
  private lockMark(cand: number, period: number): number {
    const prev = this.mPos[(this.markCount - 1) & MARK_MASK]!;
    const reach = this.lockReach(period);
    const mask = this.mask;
    const bufL = this.bufL;
    const bufR = this.bufR;
    const w = Math.max(16, Math.round(period));
    const stride = w > 256 ? 2 : 1;
    const base = Math.round(cand);
    const pr = Math.round(prev);
    let best = 0;
    let bestV = Infinity;
    let vm = Infinity;
    let vp = Infinity;
    let last = Infinity;
    for (let o = -reach; o <= reach; o++) {
      const c = base + o;
      let sum = 0;
      for (let m = 0; m < w; m += stride) {
        const a = bufL[(c - m) & mask]! + bufR[(c - m) & mask]!;
        const b = bufL[(pr - m) & mask]! + bufR[(pr - m) & mask]!;
        const d = a - b;
        sum += d * d;
      }
      if (sum < bestV) {
        bestV = sum;
        best = o;
        vm = last;
        vp = Infinity;
      } else if (o === best + 1) {
        vp = sum;
      }
      last = sum;
    }
    let frac = 0;
    if (vm < Infinity && vp < Infinity) {
      const den = vm - 2 * bestV + vp;
      if (den > 1e-12) frac = Math.max(-0.5, Math.min(0.5, (0.5 * (vm - vp)) / den));
    }
    // El periodo de verdad respecto a la marca anterior (entera) más la fracción
    // que la anterior ya tenía: así el tren no acumula el redondeo.
    return base + best + frac + (prev - pr);
  }

  /**
   * Medio grano de la marca k: dos periodos re-muestreados por `fr`, sin pasar
   * de lo que cabe en la latencia (formante abajo en el tono más grave).
   */
  private halfGrain(k: number, fr: number): number {
    const h = this.mP[k & MARK_MASK]! / fr;
    const cap = this.lat - 3;
    return h > cap ? cap : h;
  }

  private grainFr(k: number): number {
    if (this.preserve) return this.formantF;
    return this.formantF * Math.pow(2, this.mCorr[k & MARK_MASK]! / 12);
  }

  /**
   * ¿Puede la marca k dar el grano centrado en `sNext`? Tiene que existir ya
   * (no más tarde que `now`) y estar lo bastante atrás como para que el grano
   * no lea muestras que todavía no han llegado: ni al empezar (medio grano
   * antes del centro) ni al acabar con el re-muestreo de `fr`.
   */
  private usable(k: number, now: number): boolean {
    const pos = this.mPos[k & MARK_MASK]!;
    if (pos > now - 3) return false;
    const h = this.halfGrain(k, this.grainFr(k));
    const reach = Math.max(h, this.mP[k & MARK_MASK]! - h);
    return pos <= this.sNext - reach - 3;
  }

  /**
   * Pone los granos cuyo inicio ya ha llegado. Con latencia de UN periodo la
   * marca más cercana al instante del grano a veces aún no existe; se usa la
   * más cercana de las que ya pueden sonar (como mucho un periodo antes).
   */
  private spawn(now: number): void {
    const lat = this.lat;
    for (let guard = 0; guard < GRAINS; guard++) {
      const target = this.sNext - lat;
      let k = this.selK;
      if (k < this.markCount - MARKS) k = this.markCount - MARKS;
      while (
        k + 1 < this.markCount &&
        Math.abs(this.mPos[(k + 1) & MARK_MASK]! - target) <= Math.abs(this.mPos[k & MARK_MASK]! - target) &&
        this.usable(k + 1, now)
      ) {
        k++;
      }
      this.selK = k;
      const kk = k & MARK_MASK;
      const pos = this.mPos[kk]!;
      const period = this.mP[kk]!;
      if (Math.abs(pos - target) > 1.5 * period) {
        // Hueco entre dos trenes de marcas.
        if (k + 1 < this.markCount && this.mPos[(k + 1) & MARK_MASK]! > target) {
          this.selK = k + 1;
          this.sNext = this.mPos[(k + 1) & MARK_MASK]! + lat;
          continue;
        }
        if (!this.chain) {
          this.synth = false;
          this.selK = this.markCount;
        }
        return;
      }
      const corr = this.mCorr[kk]!;
      const ratio = Math.pow(2, corr / 12);
      let pOut = period / ratio;
      if (pOut < 2) pOut = 2;
      const fr = this.grainFr(k);
      const h = this.halfGrain(k, fr);
      if (now < this.sNext - h) return;
      if (this.gCount < GRAINS) {
        const g = this.gCount++;
        this.gS[g] = this.sNext;
        this.gT[g] = pos;
        this.gH[g] = h;
        this.gFr[g] = fr;
        // Potencia: los granos se solapan h/pOut veces de media. Medido contra
        // la entrada en ±12 st, ±6 st de formante y preserve 0, la raíz es la
        // ley que menos se aparta (peor caso −1,0 dB, +12 st); ganancia 1 se
        // iba a +2,1 dB y la raíz cuarta a −1,8 dB. Sin corrección vale 1 y la
        // nota afinada sale idéntica a la entrada retrasada.
        this.gGain[g] = Math.sqrt(pOut / h);
        this.gV[g] = this.mVoiced[kk]!;
      }
      this.sNext += pOut;
    }
  }

  // ── Modo Directo ───────────────────────────────────────────────────────────

  /**
   * Ventana del Directo para este periodo y esta corrección: ≥ 12 ms y múltiplo
   * de dos periodos (la de la v3.19), salvo que la excursión de una cabeza a lo
   * largo de su vida (|1 − ratio|·ventana) no quepa alrededor del retardo fijo;
   * entonces se acorta, nunca por debajo de 4 ms.
   */
  private directWindow(period: number, corr: number): void {
    const ratio = Math.pow(2, corr / 12);
    this.dRatio = ratio;
    const two = 2 * period;
    let w = two * Math.max(1, Math.ceil(this.dMinWin / two));
    const step = Math.abs(1 - ratio);
    if (step > 1e-9) {
      const budget = (2 * (this.lat - DIRECT_MIN_DELAY)) / step;
      if (w > budget) w = Math.max(this.dFloorWin, budget);
    }
    this.dWin = w;
  }

  /**
   * Retardo con el que vuelve a nacer una cabeza (cuando su peso es 0): el que
   * la deja pasando por `latency` a mitad de su vida, corrido lo justo (medio
   * periodo como mucho) para quedar a un número ENTERO de periodos de la otra
   * cabeza —las dos leen la misma fase de la onda y suman sin peine—, y
   * desplazado periodos enteros hacia atrás si al final de su vida llegara a
   * leer el futuro.
   */
  private directReset(other: number, step: number): number {
    const w = this.dWin;
    let d0 = this.lat - 0.5 * step * w;
    const period = this.curP > 0 ? this.curP : this.lat;
    let off = (((other - d0) % period) + period) % period;
    if (off > 0.5 * period) off -= period;
    d0 += off;
    const dMin = step < 0 ? d0 + step * w : d0;
    if (dMin < DIRECT_MIN_DELAY) d0 += period * Math.ceil((DIRECT_MIN_DELAY - dMin) / period);
    const dMax = step > 0 ? d0 + step * w : d0;
    if (dMax > this.dMaxDelay) d0 -= dMax - this.dMaxDelay;
    return d0;
  }

  private processDirect(l: Float32Array, r: Float32Array, n: number): void {
    const bufL = this.bufL;
    const bufR = this.bufR;
    const mask = this.mask;
    const lat = this.lat;
    const hann = this.hann;
    const maxD = this.dMaxDelay;
    for (let i = 0; i < n; i++) {
      const now = this.now;
      const xl = l[i]!;
      const xr = r[i]!;
      const w = now & mask;
      bufL[w] = xl;
      bufR[w] = xr;
      if (this.det.tick((xl + xr) * 0.5)) this.onDetect(now);

      const d = (now - lat) & mask;
      const dryL = bufL[d]!;
      const dryR = bufR[d]!;
      const target = this.curVoiced ? 1 : 0;
      if (this.xf < target) this.xf = Math.min(target, this.xf + this.xfStep);
      else if (this.xf > target) this.xf = Math.max(target, this.xf - this.xfStep);
      const xf = this.xf;
      if (xf === 0) {
        // Fuera de la voz sale la entrada retrasada `latency`; las cabezas
        // esperan ahí mismo, para que la próxima nota afinada arranque sin
        // salto y una nota que no necesita corrección sea un retardo puro.
        this.dd1 = lat;
        this.dd2 = lat;
        l[i] = dryL;
        r[i] = dryR;
        this.now = now + 1;
        continue;
      }
      const step = 1 - this.dRatio;
      const prev = this.dPhase;
      let phase = prev + 1 / this.dWin;
      let d1 = this.dd1 + step;
      let d2 = this.dd2 + step;
      if (phase >= 1) {
        phase -= 1;
        d1 = this.directReset(d2, step);
      } else if (prev < 0.5 && phase >= 0.5) {
        d2 = this.directReset(d1, step);
      }
      d1 = d1 < DIRECT_MIN_DELAY ? DIRECT_MIN_DELAY : d1 > maxD ? maxD : d1;
      d2 = d2 < DIRECT_MIN_DELAY ? DIRECT_MIN_DELAY : d2 > maxD ? maxD : d2;
      this.dPhase = phase;
      this.dd1 = d1;
      this.dd2 = d2;
      // Peso de la cabeza 1: 0,5 − 0,5·cos(2π·fase), de la tabla de Hann.
      const u = phase * HANN_N;
      const iu = Math.floor(u);
      const g1 = hann[iu]! + (hann[iu + 1]! - hann[iu]!) * (u - iu);
      const g2 = 1 - g1;
      const p1 = now - d1;
      const p2 = now - d2;
      const i1 = Math.floor(p1);
      const i2 = Math.floor(p2);
      const wetL = g1 * hermite(bufL, i1, p1 - i1, mask) + g2 * hermite(bufL, i2, p2 - i2, mask);
      const wetR = g1 * hermite(bufR, i1, p1 - i1, mask) + g2 * hermite(bufR, i2, p2 - i2, mask);
      l[i] = dryL + xf * (wetL - dryL);
      r[i] = dryR + xf * (wetR - dryR);
      this.now = now + 1;
    }
  }
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** Lectura fraccionaria (Hermite de 4 puntos) en la posición absoluta `ip + f`. */
function hermite(buf: Float32Array, ip: number, f: number, mask: number): number {
  const xm1 = buf[(ip - 1) & mask]!;
  const x0 = buf[ip & mask]!;
  const x1 = buf[(ip + 1) & mask]!;
  const x2 = buf[(ip + 2) & mask]!;
  const c1 = 0.5 * (x1 - xm1);
  const c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2;
  const c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);
  return ((c3 * f + c2) * f + c1) * f + x0;
}
