/**
 * Historial del medidor de afinación del Orbit Autotune (docs/AUTOTUNE.md §3.4).
 *
 * El kernel manda en cada frame de medidores (`MeterFrame.tune`, ~cada 46 ms)
 * los puntos NUEVOS desde el frame anterior, 4 floats por punto
 * [midiEntrada, midiObjetivo, midiSalida, sonoro(0|1)], el más antiguo primero.
 * Aquí se acumulan en un anillo de tamaño fijo, cada punto con su instante en
 * la base de `performance.now()`, para que la gráfica los pinte desplazándose.
 *
 * Los puntos no traen hora: se reparten a partes iguales entre la llegada del
 * frame anterior y la de este (el kernel los produce a ritmo constante, uno por
 * salto del detector). Si hubo un hueco largo —la ventana estuvo oculta, se
 * apagó el medidor— el reparto se acota a `MAX_FRAME_SPAN_MS` para no estirar
 * 18 puntos sobre dos segundos.
 *
 * Módulo puro: sin React ni motor. La conexión con el motor vive en
 * `tune-feed.ts`.
 */

/** Floats por punto en `MeterFrame.tune` (= `TUNE_POINT_STRIDE` del motor). */
export const TUNE_STRIDE = 4;

/** Reparto máximo de los puntos de un frame (ms). */
export const MAX_FRAME_SPAN_MS = 120;

/** Reparto cuando no hay frame anterior con el que medir (ms). */
export const DEFAULT_FRAME_SPAN_MS = 46;

export interface TunePoint {
  /** Instante en ms (base `performance.now()`). */
  t: number;
  /** Tono de entrada, MIDI fraccionario; NaN sin voz. */
  input: number;
  /** Nota objetivo, MIDI; NaN sin voz. */
  target: number;
  /** Tono de salida, MIDI fraccionario; NaN sin voz. */
  output: number;
  voiced: boolean;
}

export class TuneHistory {
  readonly capacity: number;
  private readonly t: Float64Array;
  private readonly input: Float32Array;
  private readonly target: Float32Array;
  private readonly output: Float32Array;
  private readonly voiced: Uint8Array;
  /** Índice donde se escribe el siguiente punto. */
  private head = 0;
  private count = 0;
  private lastFrameAt: number | null = null;
  /** Latencia del efecto vigilado (muestras), la última que llegó. */
  latency: number | null = null;
  /** Sube con cada cambio: la vista lo usa para saber si repintar. */
  version = 0;

  constructor(capacity = 4096) {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.t = new Float64Array(this.capacity);
    this.input = new Float32Array(this.capacity);
    this.target = new Float32Array(this.capacity);
    this.output = new Float32Array(this.capacity);
    this.voiced = new Uint8Array(this.capacity);
  }

  get size(): number {
    return this.count;
  }

  /**
   * Mete los puntos de un frame que llegó en `nowMs`. `tune` ausente o vacío no
   * añade puntos pero sí marca la llegada (el siguiente reparto mide desde aquí).
   */
  ingest(tune: Float32Array | undefined, nowMs: number, latency?: number): void {
    if (latency !== undefined) this.latency = latency;
    const n = tune ? Math.floor(tune.length / TUNE_STRIDE) : 0;
    if (n > 0 && tune) {
      const since = this.lastFrameAt === null ? DEFAULT_FRAME_SPAN_MS : nowMs - this.lastFrameAt;
      const span = Math.min(MAX_FRAME_SPAN_MS, Math.max(0, since));
      for (let k = 0; k < n; k++) {
        const at = nowMs - span + (span * (k + 1)) / n;
        const o = k * TUNE_STRIDE;
        this.push(at, tune[o]!, tune[o + 1]!, tune[o + 2]!, tune[o + 3]! >= 0.5);
      }
    }
    this.lastFrameAt = nowMs;
    this.version++;
  }

  /** Un punto suelto (lo usan `ingest` y los tests). */
  push(t: number, input: number, target: number, output: number, voiced: boolean): void {
    const i = this.head;
    this.t[i] = t;
    this.input[i] = input;
    this.target[i] = target;
    this.output[i] = output;
    this.voiced[i] = voiced ? 1 : 0;
    this.head = (i + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
    this.version++;
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.lastFrameAt = null;
    this.latency = null;
    this.version++;
  }

  /** El punto i-ésimo, del más antiguo (0) al más nuevo (size-1). */
  at(i: number): TunePoint {
    const idx = (this.head - this.count + i + this.capacity * 2) % this.capacity;
    return {
      t: this.t[idx]!,
      input: this.input[idx]!,
      target: this.target[idx]!,
      output: this.output[idx]!,
      voiced: this.voiced[idx] === 1,
    };
  }

  /** Instante del punto más nuevo, o null si no hay ninguno. */
  newestTime(): number | null {
    if (this.count === 0) return null;
    return this.t[(this.head - 1 + this.capacity) % this.capacity]!;
  }

  /** Los puntos con `t >= sinceMs`, del más antiguo al más nuevo. */
  since(sinceMs: number): TunePoint[] {
    const out: TunePoint[] = [];
    for (let i = 0; i < this.count; i++) {
      const p = this.at(i);
      if (p.t >= sinceMs) out.push(p);
    }
    return out;
  }

  /** El último punto con voz (entrada y objetivo válidos), o null. */
  lastVoiced(notBeforeMs = -Infinity): TunePoint | null {
    for (let i = this.count - 1; i >= 0; i--) {
      const p = this.at(i);
      if (p.t < notBeforeMs) return null;
      if (isVoiced(p)) return p;
    }
    return null;
  }
}

/** ¿Hay voz en este punto? Sonoro y con entrada medida. */
export function isVoiced(p: TunePoint): boolean {
  return p.voiced && Number.isFinite(p.input);
}
